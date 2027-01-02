import { fromUint8Array, isValid, toUint8Array } from 'js-base64'

import type { NodeType } from '@open-pencil/scene-graph'
import { parseInstanceLayerId } from '@open-pencil/scene-graph/instances'
import { fractionalPosition } from '@open-pencil/scene-graph/order-keys'
import { errorMessage } from '@open-pencil/std/errors'
import { randomHex } from '@open-pencil/std/random'
import { isRecord } from '@open-pencil/std/records'

import { childrenOf, defaultEntity, ROOT, siblingKeys } from './flat'
import { PLACE, type Entity, type FlatDocument, type JSONValue } from './types'

export const FORMAT_VERSION = 1
const MAX_LAYERS = 200_000

export interface FormaFile {
  /** Names the document for its history, whatever the file is called. */
  id: string
  flat: FlatDocument
  /** Pictures held in the file itself, by hash. */
  images: Map<string, Uint8Array>
}

export class FormaFormatError extends Error {
  constructor(
    message: string,
    /** Every problem found, in words an agent can act on. */
    readonly problems: readonly string[]
  ) {
    super(message)
    this.name = 'FormaFormatError'
  }
}

export interface ParsedForma extends FormaFile {
  /** What was corrected or ignored while reading. */
  notes: string[]
  version: number
}

const FIRST_FIELDS = ['id', 'type', 'name', 'lock', 'x', 'y', 'width', 'height', 'rotation', 'text']

const FIRST_NESTED = ['type', 'color', 'opacity', 'visible']

/** Keys in one fixed order at every depth, so the same document is always the same text. */
function canonical(value: JSONValue): JSONValue {
  if (Array.isArray(value)) return value.map(canonical)
  if (typeof value !== 'object' || value === null) return value
  const names = Object.keys(value).sort()
  const first = FIRST_NESTED.filter((name) => name in value)
  return Object.fromEntries(
    [...first, ...names.filter((name) => !first.includes(name))].map((name) => [
      name,
      canonical(value[name])
    ])
  )
}

function ordered(entity: Entity): Entity {
  const result: Entity = {}
  for (const field of FIRST_FIELDS) if (field in entity) result[field] = canonical(entity[field])
  for (const field of Object.keys(entity).sort()) {
    if (!(field in result) && field !== PLACE) result[field] = canonical(entity[field])
  }
  return result
}

/**
 * The document as text: JSON with one layer, variable, or collection on each line, so a search
 * for a layer finds all of it and a change to one is a one-line difference.
 */
export function serializeForma({ id, flat, images }: FormaFile): string {
  const children = childrenOf(flat)
  const { root: _root, ...doc } = flat.get('doc') ?? {}
  const lines: string[] = []
  const layer = (layerId: string, depth: number): string => {
    const entity = ordered({ id: layerId, ...flat.get(`n:${layerId}`) })
    const pad = ' '.repeat(depth)
    const own = pad + JSON.stringify(entity)
    const inside = children.get(layerId)
    if (!inside) return own
    const nested = inside.map((child) => layer(child, depth + 1)).join(',\n')
    return `${own.slice(0, -1)},"children":[\n${nested}\n${pad}]}`
  }
  const table = (prefix: string) =>
    [...flat]
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, entity]) => ` ${JSON.stringify(ordered({ id: key.slice(2), ...entity }))}`)
      .join(',\n')
  lines.push(`{"forma":${FORMAT_VERSION},"id":${JSON.stringify(id)},"document":${JSON.stringify(canonical(doc))}`)
  const collections = table('c:')
  if (collections) lines.push(`,"collections":[\n${collections}\n]`)
  const variables = table('v:')
  if (variables) lines.push(`,"variables":[\n${variables}\n]`)
  const pages = (children.get(String(_root)) ?? []).map((page) => layer(page, 1)).join(',\n')
  lines.push(`,"pages":[\n${pages}\n]`)
  // Layers an instance put in its component's slots, by the slot they are in.
  const slots = [...children].filter(([parent]) => parent !== String(_root) && !flat.has(`n:${parent}`))
  if (slots.length > 0) {
    const contents = slots.map(
      ([slot, inside]) =>
        ` {"slot":${JSON.stringify(slot)},"children":[\n${inside.map((child) => layer(child, 2)).join(',\n')}\n ]}`
    )
    lines.push(`,"slots":[\n${contents.join(',\n')}\n]`)
  }
  if (images.size > 0) {
    const pictures = [...images]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([hash, bytes]) => ` ${JSON.stringify(hash)}:${JSON.stringify(fromUint8Array(bytes))}`)
    lines.push(`,"images":{\n${pictures.join(',\n')}\n}`)
  }
  return `${lines.join('\n')}\n}\n`
}

const NODE_TYPES = {
  CANVAS: true,
  FRAME: true,
  RECTANGLE: true,
  ROUNDED_RECTANGLE: true,
  ELLIPSE: true,
  TEXT: true,
  LINE: true,
  STAR: true,
  POLYGON: true,
  VECTOR: true,
  BOOLEAN_OPERATION: true,
  GROUP: true,
  SECTION: true,
  COMPONENT: true,
  COMPONENT_SET: true,
  INSTANCE: true,
  CONNECTOR: true,
  SHAPE_WITH_TEXT: true,
  STICKY: true,
  SLIDE: true,
  SLIDE_ROW: true,
  SLIDE_GRID: true,
  SPEC: true,
  COMPONENT_RENDER: true,
  CODE_COMPONENT: true
} as const satisfies Record<NodeType, true>
/** Those worth suggesting to someone writing a file by hand. */
const COMMON_TYPES = 'FRAME, TEXT, RECTANGLE, ELLIPSE, LINE, POLYGON, STAR, VECTOR, GROUP, COMPONENT, INSTANCE'

const HEX = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i

function isNumericColor(value: unknown): boolean {
  if (!isRecord(value)) return false
  return (
    typeof value.r === 'number' &&
    typeof value.g === 'number' &&
    typeof value.b === 'number' &&
    (value.a === undefined || typeof value.a === 'number')
  )
}

function fullPaint(value: JSONValue): JSONValue {
  if (typeof value === 'string' && HEX.test(value)) {
    return { type: 'SOLID', color: value, opacity: 1, visible: true }
  }
  if (!isRecord(value)) return value
  const stops = Array.isArray(value.gradientStops) ? value.gradientStops : []
  const color = value.color ?? (isRecord(stops[0]) ? stops[0].color : undefined) ?? '#000000'
  return { type: 'SOLID', opacity: 1, visible: true, ...value, color }
}

/** Fills, strokes, and effects may be written short, as `"fills":["#0A2540"]`. */
function expandShorthand(entity: Entity, type: string): void {
  if (typeof entity.fills === 'string') entity.fills = [entity.fills]
  if (Array.isArray(entity.fills)) entity.fills = entity.fills.map(fullPaint)
  if (typeof entity.strokes === 'string') entity.strokes = [entity.strokes]
  if (Array.isArray(entity.strokes)) {
    const base = defaultEntity(type as NodeType)
    entity.strokes = entity.strokes.map((stroke) => {
      const expanded = fullPaint(stroke)
      if (!isRecord(expanded)) return expanded
      return {
        weight: entity.strokeWeight ?? base.strokeWeight ?? 1,
        align: entity.strokeAlign ?? base.strokeAlign ?? 'INSIDE',
        ...expanded
      }
    })
  }
  if (Array.isArray(entity.effects)) {
    entity.effects = entity.effects.map((effect) =>
      isRecord(effect)
        ? {
            color: '#00000040',
            offset: { x: 0, y: 0 },
            radius: 0,
            spread: 0,
            visible: true,
            ...effect
          }
        : effect
    )
  }
  for (const field of ['lineHeight', 'letterSpacing']) {
    if (typeof entity[field] === 'number') entity[field] = { value: entity[field], unit: 'PIXELS' }
  }
  // One radius written alone means every corner.
  if (typeof entity.radius === 'number') {
    entity.cornerRadius = entity.radius
    delete entity.radius
  }
}

const CHOICES: Record<string, readonly string[]> = {
  layoutMode: ['NONE', 'HORIZONTAL', 'VERTICAL', 'GRID'],
  textAlignHorizontal: ['LEFT', 'CENTER', 'RIGHT', 'JUSTIFIED'],
  textAlignVertical: ['TOP', 'CENTER', 'BOTTOM'],
  textAutoResize: ['NONE', 'WIDTH_AND_HEIGHT', 'HEIGHT'],
  primaryAxisAlign: ['MIN', 'CENTER', 'MAX', 'SPACE_BETWEEN'],
  primaryAxisSizing: ['FIXED', 'HUG'],
  counterAxisSizing: ['FIXED', 'HUG'],
  strokeAlign: ['INSIDE', 'CENTER', 'OUTSIDE']
}

const kindOf = (value: JSONValue | undefined) => {
  if (value === null || value === undefined) return 'nothing'
  return Array.isArray(value) ? 'a list' : `a ${typeof value === 'object' ? 'record' : typeof value}`
}

/** A layer's fields, checked against what its type holds. */
function readLayer(raw: Record<string, JSONValue>, where: string, problems: string[], notes: string[]) {
  const type = raw.type
  const base = defaultEntity(type as NodeType)
  const entity: Entity = {}
  for (const [field, value] of Object.entries(raw)) {
    if (field === 'id' || field === 'children' || value === undefined) continue
    entity[field] = value
  }
  expandShorthand(entity, String(type))
  for (const [field, value] of Object.entries(entity)) {
    if (field === 'type' || field === 'lock' || field === 'booleanOperation') continue
    if (!(field in base)) {
      notes.push(`${where}: ignored the unknown property "${field}".`)
      delete entity[field]
      continue
    }
    const expected = base[field]
    if (expected !== null && value !== null && kindOf(expected) !== kindOf(value)) {
      problems.push(`${where}: "${field}" must be ${kindOf(expected)}, not ${kindOf(value)}.`)
    }
    if (typeof value === 'number' && !Number.isFinite(value)) {
      problems.push(`${where}: "${field}" is not a finite number.`)
    }
    const choices = CHOICES[field]
    if (choices && !choices.includes(value as string)) {
      problems.push(`${where}: "${field}" must be one of ${choices.join(', ')}.`)
    }
  }
  for (const field of ['fills', 'strokes']) {
    const paints = entity[field]
    if (!Array.isArray(paints)) continue
    for (const paint of paints) {
      const validType = isRecord(paint) && typeof paint.type === 'string'
      const validColor =
        isRecord(paint) &&
        (paint.color === undefined ||
          (typeof paint.color === 'string' && HEX.test(paint.color)) ||
          isNumericColor(paint.color))
      if (!validType || !validColor) {
        problems.push(`${where}: a paint in "${field}" needs a type and colour such as "#0A2540".`)
      }
    }
  }
  return entity
}

/**
 * Reads a `.forma` file. Throws a `FormaFormatError` naming every problem when it cannot be shown
 * safely; small slips, such as a repeated or missing id, are corrected and noted. `reference`
 * carries on an earlier version's order keys.
 */
export function parseForma(text: string, reference?: FlatDocument): ParsedForma {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch (error) {
    throw new FormaFormatError('The file is not valid JSON', [errorMessage(error)])
  }
  const problems: string[] = []
  const notes: string[] = []
  if (!isRecord(data) || typeof data.forma !== 'number') {
    throw new FormaFormatError('This is not a Forma file', ['It must start with {"forma":1.'])
  }
  if (data.forma > FORMAT_VERSION) {
    throw new FormaFormatError('A newer version of Praxis Forma made this file', [
      `It uses format ${data.forma}; this version reads ${FORMAT_VERSION}.`
    ])
  }
  if (!Array.isArray(data.pages) || data.pages.length === 0) {
    throw new FormaFormatError('The file has no pages', ['"pages" must be a list with a page in it.'])
  }
  const root = ROOT
  const flat: FlatDocument = new Map()
  const rawDoc = isRecord(data.document) ? data.document : {}
  const docEntity: Entity = { kind: 'design', colorSpace: 'srgb', root }
  if (rawDoc.kind !== undefined) {
    if (typeof rawDoc.kind === 'string') docEntity.kind = rawDoc.kind
    else problems.push('"document.kind" must be a string.')
  }
  if (rawDoc.colorSpace !== undefined) {
    if (typeof rawDoc.colorSpace === 'string') docEntity.colorSpace = rawDoc.colorSpace
    else problems.push('"document.colorSpace" must be a string.')
  }
  if (rawDoc.pluginData !== undefined) {
    if (Array.isArray(rawDoc.pluginData)) docEntity.pluginData = rawDoc.pluginData
    else problems.push('"document.pluginData" must be a list.')
  }
  if (rawDoc.libraries !== undefined) {
    if (isRecord(rawDoc.libraries)) docEntity.libraries = rawDoc.libraries as Record<string, JSONValue>
    else problems.push('"document.libraries" must be a record.')
  }
  flat.set('doc', docEntity)
  for (const [name, prefix] of [
    ['collections', 'c:'],
    ['variables', 'v:']
  ] as const) {
    const table = data[name]
    if (table === undefined) continue
    if (!Array.isArray(table)) {
      problems.push(`"${name}" must be a list.`)
      continue
    }
    for (const item of table) {
      if (!isRecord(item) || typeof item.id !== 'string') {
        problems.push(`Every entry in "${name}" needs an "id".`)
        continue
      }
      if (name === 'variables' && !isRecord(item.valuesByMode)) {
        problems.push(`Variable "${item.id}" needs a "valuesByMode" record.`)
        continue
      }
      const { id, ...entity } = item as Entity
      flat.set(prefix + String(id), entity)
    }
  }

  const taken = new Set<string>()
  const newId = () => {
    let id = randomHex(8)
    while (taken.has(id)) id = randomHex(8)
    return id
  }
  const visit = (list: JSONValue[], parent: string) => {
    const ids: string[] = []
    for (const raw of list) {
      if (!isRecord(raw)) {
        problems.push('A layer must be a record in braces.')
        continue
      }
      const label = typeof raw.name === 'string' ? `"${raw.name}"` : 'a layer'
      const page = parent === root
      const type = raw.type ?? (page ? 'CANVAS' : undefined)
      if (typeof type !== 'string' || !Object.hasOwn(NODE_TYPES, type)) {
        problems.push(`${label}: "type" must be one of ${COMMON_TYPES}.`)
        continue
      }
      if (page !== (type === 'CANVAS')) {
        problems.push(
          page ? `${label}: only a CANVAS can be a page.` : `${label}: a page cannot be inside a layer.`
        )
        continue
      }
      let id = typeof raw.id === 'string' && raw.id !== '' && raw.id !== root ? raw.id : ''
      if (!id) {
        id = newId()
        notes.push(`${label} had no id and was given ${id}.`)
      } else if (taken.has(id)) {
        const copy = newId()
        notes.push(`${label} repeated the id ${id} and was given ${copy}.`)
        id = copy
      }
      taken.add(id)
      ids.push(id)
      if (taken.size > MAX_LAYERS) {
        throw new FormaFormatError('The file has too many layers', [`The limit is ${MAX_LAYERS}.`])
      }
      const entity = readLayer({ ...raw, type }, `${label} (${id})`, problems, notes)
      if (entity.name === undefined) {
        const words = typeof entity.text === 'string' ? entity.text.split('\n')[0].slice(0, 60) : ''
        entity.name = words || (defaultEntity(type as NodeType).name ?? type)
      }
      flat.set(`n:${id}`, entity)
      if (raw.children !== undefined) {
        if (Array.isArray(raw.children)) visit(raw.children, id)
        else problems.push(`${label}: "children" must be a list.`)
      }
    }
    const keys = reference
      ? siblingKeys(parent, ids, reference)
      : ids.map((_id, index) => fractionalPosition(index))
    for (const [index, id] of ids.entries()) {
      const entity = flat.get(`n:${id}`)
      if (entity) entity[PLACE] = [parent, keys[index]]
    }
  }
  visit(data.pages, root)
  if (Array.isArray(data.slots)) {
    for (const slot of data.slots) {
      if (isRecord(slot) && typeof slot.slot === 'string' && Array.isArray(slot.children)) {
        const owner = parseInstanceLayerId(slot.slot)?.owner
        if (owner && taken.has(owner)) visit(slot.children, slot.slot)
        else notes.push(`Left out the layers of slot ${slot.slot}, whose instance is gone.`)
      }
    }
  }
  const images = new Map<string, Uint8Array>()
  if (isRecord(data.images)) {
    for (const [hash, bytes] of Object.entries(data.images)) {
      if (typeof bytes !== 'string' || !isValid(bytes)) {
        problems.push(`Image "${hash}" is not valid base64.`)
        continue
      }
      images.set(hash, toUint8Array(bytes))
    }
  }
  if (problems.length > 0) {
    throw new FormaFormatError(
      `The file has ${problems.length === 1 ? 'a problem' : `${problems.length} problems`}`,
      problems.slice(0, 50)
    )
  }
  const id = typeof data.id === 'string' && data.id !== '' ? data.id : randomHex(12)
  return { id, flat, images, notes, version: data.forma }
}

