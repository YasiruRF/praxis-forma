import { cloneDeep, isEqual } from 'es-toolkit'

import { PLACE, WHOLE, type Change, type Entity, type FlatDocument, type JSONValue } from './types'

/** What changed from `before` to `after`, removals last so a change reads in the order it applies. */
export function diffDocuments(before: FlatDocument, after: FlatDocument): Change[] {
  const added: Change[] = []
  const edited: Change[] = []
  const removed: Change[] = []
  for (const [e, entity] of after) {
    const old = before.get(e)
    if (!old) {
      added.push({ e, f: WHOLE, to: cloneDeep(entity) })
      continue
    }
    if (old === entity) continue
    for (const f of new Set([...Object.keys(old), ...Object.keys(entity)])) {
      if (isEqual(old[f], entity[f])) continue
      const change: Change = { e, f }
      if (f in old) change.from = cloneDeep(old[f])
      if (f in entity) change.to = cloneDeep(entity[f])
      edited.push(change)
    }
  }
  for (const [e, entity] of before) {
    if (!after.has(e)) removed.push({ e, f: WHOLE, from: cloneDeep(entity) })
  }
  return [...added, ...edited, ...removed]
}

/** The changes that take `changes` back. */
export function invertChanges(changes: readonly Change[]): Change[] {
  return changes.toReversed().map(({ e, f, from, to }) => {
    const change: Change = { e, f }
    if (to !== undefined) change.from = to
    if (from !== undefined) change.to = from
    return change
  })
}

function setField(entity: Entity, field: string, value: JSONValue | undefined) {
  if (value === undefined) delete entity[field]
  else entity[field] = cloneDeep(value)
}

/** A copy of `document` with `changes` made; entities they do not touch are shared. */
export function applyChanges(document: FlatDocument, changes: readonly Change[]): FlatDocument {
  const result = new Map(document)
  const copied = new Set<string>()
  for (const { e, f, to } of changes) {
    if (f === WHOLE) {
      if (to === undefined) result.delete(e)
      else result.set(e, cloneDeep(to) as Entity)
      copied.add(e)
      continue
    }
    let entity = result.get(e)
    if (!entity) continue
    if (!copied.has(e)) {
      entity = { ...entity }
      result.set(e, entity)
      copied.add(e)
    }
    setField(entity, f, to)
  }
  return result
}

const UNITS: Record<string, readonly string[]> = {
  position: ['x', 'y'],
  size: ['width', 'height', 'textAutoResize', 'primaryAxisSizing', 'counterAxisSizing'],
  rotation: ['rotation', 'skew', 'flipX', 'flipY'],
  place: [PLACE],
  text: ['text', 'styleRuns', 'textParagraphs'],
  fill: ['fills', 'fillStyleId'],
  stroke: [
    'strokes',
    'strokeStyleId',
    'strokeWeight',
    'strokeAlign',
    'borderTopWeight',
    'borderRightWeight',
    'borderBottomWeight',
    'borderLeftWeight',
    'independentStrokeWeights'
  ],
  effects: ['effects', 'effectStyleId'],
  corners: [
    'cornerRadius',
    'topLeftRadius',
    'topRightRadius',
    'bottomRightRadius',
    'bottomLeftRadius',
    'independentCorners',
    'cornerSmoothing'
  ],
  typeface: ['fontFamily', 'fontWeight', 'italic', 'fontStyle', 'textStyleId'],
  path: ['vectorNetwork', 'fillGeometry', 'strokeGeometry'],
  gridTracks: ['gridTemplateColumns', 'gridTemplateRows']
}
const UNIT_OF = new Map(
  Object.entries(UNITS).flatMap(([unit, fields]) => fields.map((field) => [field, unit] as const))
)

/**
 * The property group a field belongs to: the smallest thing two edits can disagree about. Half of
 * a position from one person and half from another is a place nobody chose.
 */
export function unitOf(field: string): string {
  return UNIT_OF.get(field) ?? field
}

/** Changes by entity and property group. */
export function byUnit(changes: readonly Change[]): Map<string, Change[]> {
  const units = new Map<string, Change[]>()
  for (const change of changes) {
    const key = `${change.e}\n${change.f === WHOLE ? WHOLE : unitOf(change.f)}`
    units.set(key, [...(units.get(key) ?? []), change])
  }
  return units
}
