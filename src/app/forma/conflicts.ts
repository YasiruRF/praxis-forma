import { WHOLE, type Change, type Conflict, type FlatDocument } from '@praxis/forma'

/** A difference the person decides: the merge kept theirs, and this is what it left out. */
export interface OpenConflict {
  id: string
  kind: Conflict['kind'] | 'locked'
  /** The layer. */
  e: string
  unit: string
  /** What the outside edit wanted. */
  theirs: Change[]
  /** What the document says now, for the same properties. */
  ours: Change[]
}

/** The same properties as `changes`, as `now` has them. */
export function pickCurrent(changes: readonly Change[], now: FlatDocument): Change[] {
  return changes.map(({ e, f }) => ({ e, f, to: f === WHOLE ? now.get(e) : now.get(e)?.[f] }))
}

/** A merge's conflicts, ready to be decided in the document as `now` has it. */
export function listConflicts(conflicts: readonly Conflict[], now: FlatDocument): OpenConflict[] {
  return conflicts.map(({ id, kind, e, unit, theirs }) => ({
    id,
    kind,
    e,
    unit,
    theirs,
    ours: pickCurrent(theirs, now)
  }))
}
