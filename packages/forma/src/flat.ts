import { cloneDeep, isEqual } from 'es-toolkit'
import { fromUint8Array, isValid, toUint8Array } from 'js-base64'

import type {
  NodeType,
  SceneGraph,
  SceneNode,
  Variable,
  VariableCollection
} from '@open-pencil/scene-graph'
import { createDefaultNode } from '@open-pencil/scene-graph/node-defaults'
import { hasOrderKeyBetween, orderKeyBetween } from '@open-pencil/scene-graph/order-keys'
import { parseInstanceLayerId } from '@open-pencil/scene-graph/instances'
import { ownsSlotContent, slotPropertyId } from '@open-pencil/scene-graph/slots'
import { isRecord } from '@open-pencil/std/records'

import { PLACE, type Entity, type FlatDocument, type JSONValue } from './types'

/**
 * What the editor works out by itself: text pictures and glyph outlines, layout results, and the
 * original file's own records. They stay out of the readable file and out of history.
 */
export const DERIVED_FIELDS: ReadonlySet<string> = new Set<keyof SceneNode>([
  'textPicture',
  'derivedTextGlyphs',
  'derivedTextHeight',
  'derivedLayout',
  'source',
  'expanded'
])
/** A layer's identity and its place, which entities record as their key and `$place`. */
const STRUCTURE_FIELDS: ReadonlySet<string> = new Set(['id', 'parentId', 'childIds'])
/** Fields a drawing computes from a path the layer already holds. */
const GEOMETRY_FIELDS: ReadonlySet<string> = new Set(['fillGeometry', 'strokeGeometry'])

const LOCK_PLUGIN = 'praxis-forma'
const LOCK_KEY = 'lock'

/** What every table calls the document's root, whatever a graph names it. */
export const ROOT = 'root'

const BYTES = '$bytes'
const MAP = '$map'

/** Keeps files short and stable: a layout engine's 12.000000001 is 12. */
function roundNumber(value: number): number {
  if (!Number.isFinite(value)) return 0
  const rounded = Math.round(value * 1e4) / 1e4
  return Object.is(rounded, -0) ? 0 : rounded
}

function channel(value: number): number | null {
  const byte = Math.round(value * 255)
  return byte >= 0 && byte <= 255 && Math.abs(byte / 255 - value) <= 1e-4 ? byte : null
}

const COLOR_KEYS = new Set(['r', 'g', 'b', 'a'])

/** `#RRGGBB` or `#RRGGBBAA`, or null for a colour that eight bits a channel cannot hold. */
export function colorToHex(value: unknown): string | null {
  if (!isRecord(value)) return null
  const keys = Object.keys(value)
  if (keys.length < 3 || keys.length > 4 || !keys.every((key) => COLOR_KEYS.has(key))) return null
  const { r, g, b, a = 1 } = value
  if (![r, g, b, a].every((part) => typeof part === 'number')) return null
  const bytes = [r, g, b, a].map((part) => channel(part as number))
  if (bytes.some((byte) => byte === null)) return null
  const hex = bytes.map((byte) => (byte ?? 0).toString(16).padStart(2, '0').toUpperCase())
  return `#${hex.slice(0, 3).join('')}${hex[3] === 'FF' ? '' : hex[3]}`
}

export function hexToColor(value: string): { r: number; g: number; b: number; a: number } | null {
  const short = /^#([0-9a-f]{3,4})$/i.exec(value)?.[1]
  const full = short ? [...short].map((digit) => digit + digit).join('') : value.slice(1)
  if (!value.startsWith('#') || !/^([0-9a-f]{6}|[0-9a-f]{8})$/i.test(full)) return null
  const part = (at: number) => Number.parseInt(full.slice(at, at + 2), 16) / 255
  return { r: part(0), g: part(2), b: part(4), a: full.length === 8 ? part(6) : 1 }
}

/** A value as JSON: colours as hex, bytes and maps tagged, numbers rounded. */
export function toJSON(value: unknown, key = ''): JSONValue | undefined {
  if (value === undefined || typeof value === 'function') return undefined
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  // Matrices and curve points need more places than sizes do; none needs a float's whole tail.
  if (typeof value === 'number') return Number.isInteger(value) ? value : roundNumber(value)
  if (value instanceof Uint8Array) return { [BYTES]: fromUint8Array(value) }
  if (value instanceof Map) {
    return {
      [MAP]: [...value].map(([name, item]) => [String(name), toJSON(item, String(name)) ?? null])
    }
  }
  if (Array.isArray(value)) return value.map((item) => toJSON(item) ?? null)
  if (isRecord(value)) {
    if (key === 'color' || key === '$color') {
      const hex = colorToHex(value)
      if (hex) return hex
    }
    const record: Record<string, JSONValue> = {}
    for (const [name, item] of Object.entries(value)) {
      const encoded = toJSON(item, name)
      if (encoded !== undefined) record[name] = encoded
    }
    return record
  }
  return undefined
}

export function fromJSON(value: JSONValue, key = ''): unknown {
  if (typeof value === 'string' && (key === 'color' || key === '$color')) {
    return hexToColor(value) ?? value
  }
  if (Array.isArray(value)) return value.map((item) => fromJSON(item))
  if (isRecord(value)) {
    if (typeof value[BYTES] === 'string') {
      return isValid(value[BYTES]) ? toUint8Array(value[BYTES]) : new Uint8Array()
    }
    if (Array.isArray(value[MAP])) {
      const entries: [string, unknown][] = []
      for (const pair of value[MAP]) {
        if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string') continue
        entries.push([pair[0], fromJSON(pair[1] as JSONValue, pair[0])])
      }
      return new Map(entries)
    }
    const record: Record<string, unknown> = {}
    for (const [name, item] of Object.entries(value)) {
      if (name !== '__proto__') record[name] = fromJSON(item as JSONValue, name)
    }
    return record
  }
  return value
}

const defaults = new Map<string, Entity>()

/** A new layer of this type, as an entity; what a file leaves out reads back from here. */
export function defaultEntity(type: NodeType): Entity {
  let entity = defaults.get(type)
  if (!entity) {
    entity = {}
    for (const [field, value] of Object.entries(createDefaultNode(() => '', type))) {
      if (STRUCTURE_FIELDS.has(field) || DERIVED_FIELDS.has(field)) continue
      const encoded = toJSON(value, field)
      if (encoded !== undefined) entity[field] = encoded
    }
    defaults.set(type, entity)
  }
  return entity
}

function readLock(entries: SceneNode['pluginData']): JSONValue | undefined {
  const entry = entries.find((item) => item.pluginId === LOCK_PLUGIN && item.key === LOCK_KEY)
  if (!entry) return undefined
  try {
    const parsed: unknown = JSON.parse(entry.value)
    return isJSONValue(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

function isJSONValue(value: unknown): value is JSONValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every(isJSONValue)
  if (isRecord(value)) return Object.values(value).every(isJSONValue)
  return false
}

/** A layer's plugin data with its lock replaced, or removed when `lock` is null. */
export function withLock(
  entries: SceneNode['pluginData'],
  lock: JSONValue | null
): SceneNode['pluginData'] {
  const others = entries.filter((item) => item.pluginId !== LOCK_PLUGIN || item.key !== LOCK_KEY)
  if (lock === null) return others
  return [...others, { pluginId: LOCK_PLUGIN, key: LOCK_KEY, value: JSON.stringify(lock) }]
}

export function layerEntity(node: SceneNode): Entity {
  const entity: Entity = { type: node.type }
  const base = defaultEntity(node.type)
  for (const [field, value] of Object.entries(node)) {
    if (STRUCTURE_FIELDS.has(field) || DERIVED_FIELDS.has(field) || field === 'type') continue
    if (GEOMETRY_FIELDS.has(field) && node.vectorNetwork) continue
    if (field === 'pluginData') {
      const lock = readLock(node.pluginData)
      if (lock !== undefined) entity.lock = lock
      const rest = withLock(node.pluginData, null)
      if (rest.length > 0) entity.pluginData = toJSON(rest) ?? []
      continue
    }
    const encoded = toJSON(value, field)
    if (encoded !== undefined && !isEqual(encoded, base[field])) entity[field] = encoded
  }
  // A name is worth a line of its own even when it is the type's: agents find layers by it.
  entity.name = node.name
  return entity
}

/** Every field of a layer, defaults included, for creating it or putting fields back. */
export function layerFields(entity: Entity): Partial<SceneNode> {
  const type = entity.type as NodeType
  const fields: Record<string, unknown> = {}
  for (const [field, value] of Object.entries({ ...defaultEntity(type), ...entity })) {
    if (field === PLACE || field === 'lock' || field === 'type') continue
    fields[field] = fromJSON(value, field)
  }
  const plugins = (fields.pluginData as SceneNode['pluginData'] | undefined) ?? []
  fields.pluginData = withLock(plugins, entity.lock ?? null)
  return fields as Partial<SceneNode>
}

/** One field's value, or its type's default when the entity leaves it out. */
export function layerField(entity: Entity, field: string): unknown {
  const value = entity[field] ?? defaultEntity(entity.type as NodeType)[field]
  return value === undefined ? undefined : cloneDeep(fromJSON(value, field))
}

function variableEntity(variable: Variable): Entity {
  const { id: _id, valuesByMode, ...rest } = variable
  const key = variable.type === 'COLOR' ? '$color' : ''
  const values: Record<string, JSONValue> = {}
  for (const [mode, value] of Object.entries(valuesByMode)) values[mode] = toJSON(value, key) ?? null
  return { ...(toJSON(rest) as Entity), valuesByMode: values }
}

function collectionEntity(collection: VariableCollection): Entity {
  const { id: _id, ...rest } = collection
  return toJSON(rest) as Entity
}

export function entityVariable(id: string, entity: Entity): Variable {
  const { valuesByMode, ...rest } = entity
  const key = entity.type === 'COLOR' ? '$color' : ''
  const values: Record<string, unknown> = {}
  for (const [mode, value] of Object.entries(valuesByMode as Entity)) {
    values[mode] = fromJSON(value, key)
  }
  return { ...(fromJSON(rest) as object), id, valuesByMode: values } as Variable
}

export function entityCollection(id: string, entity: Entity): VariableCollection {
  return { ...(fromJSON(entity) as object), id } as VariableCollection
}

/** The longest run of siblings already in order, whose keys can stay as they are. */
function keptKeys(ids: readonly string[], keyOf: (id: string) => string | undefined): Set<number> {
  const previous: number[] = []
  const tails: number[] = []
  const keys = ids.map(keyOf)
  for (const [index, key] of keys.entries()) {
    if (key === undefined) continue
    let low = 0
    let high = tails.length
    while (low < high) {
      const middle = (low + high) >> 1
      if ((keys[tails[middle]] ?? '') < key) low = middle + 1
      else high = middle
    }
    // A key with nothing below it (such as '!' from parseForma) cannot stay past index 0.
    if (low === 0 && index > 0 && !hasOrderKeyBetween(null, key)) continue
    previous[index] = low > 0 ? tails[low - 1] : -1
    tails[low] = index
  }
  const kept = new Set<number>()
  for (let index = tails.at(-1) ?? -1; index >= 0; index = previous[index]) kept.add(index)
  return kept
}

/**
 * Order keys for siblings, keeping those `reference` gave them wherever the order still fits, so
 * only layers that really moved change place.
 */
export function siblingKeys(
  parentId: string,
  ids: readonly string[],
  reference?: FlatDocument
): string[] {
  const keyOf = (id: string) => {
    const place = reference?.get(`n:${id}`)?.[PLACE]
    return Array.isArray(place) && place[0] === parentId ? String(place[1]) : undefined
  }
  const kept = keptKeys(ids, keyOf)
  const keys: string[] = []
  for (const [index, id] of ids.entries()) {
    if (kept.has(index)) {
      keys.push(keyOf(id) ?? '')
      continue
    }
    let next: string | null = null
    for (let after = index + 1; after < ids.length; after++) {
      if (kept.has(after)) {
        next = keyOf(ids[after]) ?? null
        break
      }
    }
    // The id keeps two layers added at one spot on two computers apart, the same way on both.
    const suffix = id.replace(/[^\x21-\x7e]/g, '').slice(-3)
    const prev = keys.at(-1) ?? null
    const candidate = orderKeyBetween(prev, next, suffix)
    // If no printable key fits strictly before `next`, drop `next` and re-key from here on.
    if (next !== null && candidate >= next) {
      for (let after = index + 1; after < ids.length; after++) kept.delete(after)
      keys.push(orderKeyBetween(prev, null, suffix))
    } else {
      keys.push(candidate)
    }
  }
  return keys
}

/**
 * `flat` with the order keys `reference` has, wherever its layers are still in that order. A file
 * read again makes keys of its own, which would otherwise look like layers that moved.
 */
export function carryOrder(flat: FlatDocument, reference: FlatDocument): FlatDocument {
  const carried = new Map(flat)
  for (const [parent, ids] of childrenOf(flat)) {
    const keys = siblingKeys(parent, ids, reference)
    for (const [index, id] of ids.entries()) {
      const entity = carried.get(`n:${id}`)
      const place = [parent, keys[index]]
      if (entity && !isEqual(entity[PLACE], place)) carried.set(`n:${id}`, { ...entity, [PLACE]: place })
    }
  }
  return carried
}

/** Whether a layer is one an instance copies from its component, which the instance rebuilds. */
export function isInstanceCopy(graph: SceneGraph, node: SceneNode): boolean {
  if (!node.parentId) return false
  return graph.closest(node.parentId, (ancestor) => ancestor.type === 'INSTANCE') !== null
}

/** Whether a copy inside an instance is a slot whose layers are the instance's own. */
export function ownsContent(graph: SceneGraph, node: SceneNode): boolean {
  const property = slotPropertyId(node)
  return property !== null && property !== undefined && ownsSlotContent(graph, node, property)
}

/**
 * The key of the layer that holds `entity`, null at the top. Layers in an instance's slot are
 * held by the instance, as the slot itself is a copy the document does not list.
 */
export function holderKey(document: FlatDocument, entity: Entity | undefined): string | null {
  const place = entity?.[PLACE]
  if (!Array.isArray(place)) return null
  const parent = String(place[0])
  if (document.has(`n:${parent}`)) return `n:${parent}`
  if (parent === String(document.get('doc')?.root ?? '')) return null
  const owner = parseInstanceLayerId(parent)?.owner
  return `n:${owner ?? parent}`
}

/** The document as a flat table. `reference` is an earlier table whose order keys carry on. */
export function flattenGraph(graph: SceneGraph, reference?: FlatDocument): FlatDocument {
  const flat: FlatDocument = new Map()
  const root = graph.getNode(graph.rootId)
  flat.set('doc', documentEntity(graph))
  for (const [id, collection] of graph.variableCollections) {
    flat.set(`c:${id}`, collectionEntity(collection))
  }
  for (const [id, variable] of graph.variables) flat.set(`v:${id}`, variableEntity(variable))
  const visit = (parentId: string, ids: readonly string[]) => {
    const present = ids.filter((id) => graph.getNode(id))
    const keys = siblingKeys(parentId, present, reference)
    for (const [index, id] of present.entries()) {
      const node = graph.getNode(id)
      if (!node) continue
      flat.set(`n:${id}`, { ...layerEntity(node), [PLACE]: [parentId, keys[index]] })
      if (node.type === 'INSTANCE') visitSlots(node)
      else visit(id, node.childIds)
    }
  }
  // An instance's copies come from its component, all but the layers in slots it fills itself.
  const visitSlots = (parent: SceneNode) => {
    for (const child of graph.getChildren(parent.id)) {
      if (ownsContent(graph, child)) visit(child.id, child.childIds)
      else visitSlots(child)
    }
  }
  visit(ROOT, root?.childIds ?? [])
  return flat
}

function documentEntity(graph: SceneGraph): Entity {
  const root = graph.getNode(graph.rootId)
  return {
    kind: graph.documentKind,
    colorSpace: graph.documentColorSpace,
    root: ROOT,
    ...(root && root.pluginData.length > 0 ? { pluginData: toJSON(root.pluginData) ?? [] } : {}),
    ...(graph.enabledLibraries.size > 0
      ? { libraries: toJSON(Object.fromEntries(graph.enabledLibraries)) ?? {} }
      : {})
  }
}

function sameEntity(flat: FlatDocument, key: string, entity: Entity) {
  if (!isEqual(flat.get(key), entity)) flat.set(key, entity)
}

/**
 * The table after an edit, reading only the layers in `touched` again, so recording a change to
 * one layer costs the same in a large document as in a small one. Changes inside an instance can
 * reach further, so those read the whole document.
 */
export function refreshFlat(
  graph: SceneGraph,
  previous: FlatDocument,
  touched: ReadonlySet<string>
): FlatDocument {
  const parents = new Set<string>()
  for (const id of touched) {
    if (id === graph.rootId) continue
    const node = graph.getNode(id)
    if (node ? isInstanceCopy(graph, node) : parseInstanceLayerId(id)) {
      return flattenGraph(graph, previous)
    }
  }
  const flat = new Map(previous)
  const removed: string[] = []
  const add = (id: string) => {
    const node = graph.getNode(id)
    if (!node || id === graph.rootId) return
    const key = `n:${id}`
    const place = flat.get(key)?.[PLACE]
    const entity = layerEntity(node)
    if (place !== undefined) entity[PLACE] = place
    sameEntity(flat, key, entity)
    if (node.parentId) parents.add(node.parentId)
    // A layer that came in whole brings the layers inside it.
    if (place === undefined && node.type !== 'INSTANCE') for (const child of node.childIds) add(child)
  }
  for (const id of touched) {
    if (graph.getNode(id)) add(id)
    else if (flat.has(`n:${id}`)) removed.push(id)
  }
  for (const id of removed) flat.delete(`n:${id}`)
  for (const parentId of parents) {
    const parent = graph.getNode(parentId)
    if (!parent) continue
    const name = parentId === graph.rootId ? ROOT : parentId
    const ids = parent.childIds.filter((id) => graph.getNode(id))
    const keys = siblingKeys(name, ids, flat)
    for (const [index, id] of ids.entries()) {
      const entity = flat.get(`n:${id}`)
      const place = [name, keys[index]]
      if (entity && !isEqual(entity[PLACE], place)) flat.set(`n:${id}`, { ...entity, [PLACE]: place })
    }
  }
  const tables = new Set(['doc'])
  sameEntity(flat, 'doc', documentEntity(graph))
  for (const [id, collection] of graph.variableCollections) {
    tables.add(`c:${id}`)
    sameEntity(flat, `c:${id}`, collectionEntity(collection))
  }
  for (const [id, variable] of graph.variables) {
    tables.add(`v:${id}`)
    sameEntity(flat, `v:${id}`, variableEntity(variable))
  }
  for (const key of flat.keys()) if (!key.startsWith('n:') && !tables.has(key)) flat.delete(key)
  return flat
}

/** Layers by parent, in drawing order. */
export function childrenOf(flat: FlatDocument): Map<string, string[]> {
  const children = new Map<string, { id: string; key: string }[]>()
  for (const [key, entity] of flat) {
    const place = entity[PLACE]
    if (!key.startsWith('n:') || !Array.isArray(place)) continue
    const parent = String(place[0])
    const siblings = children.get(parent) ?? []
    siblings.push({ id: key.slice(2), key: String(place[1]) })
    children.set(parent, siblings)
  }
  const order = (a: { id: string; key: string }, b: { id: string; key: string }) => {
    if (a.key !== b.key) return a.key < b.key ? -1 : 1
    return a.id < b.id ? -1 : 1
  }
  return new Map(
    [...children].map(([parent, siblings]) => [
      parent,
      siblings.sort(order).map((sibling) => sibling.id)
    ])
  )
}
