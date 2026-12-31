import type { FlatDocument } from '@praxis/forma'

import type { SceneGraph } from '@open-pencil/scene-graph'
import { randomHex } from '@open-pencil/std/random'

interface KnownDocument {
  /** The document's own id, which names its history wherever its file goes. */
  id: string
  /** The table it was last read or written as, whose order keys carry on. */
  flat: FlatDocument
}

const known = new WeakMap<SceneGraph, KnownDocument>()

/** What is remembered of each open graph that came from, or was saved as, a `.forma` file. */
export const formaDocuments = {
  get: (graph: SceneGraph) => known.get(graph),
  set: (graph: SceneGraph, document: KnownDocument) => void known.set(graph, document),
  adopt(graph: SceneGraph, flat: FlatDocument): string {
    const id = randomHex(12)
    known.set(graph, { id, flat })
    return id
  }
}
