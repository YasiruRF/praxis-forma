import { FormaFormatError, mergeFormaTexts, type FlatDocument } from '@praxis/forma'

import { listConflicts, type OpenConflict } from '@/app/forma/conflicts'
import type { Clash } from '@/app/forma/sync/native'

export interface MergedDesign {
  path: string
  text: string
  cache: string | null
  merged: FlatDocument
  conflicts: OpenConflict[]
}

/**
 * Merges a design two people changed. Null when only a person can choose: the files are two
 * documents that share a name, or one of them does not read.
 */
export function mergeDesign({ path, base, ours, theirs, cache }: Clash): MergedDesign | null {
  try {
    const merge = mergeFormaTexts(base, ours, theirs)
    if (!merge.sameDocument) return null
    return {
      path,
      text: merge.text,
      cache,
      merged: merge.merged,
      conflicts: listConflicts(merge.conflicts, merge.merged)
    }
  } catch (error) {
    if (error instanceof FormaFormatError) return null
    throw error
  }
}
