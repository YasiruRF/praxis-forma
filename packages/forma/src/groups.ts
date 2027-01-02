import { uniq } from 'es-toolkit'

import type { ActorKind, Transaction } from './types'

/** One line of the history: a request to an agent, a run of a person's edits, or one event. */
export interface HistoryGroup {
  /** The newest entry's id, which restoring goes back to. */
  id: string
  kind: ActorKind | 'checkpoint'
  who: string
  title: string
  at: string
  entries: Transaction[]
}

const PERSON_GAP_MS = 5 * 60_000

function who({ actor }: Transaction): string {
  if (actor.name) return actor.name
  return { person: 'You', agent: 'Agent', outside: 'Another program', system: 'Forma' }[actor.kind]
}

function belongs(group: HistoryGroup, older: Transaction): boolean {
  const oldest = group.entries[0]
  if (group.kind === 'checkpoint' || older.checkpoint || oldest.reverts || older.reverts) return false
  if (older.actor.kind === 'agent') {
    return oldest.task !== undefined && oldest.task === older.task
  }
  return (
    group.kind === 'person' &&
    older.actor.kind === 'person' &&
    who(older) === group.who &&
    Date.parse(oldest.at) - Date.parse(older.at) < PERSON_GAP_MS
  )
}

function titleOf(entries: readonly Transaction[]): string {
  const labels = uniq(entries.map(({ label }) => label))
  if (labels.length <= 2) return labels.join(', ')
  return `${labels.slice(0, 2).join(', ')} and ${labels.length - 2} more`
}

/** The history as a person reads it, newest first. */
export function groupHistory(all: readonly Transaction[]): HistoryGroup[] {
  const groups: HistoryGroup[] = []
  for (const entry of all.toReversed()) {
    // Sizes the layout worked out come with the edit that led to them.
    if (entry.actor.kind === 'system' && entry.label === 'Layout') continue
    const newest = groups.at(-1)
    if (newest && belongs(newest, entry)) {
      newest.entries.unshift(entry)
      continue
    }
    groups.push({
      id: entry.id,
      kind: entry.checkpoint ? 'checkpoint' : entry.actor.kind,
      who: who(entry),
      title: '',
      at: entry.at,
      entries: [entry]
    })
  }
  for (const group of groups) group.title = titleOf(group.entries)
  return groups
}
