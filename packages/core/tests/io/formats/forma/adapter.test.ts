import { describe, expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'
import { formaDocuments, formaFormat, readFormaDocument, writeFormaText } from '#core/io/formats/forma'

describe('forma adapter', () => {
  test('round-trips a document and refreshes formaDocuments on writeFormaText', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    graph.createNode('RECTANGLE', page.id, { name: 'Card', width: 200, height: 100 })

    const firstText = writeFormaText(graph)
    const firstKnown = formaDocuments.get(graph)
    expect(firstKnown).toBeDefined()

    const box = graph.createNode('RECTANGLE', page.id, { name: 'Badge', width: 40, height: 20 })
    const secondText = writeFormaText(graph)
    const secondKnown = formaDocuments.get(graph)
    expect(secondKnown?.id).toBe(firstKnown?.id)
    expect(secondKnown?.flat.has(`n:${box.id}`)).toBe(true)
    expect(secondText).not.toBe(firstText)

    const bytes = new TextEncoder().encode(secondText)
    const { graph: read } = await readFormaDocument({ data: bytes, fileName: 'test.forma' })
    expect(formaDocuments.get(read)?.id).toBe(firstKnown?.id)
    expect(read.getChildren(read.getPages()[0].id).map((node) => node.name)).toEqual([
      'Card',
      'Badge'
    ])
  })

  test('matches .forma files case-insensitively', () => {
    expect(formaFormat.matchesFile('poster.forma')).toBe(true)
    expect(formaFormat.matchesFile('POSTER.FORMA')).toBe(true)
    expect(formaFormat.matchesFile('poster.fig')).toBe(false)
  })
})
