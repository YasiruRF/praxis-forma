import type { HistoryGroup } from '@praxis/forma'

import { renderNodesToImage } from '@open-pencil/core/io/formats/raster'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { computeAbsoluteBounds } from '@open-pencil/scene-graph/geometry'

import type { EditorStore } from '@/app/editor/active-store'

/** The layer directly on a page that holds `id`, which a picture of a change shows whole. */
function topLayer(graph: SceneGraph, id: string): { page: string; layer: string } | null {
  let node = graph.getNode(id)
  while (node?.parentId) {
    const parent = graph.getNode(node.parentId)
    if (parent?.type === 'CANVAS') return { page: parent.id, layer: node.id }
    node = parent
  }
  return null
}

/** Small pictures of what a group changed, before and after it, where they can be drawn. */
export function groupPictures(store: EditorStore, group: HistoryGroup) {
  const { renderer } = store
  const [first] = group.entries
  const last = group.entries.at(-1)
  if (!renderer || !last) return null
  const before = store.forma.versionGraph(first.id, 'before')
  const after = store.forma.versionGraph(last.id, 'after')
  if (!before || !after) return null
  const ids = group.entries.flatMap(({ changes }) => changes.map(({ e }) => e.slice(2)))
  // Pick one consistent layer across before and after so thumbnails always compare the same layer.
  const shared = ids.find((id) => topLayer(before, id) && topLayer(after, id))
  const pickFor = (graph: SceneGraph) =>
    shared ?? ids.find((id) => topLayer(graph, id) !== null)
  const draw = (graph: SceneGraph) => {
    const id = pickFor(graph)
    if (!id) return null
    const found = topLayer(graph, id)
    const node = found && graph.getNode(found.layer)
    if (!found || !node) return null
    const { width, height } = computeAbsoluteBounds([node], (item) =>
      graph.getAbsolutePosition(item)
    )
    const scale = Math.min(2, 260 / Math.max(width, height, 1))
    const bytes = renderNodesToImage(renderer.ck, renderer, graph, found.page, [found.layer], {
      format: 'PNG',
      scale
    })
    return bytes ? URL.createObjectURL(new Blob([bytes], { type: 'image/png' })) : null
  }
  return { before: draw(before), after: draw(after) }
}
