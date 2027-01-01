import { byUnit } from './diff'
import { holderKey } from './flat'
import { PLACE, WHOLE, type Change, type Entity, type FlatDocument } from './types'

/** What a lock can leave open, in the words a person or an agent writes. */
export const LOCK_KINDS = ['text', 'image', 'colour', 'style', 'position', 'size', 'structure'] as const
export type LockKind = (typeof LOCK_KINDS)[number]

const KIND_OF_UNIT: Record<string, LockKind> = {
  position: 'position',
  rotation: 'position',
  size: 'size',
  place: 'structure',
  text: 'text'
}
const IMAGE_PAINT = new Set(['IMAGE', 'VIDEO'])
const NOT_DESIGN = new Set(['guides', 'exportSettings', 'status', 'autoRename'])

function hasImage(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.some((paint: { type?: string } | null) => paint?.type && IMAGE_PAINT.has(paint.type))
  )
}

/** The kind of change one property group's change is. */
export function changeKind(unit: string, changes: readonly Change[]): LockKind {
  if (unit === WHOLE) return 'structure'
  if (unit === 'fill' && changes.some(({ from, to }) => hasImage(from) || hasImage(to))) return 'image'
  if (unit === 'fill' || unit === 'stroke') return 'colour'
  if (unit === 'effects') return 'colour'
  if (unit === 'valuesByMode') return 'colour'
  return KIND_OF_UNIT[unit] ?? 'style'
}

export interface LockRule {
  edit: 'none' | 'all' | LockKind[]
  reason?: string
}

/** A lock as written: `true`, a list, or an object; null when it is none of these. */
export function parseLock(value: unknown): LockRule | null {
  if (value === true) return { edit: 'none' }
  if (value === false || value === null || value === undefined) return null
  const kinds = (list: unknown[]) =>
    list.filter((item): item is LockKind => (LOCK_KINDS as readonly unknown[]).includes(item))
  if (Array.isArray(value)) return { edit: kinds(value) }
  if (typeof value !== 'object') return null
  const { edit, reason } = value as { edit?: unknown; reason?: unknown }
  const rule: LockRule = { edit: 'none' }
  if (edit === 'all' || edit === 'none') rule.edit = edit
  else if (Array.isArray(edit)) rule.edit = kinds(edit)
  if (typeof reason === 'string') rule.reason = reason
  return rule
}

/** The rule on a layer: its own, or that of the nearest layer above it that has one. */
export function lockOf(document: FlatDocument, key: string): LockRule | null {
  const seen = new Set<string>()
  for (let at = key; !seen.has(at); ) {
    seen.add(at)
    const entity: Entity | undefined = document.get(at)
    if (!entity) return null
    const rule = parseLock(entity.lock)
    if (rule) return rule.edit === 'all' ? null : rule
    const holder = holderKey(document, entity)
    if (!holder) return null
    at = holder
  }
  return null
}

export interface RejectedChange {
  changes: Change[]
  e: string
  kind: LockKind | 'lock'
  reason: string
}

export interface LockCheck {
  allowed: Change[]
  rejected: RejectedChange[]
}

/**
 * Splits an agent's changes into those the locks in `before` allow and those they do not.
 * `protect` refuses kinds of change everywhere, as `--protect colour` asks for one task.
 */
export function checkLocks(
  before: FlatDocument,
  changes: readonly Change[],
  protect: readonly LockKind[] = []
): LockCheck {
  const allowed: Change[] = []
  const rejected: RejectedChange[] = []
  for (const [key, group] of byUnit(changes)) {
    const [e, unit] = key.split('\n')
    if (NOT_DESIGN.has(unit)) {
      for (const change of group) allowed.push(change)
      continue
    }
    const existing = before.get(e)
    if (unit === 'lock') {
      rejected.push({ changes: group, e, kind: 'lock', reason: 'Only a person can change a lock.' })
      continue
    }
    const kind = changeKind(unit, group)
    if (existing && protect.includes(kind)) {
      rejected.push({ changes: group, e, kind, reason: `This task protects ${kind}.` })
      continue
    }
    // A new layer answers to the layer it goes into, and so does one moved into a locked frame.
    const [first] = group
    const parents: string[] = []
    if (unit === WHOLE && first.to !== undefined) {
      const holder = holderKey(before, first.to as Entity)
      if (holder) parents.push(holder)
    } else parents.push(e)
    if (unit === 'place' && Array.isArray(first.to)) {
      const holder = holderKey(before, { [PLACE]: first.to })
      if (holder) parents.push(holder)
    }
    const rule = parents
      .map((parent) => lockOf(before, parent))
      .find((lock) => lock && (lock.edit === 'none' || !lock.edit.includes(kind as never)))
    if (rule) {
      const why = rule.reason ? `: ${rule.reason}` : ''
      rejected.push({ changes: group, e, kind, reason: `Locked${why}.` })
    } else for (const change of group) allowed.push(change)
  }
  // A layer that could not be added takes what was inside it along.
  const refused = new Set(
    rejected.filter(({ changes: [first] }) => first.f === WHOLE && first.to !== undefined).map(({ e }) => e)
  )
  const orphans = (change: Change): boolean => {
    if (change.f !== WHOLE || change.to === undefined) return false
    return refused.has(holderKey(before, change.to as Entity) ?? '')
  }
  for (let more = refused.size > 0; more; ) {
    const next = allowed.filter(orphans)
    more = next.length > 0
    for (const change of next) {
      refused.add(change.e)
      allowed.splice(allowed.indexOf(change), 1)
      rejected.push({ changes: [change], e: change.e, kind: 'structure', reason: 'It belongs in a locked layer.' })
    }
  }
  // Removing a layer removes what is inside, so one locked layer inside keeps it.
  const locked = new Set(
    rejected.filter(({ changes: [first] }) => first.f === WHOLE && first.to === undefined).map(({ e }) => e)
  )
  for (const e of [...locked]) {
    for (let parent = holderKey(before, before.get(e)); parent; ) {
      const holder = parent
      const at = allowed.findIndex((change) => change.e === holder && change.f === WHOLE)
      if (at >= 0) {
        const [change] = allowed.splice(at, 1)
        rejected.push({ changes: [change], e: holder, kind: 'structure', reason: 'It holds a locked layer.' })
      }
      parent = holderKey(before, before.get(holder))
    }
  }
  return { allowed, rejected }
}
