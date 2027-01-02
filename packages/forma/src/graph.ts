import { isEqual } from 'es-toolkit'

import {
  SceneGraph,
  type ColorProfile,
  type DocumentKind,
  type NodeType,
  type SceneNode
} from '@open-pencil/scene-graph'

import {
  childrenOf,
  defaultEntity,
  entityCollection,
  entityVariable,
  fromJSON,
  isInstanceCopy,
  layerField,
  layerFields,
  ownsContent,
  ROOT,
  withLock
} from './flat'
import { PLACE, WHOLE, type Change, type Entity, type FlatDocument } from './types'

/** A new graph holding the document. Instances fill in their copies from their components. */
export function buildGraph(
  flat: FlatDocument,
  images: ReadonlyMap<string, Uint8Array> = new Map()
): SceneGraph {
  const doc = flat.get('doc') ?? {}
  const rootId = ROOT
  const graph = new SceneGraph()
  graph.nodes = new Map()
  graph.rootId = rootId
  graph.documentKind = (doc.kind ?? 'design') as DocumentKind
  graph.documentColorSpace = (doc.colorSpace ?? 'srgb') as ColorProfile
  graph.applyImportedStateDuring(() => {
    graph.createNodeWithId(rootId, 'FRAME', null, {
      name: 'Document',
      width: 0,
      height: 0,
      pluginData: (fromJSON(doc.pluginData ?? []) as SceneNode['pluginData']) ?? []
    })
    if (doc.libraries) {
      const libraries = fromJSON(doc.libraries) as Record<string, never>
      graph.enabledLibraries = new Map(Object.entries(libraries))
    }
    for (const [hash, bytes] of images) graph.images.set(hash, bytes)
    for (const [key, entity] of flat) {
      const id = key.slice(2)
      if (key.startsWith('c:')) graph.variableCollections.set(id, entityCollection(id, entity))
      if (key.startsWith('v:')) graph.variables.set(id, entityVariable(id, entity))
    }
    const children = childrenOf(flat)
    const add = (parentId: string) => {
      for (const id of children.get(parentId) ?? []) {
        const entity = flat.get(`n:${id}`)
        if (!entity || graph.getNode(id)) continue
        graph.createNodeWithId(id, entity.type as NodeType, parentId, layerFields(entity))
        add(id)
      }
    }
    add(rootId)
    // Filling a slot can bring in instances with slots of their own.
    const slots = [...children.keys()].filter((id) => id !== rootId && !flat.has(`n:${id}`))
    fillInstances(graph, [...graph.nodes.values()])
    for (let left = slots; left.length > 0; ) {
      const ready = left.filter((id) => graph.getNode(id))
      if (ready.length === 0) break
      for (const slot of ready) {
        emptySlot(graph, slot)
        add(slot)
      }
      fillInstances(graph, [...graph.nodes.values()])
      left = left.filter((id) => !ready.includes(id))
    }
    emptyOwnedSlots(graph, new Set(slots))
  })
  graph.reindexInstances()
  graph.clearAbsPosCache()
  return graph
}

function emptySlot(graph: SceneGraph, slot: string) {
  for (const id of [...(graph.getNode(slot)?.childIds ?? [])]) graph.deleteNode(id)
}

/** A slot an instance emptied on purpose holds nothing, not its component's layers. */
function emptyOwnedSlots(graph: SceneGraph, filled: ReadonlySet<string>) {
  for (const node of [...graph.nodes.values()]) {
    if (filled.has(node.id) || node.childIds.length === 0 || !graph.getNode(node.id)) continue
    if (isInstanceCopy(graph, node) && ownsContent(graph, node)) emptySlot(graph, node.id)
  }
}

/** Gives instances without layers the ones their components hold. */
function fillInstances(graph: SceneGraph, nodes: readonly SceneNode[]) {
  for (const node of nodes) {
    if (node.type !== 'INSTANCE' || !node.componentId || node.childIds.length > 0) continue
    if (!graph.getNode(node.componentId)) continue
    const { width, height } = node
    graph.populateInstanceChildren(node.id, node.componentId)
    graph.syncInstance(node.id)
    const now = graph.getNode(node.id)
    // Filling an instance may size it as its component; the document says what size it is.
    if (now && (now.width !== width || now.height !== height)) {
      graph.updateNode(node.id, { width, height })
    }
  }
}

function setField(fields: Record<string, unknown>, node: SceneNode, entity: Entity, field: string) {
  if (field === 'lock') {
    fields.pluginData = withLock(
      (fields.pluginData as SceneNode['pluginData'] | undefined) ?? node.pluginData,
      entity.lock ?? null
    )
  } else if (field === 'pluginData') {
    fields.pluginData = withLock(
      (layerField(entity, 'pluginData') as SceneNode['pluginData'] | undefined) ?? [],
      entity.lock ?? null
    )
  } else fields[field] = layerField(entity, field)
}

/**
 * Makes `changes`, which lead to `target`, in a live graph, touching only the layers they name so
 * the selection, the view, and everything else stay as they are.
 */
export function applyToGraph(
  graph: SceneGraph,
  changes: readonly Change[],
  target: FlatDocument,
  images: ReadonlyMap<string, Uint8Array> = new Map()
): void {
  for (const [hash, bytes] of images) if (!graph.images.has(hash)) graph.images.set(hash, bytes)
  /** A parent as this graph names it. */
  const parentOf = (place: readonly unknown[]) => {
    const parent = String(place[0])
    return parent === ROOT ? graph.rootId : parent
  }

  const fieldChanges = new Map<string, Set<string>>()
  const created: string[] = []
  const removed: string[] = []
  const placed = new Set<string>()
  const variables = new Set<string>()
  for (const { e, f, to } of changes) {
    const id = e.slice(2)
    if (e === 'doc') applyDocument(graph, target.get('doc') ?? {}, f)
    else if (!e.startsWith('n:')) variables.add(e)
    else if (f === WHOLE) {
      if (to === undefined) removed.push(id)
      else {
        created.push(id)
        placed.add(id)
      }
    } else if (f === PLACE) placed.add(id)
    else fieldChanges.set(id, (fieldChanges.get(id) ?? new Set()).add(f))
  }

  applyVariables(graph, variables, target)

  // Parents before children: a new layer needs somewhere to go.
  const children = childrenOf(target)
  const filled = new Set<string>()
  let pending = new Set(created)
  const waiting = new Set<string>()
  const create = (id: string) => {
    if (!pending.delete(id) || graph.getNode(id)) return
    const entity = target.get(`n:${id}`)
    const place = entity?.[PLACE]
    if (!entity || !Array.isArray(place)) return
    const parent = parentOf(place)
    create(parent)
    if (graph.getNode(parent)) {
      graph.createNodeWithId(id, entity.type as NodeType, parent, layerFields(entity))
    } else waiting.add(id)
  }
  // A new instance's slots exist once it is filled, so what goes in them waits for that.
  for (let before = -1; pending.size > 0 && pending.size !== before; ) {
    before = pending.size
    const slots = new Set<string>()
    for (const id of pending) {
      const place = target.get(`n:${id}`)?.[PLACE]
      const parent = Array.isArray(place) ? String(place[0]) : ''
      if (filled.has(parent) || !graph.getNode(parent) || target.has(`n:${parent}`)) continue
      const slotNode = graph.getNode(parent)
      if (slotNode && ownsContent(graph, slotNode)) slots.add(parent)
    }
    for (const slot of slots) {
      filled.add(slot)
      emptySlot(graph, slot)
    }
    for (const id of [...pending]) create(id)
    fillInstances(
      graph,
      created.flatMap((id) => graph.getNode(id) ?? [])
    )
    pending = new Set(waiting)
    waiting.clear()
  }

  // Then places, root-first so ancestor/descendant swaps never hit isDescendant rejection.
  const parents = new Set<string>()
  for (const id of placed) {
    const place = target.get(`n:${id}`)?.[PLACE]
    if (Array.isArray(place)) parents.add(parentOf(place))
  }
  const depthOf = (parent: string): number => {
    let depth = 0
    let cur = parent === graph.rootId ? ROOT : parent
    const seen = new Set<string>()
    while (cur !== ROOT && !seen.has(cur)) {
      seen.add(cur)
      const place = target.get(`n:${cur}`)?.[PLACE]
      if (!Array.isArray(place)) break
      cur = String(place[0])
      depth++
    }
    return depth
  }
  const orderedParents = [...parents].sort((a, b) => depthOf(a) - depthOf(b))
  // Move any node whose target parent is currently inside it to root temporarily before reinserting.
  for (const id of placed) {
    const place = target.get(`n:${id}`)?.[PLACE]
    if (!Array.isArray(place)) continue
    const nextParent = parentOf(place)
    const node = graph.getNode(id)
    if (node && nextParent !== node.parentId && graph.isDescendant(nextParent, id)) {
      graph.insertChildAt(id, graph.rootId, graph.getNode(graph.rootId)?.childIds.length ?? 0)
    }
  }
  for (const parent of orderedParents) {
    const listed = children.get(parent === graph.rootId ? ROOT : parent) ?? []
    for (const [index, id] of listed.entries()) {
      const node = graph.getNode(id)
      const holder = graph.getNode(parent)
      if (!node || !holder) continue
      if (node.parentId === parent && holder.childIds[index] === id) continue
      graph.insertChildAt(id, parent, index)
    }
  }
  for (const id of removed) if (graph.getNode(id)) graph.deleteNode(id)

  const touchedComponents = new Set<string>()
  for (const [id, names] of fieldChanges) {
    const node = graph.getNode(id)
    const entity = target.get(`n:${id}`)
    if (!node || !entity) continue
    const fields: Record<string, unknown> = {}
    for (const name of names) setField(fields, node, entity, name)
    const type = fields.type as NodeType | undefined
    if (type) {
      // A layer that became another kind, such as a frame made a component, takes that kind's fields.
      fields.type = entity.type
      for (const name of Object.keys(defaultEntity(type))) {
        if (!(name in fields)) fields[name] = layerField(entity, name)
      }
    }
    const differing = Object.fromEntries(
      Object.entries(fields).filter(([name, value]) => !isEqual(node[name as keyof SceneNode], value))
    )
    if (Object.keys(differing).length === 0) continue
    graph.updateNode(id, differing as Partial<SceneNode>)
    if (node.type === 'INSTANCE' && ('instanceOverrides' in differing || 'componentId' in differing)) {
      graph.syncInstance(id)
    }
    const component = graph.closest(id, (ancestor) => ancestor.type === 'COMPONENT')
    if (component) touchedComponents.add(component.id)
  }
  for (const id of [...created, ...placed]) {
    if (!graph.getNode(id)) continue
    const component = graph.closest(id, (ancestor) => ancestor.type === 'COMPONENT')
    if (component) touchedComponents.add(component.id)
  }
  if (touchedComponents.size > 0) {
    graph.reindexInstances()
    for (const node of [...graph.nodes.values()]) {
      if (node.type === 'INSTANCE' && node.componentId && touchedComponents.has(node.componentId)) {
        graph.syncInstance(node.id)
      }
    }
  }
  graph.clearAbsPosCache()
}

function applyDocument(graph: SceneGraph, doc: Entity, field: string) {
  if (field === 'kind') graph.documentKind = (doc.kind ?? 'design') as DocumentKind
  if (field === 'colorSpace') graph.documentColorSpace = (doc.colorSpace ?? 'srgb') as ColorProfile
  if (field === 'libraries') {
    const libraries = doc.libraries ? (fromJSON(doc.libraries) as Record<string, never>) : {}
    graph.enabledLibraries = new Map(Object.entries(libraries))
  }
  if (field === 'pluginData') {
    graph.updateNode(graph.rootId, {
      pluginData: fromJSON(doc.pluginData ?? []) as SceneNode['pluginData']
    })
  }
}

function applyVariables(graph: SceneGraph, keys: ReadonlySet<string>, target: FlatDocument) {
  for (const key of keys) {
    const id = key.slice(2)
    const entity = target.get(key)
    if (key.startsWith('c:')) {
      graph.willChangeCollection(id)
      if (entity) graph.variableCollections.set(id, entityCollection(id, entity))
      else graph.variableCollections.delete(id)
    } else {
      graph.willChangeVariable(id)
      if (entity) graph.variables.set(id, entityVariable(id, entity))
      else graph.variables.delete(id)
    }
  }
}
