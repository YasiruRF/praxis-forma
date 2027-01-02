import { carryOrder } from './flat'
import { parseForma, serializeForma } from './format'
import { mergeDocuments, type Conflict } from './merge'
import type { FlatDocument } from './types'

export interface TextMerge {
  text: string
  /** The merged document, and this side's as it was. */
  merged: FlatDocument
  ours: FlatDocument
  /** Where both sides changed the same thing, and this side was kept. */
  conflicts: Conflict[]
  /** Whether both files hold the same document, rather than two that share a name. */
  sameDocument: boolean
}

/**
 * Merges two versions of a `.forma` file. `base` is the text both came from, empty when both
 * sides added the file.
 */
export function mergeFormaTexts(base: string, ours: string, theirs: string): TextMerge {
  const mine = parseForma(ours)
  const other = parseForma(theirs)
  const from: FlatDocument = base.trim() ? carryOrder(parseForma(base).flat, mine.flat) : new Map()
  const kept = carryOrder(mine.flat, from)
  const { merged, conflicts } = mergeDocuments(from, kept, carryOrder(other.flat, from))
  const images = new Map([...other.images, ...mine.images])
  return {
    text: serializeForma({ id: mine.id, flat: merged, images }),
    merged,
    ours: kept,
    conflicts,
    sameDocument: mine.id === other.id
  }
}
