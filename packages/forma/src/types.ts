export type JSONValue = null | boolean | number | string | JSONValue[] | { [key: string]: JSONValue }

/** One layer, variable, collection, or the document itself: only the fields that differ from their defaults. */
export type Entity = Record<string, JSONValue>

/**
 * A document as a flat table, which every comparison works on. Keys are `n:<layer id>`,
 * `v:<variable id>`, `c:<collection id>`, and `doc`. A layer's place in the tree is its
 * `$place` field, `[parent id, order key]`, so moving a layer is one change like any other.
 */
export type FlatDocument = Map<string, Entity>

/** The field that stands for a whole entity, in a change that adds or removes one. */
export const WHOLE = '*'
/** The field that holds a layer's parent and its order among siblings. */
export const PLACE = '$place'

/** One property's change. `from` or `to` is absent where the property held its default. */
export interface Change {
  /** The entity's key. */
  e: string
  /** The field, or `*` when the entity was added or removed. */
  f: string
  from?: JSONValue
  to?: JSONValue
}

export type ActorKind = 'person' | 'agent' | 'outside' | 'system'

export interface Actor {
  kind: ActorKind
  /** A person's or an agent's name, such as `Claude Code`. */
  name?: string
}

/** One complete change to a document: everything in it happened together. */
export interface Transaction {
  id: string
  at: string
  actor: Actor
  label: string
  /** Transactions with the same task belong to one request to an agent. */
  task?: string
  /** The transaction this one takes back. */
  reverts?: string
  /** `reverts` was taken back whole and at once, as Undo does, so both may be passed over. */
  exact?: boolean
  /** A named checkpoint, with no changes of its own. */
  checkpoint?: string
  changes: Change[]
}
