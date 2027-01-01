import type { SceneGraph } from '@open-pencil/scene-graph'

import type { SkiaRenderer } from '#core/canvas'
import { drawingExport } from '#core/canvas/images/exporting'
import { drawAtDetail } from '#core/canvas/images/sampling'
import { withExportPatternTiles } from '#core/canvas/patterns/tiles'
import { prepareSelectionRenderGraph } from '#core/io/formats/raster/render'
import { graphInSRGB } from '#core/io/srgb'
import { extractExportGraph } from '#core/io/subgraph'

import type { PressProfile } from './colours'
import type { InkReport } from './convert'

export const POINTS_PER_MM = 72 / 25.4
/** Room around the bleed for the crop marks. */
const MARKS_MM = 7
const MARK_LENGTH_MM = 5
/** Shadows and blurs, which PDF holds as pictures, at the resolution presses expect. */
const PRINT_RASTER_DPI = 300

export interface PrintOptions {
  /** How far the artwork runs past the cut, in millimetres. */
  bleed: number
  marks: boolean
  /** The press inks to convert to; without one, colours stay RGB. */
  profile: PressProfile | null
  title?: string
  renderer?: SkiaRenderer | null
}

export interface PrintResult {
  data: Uint8Array
  /** Trimmed sizes, in millimetres. */
  pages: { name: string; width: number; height: number }[]
  inks: InkReport | null
}

/**
 * Makes a frame reach past its edges by `by`: its background grows, and what it holds stays where
 * it is, showing where it already ran over the edge.
 */
function extendFrame(graph: SceneGraph, id: string, by: number): void {
  const frame = graph.getNode(id)
  if (!frame || by === 0) return
  for (const childId of frame.childIds) {
    const child = graph.getNode(childId)
    if (child) graph.updateNode(childId, { x: child.x + by, y: child.y + by })
  }
  graph.updateNode(id, {
    layoutMode: 'NONE',
    x: frame.x - by,
    y: frame.y - by,
    width: frame.width + by * 2,
    height: frame.height + by * 2
  })
}

/** Each frame as one page for a printer, cut to the frame's own size at 72 units to the inch. */
export async function exportPrintPDF(
  source: SceneGraph,
  frameIds: readonly string[],
  { renderer: hostRenderer, ...options }: PrintOptions
): Promise<PrintResult> {
  const { graph, copied } = await graphInSRGB(source)
  const draw = async (renderer: SkiaRenderer) => {
    for (const id of frameIds) {
      const page = graph.closest(id, (node) => node.type === 'CANVAS')
      if (page) await renderer.prepareForExport(graph, page.id, [id])
    }
    return drawSheets(renderer, graph, frameIds, options)
  }
  const shared = copied ? null : hostRenderer
  if (shared) return draw(shared)
  const { withHeadlessExport } = await import('#core/io/formats/raster/headless')
  return withHeadlessExport(draw)
}

async function drawSheets(
  renderer: SkiaRenderer,
  graph: SceneGraph,
  frameIds: readonly string[],
  { bleed: bleedMm, marks, profile, title = '' }: Omit<PrintOptions, 'renderer'>
): Promise<PrintResult> {
  const { ck } = renderer
  const bleed = bleedMm * POINTS_PER_MM
  const around = bleed + (marks ? MARKS_MM * POINTS_PER_MM : 0)
  const scale = PRINT_RASTER_DPI / 72
  const pages: PrintResult['pages'] = []
  const pdf = new ck.PDFDocument(title, 'Praxis Forma', PRINT_RASTER_DPI)
  let drawn: Uint8Array | null
  try {
    renderer.withoutTextEdit(() =>
      drawingExport(renderer.images, null, () =>
        drawAtDetail(renderer, scale, () => {
          for (const id of frameIds) {
            const { graph: sheet, pageId } = extractExportGraph(graph, {
              scope: 'selection',
              nodeIds: [id]
            })
            const frame = sheet.getNode(id)
            if (!pageId || !frame) continue
            const { width, height, name } = frame
            prepareSelectionRenderGraph(graph, sheet, pageId, [id])
            extendFrame(sheet, id, bleed)
            const canvas = pdf.beginPage(width + around * 2, height + around * 2)
            if (!canvas) throw new Error('The PDF was closed before its pages were drawn')
            canvas.save()
            const edge = around - bleed
            canvas.clipRect(
              ck.LTRBRect(edge, edge, edge + width + bleed * 2, edge + height + bleed * 2),
              ck.ClipOp.Intersect,
              false
            )
            const at = sheet.getAbsolutePosition(id)
            canvas.translate(edge - at.x, edge - at.y)
            const target = { canvas, rasterPixelsPerDeviceUnit: scale }
            withExportPatternTiles(renderer, sheet, () =>
              drawingExport(renderer.images, target, () =>
                renderer.renderSceneToCanvas(canvas, sheet, pageId)
              )
            )
            canvas.restore()
            if (marks) {
              const paint = new ck.Paint()
              paint.setStyle(ck.PaintStyle.Stroke)
              paint.setStrokeWidth(0.25)
              paint.setColor(ck.BLACK)
              const far = { x: around + width, y: around + height }
              const end = (MARKS_MM - MARK_LENGTH_MM) * POINTS_PER_MM
              const total = { x: around * 2 + width, y: around * 2 + height }
              const stop = end + MARK_LENGTH_MM * POINTS_PER_MM - 2
              for (const x of [around, far.x]) {
                canvas.drawLine(x, end, x, stop, paint)
                canvas.drawLine(x, total.y - end, x, total.y - stop, paint)
              }
              for (const y of [around, far.y]) {
                canvas.drawLine(end, y, stop, y, paint)
                canvas.drawLine(total.x - end, y, total.x - stop, y, paint)
              }
              paint.delete()
            }
            pdf.endPage()
            pages.push({ name, width: width / POINTS_PER_MM, height: height / POINTS_PER_MM })
          }
        })
      )
    )
    if (pages.length === 0) throw new Error('There is no frame to print')
    drawn = pdf.close()
  } finally {
    pdf.delete()
  }
  if (!drawn) throw new Error('The PDF was closed before its pages were written')
  return { ...(await finish(renderer, drawn, { around, bleed, profile, pages })), pages }
}

/** Marks where the sheet is cut, and sets its colours in inks. */
async function finish(
  renderer: SkiaRenderer,
  drawn: Uint8Array,
  {
    around,
    bleed,
    profile,
    pages
  }: {
    around: number
    bleed: number
    profile: PressProfile | null
    pages: PrintResult['pages']
  }
): Promise<Pick<PrintResult, 'data' | 'inks'>> {
  const { PDFDocument, PDFName, PDFString } = await import('pdf-lib')
  const { convertToInks } = await import('./convert')
  const doc = await PDFDocument.load(drawn, { updateMetadata: false })
  for (const [index, page] of doc.getPages().entries()) {
    // Skia rounds a sheet to whole points, so the cut is measured from the top left it draws from.
    const width = pages[index].width * POINTS_PER_MM
    const height = pages[index].height * POINTS_PER_MM
    const bottom = page.getHeight() - around - height
    page.setTrimBox(around, bottom, width, height)
    page.setBleedBox(around - bleed, bottom - bleed, width + bleed * 2, height + bleed * 2)
    if (!profile) continue
    const blending = { Type: 'Group', S: 'Transparency', CS: 'DeviceCMYK' }
    page.node.set(PDFName.of('Group'), doc.context.obj(blending))
  }
  let inks: InkReport | null = null
  if (profile) {
    inks = convertToInks(doc, profile, (bytes) => decodePicture(renderer, bytes))
    const embedded = doc.context.register(doc.context.flateStream(profile.bytes, { N: 4 }))
    const intent = doc.context.obj({
      Type: 'OutputIntent',
      S: 'GTS_PDFX',
      OutputConditionIdentifier: PDFString.of(profile.name),
      Info: PDFString.of(profile.name),
      DestOutputProfile: embedded
    })
    doc.catalog.set(PDFName.of('OutputIntents'), doc.context.obj([intent]))
  }
  return { data: await doc.save({ useObjectStreams: false }), inks }
}

function decodePicture({ ck }: SkiaRenderer, bytes: Uint8Array): Uint8Array | null {
  const image = ck.MakeImageFromEncoded(bytes)
  if (!image) return null
  const info = {
    width: image.width(),
    height: image.height(),
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Unpremul,
    colorSpace: ck.ColorSpace.SRGB
  }
  const pixels = image.readPixels(0, 0, info)
  image.delete()
  if (!pixels) return null
  const rgb = new Uint8Array(info.width * info.height * 3)
  for (let from = 0, to = 0; to < rgb.length; from += 4) {
    rgb[to++] = pixels[from]
    rgb[to++] = pixels[from + 1]
    rgb[to++] = pixels[from + 2]
  }
  return rgb
}
