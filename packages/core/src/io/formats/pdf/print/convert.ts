import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  decodePDFRawStream,
  type PDFDocument,
  type PDFObject
} from 'pdf-lib'

import type { PressProfile } from './colours'
import { contentInInks, type InkOf } from './content'

/** The pixels of a JPEG, three bytes each. */
export type DecodeJpeg = (bytes: Uint8Array) => Uint8Array | null

const name = (value: string) => PDFName.of(value)
const CMYK = name('DeviceCMYK')

/**
 * Inks for colours drawn as shapes and text. Black is black ink alone: four inks under small
 * text print blurred when the sheets shift.
 */
function inksFor(profile: PressProfile): InkOf {
  const known = new Map<number, readonly number[]>()
  return (r, g, b) => {
    const bytes = [r, g, b].map((part) => Math.round(Math.min(1, Math.max(0, part)) * 255))
    const key = (bytes[0] << 16) | (bytes[1] << 8) | bytes[2]
    if (key === 0) return [0, 0, 0, 1]
    let inks = known.get(key)
    if (!inks) {
      inks = [...profile.convert(Uint8Array.from(bytes))].map((ink) => ink / 255)
      known.set(key, inks)
    }
    return inks
  }
}

/** PostScript turning the three numbers on the stack to four inks, between those of the corners. */
function cornerProgram(inkOf: InkOf): string {
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((at) => inkOf((at >> 2) & 1, (at >> 1) & 1, at & 1))
  const clamp = 'dup 0 lt {pop 0} if dup 1 gt {pop 1} if'
  // Stack: r g b, then each ink; `index` counts from the top, past the inks already made.
  const ink = (at: number) => {
    const part = (corner: number, made: number) => {
      const factor = (bit: number, depth: number) =>
        (corner >> bit) & 1 ? `${depth} index` : `1 ${depth + 1} index sub`
      const value = corners[corner][at].toFixed(4)
      return `${factor(2, 2 + made)} ${factor(1, 2 + made)} mul ${factor(0, 1 + made)} mul ${value} mul`
    }
    const sum = [0, 1, 2, 3, 4, 5, 6, 7].map((corner) => `${part(corner, at + 1)} add`)
    return `0 ${sum.join(' ')}`
  }
  return [
    `${clamp} 3 1 roll ${clamp} 3 1 roll ${clamp} 3 1 roll`,
    ink(0),
    ink(1),
    ink(2),
    ink(3),
    '7 4 roll pop pop pop'
  ].join(' ')
}

export interface InkReport {
  images: number
  /** Gradients whose in-between colours are estimated, as PDF cannot convert them exactly. */
  estimatedGradients: number
  /** What stayed in RGB, which a printer may refuse. */
  leftInRGB: string[]
}

/** Rewrites every colour of a document Skia wrote, in place, as press inks. */
export function convertToInks(
  doc: PDFDocument,
  profile: PressProfile,
  decodeJpeg: DecodeJpeg
): InkReport {
  const { context } = doc
  const inkOf = inksFor(profile)
  const report: InkReport = { images: 0, estimatedGradients: 0, leftInRGB: [] }
  const look = (value: PDFObject | undefined) => (value ? context.lookup(value) : undefined)

  const isRGB = (value: PDFObject | undefined): boolean => {
    const space = look(value)
    if (space === name('DeviceRGB')) return true
    if (!(space instanceof PDFArray) || space.size() < 2) return false
    const kind = look(space.get(0))
    if (kind === name('CalRGB')) return true
    const stream = look(space.get(1))
    if (kind !== name('ICCBased') || !(stream instanceof PDFStream)) return false
    const count = look(stream.dict.get(name('N')))
    return count instanceof PDFNumber && count.asNumber() === 3
  }

  const isDCT = (dict: PDFDict) => {
    const filter = look(dict.get(name('Filter')))
    const first = filter instanceof PDFArray ? look(filter.get(0)) : filter
    return first === name('DCTDecode')
  }

  const rewrite = (ref: PDFRef, dict: PDFDict, bytes: Uint8Array) => {
    dict.delete(name('Filter'))
    dict.delete(name('DecodeParms'))
    const next = context.flateStream(bytes)
    for (const [key, value] of dict.entries()) {
      if (key !== name('Length') && !next.dict.has(key)) next.dict.set(key, value)
    }
    context.assign(ref, next)
  }

  const convertImage = (ref: PDFRef, stream: PDFRawStream) => {
    const { dict } = stream
    const bits = look(dict.get(name('BitsPerComponent')))
    if (bits instanceof PDFNumber && bits.asNumber() !== 8) {
      report.leftInRGB.push('a picture')
      return
    }
    let rgb: Uint8Array | null
    try {
      rgb = isDCT(dict) ? decodeJpeg(stream.contents) : decodePDFRawStream(stream).decode()
    } catch {
      report.leftInRGB.push('a picture')
      return
    }
    if (!rgb) {
      report.leftInRGB.push('a picture')
      return
    }
    dict.set(name('ColorSpace'), CMYK)
    dict.delete(name('Decode'))
    rewrite(ref, dict, profile.convert(rgb))
    report.images++
  }

  const done = new Set<PDFObject>()
  /** Whether a function graph can convert to CMYK without partially mutating dictionaries. */
  const canConvertFunction = (value: PDFObject | undefined, seen = new Set<PDFObject>()): boolean => {
    const fn = look(value)
    if (!fn) return false
    if (done.has(fn) || seen.has(fn)) return true
    seen.add(fn)
    const dict = fn instanceof PDFStream ? fn.dict : fn
    if (fn instanceof PDFArray || !(dict instanceof PDFDict)) return false
    const type = look(dict.get(name('FunctionType')))
    const kind = type instanceof PDFNumber ? type.asNumber() : -1
    if (kind === 2) {
      for (const end of ['C0', 'C1']) {
        const colour = look(dict.get(name(end)))
        if (!(colour instanceof PDFArray) || colour.size() !== 3) return false
        if (!colour.asArray().every((part) => look(part) instanceof PDFNumber)) return false
      }
      return true
    }
    if (kind === 3) {
      const parts = look(dict.get(name('Functions')))
      return parts instanceof PDFArray && parts.asArray().every((part) => canConvertFunction(part, seen))
    }
    if (kind === 4 && fn instanceof PDFRawStream && value instanceof PDFRef) {
      try {
        const program = new TextDecoder('latin1').decode(decodePDFRawStream(fn).decode())
        return program.lastIndexOf('}') !== -1
      } catch {
        return false
      }
    }
    return false
  }
  /** Whether the function now gives inks. */
  const convertFunction = (value: PDFObject | undefined): boolean => {
    const fn = look(value)
    if (!fn) return false
    if (done.has(fn)) return true
    if (!canConvertFunction(value)) return false
    const dict = fn instanceof PDFStream ? fn.dict : fn
    if (fn instanceof PDFArray || !(dict instanceof PDFDict)) return false
    const type = look(dict.get(name('FunctionType')))
    const kind = type instanceof PDFNumber ? type.asNumber() : -1
    if (kind === 2) {
      for (const end of ['C0', 'C1']) {
        const colour = look(dict.get(name(end))) as PDFArray
        const [r, g, b] = colour.asArray().map((part) => (look(part) as PDFNumber).asNumber())
        dict.set(name(end), context.obj([...inkOf(r, g, b)]))
      }
      dict.delete(name('Range'))
    } else if (kind === 3) {
      const parts = look(dict.get(name('Functions'))) as PDFArray
      for (const part of parts.asArray()) convertFunction(part)
      dict.delete(name('Range'))
    } else if (kind === 4 && fn instanceof PDFRawStream && value instanceof PDFRef) {
      const program = new TextDecoder('latin1').decode(decodePDFRawStream(fn).decode())
      const end = program.lastIndexOf('}')
      if (end === -1) return false
      dict.set(name('Range'), context.obj([0, 1, 0, 1, 0, 1, 0, 1]))
      const inks = `${program.slice(0, end)} ${cornerProgram(inkOf)}}`
      rewrite(value, dict, new TextEncoder().encode(inks))
      report.estimatedGradients++
      done.add(context.lookup(value) as PDFObject)
      return true
    } else return false
    done.add(fn)
    return true
  }

  const convertShading = (dict: PDFDict) => {
    if (!isRGB(dict.get(name('ColorSpace')))) return
    if (!convertFunction(dict.get(name('Function')))) {
      report.leftInRGB.push('a gradient')
      return
    }
    dict.set(name('ColorSpace'), CMYK)
    dict.delete(name('Background'))
  }

  /** Programs that draw: the pages', and glyphs drawn rather than outlined, such as emoji. */
  const programs = new Set<string>()
  const note = (value: PDFObject | undefined) => {
    if (value instanceof PDFRef) programs.add(value.toString())
    const list = look(value)
    if (list instanceof PDFArray) for (const item of list.asArray()) programs.add(item.toString())
  }
  const visitDicts = (value: PDFObject, visit: (dict: PDFDict) => void) => {
    const inner = value instanceof PDFStream ? value.dict : value
    if (inner instanceof PDFArray) for (const item of inner.asArray()) visitDicts(item, visit)
    if (!(inner instanceof PDFDict)) return
    visit(inner)
    for (const [, item] of inner.entries()) visitDicts(item, visit)
  }
  const objects = context.enumerateIndirectObjects()
  for (const [, object] of objects) {
    visitDicts(object, (dict) => {
      if (dict.get(name('Type')) === name('Page')) note(dict.get(name('Contents')))
      const glyphs = look(dict.get(name('CharProcs')))
      if (glyphs instanceof PDFDict) for (const [, glyph] of glyphs.entries()) note(glyph)
      if (dict.has(name('ShadingType'))) convertShading(dict)
      if (dict.get(name('S')) === name('Transparency') && isRGB(dict.get(name('CS')))) {
        dict.set(name('CS'), CMYK)
      }
    })
  }
  for (const [ref, object] of objects) {
    if (!(object instanceof PDFRawStream)) continue
    const { dict } = object
    const subtype = dict.get(name('Subtype'))
    if (subtype === name('Image')) {
      if (isRGB(dict.get(name('ColorSpace')))) convertImage(ref, object)
      continue
    }
    const pattern = look(dict.get(name('PatternType')))
    const tiles = pattern instanceof PDFNumber && pattern.asNumber() === 1
    if (!programs.has(ref.toString()) && subtype !== name('Form') && !tiles) continue
    rewrite(ref, dict, contentInInks(decodePDFRawStream(object).decode(), inkOf))
  }
  return report
}
