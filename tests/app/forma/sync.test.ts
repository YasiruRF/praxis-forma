import { describe, expect, test } from 'bun:test'

import {
  applyChanges,
  flattenGraph,
  parseForma,
  serializeForma,
  type FlatDocument
} from '@praxis/forma'

import { SceneGraph } from '@open-pencil/scene-graph'

import type { OpenConflict } from '@/app/forma/conflicts'
import { commitMessage, githubPage, goesAlong, groupFiles } from '@/app/forma/sync/files'
import { mergeDesign } from '@/app/forma/sync/merge'
import { SyncError, type NativeSync, type ProjectStatus } from '@/app/forma/sync/native'
import { createFormaSync, type SyncActions } from '@/app/forma/sync/session'

function poster() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const title = graph.createNode('TEXT', page.id, { name: 'Title', text: 'Open day' })
  const flat = flattenGraph(graph)
  const text = (next: FlatDocument, id = 'abc') =>
    serializeForma({ id, flat: next, images: new Map() })
  const set = (fields: Record<string, number | string>) =>
    applyChanges(
      flat,
      Object.entries(fields).map(([f, to]) => ({ e: `n:${title.id}`, f, to }))
    )
  return { flat, text, set, title: `n:${title.id}` }
}

const clash = (base: string, ours: string, theirs: string) => ({
  path: 'poster.forma',
  base,
  ours,
  theirs,
  cache: null
})

describe('merging a design', () => {
  test('keeps both sides, and lists what only a person can decide', () => {
    const { flat, text, set, title } = poster()
    const merged = mergeDesign(
      clash(
        text(flat),
        text(set({ rotation: 10, text: 'Ours' })),
        text(set({ name: 'Heading', text: 'Theirs' }))
      )
    )
    const layer = parseForma(merged?.text ?? '').flat.get(title)
    expect(layer).toMatchObject({ rotation: 10, name: 'Heading', text: 'Ours' })
    expect(merged?.conflicts).toHaveLength(1)
    expect(merged?.conflicts[0]).toMatchObject({ e: title, kind: 'both-changed' })
    expect(merged?.conflicts[0].theirs[0].to).toBe('Theirs')
    expect(merged?.conflicts[0].ours[0].to).toBe('Ours')
  })

  test('leaves two documents that share a name, and files that do not read, to the person', () => {
    const { flat, text, set } = poster()
    expect(mergeDesign(clash('', text(flat), text(set({ x: 1 }), 'other')))).toBeNull()
    expect(mergeDesign(clash(text(flat), text(flat), 'not a design'))).toBeNull()
  })
})

describe('what goes along', () => {
  const file = (path: string, state: 'new' | 'changed' | 'deleted' = 'new') => ({ path, state })

  test('a new file waits for the person unless it is a design or its history', () => {
    expect(goesAlong(file('posters/a.forma'))).toBe(true)
    expect(goesAlong(file('posters/.forma/history/abc/me.jsonl'))).toBe(true)
    expect(goesAlong(file('.agents/skills/brand/SKILL.md'))).toBe(true)
    expect(goesAlong(file('.env'))).toBe(false)
    expect(goesAlong(file('invoice.pdf'))).toBe(false)
    expect(goesAlong(file('logo.svg', 'changed'))).toBe(true)
  })

  test('a commit says what changed', () => {
    expect(commitMessage([file('a/Poster.forma'), file('.gitattributes')])).toBe('Add Poster')
    expect(commitMessage([file('A.forma'), file('B.forma', 'changed')])).toBe('Update A and B')
    expect(commitMessage([file('logo.svg', 'deleted')])).toBe('Remove logo.svg')
    expect(commitMessage([file('.forma/history/a/b.jsonl')])).toBe('Update design history')
    expect(groupFiles([file('.env')]).others).toHaveLength(1)
  })

  test('finds the project’s page', () => {
    expect(githubPage('git@github.com:praxis/posters.git')).toBe(
      'https://github.com/praxis/posters'
    )
    expect(githubPage('https://github.com/praxis/posters.git')).toBe(
      'https://github.com/praxis/posters'
    )
    expect(githubPage('https://gitlab.com/praxis/posters')).toBeNull()
  })
})

/** A folder with one open design, on a made-up Git that notes what it is asked. */
function project(over: Partial<NativeSync> = {}) {
  const calls: string[] = []
  const said: string[] = []
  const conflicts: OpenConflict[] = []
  const state: ProjectStatus = {
    folder: '/work',
    repository: true,
    branch: 'main',
    address: 'https://github.com/praxis/posters.git',
    ahead: 0,
    behind: 0,
    files: [
      { path: 'poster.forma', state: 'changed' },
      { path: '.env', state: 'new' }
    ],
    moreFiles: false,
    signed: true
  }
  const nothing = { ours: 'a', theirs: 'a', behind: 0, clashes: [] }
  const native: NativeSync = {
    status: async () => ({ ...state }),
    locate: async () => ({ folder: '/work', path: 'poster.forma' }),
    sign: async () => {
      state.signed = true
      return null
    },
    commit: async (_document, paths, message) => {
      calls.push(`commit ${paths.join(',')}: ${message}`)
      state.files = state.files.filter(({ path }) => !paths.includes(path))
      state.ahead++
      return null
    },
    fetch: async () => nothing,
    merge: async () => [],
    push: async () => {
      calls.push('push')
      state.ahead = 0
      return null
    },
    connect: async () => null,
    clone: async () => ({ folder: '', designs: [] }),
    ...over
  }
  let unsaved = true
  const document = {
    getDocumentFilePath: () => '/work/poster.forma',
    hasUnsavedChanges: () => unsaved,
    forma: {
      conflicts: { value: conflicts },
      expectTeamMerge: () => void calls.push('expect'),
      addConflicts: (more: OpenConflict[]) => void conflicts.push(...more)
    }
  } as unknown as Parameters<typeof createFormaSync>[0]
  const note = (text: string) => {
    said.push(text)
    return undefined as never
  }
  const actions: SyncActions = {
    native,
    openDocuments: () => [document],
    save: async () => {
      calls.push('save')
      unsaved = false
    },
    toast: { info: note, warning: note }
  }
  return { sync: createFormaSync(document, actions), calls, said, conflicts, state }
}

describe('syncing', () => {
  test('saves, commits what is ticked, and sends it', async () => {
    const { sync, calls, said } = project()
    await sync.refreshQuietly()
    await sync.sync()
    expect(calls).toEqual(['save', 'commit poster.forma: Update poster', 'push'])
    expect(said).toEqual(['Synced: 1 commit sent.'])
    expect(sync.problem.value).toBeNull()
  })

  test('merges what a teammate sent first, and looks again when they were quicker', async () => {
    const { flat, text, set } = poster()
    let looks = 0
    let pushes = 0
    const merges: string[] = []
    const { sync, said, conflicts } = project({
      fetch: async () => {
        looks++
        return {
          ours: 'a',
          theirs: `b${looks}`,
          behind: 1,
          clashes: [
            clash(text(flat), text(set({ text: 'Ours' })), text(set({ text: `Theirs ${looks}` })))
          ]
        }
      },
      merge: async (_document, { theirs, merged }) => {
        merges.push(`${theirs} ${merged.map(({ path }) => path).join()}`)
        return []
      },
      push: async () => {
        if (++pushes === 1) throw new SyncError('behind', 'rejected')
        return null
      }
    })
    await sync.refreshQuietly()
    await sync.sync()
    expect(merges).toEqual(['b1 poster.forma', 'b2 poster.forma'])
    expect(pushes).toBe(2)
    expect(conflicts).toHaveLength(2)
    expect(said[0]).toContain('changed the same thing in poster.')
  })

  test('asks for a name first, then goes on with the sync', async () => {
    const { sync, calls, state } = project()
    state.signed = false
    await sync.refreshQuietly()
    await sync.sync()
    expect(sync.problem.value?.code).toBe('identity')
    expect(calls).not.toContain('push')
    await sync.sign('Ada', 'ada@example.com')
    expect(sync.problem.value).toBeNull()
    expect(calls.at(-1)).toBe('push')
  })

  test('stops for files only a person can choose between, without sending anything', async () => {
    const { sync, calls } = project({
      fetch: async () => ({ ours: 'a', theirs: 'b', behind: 1, clashes: [] }),
      merge: async (_document, { choices }) =>
        choices['logo.svg'] ? [] : [{ path: 'logo.svg', ours: true, theirs: true }]
    })
    await sync.refreshQuietly()
    await sync.sync()
    expect(sync.undecided.value).toHaveLength(1)
    expect(calls).not.toContain('push')
    sync.choices.value = { 'logo.svg': 'theirs' }
    await sync.sync()
    expect(sync.undecided.value).toHaveLength(0)
    expect(calls.at(-1)).toBe('push')
  })

  test('commits without sending, and keeps a failure for the panel', async () => {
    const { sync, calls } = project({
      push: async () => {
        throw { code: 'sign-in', message: 'no' }
      }
    })
    await sync.refreshQuietly()
    await sync.commit()
    expect(calls).toEqual(['save', 'commit poster.forma: Update poster'])
    await sync.push()
    expect(sync.problem.value?.code).toBe('sign-in')
    expect(sync.busy.value).toBeNull()
  })

  test('saves open designs on cold-start pull before status is loaded and synthesizes closed conflict cache', async () => {
    const { flat, text, set } = poster()
    let writtenCache: string | null = null
    const closedClash = {
      path: 'other.forma',
      base: text(flat),
      ours: text(set({ text: 'Mine' })),
      theirs: text(set({ text: 'Theirs' })),
      cache: null
    }
    const { sync, calls } = project({
      fetch: async () => ({ ours: 'a', theirs: 'b', behind: 1, clashes: [closedClash] }),
      merge: async (_document, { merged }) => {
        writtenCache = merged[0]?.cache ?? null
        return []
      }
    })
    // Intentionally do NOT call refreshQuietly() first.
    await sync.pull()
    expect(calls).toContain('save')
    expect(writtenCache).not.toBeNull()
    expect(writtenCache ?? '').toContain('Theirs')
  })
})
