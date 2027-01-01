import { describe, expect, test } from 'bun:test'

import { PDFDocument, PDFRawStream, decodePDFRawStream } from 'pdf-lib'

import { SceneGraph, type Fill } from '@open-pencil/scene-graph'

import { checkForPrint, exportPrintPDF, openPressProfile, POINTS_PER_MM } from '#core/io/formats/pdf/print'
import { contentInInks } from '#core/io/formats/pdf/print/content'

const PROFILE = new URL('../../../../../../../public/print/FOGRA39L_coated.icc', import.meta.url)
const coated = async () =>
  openPressProfile(new Uint8Array(await Bun.file(PROFILE).arrayBuffer()), 'FOGRA39L coated')

const solid = (r: number, g: number, b: number): Fill => ({
  type: 'SOLID',
  color: { r, g, b, a: 1 },
  opacity: 1,
  visible: true
})
const gradient = (type: 'GRADIENT_LINEAR' | 'GRADIENT_ANGULAR'): Fill => ({
  ...solid(0, 0, 0),
  type,
  gradientStops: [
    { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
    { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } }
  ],
  gradientTransform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }
})

function card() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const frame = graph.createNode('FRAME', page.id, {
    name: 'Card', x: 40, y: 30, width: 240, height: 150, clipsContent: true, fills: [solid(0.1, 0.5, 0.3)]
  })
  const add = (x: number, fill: Fill) =>
    graph.createNode('RECTANGLE', frame.id, { name: fill.type, x, y: 20, width: 40, height: 40, fills: [fill] })
  add(20, gradient('GRADIENT_LINEAR'))
  add(70, gradient('GRADIENT_ANGULAR'))
  add(120, solid(0, 0, 0))
  const shadowed = add(170, solid(1, 1, 1))
  graph.updateNode(shadowed.id, {
    effects: [
      { type: 'DROP_SHADOW', color: { r: 0.4, g: 0, b: 0, a: 0.8 }, offset: { x: 4, y: 4 }, radius: 6, spread: 0, visible: true }
    ]
  })
  graph.createNode('RECTANGLE', frame.id, { name: 'Edge', x: 0, y: 130, width: 240, height: 20, fills: [solid(1, 0.8, 0)] })
  return { graph, frame }
}

describe('print PDF', () => {
  test('cuts at the frame, with bleed and marks outside it, and leaves no RGB', async () => {
    const { graph, frame } = card()
    const profile = await coated()
    const { data, inks, pages } = await exportPrintPDF(graph, [frame.id], { bleed: 3, marks: true, profile })
    profile.close()
    if (process.env.PRINT_OUT) await Bun.write(process.env.PRINT_OUT, data)
    expect(pages[0].width).toBeCloseTo(240 / POINTS_PER_MM)
    expect(inks?.leftInRGB).toEqual([])
    const doc = await PDFDocument.load(data)
    const [sheet] = doc.getPages()
    expect(sheet.getTrimBox().width).toBeCloseTo(240, 1)
    expect(sheet.getBleedBox().width).toBeCloseTo(240 + 6 * POINTS_PER_MM, 1)
    expect(Math.abs(sheet.getWidth() - 240 - 20 * POINTS_PER_MM)).toBeLessThan(1)
    for (const [, object] of doc.context.enumerateIndirectObjects()) {
      expect(object instanceof PDFRawStream ? object.dict.toString() : object.toString()).not.toContain('DeviceRGB')
    }
    const drawn = doc.context
      .enumerateIndirectObjects()
      .flatMap(([, object]) => (object instanceof PDFRawStream && !object.dict.toString().includes('/Image') ? [object] : []))
      .map((object) => new TextDecoder('latin1').decode(decodePDFRawStream(object).decode()))
      .filter((text) => text.includes(' re') || text.includes(' k'))
    expect(drawn.join('\n')).not.toMatch(/\brg\b|\bRG\b/)
    // Black stays black ink alone.
    expect(drawn.join('\n')).toContain('0 0 0 1 k')
    expect(new TextDecoder('latin1').decode(data)).toContain('OutputIntents')
  })

  test('keeps RGB and the document itself when no press is chosen', async () => {
    const { graph, frame } = card()
    const before = { ...graph.getNode(frame.id) }
    const { inks } = await exportPrintPDF(graph, [frame.id], { bleed: 3, marks: false, profile: null })
    expect(inks).toBeNull()
    expect({ ...graph.getNode(frame.id) }).toEqual(before)
  })

  test('refuses a profile that is not for a press', () => {
    expect(openPressProfile(new Uint8Array(200), 'x.icc')).rejects.toThrow('not an ICC profile')
  })

  test('finds artwork that stops at the cut', () => {
    const { graph, frame } = card()
    const problems = checkForPrint(graph, [frame.id], 3)
    expect(problems.map(({ kind, name }) => [kind, name])).toEqual([['no-bleed', 'Edge']])
  })
})

test('only operators change, never text that looks like one', () => {
  const source = '(1 0 0 rg) Tj /rg gs 1 0 0 rg <0102> Tj .5 .5 .5 RG'
  const out = contentInInks(new TextEncoder().encode(source), () => [0, 1, 1, 0])
  expect(new TextDecoder().decode(out)).toBe('(1 0 0 rg) Tj /rg gs 0 1 1 0 k <0102> Tj 0 1 1 0 K')
})
