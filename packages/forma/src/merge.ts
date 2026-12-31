import { isEqual } from 'es-toolkit'

import { applyChanges, byUnit, diffDocuments, unitOf } from './diff'
import { PLACE, WHOLE, type Change, type Entity, type FlatDocument } from './types'

export type ConflictKind =
  /** Both sides changed one property group, differently. */
  | 'both-changed'
  /** They removed a layer that this side changed, or changed something inside; it is kept. */
  | 'removed-theirs'
  /** This side removed a layer that they changed; it stays removed. */
  | 'removed-ours'
  /** Their move would put a layer inside itself, given the moves made here. */
  | 'move-loop'

export interface Conflict {
  id: string
  kind: ConflictKind
  /** The entity's key. */
  e: string
  unit: string
  /** What the merge kept, as changes from the version both sides started at. */
  ours: Change[]
  /** What it left out, ready to apply on top if someone picks it. */
  theirs: Change[]
}

export interface MergeResult {
  merged: FlatDocument
  /** What to change in `ours` to reach `merged`. */
  changes: Change[]
  conflicts: Conflict[]
}

const layerId = (key: string) => key.slice(2)

function placeParent(entity: Entity | undefined): string | null {
  const place = entity?.[PLACE]
  return Array.isArray(place) ? String(place[0]) : null
}

/** Every layer inside `key`, itself first. */
function subtree(document: FlatDocument, key: string): string[] {
  const children = new Map<string, string[]>()
  for (const [e, entity] of document) {
    const parent = placeParent(entity)
    if (parent === null) continue
    children.set(parent, [...(children.get(parent) ?? []), e])
  }
  const found = [key]
  for (let index = 0; index < found.length; index++) {
    found.push(...(children.get(layerId(found[index])) ?? []))
  }
  return found
}

function insideItself(document: FlatDocument, key: string): boolean {
  const start = layerId(key)
  const seen = new Set<string>()
  let parent = placeParent(document.get(key))
  while (parent !== null) {
    if (parent === start) return true
    if (seen.has(parent)) return false
    seen.add(parent)
    parent = placeParent(document.get(`n:${parent}`))
  }
  return false
}

/** Whether a layer's parent, or the page above it, is gone. */
function isOrphan(document: FlatDocument, key: string, root: string | null): boolean {
  const parent = placeParent(document.get(key))
  return parent !== null && parent !== root && !document.has(`n:${parent}`)
}

/**
 * Renames layers `theirs` added under ids this side also used for something else, as two copies
 * of one file can; both layers are kept.
 */
function separateSharedIds(
  base: FlatDocument,
  ours: FlatDocument,
  theirs: FlatDocument
): FlatDocument {
  const renames = new Map<string, string>()
  for (const [e, entity] of theirs) {
    const mine = ours.get(e)
    if (!e.startsWith('n:') || base.has(e) || !mine || isEqual(mine, entity)) continue
    // The same layer added on both sides and then edited is still one layer.
    if (mine.type === entity.type && mine.name === entity.name) continue
    let copy = 2
    while (ours.has(`${e}~${copy}`) || theirs.has(`${e}~${copy}`)) copy++
    renames.set(layerId(e), `${layerId(e)}~${copy}`)
  }
  if (renames.size === 0) return theirs
  const renamed: FlatDocument = new Map()
  for (const [e, entity] of theirs) {
    const id = e.startsWith('n:') ? renames.get(layerId(e)) : undefined
    const place = entity[PLACE]
    const parent = Array.isArray(place) ? renames.get(String(place[0])) : undefined
    renamed.set(
      id ? `n:${id}` : e,
      parent && Array.isArray(place) ? { ...entity, [PLACE]: [parent, place[1]] } : entity
    )
  }
  return renamed
}

/**
 * Brings `theirs`, made from `base`, into `ours`, made from `base` too. Everything that only one
 * side changed is kept. Where both changed the same property group, `ours` stays and the other
 * value is returned as a conflict, so nothing is lost and nothing stops.
 */
export function mergeDocuments(
  base: FlatDocument,
  ours: FlatDocument,
  given: FlatDocument
): MergeResult {
  const theirs = separateSharedIds(base, ours, given)
  const theirChanges = diffDocuments(base, theirs)
  const mine = byUnit(diffDocuments(base, ours))
  const conflicts: Conflict[] = []
  const accepted: Change[] = []
  const conflict = (kind: ConflictKind, e: string, unit: string, kept: Change[], lost: Change[]) => {
    conflicts.push({ id: `${kind}:${e}:${unit}`, kind, e, unit, ours: kept, theirs: lost })
  }

  const touchedHere = new Set<string>()
  for (const [key, changes] of mine) {
    const [e] = key.split('\n')
    const removed = changes.some((change) => change.f === WHOLE && change.to === undefined)
    if (!removed) touchedHere.add(e)
  }

  /** Layers they removed that must stay because something in them changed here. */
  const keptLayers = new Set<string>()
  for (const change of theirChanges) {
    if (change.f !== WHOLE || change.to !== undefined || !ours.has(change.e)) continue
    const inside = subtree(ours, change.e)
    if (!inside.some((key) => touchedHere.has(key))) continue
    keptLayers.add(change.e)
  }
  // Keeping a layer keeps what holds it too.
  for (const key of [...keptLayers]) {
    for (let parent = placeParent(ours.get(key)); parent; ) {
      const above = `n:${parent}`
      if (!theirs.has(above) && ours.has(above)) keptLayers.add(above)
      parent = placeParent(ours.get(above))
    }
  }

  for (const [key, changes] of byUnit(theirChanges)) {
    const [e, unit] = key.split('\n')
    const [first] = changes
    if (unit === WHOLE) {
      if (first.to === undefined) {
        if (!ours.has(e)) continue
        if (keptLayers.has(e)) {
          const top = !keptLayers.has(`n:${placeParent(ours.get(e)) ?? ''}`)
          if (top) conflict('removed-theirs', e, WHOLE, [], changes)
        } else accepted.push(...changes)
        continue
      }
      const here = ours.get(e)
      if (!here) accepted.push(...changes)
      else {
        // Both sides added this layer: take their fields only where this side has none.
        for (const difference of diffDocuments(new Map([[e, here]]), new Map([[e, first.to as Entity]]))) {
          conflict('both-changed', e, unitOf(difference.f), [], [difference])
        }
      }
      continue
    }
    if (!ours.has(e)) {
      conflict('removed-ours', e, unit, [], changes)
      continue
    }
    const kept = mine.get(key)
    if (!kept) {
      accepted.push(...changes)
      continue
    }
    const same = (a: Change[], b: Change[]) =>
      a.length === b.length &&
      a.every((change) => b.some((other) => other.f === change.f && isEqual(other.to, change.to)))
    if (!same(kept, changes)) conflict('both-changed', e, unit, kept, changes)
  }

  let merged = applyChanges(ours, accepted)
  const root = String(merged.get('doc')?.root ?? '')
  // Two moves that are fine apart can nest a layer inside itself; theirs gives way.
  for (const change of accepted) {
    if (change.f !== PLACE || !insideItself(merged, change.e)) continue
    merged = applyChanges(merged, [{ e: change.e, f: PLACE, to: ours.get(change.e)?.[PLACE] }])
    conflict('move-loop', change.e, 'place', [], [change])
  }
  // A layer whose parent this side removed has nowhere to go, unless its parent comes back.
  for (let orphans = true; orphans; ) {
    orphans = false
    for (const key of [...merged.keys()]) {
      if (!key.startsWith('n:') || !isOrphan(merged, key, root)) continue
      const back = ours.get(key)?.[PLACE]
      const place = merged.get(key)?.[PLACE]
      if (back !== undefined && !isEqual(back, place)) {
        merged = applyChanges(merged, [{ e: key, f: PLACE, to: back }])
        if (!isOrphan(merged, key, root)) {
          conflict('removed-ours', key, 'place', [], [{ e: key, f: PLACE, to: place }])
          continue
        }
      }
      const lost = merged.get(key)
      merged.delete(key)
      orphans = true
      if (lost && !ours.has(key)) conflict('removed-ours', key, WHOLE, [], [{ e: key, f: WHOLE, to: lost }])
    }
  }
  return { merged, changes: diffDocuments(ours, merged), conflicts }
}

/**
 * Which of `candidates`, newest first, an outside version was made from: the one it differs from
 * least. An agent that rewrites a whole file from an old reading of it would otherwise seem to
 * undo everything done since.
 */
export function findStartingPoint(
  version: FlatDocument,
  candidates: readonly FlatDocument[]
): FlatDocument | undefined {
  let best: FlatDocument | undefined
  let fewest = Number.POSITIVE_INFINITY
  for (const candidate of candidates) {
    const count = diffDocuments(candidate, version).length
    if (count < fewest) {
      best = candidate
      fewest = count
    }
    if (count === 0) break
  }
  return best
}
