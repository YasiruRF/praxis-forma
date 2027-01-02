import { compact } from 'es-toolkit'

import { byUnit } from './diff'
import { PLACE, WHOLE, type Change, type Entity, type FlatDocument, type JSONValue } from './types'

const UNIT_WORDS: Record<string, string> = {
  position: 'position',
  size: 'size',
  rotation: 'rotation',
  place: 'order',
  text: 'text',
  fill: 'fill',
  stroke: 'stroke',
  effects: 'effects',
  corners: 'corners',
  typeface: 'font',
  path: 'shape',
  valuesByMode: 'value',
  lock: 'lock'
}

export function unitWords(unit: string): string {
  return UNIT_WORDS[unit] ?? unit.replaceAll(/([A-Z])/g, ' $1').toLowerCase()
}

function shown(value: JSONValue | undefined): string {
  if (value === undefined || value === null) return 'default'
  if (typeof value === 'string') return value.length > 40 ? `“${value.slice(0, 39)}…”` : `“${value}”`
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) {
    const [first] = value
    if (first && typeof first === 'object' && !Array.isArray(first)) {
      if (typeof first.color === 'string' && first.type === 'SOLID') return first.color
      if (typeof first.type === 'string') return first.type.toLowerCase().replaceAll('_', ' ')
    }
    return value.length === 0 ? 'none' : `${value.length} items`
  }
  if (typeof value.value === 'number') return `${value.value}${value.unit === 'PERCENT' ? '%' : ''}`
  return 'changed'
}

export function entityName(e: string, ...documents: (FlatDocument | undefined)[]): string {
  if (e === 'doc') return 'Document'
  for (const document of documents) {
    const name = document?.get(e)?.name
    if (typeof name === 'string' && name !== '') return name
  }
  return e.slice(2)
}

export interface DescribedChange {
  e: string
  name: string
  /** `added`, `removed`, or the property group that changed. */
  what: string
  from?: string
  to?: string
}

function pair(changes: readonly Change[], x: string, y: string, side: 'from' | 'to', entity?: Entity) {
  const value = (field: string) => {
    const change = changes.find((item) => item.f === field)
    const found = change ? change[side] : entity?.[field]
    return typeof found === 'number' ? Math.round(found * 10) / 10 : 0
  }
  return `${value(x)}, ${value(y)}`
}

/** Changes in words, one for each property group of each layer. */
export function describeChanges(
  changes: readonly Change[],
  before?: FlatDocument,
  after?: FlatDocument
): DescribedChange[] {
  const described: DescribedChange[] = []
  for (const [key, group] of byUnit(changes)) {
    const [e, unit] = key.split('\n')
    const [first] = group
    const whole = (first.to ?? first.from) as Entity | undefined
    const name =
      first.f === WHOLE && typeof whole?.name === 'string' ? whole.name : entityName(e, after, before)
    if (first.f === WHOLE) {
      described.push({ e, name, what: first.to === undefined ? 'removed' : 'added' })
    } else if (first.f === PLACE) {
      const moved = Array.isArray(first.from) && Array.isArray(first.to) && first.from[0] !== first.to[0]
      described.push({ e, name, what: moved ? 'moved to another layer' : 'order' })
    } else if (unit === 'position' || (unit === 'size' && group.some(({ f }) => f === 'width' || f === 'height'))) {
      const [x, y] = unit === 'position' ? ['x', 'y'] : ['width', 'height']
      const entity = after?.get(e) ?? before?.get(e)
      described.push({
        e,
        name,
        what: unitWords(unit),
        from: pair(group, x, y, 'from', entity),
        to: pair(group, x, y, 'to', entity)
      })
    } else {
      described.push({ e, name, what: unitWords(unit), from: shown(first.from), to: shown(first.to) })
    }
  }
  return described
}

/** A short line for a list, such as `3 layers changed, 1 added`. */
export function summarizeChanges(changes: readonly Change[]): string {
  const added = new Set<string>()
  const removed = new Set<string>()
  const changed = new Set<string>()
  for (const { e, f, to } of changes) {
    if (f !== WHOLE) changed.add(e)
    else (to === undefined ? removed : added).add(e)
  }
  const parts = compact([
    changed.size > 0 ? `${changed.size} changed` : null,
    added.size > 0 ? `${added.size} added` : null,
    removed.size > 0 ? `${removed.size} removed` : null
  ])
  return parts.length > 0 ? parts.join(', ') : 'Nothing changed'
}
