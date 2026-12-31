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
  fromJson,
  layerField,
  layerFields,
  withLock
} from './flat'
import { PLACE, WHOLE, type Change, type Entity, type FlatDocument } from './types'

/** A new graph holding the document. Instances fill in their copies from their components. */
export function buildGraph(
  flat: FlatDocument,
  images: ReadonlyMap<string, Uint8Array> = new Map()
): SceneGraph {
  const doc = flat.get('doc') ?? {}
  const rootId = String(doc.root ?? 'root')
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
      pluginData: (fromJson(doc.pluginData ?? []) as SceneNode['pluginData']) ?? []
    })
    if (doc.libraries) {
      const libraries = fromJson(doc.libraries) as Record<string, never>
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
        if (!entity) continue
        graph.createNodeWithId(id, entity.type as NodeType, parentId, layerFields(entity))
        add(id)
      }
    }
    add(rootId)
    fillInstances(graph, [...graph.nodes.values()])
  })
  graph.reindexInstances()
  graph.clearAbsPosCache()
  return graph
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
  const pending = new Set(created)
  const create = (id: string) => {
    if (!pending.delete(id) || graph.getNode(id)) return
    const entity = target.get(`n:${id}`)
    const place = entity?.[PLACE]
    if (!entity || !Array.isArray(place)) return
    const parent = String(place[0])
    create(parent)
    if (!graph.getNode(parent)) return
    graph.createNodeWithId(id, entity.type as NodeType, parent, layerFields(entity))
  }
  for (const id of created) create(id)

  // Then places, so a layer moved out of one being removed is safe before it goes.
  const parents = new Set<string>()
  for (const id of placed) {
    const place = target.get(`n:${id}`)?.[PLACE]
    if (Array.isArray(place)) parents.add(String(place[0]))
  }
  for (const parent of parents) {
    for (const [index, id] of (children.get(parent) ?? []).entries()) {
      const node = graph.getNode(id)
      const holder = graph.getNode(parent)
      if (!node || !holder) continue
      if (node.parentId === parent && holder.childIds[index] === id) continue
      graph.insertChildAt(id, parent, index)
    }
  }
  for (const id of removed) if (graph.getNode(id)) graph.deleteNode(id)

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
  }
  fillInstances(
    graph,
    created.flatMap((id) => graph.getNode(id) ?? [])
  )
  graph.clearAbsPosCache()
}

function applyDocument(graph: SceneGraph, doc: Entity, field: string) {
  if (field === 'colorSpace') graph.documentColorSpace = (doc.colorSpace ?? 'srgb') as ColorProfile
  if (field === 'pluginData') {
    graph.updateNode(graph.rootId, {
      pluginData: fromJson(doc.pluginData ?? []) as SceneNode['pluginData']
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
