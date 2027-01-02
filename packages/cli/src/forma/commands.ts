import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, resolve } from 'node:path'

import {
  applyChanges,
  carryOrder,
  checkLocks,
  describeChanges,
  diffDocuments,
  entityName,
  FormaFormatError,
  groupHistory,
  mergeFormaTexts,
  parseForma,
  unitWords,
  WHOLE,
  type Change,
  type FlatDocument,
  type HistoryGroup
} from '@praxis/forma'
import { defineCommand } from 'citty'

import { writeFileAtomic } from '@open-pencil/core/node/fs'

import { openForma } from './document'
import { create, printPDF } from './make'
import { setUpProject } from './setup'

const file = { type: 'positional', description: 'A .forma file', required: true } as const
const json = { type: 'boolean', description: 'Output as JSON' } as const

const print = (text: string) => process.stdout.write(`${text}\n`)
const fail = (text: string) => {
  process.stderr.write(`${text}\n`)
  process.exitCode = 1
}

function changeLines(changes: readonly Change[], before: FlatDocument, after: FlatDocument) {
  return describeChanges(changes, before, after).map(
    ({ name, what, from, to }) =>
      `  ${name}: ${what}${to === undefined ? '' : ` ${from ?? 'default'} → ${to}`}`
  )
}

const layerName = (flat: FlatDocument, e: string) => {
  if (e === 'doc') return 'Document'
  const label = entityName(e, flat)
  return e.startsWith('n:') && label !== e.slice(2) ? `${label} (${e.slice(2)})` : label
}

/** The group an id from `forma log` names, whole or by how it ends. */
function findGroup(groups: readonly HistoryGroup[], id: string): HistoryGroup {
  const found = groups.filter((group) => group.entries.some((entry) => entry.id.endsWith(id)))
  if (found.length === 1) return found[0]
  throw new Error(
    found.length === 0
      ? `No history entry ends in ${id}. See forma log.`
      : `${id} fits several entries.`
  )
}

const shortId = (group: HistoryGroup) => group.id.slice(-8)

const log = defineCommand({
  meta: { name: 'log', description: 'List who changed what, newest first' },
  args: { file, json, limit: { type: 'string', description: 'How many entries', default: '30' } },
  async run({ args }) {
    const limit = Number(args.limit)
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error('--limit must be a positive whole number')
    }
    const { history } = await openForma(args.file)
    const groups = groupHistory(history.all).slice(0, limit)
    if (args.json) {
      print(
        JSON.stringify(groups.map(({ entries, ...group }) => ({ ...group, edits: entries.length })))
      )
      return
    }
    if (groups.length === 0) print('No history yet.')
    for (const group of groups) {
      print(
        `${shortId(group)}  ${group.at.slice(0, 16).replace('T', ' ')}  ${group.who}: ${group.title}`
      )
    }
  }
})

const diff = defineCommand({
  meta: {
    name: 'diff',
    description: 'Say in words how a file differs from its last save, or from another file'
  },
  args: {
    file,
    other: { type: 'positional', description: 'A file to compare with', required: false }
  },
  async run({ args }) {
    let before: FlatDocument
    let after: FlatDocument
    if (args.other) {
      before = parseForma(await readFile(args.file, 'utf8')).flat
      after = carryOrder(parseForma(await readFile(args.other, 'utf8')).flat, before)
    } else {
      const opened = await openForma(args.file)
      before = opened.before
      after = opened.history.current
    }
    const lines = changeLines(diffDocuments(before, after), before, after)
    print(lines.length > 0 ? lines.join('\n') : 'No differences.')
  }
})

const undo = defineCommand({
  meta: { name: 'undo', description: 'Take back one entry, keeping everything changed after it' },
  args: {
    file,
    id: { type: 'positional', description: 'An id from forma log', required: true },
    preview: { type: 'boolean', description: 'Say what would change, and change nothing' }
  },
  async run({ args }) {
    const document = await openForma(args.file)
    const { history } = document
    const group = findGroup(groupHistory(history.all), args.id)
    const ids = new Set(group.entries.map((entry) => entry.id))
    const plan = history.planRevert(ids)
    const before = history.current
    const next = applyChanges(before, plan.changes)
    for (const line of changeLines(plan.changes, before, next)) print(line)
    for (const { e, unit } of plan.kept) {
      const what = unit === WHOLE ? 'layer' : unitWords(unit)
      print(`  ${layerName(before, e)}: ${what} kept, as it was changed later`)
    }
    if (args.preview) return
    if (plan.changes.length === 0) {
      print('Nothing to undo.')
      return
    }
    await document.change(next, {
      label: `Undo: ${group.title}`,
      reverts: group.entries[0].id,
      exact: plan.kept.length === 0 && group.entries.length === 1
    })
    print(`Undid ${group.title}.`)
  }
})

const restore = defineCommand({
  meta: { name: 'restore', description: 'Go back to how the document was at an entry' },
  args: { file, id: { type: 'positional', description: 'An id from forma log', required: true } },
  async run({ args }) {
    const document = await openForma(args.file)
    const group = findGroup(groupHistory(document.history.all), args.id)
    const version = document.history.versionAt(group.id)
    if (!version) throw new Error('That version can no longer be worked out.')
    await document.change(version, { label: `Restore: ${group.title}` })
    print(`Restored ${group.title}. Later work stays in the history.`)
  }
})

const checkpoint = defineCommand({
  meta: { name: 'checkpoint', description: 'Name the current version' },
  args: { file, name: { type: 'positional', description: 'The name', required: true } },
  async run({ args }) {
    await (await openForma(args.file)).checkpoint(args.name)
    print(`Saved version “${args.name}”.`)
  }
})

const check = defineCommand({
  meta: {
    name: 'check',
    description: 'Check that a file reads, and that edits since its last save kept to its locks'
  },
  args: { file },
  async run({ args }) {
    let opened: Awaited<ReturnType<typeof openForma>>
    try {
      opened = await openForma(args.file)
    } catch (error) {
      if (!(error instanceof FormaFormatError)) throw error
      for (const problem of error.problems) fail(problem)
      if (error.problems.length === 0) fail(error.message)
      return
    }
    const { notes, before, history, hasCache } = opened
    for (const note of notes) print(`Note: ${note}`)
    if (!hasCache) {
      print('Note: no saved baseline cache was found; lock diff checks were skipped.')
    }
    const { rejected } = checkLocks(before, diffDocuments(before, history.current))
    for (const { e, kind, reason } of rejected)
      fail(`${layerName(before, e)}: ${kind} is locked. ${reason}`)
    if (!process.exitCode) print(`${basename(args.file)} is fine.`)
  }
})

const merge = defineCommand({
  meta: { name: 'merge', description: 'Merge two versions of a file, as Git calls it' },
  args: {
    base: { type: 'positional', description: 'The version both came from', required: true },
    ours: {
      type: 'positional',
      description: 'Your version, which the result replaces',
      required: true
    },
    theirs: { type: 'positional', description: 'The other version', required: true },
    path: { type: 'positional', description: 'The name to show', required: false }
  },
  async run({ args }) {
    // Two people can add one file, which then has no version in common and an empty base.
    const [base, ours, theirs] = await Promise.all(
      [args.base, args.ours, args.theirs].map((path) => readFile(path, 'utf8'))
    )
    let result: ReturnType<typeof mergeFormaTexts>
    try {
      result = mergeFormaTexts(base, ours, theirs)
    } catch (error) {
      if (!(error instanceof FormaFormatError)) throw error
      for (const problem of error.problems) fail(problem)
      if (error.problems.length === 0) fail(error.message)
      return
    }
    await writeFileAtomic(args.ours, result.text, { symlink: 'follow' })
    for (const { kind, e, unit } of result.conflicts) {
      const what = unit === WHOLE ? 'the layer' : unitWords(unit)
      const label = layerName(result.merged, e)
      const fallback = label === e.slice(2) ? layerName(result.theirs, e) : label
      const prefix = args.path ?? args.ours
      if (kind === 'removed-ours') {
        fail(`${prefix}: you removed ${fallback}, but they changed its ${what}. Yours was kept.`)
      } else if (kind === 'removed-theirs') {
        fail(`${prefix}: they removed ${fallback}, but you changed it. Yours was kept.`)
      } else if (kind === 'move-loop') {
        fail(`${prefix}: their move of ${fallback} would create a loop. Yours was kept.`)
      } else {
        fail(`${prefix}: both changed ${what} of ${fallback}. Yours was kept.`)
      }
    }
  }
})

const init = defineCommand({
  meta: {
    name: 'init',
    description: 'Set up a folder: Git merges .forma files, and agents learn how to work on them'
  },
  args: { folder: { type: 'positional', description: 'The folder', default: '.' } },
  async run({ args }) {
    const folder = resolve(args.folder)
    if (!existsSync(folder)) throw new Error(`There is no folder ${folder}`)
    let git = true
    try {
      execFileSync('git', ['rev-parse', '--git-dir'], { cwd: folder, stdio: 'ignore' })
    } catch {
      git = false
    }
    for (const line of await setUpProject(folder, git)) print(line)
  }
})

export const formaCommand = defineCommand({
  meta: { name: 'forma', description: 'Work on .forma files: history, undo, merging and setup' },
  subCommands: {
    new: create,
    print: printPDF,
    log,
    diff,
    undo,
    restore,
    checkpoint,
    check,
    merge,
    init
  }
})
