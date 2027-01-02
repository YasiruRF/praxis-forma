import * as v from 'valibot'

import { randomHex } from '@open-pencil/std/random'

import { applyChanges, diffDocuments } from './diff'
import { documentAt, planRevert, type RevertPlan } from './revert'
import type { Actor, Change, FlatDocument, Transaction } from './types'

const actorSchema = v.object({
  kind: v.picklist(['person', 'agent', 'outside', 'system']),
  name: v.optional(v.string())
})

const changeSchema = v.object({
  e: v.string(),
  f: v.string(),
  from: v.optional(v.any()),
  to: v.optional(v.any())
})

const transactionSchema = v.object({
  id: v.string(),
  at: v.string(),
  actor: actorSchema,
  label: v.string(),
  task: v.optional(v.string()),
  reverts: v.optional(v.string()),
  exact: v.optional(v.boolean()),
  checkpoint: v.optional(v.string()),
  changes: v.array(changeSchema)
})

const transactionLineSchema = v.pipe(v.string(), v.parseJson(), transactionSchema)

/** A version that was written to the file, and the entries that led to it. */
export interface SavedVersion {
  flat: FlatDocument
  seen: ReadonlySet<string>
}

/** Where a document's history is kept: lines only ever added to, one transaction on each. */
export interface HistoryStore {
  /** Every transaction kept, from this computer and others, in any order. */
  load(): Promise<Transaction[]>
  append(transactions: readonly Transaction[]): Promise<void>
}

export function memoryStore(initial: readonly Transaction[] = []): HistoryStore {
  const kept = [...initial]
  return {
    load: async () => [...kept],
    append: async (transactions) => {
      for (const transaction of transactions) kept.push(transaction)
    }
  }
}

export function serializeTransactions(transactions: readonly Transaction[]): string {
  return transactions.map((transaction) => `${JSON.stringify(transaction)}\n`).join('')
}

/** Reads transactions, leaving out a line cut short by a crash or damaged since. */
export function parseTransactions(text: string): Transaction[] {
  return text.split('\n').flatMap((line) => {
    if (!line.startsWith('{')) return []
    const parsed = v.safeParse(transactionLineSchema, line)
    return parsed.success ? [parsed.output as Transaction] : []
  })
}

let lastTime = 0

/** Ids sort in the order they were made on one computer, and by clock across computers. */
export function newTransactionId(now = Date.now()): string {
  lastTime = Math.max(now, lastTime + 1)
  return `${lastTime.toString(36).padStart(9, '0')}-${randomHex(6)}`
}

export interface RecordOptions {
  actor: Actor
  label: string
  task?: string
  reverts?: string
  exact?: boolean
  /** Whether this carries on the newest entry; when not given, close repeats of one edit do. */
  join?: boolean
}

/** How long a person's repeated small edits of the same things join into one entry. */
const JOIN_WITHIN_MS = 4_000

/**
 * A document's whole history: who changed what, in order. It holds the document as it now is,
 * and any earlier one is worked out by taking transactions back.
 */
export class FormaHistory {
  private transactions: Transaction[] = []
  private pending: Transaction[] = []
  private writing: Promise<void> = Promise.resolve()
  private readonly listeners = new Set<() => void>()

  constructor(
    private document: FlatDocument,
    private readonly store: HistoryStore = memoryStore()
  ) {}

  /**
   * Loads what is kept. The document may have changed while no one was recording, as when it was
   * edited with the app closed; that difference is recorded as an outside edit.
   */
  static async open(document: FlatDocument, store: HistoryStore): Promise<FormaHistory> {
    const history = new FormaHistory(document, store)
    const seen = new Map<string, Transaction>()
    for (const transaction of await store.load()) seen.set(transaction.id, transaction)
    history.transactions = [...seen.values()].sort((a, b) => (a.id < b.id ? -1 : 1))
    return history
  }

  get all(): readonly Transaction[] {
    return this.transactions
  }

  get current(): FlatDocument {
    return this.document
  }

  /** The newest entry, while it is not yet kept and later edits may still join it. */
  get newestPending(): Transaction | undefined {
    return this.pending.at(-1)
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private announce() {
    for (const listener of this.listeners) listener()
  }

  /** Records what changed since the last recording; null when nothing did. */
  record(next: FlatDocument, { join, ...options }: RecordOptions): Transaction | null {
    const changes = diffDocuments(this.document, next)
    this.document = next
    if (changes.length === 0) return null
    const last = this.pending.at(-1)
    if (last && (join ?? canJoin(last, options, changes))) {
      const merged = diffDocuments(this.before(last), next)
      last.changes = merged
      last.at = new Date().toISOString()
      if (merged.length === 0) {
        this.pending.pop()
        const index = this.transactions.lastIndexOf(last)
        if (index >= 0) this.transactions.splice(index, 1)
        this.announce()
        return null
      }
      this.announce()
      return last
    }
    return this.add({ ...options, changes })
  }

  /** The document before `transaction`, which must be the newest. */
  private before(transaction: Transaction): FlatDocument {
    return this.joinBase.get(transaction) ?? this.document
  }
  private readonly joinBase = new WeakMap<Transaction, FlatDocument>()

  private add(fields: RecordOptions & { changes: Change[]; checkpoint?: string }): Transaction {
    const transaction: Transaction = {
      id: newTransactionId(),
      at: new Date().toISOString(),
      ...fields
    }
    this.joinBase.set(
      transaction,
      applyChanges(
        this.document,
        fields.changes.toReversed().map(({ e, f, from }) => ({ e, f, to: from }))
      )
    )
    this.transactions.push(transaction)
    this.pending.push(transaction)
    this.announce()
    return transaction
  }

  checkpoint(name: string, actor: Actor): Transaction {
    return this.add({ actor, label: name, checkpoint: name, changes: [] })
  }

  /**
   * Takes the entries not kept yet, for a save that writes them once the file is written. Nothing
   * joins them any more. Hand back the ones a failed save did not keep with `putBack`.
   */
  takePending(): Transaction[] {
    const batch = this.pending
    this.pending = []
    return batch
  }

  putBack(batch: readonly Transaction[]): void {
    this.pending = [...batch, ...this.pending]
  }

  /** Writes what is not kept yet, in order; the newest entry stops joining later edits. */
  flush(): Promise<void> {
    const batch = this.takePending()
    if (batch.length > 0) {
      const write = () => this.store.append(batch)
      this.writing = this.writing.then(write, write).catch((error: unknown) => {
        // Kept in memory to be written with the next batch rather than lost.
        this.putBack(batch)
        throw error
      })
    }
    return this.writing
  }

  /**
   * Adds what was recorded elsewhere, such as on a colleague's computer. The document itself does
   * not change; `document` is what it holds with those transactions in it.
   */
  adopt(transactions: readonly Transaction[], document: FlatDocument): Transaction[] {
    const known = new Set(this.transactions.map(({ id }) => id))
    const fresh = transactions.filter(({ id }) => !known.has(id))
    this.document = document
    if (fresh.length === 0) return []
    this.transactions = [...this.transactions, ...fresh].sort((a, b) => (a.id < b.id ? -1 : 1))
    this.announce()
    return fresh
  }

  /** Transactions that belong to one request to an agent, or just `id`. */
  taskOf(id: string): Set<string> {
    const transaction = this.transactions.find((item) => item.id === id)
    if (!transaction?.task) return new Set([id])
    return new Set(
      this.transactions.filter((item) => item.task === transaction.task).map((item) => item.id)
    )
  }

  planRevert(ids: ReadonlySet<string>): RevertPlan {
    return planRevert(this.transactions, ids, this.document)
  }

  /** The document as it was just after `id`. */
  versionAt(id: string): FlatDocument | null {
    const index = this.transactions.findIndex((item) => item.id === id)
    return index < 0 ? null : documentAt(this.transactions, index, this.document)
  }

  /**
   * Recent versions, newest first, for finding which one an outside edit started from. Given what
   * was last written to the file, only that and older ones: nobody outside saw anything newer.
   */
  *recentVersions(limit = 60, from?: SavedVersion): Generator<FlatDocument> {
    let document = from?.flat ?? this.document
    yield document
    const known = from
      ? this.transactions.filter(({ id }) => from.seen.has(id))
      : this.transactions
    const recent = known.slice(-limit).toReversed()
    for (const { changes } of recent) {
      if (changes.length === 0) continue
      document = applyChanges(
        document,
        changes.toReversed().map(({ e, f, from }) => ({ e, f, to: from }))
      )
      yield document
    }
  }
}

function canJoin(last: Transaction, next: RecordOptions, changes: readonly Change[]): boolean {
  if (last.checkpoint || last.reverts || next.reverts) return false
  if (last.actor.kind !== 'person' || next.actor.kind !== 'person') return false
  if (last.label !== next.label || Date.now() - Date.parse(last.at) > JOIN_WITHIN_MS) return false
  const touched = new Set(last.changes.map(({ e, f }) => `${e}\n${f}`))
  return changes.every(({ e, f }) => touched.has(`${e}\n${f}`))
}
