import {
  parseTransactions,
  serializeTransactions,
  type Entity,
  type FlatDocument,
  type Transaction
} from '@praxis/forma'
import { invoke } from '@tauri-apps/api/core'
import type { DBSchema } from 'idb'
import * as v from 'valibot'

import { randomHex } from '@open-pencil/std/random'
import { isRecord } from '@open-pencil/std/records'

import { APP_DATABASE_NAMES, connectAppDatabase, defineAppDatabase } from '@/app/storage/idb'
import { isTauri } from '@/app/tauri/env'

/** What this computer last wrote to a document's file, and the history entries that led there. */
export interface SavedState {
  flat: FlatDocument
  seen: ReadonlySet<string>
  /** Clashes the person had not decided yet, as the session keeps them. */
  conflicts?: readonly unknown[]
}

const savedStateSchema = v.object({
  flat: v.array(v.tuple([v.string(), v.record(v.string(), v.any())])),
  seen: v.array(v.string()),
  conflicts: v.optional(v.array(v.unknown()))
})

const savedLineSchema = v.pipe(v.string(), v.parseJson(), savedStateSchema)

export interface KeptHistory {
  transactions: Transaction[]
  saved: SavedState | null
}

/** Where a document's history is kept between sessions. */
export interface HistoryPlace {
  /** Names the place, so a document saved elsewhere is noticed. */
  key: string
  load(): Promise<KeptHistory>
  /** Adds `transactions` and notes what the file now holds. */
  save(transactions: readonly Transaction[], saved: SavedState): Promise<void>
}

const DEVICE_KEY = 'praxis-forma:device'

/** This computer's own name in a shared history, so two computers never write one file. */
function deviceId(): string {
  try {
    const kept = localStorage.getItem(DEVICE_KEY)
    if (kept) return kept
    const made = randomHex(8)
    localStorage.setItem(DEVICE_KEY, made)
    return made
  } catch {
    return 'this-device'
  }
}

function writeSaved({ flat, seen, conflicts = [] }: SavedState): string {
  return JSON.stringify({ conflicts, seen: [...seen], flat: [...flat] })
}

function readSaved(text: string | null | undefined): SavedState | null {
  if (!text) return null
  const parsed = v.safeParse(savedLineSchema, text)
  if (!parsed.success) return null
  const entries = parsed.output.flat.map(
    ([key, entity]) => [key, entity as Entity] as [string, Entity]
  )
  return {
    flat: new Map(entries),
    seen: new Set(parsed.output.seen),
    conflicts: parsed.output.conflicts
  }
}

function conflictKey(item: unknown): string | null {
  if (!isRecord(item)) return null
  return typeof item.e === 'string' && typeof item.unit === 'string'
    ? `${item.e}\n${item.unit}`
    : null
}

/** A kept state with `conflicts` added (deduplicated by layer/unit), synthesized when `cache` is absent. */
export function withConflicts(
  cache: string | null,
  conflicts: readonly unknown[],
  merged?: FlatDocument
): string | null {
  const saved = readSaved(cache) ?? (merged ? { flat: merged, seen: new Set<string>() } : null)
  if (!saved) return null
  const incoming = new Set(conflicts.map(conflictKey).filter((key): key is string => key !== null))
  const kept = (saved.conflicts ?? []).filter((item) => {
    const key = conflictKey(item)
    return key === null || !incoming.has(key)
  })
  return writeSaved({
    ...saved,
    flat: merged ?? saved.flat,
    conflicts: [...kept, ...conflicts]
  })
}

interface Sidecar {
  history: string[]
  cache: string | null
}

/** Desktop: a `.forma` folder beside the document, which a Git repository can carry. */
function besideFile(path: string, id: string): HistoryPlace {
  return {
    key: path,
    async load() {
      const sidecar = await invoke<Sidecar>('read_forma_sidecar', { document: path, id })
      return {
        transactions: sidecar.history.flatMap(parseTransactions),
        saved: readSaved(sidecar.cache)
      }
    },
    save: (transactions, saved) =>
      invoke('write_forma_sidecar', {
        document: path,
        id,
        device: deviceId(),
        history: serializeTransactions(transactions),
        cache: writeSaved(saved)
      })
  }
}

interface HistoryDatabase extends DBSchema {
  transactions: { key: [string, string]; value: Transaction & { document: string } }
  saved: { key: string; value: string }
}

const historyDatabase = defineAppDatabase<HistoryDatabase>({
  name: APP_DATABASE_NAMES.formaHistory,
  version: 1,
  callbacks: {
    upgrade(database) {
      database.createObjectStore('transactions', { keyPath: ['document', 'id'] })
      database.createObjectStore('saved')
    }
  }
})

const database = connectAppDatabase(historyDatabase)

/** Browser: a page cannot write beside a file it was handed, so the browser keeps the history. */
function inBrowser(id: string): HistoryPlace {
  return {
    key: `browser:${id}`,
    async load() {
      const open = await database.open()
      const range = IDBKeyRange.bound([id, ''], [id, '\uffff'])
      const rows = await open.getAll('transactions', range)
      return {
        transactions: rows.map(({ document: _document, ...transaction }) => transaction),
        saved: readSaved(await open.get('saved', id))
      }
    },
    async save(transactions, saved) {
      const open = await database.open()
      const write = open.transaction(['transactions', 'saved'], 'readwrite')
      for (const transaction of transactions) {
        void write.objectStore('transactions').put({ ...transaction, document: id })
      }
      void write.objectStore('saved').put(writeSaved(saved), id)
      await write.done
    }
  }
}

export function historyPlace(path: string | null, id: string): HistoryPlace {
  return path && isTauri() ? besideFile(path, id) : inBrowser(id)
}
