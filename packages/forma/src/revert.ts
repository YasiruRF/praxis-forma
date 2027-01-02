import { isEqual } from 'es-toolkit'

import { applyChanges, unitOf } from './diff'
import { holderKey } from './flat'
import {
  PLACE,
  WHOLE,
  type Change,
  type Entity,
  type FlatDocument,
  type Transaction
} from './types'

function wouldCycle(document: FlatDocument, key: string, nextPlace: unknown): boolean {
  if (!Array.isArray(nextPlace)) return false
  let parent = holderKey(document, { [PLACE]: nextPlace })
  const seen = new Set<string>()
  while (parent !== null) {
    if (parent === key) return true
    if (seen.has(parent)) return false
    seen.add(parent)
    parent = holderKey(document, document.get(parent))
  }
  return false
}

export interface KeptChange {
  e: string
  unit: string
  /** The transaction that changed it afterwards. */
  by: string
}

export interface RevertPlan {
  /** What to change now. */
  changes: Change[]
  /** What stays because it was changed again later. */
  kept: KeptChange[]
}

const unitKey = (e: string, f: string) => `${e}\n${f === WHOLE ? WHOLE : unitOf(f)}`

/** The history without steps that were undone, and their undos: together they changed nothing. */
export function withoutUndone(history: readonly Transaction[]): Transaction[] {
  const dropped = new Set<string>()
  for (const { id, reverts, exact } of history.toReversed()) {
    if (!reverts || !exact || dropped.has(id)) continue
    dropped.add(id)
    dropped.add(reverts)
  }
  return history.filter(({ id }) => !dropped.has(id))
}

/**
 * Takes back what the transactions in `targets` did, wherever they were the last to change it.
 * `history` is every transaction, oldest first, and `current` the document now.
 */
export function planRevert(
  history: readonly Transaction[],
  targets: ReadonlySet<string>,
  current: FlatDocument
): RevertPlan {
  /** Per property group: who changed it last, and what it held before the targets did. */
  const units = new Map<string, { last: string; before?: Map<string, Change> }>()
  /** Layers the targets added or removed, and who touched them or put something inside after. */
  const added = new Set<string>()
  const addedAt = new Map<string, number>()
  const removed = new Map<string, Change>()
  const touchedLater = new Map<string, string>()

  const effective = withoutUndone(history)
  for (const [stepIndex, { id, changes, actor }] of effective.entries()) {
    const target = targets.has(id)
    for (const change of changes) {
      const key = unitKey(change.e, change.f)
      const unit = units.get(key) ?? { last: id }
      if (!target && actor.kind === 'system') {
        // Sizes the layout worked out are nobody's choice; whoever chose before still did.
        units.set(key, unit)
        continue
      }
      if (target) {
        // A later person's value ends what an earlier target did there.
        if (!unit.before || !targets.has(unit.last)) unit.before = new Map()
        if (!unit.before.has(change.f)) unit.before.set(change.f, change)
        if (change.f === WHOLE) {
          if (change.from === undefined) {
            if (removed.has(change.e)) {
              // Deleted and re-added within the same target set: keep it as before via diff.
              removed.delete(change.e)
            } else {
              added.add(change.e)
              addedAt.set(change.e, stepIndex)
              touchedLater.delete(change.e)
            }
          } else if (added.has(change.e)) {
            // Created and deleted within the same target set: net no-op.
            added.delete(change.e)
            addedAt.delete(change.e)
            touchedLater.delete(change.e)
          } else {
            removed.set(change.e, change)
          }
        }
      } else {
        const addedStep = addedAt.get(change.e)
        if (addedStep === undefined || stepIndex > addedStep) {
          touchedLater.set(change.e, id)
        }
        const place =
          change.f === PLACE ? change.to : (change.to as Entity | null | undefined)?.[PLACE]
        if (place) {
          const holder = holderKey(current, { [PLACE]: place })
          if (holder) {
            const holderAdded = addedAt.get(holder)
            if (holderAdded === undefined || stepIndex > holderAdded) {
              touchedLater.set(holder, id)
            }
          }
        }
        if (change.f === WHOLE && change.from !== undefined) {
          added.delete(change.e)
          addedAt.delete(change.e)
        }
      }
      unit.last = id
      units.set(key, unit)
    }
  }

  const changes: Change[] = []
  const kept: KeptChange[] = []

  // Layers removed by a target come back, parents first.
  const restoring = [...removed.values()].filter((change) => !current.has(change.e))
  const holderOf = (place: Change['to']) =>
    holderKey(current, place ? { [PLACE]: place } : undefined)
  const available = new Set(current.keys())
  for (let left = restoring; left.length > 0;) {
    const ready = left.filter(({ from }) => {
      const holder = holderOf((from as Entity)[PLACE])
      return holder === null || available.has(holder)
    })
    // A parent that is gone for good: the layer goes to the first page instead of being lost.
    const batch = ready.length > 0 ? ready : left
    for (const { e, from } of batch) {
      let entity = from as Record<string, Change['to']>
      if (ready.length === 0) {
        const page = [...current].find(
          ([key, value]) => key.startsWith('n:') && value.type === 'CANVAS'
        )
        if (page) entity = { ...entity, [PLACE]: [page[0].slice(2), '~'] } as typeof entity
      }
      available.add(e)
      changes.push({ e, f: WHOLE, to: entity as Change['to'] })
    }
    left = left.filter((change) => !batch.includes(change))
  }

  let working = applyChanges(current, changes)
  for (const [key, unit] of units) {
    if (!unit.before) continue
    const [e, name] = key.split('\n')
    if (name === WHOLE || added.has(e)) continue
    if (!targets.has(unit.last)) {
      if (current.has(e)) kept.push({ e, unit: name, by: unit.last })
      continue
    }
    const entity = current.get(e)
    if (!entity) continue
    for (const { f, from } of unit.before.values()) {
      if (isEqual(entity[f], from)) continue
      // A place whose old parent is gone or would form a cycle cannot be put back.
      if (f === PLACE && Array.isArray(from)) {
        const holder = holderOf(from)
        if (holder !== null && !available.has(holder)) continue
        if (wouldCycle(working, e, from)) {
          kept.push({ e, unit: 'place', by: unit.last })
          continue
        }
      }
      const change: Change = { e, f }
      if (entity[f] !== undefined) change.from = entity[f]
      if (from !== undefined) change.to = from
      changes.push(change)
      working = applyChanges(working, [change])
    }
  }

  // Layers a target added go, unless someone has used them since.
  for (const e of added) {
    const entity = current.get(e)
    if (!entity) continue
    const later = touchedLater.get(e)
    if (later) kept.push({ e, unit: WHOLE, by: later })
    else changes.push({ e, f: WHOLE, from: entity })
  }
  // A layer that stays keeps what holds it.
  const staying = new Set(kept.filter((item) => item.unit === WHOLE).map((item) => item.e))
  const removing = new Set(
    changes.filter((c) => c.f === WHOLE && c.to === undefined).map((c) => c.e)
  )
  for (const e of [...staying]) {
    for (let holder = holderKey(current, current.get(e)); holder;) {
      if (removing.delete(holder))
        kept.push({ e: holder, unit: WHOLE, by: touchedLater.get(e) ?? '' })
      holder = holderKey(current, current.get(holder))
    }
  }
  return {
    changes: changes.filter((c) => c.f !== WHOLE || c.to !== undefined || removing.has(c.e)),
    kept
  }
}

/**
 * A document that holds `known`, with every one of `wanted` made in its place in time instead.
 * Two computers' edits interleave, and each says what it replaced on its own computer only, so a
 * version is found by starting over and making the edits again: the last one to write a property
 * wins, whoever made it.
 */
export function replay(
  document: FlatDocument,
  known: readonly Transaction[],
  wanted: readonly Transaction[]
): FlatDocument {
  const back = known
    .toReversed()
    .flatMap(({ changes }) =>
      changes.toReversed().map(({ e, f, from }): Change => ({ e, f, to: from }))
    )
  const start = applyChanges(document, back)
  const result = new Map(
    applyChanges(
      start,
      wanted.flatMap(({ changes }) => changes)
    )
  )
  // An edit to a layer removed by then, on another computer, has nothing to change.
  for (const [key, entity] of result) {
    if (key.startsWith('n:') && entity.type === undefined) result.delete(key)
  }
  return result
}

/** The document as it was right after the transaction at `index`. */
export function documentAt(
  history: readonly Transaction[],
  index: number,
  current: FlatDocument
): FlatDocument {
  return replay(current, history, history.slice(0, index + 1))
}
