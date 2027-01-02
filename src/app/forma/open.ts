import { readFormaDocument } from '@open-pencil/core/io/formats/forma'
import type { SceneGraph } from '@open-pencil/scene-graph'

import { parseForma } from '@praxis/forma'

import { documentAssetReader } from '@/app/document/io/assets'
import { noteOpenedForma } from '@/app/forma/session'
import { historyPlace, type KeptHistory } from '@/app/forma/store'

/** Reads a `.forma` file with the history kept for it, ready for an editor to show and record. */
export async function readFormaForOpening(
  data: Uint8Array,
  path: string | null
): Promise<SceneGraph> {
  const parsed = parseForma(new TextDecoder().decode(data))
  const place = historyPlace(path, parsed.id)
  // A history that cannot be read never keeps the design from opening.
  const kept = await place.load().catch((error: unknown): KeptHistory => {
    console.warn('[Forma] Could not read the history:', error)
    return { transactions: [], saved: null }
  })
  const { graph } = await readFormaDocument(
    { data, readAsset: documentAssetReader(path ?? undefined) },
    { laidOut: async () => kept.saved?.flat ?? null, parsed }
  )
  noteOpenedForma(graph, { place, kept, file: parsed.flat })
  return graph
}
