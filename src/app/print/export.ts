import type { PrintResult } from '@open-pencil/core/io/formats/pdf/print'
import { exportPrintPDF, openPressProfile } from '@open-pencil/core/io/formats/pdf/print'
import type { SceneNode } from '@open-pencil/scene-graph'
import { DEADLINE_MS } from '@open-pencil/std/timing'
import lcmsURL from 'lcms-wasm/dist/lcms.wasm?url'

import { downloadBlob } from '@/app/document/io/browser'
import { saveExportedFile } from '@/app/document/export/files'
import { ownEditorStore, type EditorStore } from '@/app/editor/active-store'

export type PrintColour = 'coated' | 'uncoated' | 'custom' | 'rgb'

const PROFILES = {
  coated: { file: 'FOGRA39L_coated.icc', name: 'FOGRA39' },
  uncoated: { file: 'FOGRA47L_uncoated.icc', name: 'FOGRA47' }
}

/** What prints: the selected frames, or every frame on the page when none is selected. */
export function framesToPrint(store: EditorStore): SceneNode[] {
  const isSheet = (node: SceneNode | undefined): node is SceneNode =>
    node !== undefined && ['FRAME', 'COMPONENT', 'INSTANCE', 'SLIDE'].includes(node.type) && node.visible
  const selected = [...store.state.selectedIds].map((id) => store.graph.getNode(id)).filter(isSheet)
  return selected.length > 0
    ? selected
    : store.graph.getChildren(store.state.currentPageId).filter(isSheet)
}

const fetchBytes = async (url: string) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(DEADLINE_MS.slowRequest) })
  if (!response.ok) throw new Error(`Could not load ${url}`)
  return new Uint8Array(await response.arrayBuffer())
}

export interface PrintRequest {
  frames: readonly SceneNode[]
  bleed: number
  marks: boolean
  colour: PrintColour
  /** The printer's own profile, for `custom`. */
  custom: File | null
}

/** Makes the PDF and saves it. Null when the person cancels saving. */
export async function printToPDF(
  store: EditorStore,
  { frames, bleed, marks, colour, custom }: PrintRequest
): Promise<PrintResult | null> {
  // Capture the originating document store before any async fetch so tab switches never mix graphs.
  const target = ownEditorStore(store)
  const title = target.state.documentName
  const graph = target.graph
  const renderer = target.renderer
  const ids = frames.map(({ id }) => id)
  const open = async () => {
    if (colour === 'rgb') return null
    if (colour === 'custom' && !custom) throw new Error('Choose the profile your printer gave you.')
    const shipped = colour === 'custom' ? null : PROFILES[colour]
    const bytes = shipped
      ? await fetchBytes(`${import.meta.env.BASE_URL}print/${shipped.file}`)
      : new Uint8Array((await custom?.arrayBuffer()) ?? new ArrayBuffer(0))
    return openPressProfile(bytes, shipped?.name ?? custom?.name ?? '', await fetchBytes(lcmsURL))
  }
  const profile = await open()
  try {
    const result = await exportPrintPDF(graph, ids, {
      bleed,
      marks,
      profile,
      title,
      renderer
    })
    const name = `${title || 'Untitled'} print.pdf`
    const saved = await saveExportedFile(
      result.data, name, 'PDF', '.pdf', 'application/pdf', downloadBlob
    )
    return saved ? result : null
  } finally {
    profile?.close()
  }
}
