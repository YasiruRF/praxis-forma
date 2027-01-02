import { access, readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'

import { parseForma, serializeForma } from '@praxis/forma'
import { defineCommand } from 'citty'

import { populateAllFigPages } from '@open-pencil/core/io/formats/fig'
import {
  checkForPrint,
  exportPrintPDF,
  openPressProfile,
  POINTS_PER_MM
} from '@open-pencil/core/io/formats/pdf/print'
import { writeFileAtomic } from '@open-pencil/core/node/fs'
import { randomHex } from '@open-pencil/std/random'

import { loadDocument } from '#cli/headless'

const mm = (width: number, height: number): [number, number] => [
  Math.round(width * POINTS_PER_MM),
  Math.round(height * POINTS_PER_MM)
]
/** Paper is at 72 units to the inch; screens are in pixels. */
const SIZES: Record<string, [number, number]> = {
  a1: mm(594, 841),
  a2: mm(420, 594),
  a3: mm(297, 420),
  a4: mm(210, 297),
  a5: mm(148, 210),
  a6: mm(105, 148),
  dl: mm(99, 210),
  'business-card': mm(85, 55),
  'roll-up': mm(850, 2000),
  'instagram-post': [1080, 1350],
  'instagram-square': [1080, 1080],
  story: [1080, 1920],
  slide: [1920, 1080],
  'linkedin-post': [1200, 1200]
}

function sizeOf(text: string): [number, number] {
  const key = text.toLowerCase()
  const named = Object.hasOwn(SIZES, key) ? SIZES[key] : undefined
  if (named) return named
  const custom = /^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)(mm|px)?$/i.exec(text)
  if (!custom)
    throw new Error(
      `Use WIDTHxHEIGHT, as in 210x297mm or 1080x1080, or one of: ${Object.keys(SIZES).join(', ')}`
    )
  const [width, height] = [Number(custom[1]), Number(custom[2])]
  return custom[3]?.toLowerCase() === 'mm' ? mm(width, height) : [width, height]
}

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false
  )

export const create = defineCommand({
  meta: { name: 'new', description: 'Make a .forma file, blank or from a template' },
  args: {
    file: { type: 'positional', description: 'The file to make', required: true },
    size: {
      type: 'string',
      description: `210x297mm, 1080x1080, or ${Object.keys(SIZES).join(', ')}`,
      default: 'a4'
    },
    pages: { type: 'string', description: 'How many frames, as for a carousel', default: '1' },
    from: {
      type: 'string',
      description:
        'A .forma file, or event-poster-a3, flyer-a5, business-card, instagram-carousel, slides'
    }
  },
  async run({ args }) {
    if (await exists(args.file)) throw new Error(`${args.file} already exists.`)
    const id = randomHex(12)
    if (args.from) {
      const shipped = fileURLToPath(
        new URL(`../../../../public/templates/${args.from}.forma`, import.meta.url)
      )
      const from = /^[\w-]+$/.test(args.from) && (await exists(shipped)) ? shipped : args.from
      const { flat, images } = parseForma(await readFile(from, 'utf8'))
      await writeFileAtomic(args.file, serializeForma({ id, flat, images }))
    } else {
      const [width, height] = sizeOf(args.size)
      const count = Number(args.pages)
      if (!Number.isInteger(count) || count < 1) {
        throw new Error('--pages must be a positive whole number')
      }
      const frames = Array.from({ length: count }, (_, index) => ({
        id: `1:${index + 2}`,
        type: 'FRAME',
        name: `${index + 1}`,
        x: index * (width + 80),
        y: 0,
        width,
        height,
        clipsContent: true,
        fills: ['#FFFFFF']
      }))
      const page = {
        id: '1:1',
        type: 'CANVAS',
        name: 'Page 1',
        width: 0,
        height: 0,
        children: frames
      }
      const text = JSON.stringify({ forma: 1, id, document: { kind: 'design' }, pages: [page] })
      const { flat, images } = parseForma(text)
      await writeFileAtomic(args.file, serializeForma({ id, flat, images }))
    }
    process.stdout.write(`Made ${args.file}\n`)
  }
})

const PROFILES: Record<string, { file: string; name: string } | undefined> = {
  coated: { file: 'FOGRA39L_coated.icc', name: 'FOGRA39' },
  uncoated: { file: 'FOGRA47L_uncoated.icc', name: 'FOGRA47' }
}

export const printPDF = defineCommand({
  meta: { name: 'print', description: 'Make a PDF for a print shop, with one page for each frame' },
  args: {
    file: { type: 'positional', description: 'A design file', required: true },
    output: { type: 'string', alias: 'o', description: 'The PDF to write', required: true },
    bleed: { type: 'string', description: 'Millimetres past the cut', default: '3' },
    marks: { type: 'boolean', description: 'Crop marks', default: true },
    profile: {
      type: 'string',
      description: 'coated, uncoated, rgb, or an .icc file',
      default: 'coated'
    }
  },
  async run({ args }) {
    const graph = await loadDocument(args.file)
    populateAllFigPages(graph)
    const frames = graph
      .getPages()
      .flatMap((page) => graph.getChildren(page.id))
      .filter(
        (node) => node.visible && ['FRAME', 'COMPONENT', 'INSTANCE', 'SLIDE'].includes(node.type)
      )
      .map(({ id }) => id)
    const bleed = Number(args.bleed)
    if (!Number.isFinite(bleed) || bleed < 0) {
      throw new Error('--bleed is a number of millimetres, such as 3')
    }
    for (const { name, message } of checkForPrint(graph, frames, bleed)) {
      process.stderr.write(`Check ${name}: ${message}\n`)
    }
    const shipped = Object.hasOwn(PROFILES, args.profile) ? PROFILES[args.profile] : undefined
    const path = shipped
      ? fileURLToPath(import.meta.resolve(`@open-pencil/core/assets/print/${shipped.file}`))
      : args.profile
    const profile =
      args.profile === 'rgb'
        ? null
        : await openPressProfile(
            new Uint8Array(await readFile(path)),
            shipped?.name ?? basename(args.profile)
          )
    try {
      const { data, pages, inks } = await exportPrintPDF(graph, frames, {
        bleed,
        marks: args.marks,
        profile
      })
      await writeFileAtomic(args.output, data)
      for (const what of new Set(inks?.leftInRGB))
        process.stderr.write(`Check: ${what} stayed in RGB\n`)
      process.stdout.write(
        `Made ${args.output}, ${pages.length} ${pages.length === 1 ? 'page' : 'pages'}\n`
      )
    } finally {
      profile?.close()
    }
  }
})
