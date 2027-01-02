import {
  buildGraph,
  diffDocuments,
  flattenGraph,
  parseForma,
  PLACE,
  serializeForma,
  type FlatDocument,
  type ParsedForma
} from '@praxis/forma'

import type { SceneGraph } from '@open-pencil/scene-graph'
import { layerImageHashes } from '@open-pencil/scene-graph/transfer'

import type { IOFormatAdapter, ReadDocumentInput } from '#core/io/types'
import { layoutAuthoredNodes } from '#core/layout'
import { prepareGraphFonts } from '#core/text/prepare'

import { formaDocuments } from './documents'

export const FORMA_EXTENSION = 'forma'
/** The folder beside a document where its pictures are, when they are files of their own. */
const PICTURE_FOLDER = 'assets'

/** Pictures the document's layers use, by hash. */
export function usedImages(graph: SceneGraph): Map<string, Uint8Array> {
  const images = new Map<string, Uint8Array>()
  for (const node of graph.nodes.values()) {
    for (const hash of layerImageHashes(node)) {
      const bytes = graph.images.get(hash)
      if (bytes) images.set(hash, bytes)
    }
  }
  return images
}

/** The document as a `.forma` file's text, with its pictures inside unless `embed` is false. */
export function writeFormaText(graph: SceneGraph, { embed = true } = {}): string {
  const known = formaDocuments.get(graph)
  const flat = flattenGraph(graph, known?.flat)
  const id = known?.id ?? formaDocuments.adopt(graph, flat)
  formaDocuments.set(graph, { id, flat })
  return serializeForma({ id, flat, images: embed ? usedImages(graph) : new Map() })
}

/** Pictures the document names but does not hold, read from its `assets` folder. */
async function readPictures(
  graph: SceneGraph,
  readAsset: ReadDocumentInput['readAsset']
): Promise<void> {
  if (!readAsset) return
  const missing = new Set<string>()
  for (const node of graph.nodes.values()) {
    for (const hash of layerImageHashes(node)) if (!graph.images.has(hash)) missing.add(hash)
  }
  await Promise.all(
    [...missing].map(async (hash) => {
      const names = hash.includes('.') ? [hash] : ['png', 'jpg', 'webp', 'gif'].map((e) => `${hash}.${e}`)
      for (const name of names) {
        const bytes = await readAsset(`${PICTURE_FOLDER}/${name}`).catch(() => null)
        if (!bytes) continue
        graph.images.set(hash, bytes)
        return
      }
    })
  )
}

export interface ReadFormaOptions {
  /**
   * The document as this computer last laid it out. A file that still says the same is shown with
   * the sizes it holds; any other is laid out again.
   */
  laidOut?: (id: string) => Promise<FlatDocument | null>
  /** Already-parsed document, so callers inspecting metadata first do not parse the file twice. */
  parsed?: ParsedForma
}

/** Reads a `.forma` file into a graph laid out and ready to show. */
export async function readFormaDocument(
  input: ReadDocumentInput,
  { laidOut, parsed: given }: ReadFormaOptions = {}
) {
  const parsed = given ?? parseForma(new TextDecoder().decode(input.data))
  const graph = buildGraph(parsed.flat, parsed.images)
  await readPictures(graph, input.readAsset)
  const pages = graph.getPages(true).map((page) => page.id)
  await prepareGraphFonts(graph, pages)
  // A person or an agent may have changed text or a stack without working out the sizes it leads to.
  const last = await laidOut?.(parsed.id)
  if (!last || diffDocuments(last, parsed.flat).some(({ f }) => f !== PLACE)) {
    layoutAuthoredNodes(graph, pages)
  }
  formaDocuments.set(graph, { id: parsed.id, flat: parsed.flat })
  return { graph, notes: parsed.notes }
}

export const formaFormat: IOFormatAdapter<'forma'> = {
  id: 'forma',
  label: 'Praxis Forma Document',
  role: 'native-document',
  category: 'document',
  extensions: [FORMA_EXTENSION],
  mimeTypes: ['application/x-forma+json'],
  support: {
    readDocument: true,
    writeDocument: true,
    exportDocument: true
  },
  exportOptions: { scale: false, quality: false },
  laysOutOnRead: true,
  matchesFile: (fileName) => fileName.toLowerCase().endsWith(`.${FORMA_EXTENSION}`),
  async readDocument(input) {
    const { graph } = await readFormaDocument(input)
    return { graph, sourceFormat: 'forma' }
  },
  writeDocument: async (graph) => written(graph),
  exportContent: async ({ graph }) => written(graph)
}

function written(graph: SceneGraph) {
  return {
    format: 'forma',
    mimeType: 'application/x-forma+json',
    extension: FORMA_EXTENSION,
    data: writeFormaText(graph),
    encoding: 'utf8' as const
  }
}
