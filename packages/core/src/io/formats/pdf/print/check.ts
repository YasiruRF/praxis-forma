import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'
import { tileScale } from '@open-pencil/scene-graph/images'

import { POINTS_PER_MM } from './export'

/** Something a printer would send back, or that would look wrong once cut. */
export interface PrintProblem {
  kind: 'no-bleed' | 'low-resolution' | 'small-text' | 'near-edge'
  id: string
  name: string
  message: string
}

const MIN_DPI = 200
const MIN_TEXT_POINTS = 5
const SAFE_MM = 3
/** How near an edge counts as meant to meet it. */
const TOUCHING = 0.5

/** Pixel size of a PNG, JPEG, or WebP, read from its header. */
function pictureSize(bytes: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length > 24 && view.getUint32(0) === 0x89504e47) {
    return { width: view.getUint32(16), height: view.getUint32(20) }
  }
  if (
    bytes.length >= 30 &&
    view.getUint32(0) === 0x52494646 &&
    view.getUint32(8) === 0x57454250
  ) {
    const chunk = view.getUint32(12)
    if (chunk === 0x56503858) {
      // VP8X extended header: 24-bit little-endian width/height minus 1.
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16))
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16))
      return { width, height }
    }
    if (chunk === 0x5650384c && bytes[20] === 0x2f) {
      const bits = view.getUint32(21, true)
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
    }
    if (chunk === 0x56503820 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff }
    }
  }
  if (bytes.length < 4 || view.getUint16(0) !== 0xffd8) return null
  for (let at = 2; at < bytes.length; ) {
    if (bytes[at] !== 0xff) return null
    while (at < bytes.length && bytes[at] === 0xff) at++
    if (at >= bytes.length) return null
    const marker = bytes[at++]
    // Standalone markers with no length field (RST0-7, TEM, SOI, EOI).
    if ((marker >= 0xd0 && marker <= 0xd9) || marker === 0x01) {
      if (marker === 0xd9) return null
      continue
    }
    if (at + 2 > bytes.length) return null
    const length = view.getUint16(at)
    if (length < 2 || at + length > bytes.length) return null
    const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)
    if (isFrame && at + 7 <= bytes.length) {
      return { width: view.getUint16(at + 5), height: view.getUint16(at + 3) }
    }
    at += length
  }
  return null
}

function layersIn(graph: SceneGraph, frame: SceneNode): SceneNode[] {
  return frame.childIds.flatMap((id) => {
    const node = graph.getNode(id)
    return node?.visible && node.opacity > 0 ? [node, ...layersIn(graph, node)] : []
  })
}

/** Looks for what commonly goes wrong in print, so it is fixed before paper is spent. */
export function checkForPrint(
  graph: SceneGraph,
  frameIds: readonly string[],
  bleed: number
): PrintProblem[] {
  const problems: PrintProblem[] = []
  for (const frameId of frameIds) {
    const frame = graph.getNode(frameId)
    if (!frame) continue
    const frameBounds = getAxisAlignedWorldBounds(frame, graph)
    for (const node of [frame, ...layersIn(graph, frame)]) {
      const add = (kind: PrintProblem['kind'], message: string) =>
        problems.push({ kind, id: node.id, name: node.name, message })
      for (const fill of node.fills) {
        if (fill.type !== 'IMAGE' || !fill.visible || !fill.imageHash) continue
        const bytes = graph.images.get(fill.imageHash)
        const size = bytes && pictureSize(bytes)
        if (!size || node.width <= 0 || node.height <= 0) continue
        let across = size.width / node.width
        let down = size.height / node.height
        if (fill.imageScaleMode === 'TILE') {
          const factor = tileScale(fill)
          across /= factor
          down /= factor
        } else if (fill.imageScaleMode === 'CROP' && fill.imageTransform) {
          const sx = Math.hypot(fill.imageTransform.m00, fill.imageTransform.m10)
          const sy = Math.hypot(fill.imageTransform.m01, fill.imageTransform.m11)
          if (sx > 0) across *= sx
          if (sy > 0) down *= sy
        }
        const dpi = Math.round(
          72 * (fill.imageScaleMode === 'FIT' ? Math.max(across, down) : Math.min(across, down))
        )
        if (dpi < MIN_DPI) {
          add('low-resolution', `Its picture prints at ${dpi} dpi. Use 300 dpi, or at least ${MIN_DPI}.`)
        }
      }
      if (node === frame) continue
      const bounds = getAxisAlignedWorldBounds(node, graph)
      const gaps = [
        bounds.x - frameBounds.x,
        bounds.y - frameBounds.y,
        frameBounds.x + frameBounds.width - (bounds.x + bounds.width),
        frameBounds.y + frameBounds.height - (bounds.y + bounds.height)
      ]
      const painted = node.fills.some(({ visible }) => visible)
      if (node.type === 'TEXT') {
        if (node.fontSize < MIN_TEXT_POINTS) {
          add('small-text', `Its text is ${node.fontSize} pt, which may not print clearly.`)
        }
        if (gaps.some((gap) => gap < SAFE_MM * POINTS_PER_MM)) {
          add('near-edge', `It is within ${SAFE_MM} mm of the cut, which can trim it.`)
        }
      } else if (bleed > 0 && painted && gaps.some((gap) => Math.abs(gap) < TOUCHING)) {
        add('no-bleed', `It stops at the cut. Extend it ${bleed} mm past the edge so no white shows.`)
      }
    }
  }
  return problems
}
