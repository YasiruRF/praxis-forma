import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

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

/** Pixel size of a PNG or JPEG, read from its header. */
function pictureSize(bytes: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length > 24 && view.getUint32(0) === 0x89504e47) {
    return { width: view.getUint32(16), height: view.getUint32(20) }
  }
  if (bytes.length < 4 || view.getUint16(0) !== 0xffd8) return null
  for (let at = 2; at + 9 < bytes.length; ) {
    if (bytes[at] !== 0xff) return null
    const marker = bytes[at + 1]
    const frame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)
    if (frame) return { width: view.getUint16(at + 7), height: view.getUint16(at + 5) }
    at += 2 + view.getUint16(at + 2)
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
    const origin = graph.getAbsolutePosition(frameId)
    for (const node of [frame, ...layersIn(graph, frame)]) {
      const add = (kind: PrintProblem['kind'], message: string) =>
        problems.push({ kind, id: node.id, name: node.name, message })
      for (const fill of node.fills) {
        if (fill.type !== 'IMAGE' || !fill.visible || !fill.imageHash) continue
        const bytes = graph.images.get(fill.imageHash)
        const size = bytes && pictureSize(bytes)
        if (!size) continue
        const across = size.width / node.width
        const down = size.height / node.height
        const dpi = Math.round(
          72 * (fill.imageScaleMode === 'FIT' ? Math.max(across, down) : Math.min(across, down))
        )
        if (dpi < MIN_DPI) {
          add('low-resolution', `Its picture prints at ${dpi} dpi. Use 300 dpi, or at least ${MIN_DPI}.`)
        }
      }
      if (node === frame) continue
      const at = graph.getAbsolutePosition(node.id)
      const gaps = [
        at.x - origin.x,
        at.y - origin.y,
        origin.x + frame.width - at.x - node.width,
        origin.y + frame.height - at.y - node.height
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
