import { execFileSync } from 'node:child_process'
import { appendFile, mkdir, readdir, readFile } from 'node:fs/promises'
import { hostname, userInfo } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import {
  carryOrder,
  FormaHistory,
  parseForma,
  parseTransactions,
  replay,
  serializeForma,
  serializeTransactions,
  type Actor,
  type Entity,
  type FlatDocument,
  type RecordOptions,
  type Transaction
} from '@praxis/forma'
import * as v from 'valibot'

import { writeFileAtomic } from '@open-pencil/core/node/fs'

const cacheSchema = v.object({
  seen: v.array(v.string()),
  flat: v.array(v.tuple([v.string(), v.record(v.string(), v.any())]))
})
const cacheLineSchema = v.pipe(v.string(), v.parseJson(), cacheSchema)

/** Names this computer's command line in a shared history, apart from the app on the same one. */
function deviceName(): string {
  return `cli-${hostname()}`.replace(/[^A-Za-z0-9-]/g, '-').slice(0, 60)
}

function author(): Actor {
  let name: string
  try {
    name = execFileSync('git', ['config', 'user.name'], { encoding: 'utf8' }).trim()
  } catch {
    name = userInfo().username
  }
  return { kind: 'person', name: name || userInfo().username }
}

const readText = (path: string) => readFile(path, 'utf8').catch(() => null)

/**
 * A `.forma` file with its history, kept in a `.forma` folder beside it as the desktop app keeps
 * it. What changed in the file since either last saved it is recorded as an outside edit.
 */
export async function openForma(file: string) {
  const path = resolve(file)
  const parsed = parseForma(await readFile(path, 'utf8'))
  const { id } = parsed
  const folder = join(dirname(path), '.forma')
  const entriesFolder = join(folder, 'history', id)
  const cachePath = join(folder, 'cache', `${id}.json`)
  const names = await readdir(entriesFolder).catch((): string[] => [])
  const texts = await Promise.all(
    names
      .filter((name) => name.endsWith('.jsonl'))
      .map((name) => readText(join(entriesFolder, name)))
  )
  // Deduplicate by transaction ID because `.gitattributes` uses `merge=union` on history files.
  const byId = new Map<string, Transaction>()
  for (const text of texts) {
    for (const item of parseTransactions(text ?? '')) byId.set(item.id, item)
  }
  const transactions = [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : 1))
  const cached = await readText(cachePath)
  const parsedCache = cached ? v.safeParse(cacheLineSchema, cached) : null
  const saved = parsedCache?.success
    ? {
        seen: parsedCache.output.seen,
        flat: parsedCache.output.flat.map(
          ([key, entity]) => [key, entity as Entity] as [string, Entity]
        )
      }
    : null
  const seen = new Set(saved?.seen)
  const known = transactions.filter((item) => seen.has(item.id))
  const expected = saved ? replay(new Map(saved.flat), known, transactions) : parsed.flat
  const history = new FormaHistory(parsed.flat)
  history.adopt(transactions, expected)
  /** What the file held when it was last saved with its history. */
  const before = history.current
  history.record(carryOrder(parsed.flat, expected), {
    actor: { kind: 'outside' },
    label: 'Outside edit'
  })

  async function save() {
    const text = serializeForma({ id, flat: history.current, images: parsed.images })
    await writeFileAtomic(path, text, { symlink: 'follow' })
    const batch = history.takePending()
    await mkdir(entriesFolder, { recursive: true })
    await mkdir(dirname(cachePath), { recursive: true })
    if (batch.length > 0) {
      await appendFile(join(entriesFolder, `${deviceName()}.jsonl`), serializeTransactions(batch))
    }
    await writeFileAtomic(join(folder, '.gitignore'), 'cache/\n')
    const all = history.all.map((item) => item.id)
    await writeFileAtomic(cachePath, JSON.stringify({ seen: all, flat: [...history.current] }))
  }

  return {
    path,
    history,
    before,
    hasCache: saved !== null,
    /** What reading the file corrected or ignored. */
    notes: parsed.notes,
    /** Records `next` as the document, and writes it with its history. */
    async change(next: FlatDocument, options: Omit<RecordOptions, 'actor'>) {
      history.record(next, { ...options, actor: author(), join: false })
      await save()
    },
    async checkpoint(name: string) {
      history.checkpoint(name, author())
      await save()
    }
  }
}
