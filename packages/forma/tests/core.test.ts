import { describe, expect, setDefaultTimeout, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'

import {
  applyChanges,
  applyToGraph,
  buildGraph,
  carryOrder,
  checkLocks,
  childrenOf,
  diffDocuments,
  findStartingPoint,
  flattenGraph,
  FormaFormatError,
  FormaHistory,
  invertChanges,
  memoryStore,
  mergeDocuments,
  parseForma,
  parseTransactions,
  PLACE,
  refreshFlat,
  planRevert,
  serializeForma,
  serializeTransactions,
  type FlatDocument
} from '../src'
import { siblingKeys } from '../src/flat'

// The random histories below take longer than one ordinary test.
setDefaultTimeout(120_000)

/** A small seeded generator, so a failure can be run again. */
function seeded(seed: number) {
  let state = seed
  const next = () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 2 ** 32
  }
  return { next, int: (max: number) => Math.floor(next() * max) }
}
type Random = ReturnType<typeof seeded>

function sample() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  for (let f = 0; f < 3; f++) {
    const frame = graph.createNode('FRAME', page.id, {
      name: `Frame ${f}`,
      x: f * 500,
      width: 400,
      height: 600
    })
    for (let n = 0; n < 5; n++) {
      graph.createNode(n % 2 ? 'TEXT' : 'RECTANGLE', frame.id, {
        name: `Layer ${f}.${n}`,
        x: n * 10,
        y: n * 20,
        ...(n % 2 ? { text: `Words ${n}` } : {}),
        fills: [{ type: 'SOLID', color: { r: 0, g: 0.2, b: 1, a: 1 }, opacity: 1, visible: true }]
      })
    }
  }
  return graph
}

const plain = (flat: FlatDocument) =>
  Object.fromEntries([...flat].sort(([a], [b]) => (a < b ? -1 : 1)))

/** One random edit to a live graph, as a person or an agent would make. */
function randomEdit(graph: SceneGraph, random: Random) {
  const page = graph.getPages()[0]
  const layers = [...graph.nodes.values()].filter(
    (n) => n.type !== 'CANVAS' && n.id !== graph.rootId
  )
  const node = layers[random.int(layers.length)]
  const frames = layers.filter((n) => n.type === 'FRAME')
  const action = random.int(9)
  if (!node || action === 0) {
    graph.createNode('RECTANGLE', (frames[random.int(frames.length)] ?? page).id, {
      name: `New ${random.int(1e6)}`
    })
  } else if (action === 1 && layers.length > 6) graph.deleteNode(node.id)
  else if (action === 2) {
    const parent = frames[random.int(frames.length)] ?? page
    if (!graph.isDescendant(parent.id, node.id) && parent.id !== node.id) {
      graph.insertChildAt(node.id, parent.id, random.int(parent.childIds.length + 1))
    }
  } else if (action < 5) graph.updateNode(node.id, { x: random.int(900), y: random.int(900) })
  else if (action === 5) graph.updateNode(node.id, { opacity: random.int(100) / 100 })
  else if (action === 6) graph.updateNode(node.id, { name: `Renamed ${random.int(1e6)}` })
  else if (action === 7) graph.updateNode(node.id, { width: 1 + random.int(500) })
  else {
    const color = { r: random.int(255) / 255, g: 0, b: 0, a: 1 }
    graph.updateNode(node.id, { fills: [{ type: 'SOLID', color, opacity: 1, visible: true }] })
  }
}

function sound(flat: FlatDocument) {
  const root = String(flat.get('doc')?.root)
  for (const [key, entity] of flat) {
    if (!key.startsWith('n:')) continue
    const seen = new Set<string>()
    for (let at = key; ;) {
      if (seen.has(at)) throw new Error(`${key} is inside itself`)
      seen.add(at)
      const parent = String((flat.get(at)?.$place as string[])[0])
      if (parent === root) break
      if (!flat.has(`n:${parent}`))
        throw new Error(`${key} lost its parent ${parent} (${JSON.stringify(entity)})`)
      at = `n:${parent}`
    }
  }
}

describe('file format', () => {
  test('a document reads back as it was written, byte for byte', () => {
    const flat = flattenGraph(sample())
    const text = serializeForma({ id: 'doc1', flat, images: new Map() })
    const parsed = parseForma(text)
    const again = serializeForma({ id: parsed.id, flat: parsed.flat, images: parsed.images })
    expect(again).toBe(text)
    expect(parsed.notes).toEqual([])
    const graph = buildGraph(parsed.flat)
    expect(serializeForma({ id: 'doc1', flat: flattenGraph(graph), images: new Map() })).toBe(text)
  })

  test('holds one layer on each line', () => {
    const text = serializeForma({ id: 'd', flat: flattenGraph(sample()), images: new Map() })
    const line = text.split('\n').find((item) => item.includes('Layer 1.1'))
    expect(line).toContain('"text":"Words 1"')
    expect(line).toContain('#0033FF')
  })

  test('reads what an agent writes by hand, and explains what it cannot', () => {
    const { flat, notes } = parseForma(
      '{"forma":1,"pages":[{"name":"P","children":[{"type":"FRAME","width":100,"height":50,"fills":["#0a2540"],"colour":"red","children":[{"type":"TEXT","text":"Hi","fontSize":20}]}]}]}'
    )
    const graph = buildGraph(flat)
    const text = [...graph.nodes.values()].find((node) => node.type === 'TEXT')
    expect(text?.name).toBe('Hi')
    expect(notes.some((note) => note.includes('"colour"'))).toBe(true)
    const read = (body: string) => () => parseForma(`{"forma":1,"pages":[{"children":[${body}]}]}`)
    expect(read('{"type":"BOX"}')).toThrow('a problem')
    expect(read('{"type":"FRAME","width":"wide"}')).toThrow('a problem')
    expect(() => parseForma('{"forma":1,')).toThrow('not valid JSON')
    expect(() => parseForma('{"forma":9,"pages":[{}]}')).toThrow('newer version')
  })

  test('gives a copied layer an id of its own', () => {
    const { flat, notes } = parseForma(
      '{"forma":1,"pages":[{"children":[{"id":"a","type":"RECTANGLE"},{"id":"a","type":"RECTANGLE"}]}]}'
    )
    expect(flat.size).toBe(4)
    expect(notes.some((note) => note.includes('repeated the id a'))).toBe(true)
  })
})

describe('changes', () => {
  test('any difference can be made and taken back, in a table and in a live graph', () => {
    for (let seed = 1; seed <= 150; seed++) {
      const random = seeded(seed)
      const graph = sample()
      const before = flattenGraph(graph)
      const live = buildGraph(before)
      for (let i = 0; i < 1 + random.int(12); i++) randomEdit(graph, random)
      const after = flattenGraph(graph, before)
      const changes = diffDocuments(before, after)
      expect(plain(applyChanges(before, changes))).toEqual(plain(after))
      expect(plain(applyChanges(after, invertChanges(changes)))).toEqual(plain(before))
      applyToGraph(live, changes, after)
      expect(serializeForma({ id: 'x', flat: flattenGraph(live), images: new Map() })).toBe(
        serializeForma({ id: 'x', flat: after, images: new Map() })
      )
    }
  })

  test('reading only touched layers again gives the same table as reading everything', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const random = seeded(seed)
      const graph = sample()
      let flat = flattenGraph(graph)
      const touched = new Set<string>()
      graph.onNodeEvents({
        created: (node) => touched.add(node.id),
        updated: (id) => touched.add(id),
        deleted: (id) => touched.add(id),
        reparented: (id) => touched.add(id),
        reordered: (id) => touched.add(id)
      })
      for (let i = 0; i < 6; i++) {
        touched.clear()
        randomEdit(graph, random)
        randomEdit(graph, random)
        const next = refreshFlat(graph, flat, touched)
        expect(plain(next)).toEqual(plain(flattenGraph(graph, flat)))
        flat = next
      }
    }
  })

  test('moving one layer changes only that layer', () => {
    const graph = sample()
    const before = flattenGraph(graph)
    const frame = graph.getChildren(graph.getPages()[0].id)[0]
    graph.insertChildAt(frame.childIds[4], frame.id, 0)
    expect(diffDocuments(before, flattenGraph(graph, before))).toHaveLength(1)
  })
})

describe('merge', () => {
  test('keeps both sides of 2,000 random pairs of edits, and stays a sound tree', () => {
    for (let seed = 1; seed <= 2000; seed++) {
      const random = seeded(seed)
      const base = flattenGraph(sample())
      const mine = buildGraph(base)
      const other = buildGraph(base)
      for (let i = 0; i < 1 + random.int(6); i++) randomEdit(mine, random)
      for (let i = 0; i < 1 + random.int(6); i++) randomEdit(other, random)
      const ours = flattenGraph(mine, base)
      const theirs = flattenGraph(other, base)
      const { merged, conflicts } = mergeDocuments(base, ours, theirs)
      sound(merged)
      const inConflict = new Set(conflicts.map(({ e }) => e))
      // Nothing changed here is ever lost.
      for (const change of diffDocuments(base, ours)) {
        if (change.f === '*' && change.to === undefined) continue
        expect(merged.has(change.e)).toBe(true)
        if (change.f !== '*') expect(merged.get(change.e)?.[change.f]).toEqual(change.to as never)
      }
      // What changed there is in the result or reported.
      for (const change of diffDocuments(base, theirs)) {
        if (inConflict.has(change.e) || !merged.has(change.e) || change.f === '*') continue
        if (ours.has(change.e) && base.has(change.e)) {
          const same =
            JSON.stringify(merged.get(change.e)?.[change.f]) === JSON.stringify(change.to)
          const mineToo =
            JSON.stringify(ours.get(change.e)?.[change.f]) !==
            JSON.stringify(base.get(change.e)?.[change.f])
          expect(same || mineToo).toBe(true)
        }
      }
    }
  })

  test('different properties of one layer merge; the same one keeps ours and asks', () => {
    const base = flattenGraph(sample())
    const id = [...base].find(([, entity]) => entity.name === 'Layer 0.1')?.[0] ?? ''
    const ours = applyChanges(base, [{ e: id, f: 'x', to: 5 }])
    const theirs = applyChanges(base, [{ e: id, f: 'text', to: 'New' }])
    expect(mergeDocuments(base, ours, theirs)).toMatchObject({ conflicts: [] })
    const clash = mergeDocuments(base, ours, applyChanges(base, [{ e: id, f: 'y', to: 9 }]))
    expect(clash.conflicts).toHaveLength(1)
    expect(clash.merged.get(id)?.x).toBe(5)
  })

  test('a frame removed there stays when something in it changed here', () => {
    const graph = sample()
    const base = flattenGraph(graph)
    const [frame] = graph.getChildren(graph.getPages()[0].id)
    const ours = applyChanges(base, [{ e: `n:${frame.childIds[0]}`, f: 'x', to: 77 }])
    graph.deleteNode(frame.id)
    const { merged, conflicts } = mergeDocuments(base, ours, flattenGraph(graph, base))
    expect(merged.get(`n:${frame.id}`)).toBeDefined()
    expect(conflicts.map(({ kind }) => kind)).toEqual(['removed-theirs'])
    sound(merged)
  })

  test('finds the old version a rewritten file came from', () => {
    const graph = sample()
    const versions = [flattenGraph(graph)]
    const random = seeded(5)
    for (let i = 0; i < 5; i++) {
      randomEdit(graph, random)
      versions.unshift(flattenGraph(graph, versions[0]))
    }
    const stale = versions[4]
    const text = [...stale].find(([, entity]) => entity.type === 'TEXT')?.[0] ?? ''
    const rewritten = applyChanges(stale, [{ e: text, f: 'text', to: 'From an old copy' }])
    expect(findStartingPoint(rewritten, versions)).toBe(stale)
  })
})

describe('taking one task back', () => {
  test('never touches what someone changed later, over 1,500 random histories', async () => {
    for (let seed = 1; seed <= 1500; seed++) {
      const random = seeded(seed)
      const graph = sample()
      const history = await FormaHistory.open(flattenGraph(graph), memoryStore())
      for (let i = 0; i < 10; i++) {
        for (let j = 0; j < 1 + random.int(3); j++) randomEdit(graph, random)
        const agent = i % 3 === 1
        history.record(flattenGraph(graph, history.current), {
          actor: { kind: agent ? 'agent' : 'person' },
          label: `Edit ${i}`,
          ...(agent ? { task: `task ${i}` } : {})
        })
      }
      const target = history.all.find((item) => item.actor.kind === 'agent')
      if (!target) continue
      const ids = history.taskOf(target.id)
      const { changes } = history.planRevert(ids)
      const after = applyChanges(history.current, changes)
      sound(after)
      const last = new Map<string, string>()
      for (const { id, changes: made } of history.all)
        for (const { e, f } of made) last.set(`${e}\n${f}`, id)
      for (const [key, id] of last) {
        if (ids.has(id)) continue
        const [e, f] = key.split('\n')
        if (f === '*' || !history.current.has(e)) continue
        expect(after.get(e)?.[f]).toEqual(history.current.get(e)?.[f] as never)
      }
    }
  })

  test('puts back what only the task changed', async () => {
    const base = flattenGraph(sample())
    const key = [...base].find(([, entity]) => entity.type === 'TEXT')?.[0] ?? ''
    const history = await FormaHistory.open(base, memoryStore())
    const agent = applyChanges(base, [
      { e: key, f: 'text', to: 'AI words' },
      { e: key, f: 'fontSize', to: 40 }
    ])
    history.record(agent, { actor: { kind: 'agent' }, label: 'AI', task: 't' })
    history.record(applyChanges(agent, [{ e: key, f: 'fontSize', to: 48 }]), {
      actor: { kind: 'person' },
      label: 'Font size'
    })
    const plan = planRevert(history.all, history.taskOf(history.all[0].id), history.current)
    const after = applyChanges(history.current, plan.changes)
    expect(after.get(key)?.text).toBe(base.get(key)?.text as never)
    expect(after.get(key)?.fontSize).toBe(48)
    expect(plan.kept).toHaveLength(1)
  })

  test('an undone edit does not count as a later one', async () => {
    const base = flattenGraph(sample())
    const key = [...base].find(([, entity]) => entity.type === 'TEXT')?.[0] ?? ''
    const history = await FormaHistory.open(base, memoryStore())
    const agent = applyChanges(base, [{ e: key, f: 'fontSize', to: 40 }])
    const made = history.record(agent, { actor: { kind: 'agent' }, label: 'AI' })
    const edit = history.record(applyChanges(agent, [{ e: key, f: 'fontSize', to: 50 }]), {
      actor: { kind: 'person' },
      label: 'Size'
    })
    history.record(agent, {
      actor: { kind: 'person' },
      label: 'Undo',
      reverts: edit?.id,
      exact: true
    })
    expect(history.planRevert(new Set([made?.id ?? ''])).changes).toHaveLength(1)
  })

  test('history survives a line cut short, and any version can be rebuilt', async () => {
    const graph = sample()
    const store = memoryStore()
    const history = await FormaHistory.open(flattenGraph(graph), store)
    const versions: [string, string][] = []
    const random = seeded(9)
    for (let i = 0; i < 20; i++) {
      randomEdit(graph, random)
      const made = history.record(flattenGraph(graph, history.current), {
        actor: { kind: 'person' },
        label: `${i}`
      })
      if (made) versions.push([made.id, JSON.stringify(plain(history.current))])
    }
    await history.flush()
    const text = serializeTransactions(await store.load())
    expect(parseTransactions(text.slice(0, -20)).length).toBe(versions.length - 1)
    for (const [id, version] of versions) {
      const rebuilt = history.versionAt(id)
      expect(rebuilt && JSON.stringify(plain(rebuilt)).length).toBe(version.length)
    }
  })
})

describe('locks', () => {
  const setup = () => {
    const graph = sample()
    const [frame] = graph.getChildren(graph.getPages()[0].id)
    const flat = applyChanges(flattenGraph(graph), [
      { e: `n:${frame.id}`, f: 'lock', to: { edit: ['text'], reason: 'Approved layout' } }
    ])
    return { flat, frame }
  }
  test('allow what they leave open and refuse the rest, with the reason', () => {
    const { flat, frame } = setup()
    const layer = `n:${frame.childIds[1]}`
    const { allowed, rejected } = checkLocks(flat, [
      { e: layer, f: 'text', to: 'New words' },
      { e: layer, f: 'x', to: 3 },
      { e: `n:${frame.id}`, f: 'lock' },
      { e: `n:${frame.childIds[0]}`, f: '*', from: {} }
    ])
    expect(allowed.map(({ f }) => f)).toEqual(['text'])
    expect(rejected).toHaveLength(3)
    expect(rejected[0].reason).toContain('Approved layout')
  })
  test('protecting colour refuses colour and nothing else', () => {
    const base = flattenGraph(sample())
    const [key] = [...base].find(([, entity]) => entity.type === 'TEXT') ?? ['']
    const result = checkLocks(
      base,
      [
        { e: key, f: 'fills', to: [] },
        { e: key, f: 'fontSize', to: 9 }
      ],
      ['colour']
    )
    expect(result.allowed.map(({ f }) => f)).toEqual(['fontSize'])
  })
})

test('an edit made to the file text merges with unsaved work from a one-layer document', async () => {
  const graph = new SceneGraph()
  const history = await FormaHistory.open(flattenGraph(graph), memoryStore())
  const options = { actor: { kind: 'person' as const }, label: 'Edit', join: false }
  const layer = graph.createNode('RECTANGLE', graph.getPages()[0].id, { name: 'Box', x: 10 })
  const drawn = flattenGraph(graph, history.current)
  history.record(drawn, options)
  const text = serializeForma({ id: 'a', flat: drawn, images: new Map() })
  graph.updateNode(layer.id, { x: 99 })
  history.record(flattenGraph(graph, history.current), options)
  const read = parseForma(text.replace('"Box"', '"Outside"')).flat
  const base = findStartingPoint(read, [...history.recentVersions()])
  expect(plain(base ?? new Map())).toEqual(plain(drawn))
  const result = mergeDocuments(drawn, history.current, carryOrder(read, drawn))
  expect(result.conflicts).toEqual([])
  expect(result.changes.map(({ f }) => f)).toEqual(['name'])
  expect(result.merged.get(`n:${layer.id}`)).toMatchObject({ name: 'Outside', x: 99 })
})

test('a version is what was there then, though two computers’ edits interleave', async () => {
  const base = flattenGraph(sample())
  const e = [...base].find(([, entity]) => entity.type === 'TEXT')?.[0] ?? ''
  const size = (id: string, from: number, to: number) => ({
    id,
    at: '',
    actor: { kind: 'person' as const },
    label: id,
    changes: [{ e, f: 'fontSize', from, to }]
  })
  const start = applyChanges(base, [{ e, f: 'fontSize', to: 10 }])
  // Both started from 10: one wrote 20, then the other 30, and 30 was kept when they met.
  const history = new FormaHistory(applyChanges(start, [{ e, f: 'fontSize', to: 30 }]))
  history.adopt(
    [size('1', 10, 20), size('2', 10, 30), size('3', 30, 40)],
    applyChanges(start, [{ e, f: 'fontSize', to: 40 }])
  )
  expect(history.versionAt('1')?.get(e)?.fontSize).toBe(20)
  expect(history.versionAt('2')?.get(e)?.fontSize).toBe(30)
  expect(history.versionAt('3')?.get(e)?.fontSize).toBe(40)
})

describe('regression fixes', () => {
  test('prepending before index 0 of a parsed file preserves order', () => {
    const graph = sample()
    const [frame] = graph.getChildren(graph.getPages()[0].id)
    const text = serializeForma({ id: 'ord', flat: flattenGraph(graph), images: new Map() })
    const parsed = parseForma(text).flat
    const existing = childrenOf(parsed).get(frame.id) ?? []
    expect(existing.length).toBeGreaterThanOrEqual(2)
    const reordered = ['new-first', ...existing]
    const keys = siblingKeys(frame.id, reordered, parsed)
    for (let i = 1; i < keys.length; i++) {
      expect(keys[i - 1] < keys[i]).toBe(true)
    }
  })

  test('planRevert prevents parent-child cycles and cancels ephemeral add+delete', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const b = graph.createNode('FRAME', page.id, { name: 'B' })
    const a = graph.createNode('FRAME', b.id, { name: 'A' })
    const base = flattenGraph(graph)
    const history = new FormaHistory(base)

    // T1: move A out of B to page
    graph.insertChildAt(a.id, page.id, 1)
    const afterT1 = flattenGraph(graph, history.current)
    const t1 = history.record(afterT1, { actor: { kind: 'agent' }, label: 'Move A', task: 't1' })
    // T2: move B inside A
    graph.insertChildAt(b.id, a.id, 0)
    const afterT2 = flattenGraph(graph, history.current)
    history.record(afterT2, { actor: { kind: 'person' }, label: 'Move B', join: false })

    const plan = history.planRevert(new Set([t1?.id ?? '']))
    const after = applyChanges(history.current, plan.changes)
    const place = after.get(`n:${a.id}`)?.[PLACE]
    expect(Array.isArray(place) ? place[0] : undefined).not.toBe(b.id)
    expect(plan.kept.some((item) => item.e === `n:${a.id}` && item.unit === 'place')).toBe(true)

    // Ephemeral layer created and deleted inside one task must not resurrect
    const g2 = new SceneGraph()
    const p2 = g2.getPages()[0]
    const h2 = new FormaHistory(flattenGraph(g2))
    const temp = g2.createNode('RECTANGLE', p2.id, { name: 'Temp' })
    const e1 = h2.record(flattenGraph(g2, h2.current), { actor: { kind: 'agent' }, label: 'Add', task: 'eph' })
    g2.deleteNode(temp.id)
    const e2 = h2.record(flattenGraph(g2, h2.current), { actor: { kind: 'agent' }, label: 'Del', task: 'eph' })
    const ephPlan = h2.planRevert(new Set([e1?.id ?? '', e2?.id ?? '']))
    expect(ephPlan.changes).toEqual([])
  })

  test('mergeDocuments builds complete conflict.theirs payloads and protects deleted base ids', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const box = graph.createNode('RECTANGLE', page.id, { name: 'Box', x: 10, y: 20 })
    const base = flattenGraph(graph)
    const key = `n:${box.id}`

    const ours = applyChanges(base, [{ e: key, f: 'x', from: 10, to: 50 }])
    const theirs = applyChanges(base, [{ e: key, f: 'y', from: 20, to: 99 }])
    const merged = mergeDocuments(base, ours, theirs)
    expect(merged.conflicts).toHaveLength(1)
    const resolved = applyChanges(merged.merged, merged.conflicts[0].theirs)
    expect(resolved.get(key)?.x).toBe(10)
    expect(resolved.get(key)?.y).toBe(99)

    // removed-ours conflict.theirs restores the entity
    const deleted = applyChanges(base, [{ e: key, f: '*', from: base.get(key) }])
    const rmOurs = mergeDocuments(base, deleted, theirs)
    expect(rmOurs.conflicts).toHaveLength(1)
    const restored = applyChanges(rmOurs.merged, rmOurs.conflicts[0].theirs)
    expect(restored.has(key)).toBe(true)
    expect(restored.get(key)?.y).toBe(99)
  })

  test('parseForma rejects malformed shorthand paints, base64, document, and variables', () => {
    expect(() =>
      parseForma('{"forma":1,"pages":[{"type":"CANVAS","children":[{"type":"RECTANGLE","strokes":"red"}]}]}')
    ).toThrow(FormaFormatError)
    expect(() =>
      parseForma('{"forma":1,"pages":[{"type":"CANVAS"}],"images":{"x":"%%%not-base64"}}')
    ).toThrow(FormaFormatError)
    expect(() =>
      parseForma('{"forma":1,"document":{"libraries":"bad"},"pages":[{"type":"CANVAS"}]}')
    ).toThrow(FormaFormatError)
    expect(() =>
      parseForma('{"forma":1,"variables":[{"id":"v1","type":"COLOR"}],"pages":[{"type":"CANVAS"}]}')
    ).toThrow(FormaFormatError)
  })

  test('parseTransactions rejects malformed JSONL lines and record removes cancelled entry after adopt', () => {
    expect(parseTransactions('{"id":"1","changes":[null],"actor":"bad"}\n')).toEqual([])
    const graph = new SceneGraph()
    const box = graph.createNode('RECTANGLE', graph.getPages()[0].id, { name: 'Box', x: 5 })
    const history = new FormaHistory(flattenGraph(graph))
    const key = `n:${box.id}`
    const first = history.record(applyChanges(history.current, [{ e: key, f: 'x', from: 5, to: 10 }]), {
      actor: { kind: 'person' },
      label: 'Move'
    })
    const remote = {
      id: 'zzzzzzzzz-remote',
      at: new Date().toISOString(),
      actor: { kind: 'person' as const, name: 'Remote' },
      label: 'Remote',
      changes: []
    }
    history.adopt([remote], history.current)
    const cancelled = history.record(applyChanges(history.current, [{ e: key, f: 'x', from: 10, to: 5 }]), {
      actor: { kind: 'person' },
      label: 'Move',
      join: true
    })
    expect(cancelled).toBeNull()
    expect(history.all.some((entry) => entry.id === remote.id)).toBe(true)
    expect(history.all.some((entry) => entry.id === first?.id)).toBe(false)
  })

  test('checkLocks rejects moves into refused frames, protect on additions, and mixed fill edits', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const locked = graph.createNode('FRAME', page.id, { name: 'Locked' })
    const loose = graph.createNode('RECTANGLE', page.id, { name: 'Loose' })
    const base = applyChanges(flattenGraph(graph), [
      { e: `n:${locked.id}`, f: 'lock', to: { edit: ['image'] } }
    ])
    const res = checkLocks(base, [
      { e: 'n:new-frame', f: '*', to: { type: 'FRAME', name: 'N', $place: [locked.id, 'a'] } },
      { e: `n:${loose.id}`, f: '$place', from: [page.id, 'a'], to: ['new-frame', 'b'] }
    ])
    expect(res.allowed).toEqual([])
    expect(res.rejected.some((item) => item.e === `n:${loose.id}`)).toBe(true)

    const added = checkLocks(
      base,
      [{ e: 'n:added', f: '*', to: { type: 'RECTANGLE', name: 'A', $place: [page.id, 'z'] } }],
      ['structure']
    )
    expect(added.allowed).toEqual([])

    const mixed = checkLocks(base, [
      {
        e: `n:${locked.id}`,
        f: 'fills',
        from: [{ type: 'SOLID', color: '#000000' }],
        to: [
          { type: 'SOLID', color: '#FFFFFF' },
          { type: 'IMAGE', imageHash: 'abc' }
        ]
      }
    ])
    expect(mixed.allowed).toEqual([])
  })

  test('applyToGraph handles ancestor/descendant swaps and doc fields', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const a = graph.createNode('FRAME', page.id, { name: 'A' })
    const b = graph.createNode('FRAME', a.id, { name: 'B' })
    const base = flattenGraph(graph)
    const target = applyChanges(base, [
      { e: `n:${b.id}`, f: '$place', from: [a.id, '!'], to: [page.id, '~'] },
      { e: `n:${a.id}`, f: '$place', from: [page.id, '!'], to: [b.id, '!'] },
      { e: 'doc', f: 'kind', from: 'design', to: 'slides' }
    ])
    applyToGraph(graph, diffDocuments(base, target), target)
    expect(graph.getNode(b.id)?.parentId).toBe(page.id)
    expect(graph.getNode(a.id)?.parentId).toBe(b.id)
    expect(graph.documentKind).toBe('slides')
  })
})
