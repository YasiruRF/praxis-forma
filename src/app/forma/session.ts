import {
  applyChanges,
  applyToGraph,
  buildGraph,
  carryOrder,
  checkLocks,
  describeChanges,
  diffDocuments,
  findStartingPoint,
  flattenGraph,
  FormaHistory,
  invertChanges,
  mergeDocuments,
  parseForma,
  parseLock,
  refreshFlat,
  replay,
  unitOf,
  WHOLE,
  type Actor,
  type Change,
  type DescribedChange,
  type FlatDocument,
  type RecordOptions,
  type RejectedChange,
  type RevertPlan,
  type Transaction
} from '@praxis/forma'
import { delay as wait } from 'es-toolkit'
import { computed, ref, shallowRef } from 'vue'

import type { Editor } from '@open-pencil/core'
import { hasReaderSession, populateAllFigPages } from '@open-pencil/core/io/formats/fig'
import { formaDocuments, writeFormaText } from '@open-pencil/core/io/formats/forma'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { createMutex } from '@open-pencil/std/async'
import { randomHex } from '@open-pencil/std/random'

import { useCollabIdentity } from '@/app/collab/identity'
import { ensureGraphFonts } from '@/app/editor/fonts'
import { listConflicts, pickCurrent, type OpenConflict } from '@/app/forma/conflicts'
import {
  historyPlace,
  type HistoryPlace,
  type KeptHistory,
  type SavedState
} from '@/app/forma/store'

/** What an opened file brought besides its layers; see `readFormaForOpening`. */
export interface OpenedForma {
  place: HistoryPlace
  kept: KeptHistory
  /** The file as it reads, before layout works out any size. */
  file: FlatDocument
}

const opened = new WeakMap<SceneGraph, OpenedForma>()

/** Notes what an opened file brought, for the session of the editor that will show it. */
export function noteOpenedForma(graph: SceneGraph, forma: OpenedForma): void {
  opened.set(graph, forma)
}

/** A gap this long between an outside agent's calls starts another task. */
const AGENT_TASK_GAP_MS = 120_000

/** How long changes outside an undo step may still be followed by more, as fonts load. */
const SETTLE_MS = 400

/** How long a sync's change of the file may take to be noticed here. */
const SYNC_ARRIVES_MS = 10_000

/** How long `idle()` waits between checks for an in-progress edit or drag to finish. */
const IDLE_POLL_MS = 100

const AGENT_LABEL = /^(AI|Agent|WebMCP|MCP): /

/** A tool's name as a person reads it: `set_fill` is “Set fill”. */
function toolWords(label: string): string {
  const words = label.replace(AGENT_LABEL, '').replaceAll('_', ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export class LockedError extends Error {
  constructor(rejected: readonly RejectedChange[], document: FlatDocument) {
    const lines = rejected.slice(0, 5).map(({ e, kind, reason }) => {
      const name = document.get(e)?.name
      const layer = typeof name === 'string' && name ? `“${name}” (${e.slice(2)})` : e.slice(2)
      return `${layer}: cannot change its ${kind}. ${reason}`
    })
    super(
      `Nothing was changed, because this edit touches locked layers. ${lines.join(' ')} ` +
        'Leave those layers as they are, or ask the person to unlock them.'
    )
    this.name = 'LockedError'
  }
}

export type FormaSession = ReturnType<typeof createFormaSession>

/** Records one editor's document as it changes, and brings in what others change in its file. */
export function createFormaSession(editor: Editor) {
  const history = shallowRef<FormaHistory | null>(null)
  /** Counts changes to the history, for what shows it. */
  const revision = ref(0)
  const conflicts = shallowRef<OpenConflict[]>([])
  const panelOpen = ref(false)
  /** Whether the panel asks for a version's name, as File → Name This Version does. */
  const naming = ref(false)
  const syncOpen = ref(false)
  const identity = useCollabIdentity()

  /** Layers changed since the last recording: by an edit, and those only layout sized. */
  let authored = new Set<string>()
  let laidOut = new Set<string>()
  /** Which entry records each undo step, and each undo of one. */
  let entryOfStep = new Map<string, string>()
  let undoOfStep = new Map<string, string>()
  /** Set while this session makes a change of its own, which says how it is recorded. */
  let own: RecordOptions | null = null
  let place: HistoryPlace | null = null
  /** What the file held when this session last read or wrote it. */
  let saved: SavedState | null = null
  let agent: { task: string; name: string; at: number } | null = null
  /** What a sync is about to write to the file: the team's work, merged with this document's. */
  let teamMerge: string | null = null
  /** Until when a change of the file is taken for a sync's, which says itself what it brought. */
  let syncedUntil = 0
  let disposed = false
  const mutex = createMutex()
  let settling: ReturnType<typeof setTimeout> | undefined
  let stopHistory: () => void = () => undefined

  const person = (): Actor =>
    identity.hasChosenName.value
      ? { kind: 'person', name: identity.name.value }
      : { kind: 'person' }

  function start(graph: SceneGraph) {
    clearTimeout(settling)
    stopHistory()
    authored = new Set()
    laidOut = new Set()
    entryOfStep = new Map()
    undoOfStep = new Map()
    conflicts.value = []
    agent = null
    teamMerge = null
    syncedUntil = 0
    const from = opened.get(graph)
    opened.delete(graph)
    place = from?.place ?? null
    saved = null
    // A .fig loads its pages as they are shown, so its history starts once it is saved as .forma.
    if (hasReaderSession(graph)) {
      history.value = null
      revision.value++
      return
    }
    const flat = flattenGraph(graph, formaDocuments.get(graph)?.flat)
    const id = formaDocuments.get(graph)?.id
    if (id) formaDocuments.set(graph, { id, flat })
    else formaDocuments.adopt(graph, flat)
    const made = new FormaHistory(from?.file ?? flat)
    if (from) {
      const { saved: last } = from.kept
      const byId = new Map<string, Transaction>()
      for (const item of from.kept.transactions) byId.set(item.id, item)
      const transactions = [...byId.values()].toSorted((a, b) => (a.id < b.id ? -1 : 1))
      const known = transactions.filter((item) => last?.seen.has(item.id))
      // What the file should say: what this computer saved, with what others recorded since.
      const expected = last ? replay(last.flat, known, transactions) : from.file
      made.adopt(transactions, expected)
      made.record(carryOrder(from.file, expected), {
        actor: { kind: 'outside' },
        label: 'Outside edit'
      })
      conflicts.value = [...((last?.conflicts ?? []) as OpenConflict[])]
      saved = { flat: made.current, seen: new Set(made.all.map((item) => item.id)) }
      made.record(flat, { actor: { kind: 'system' }, label: 'Layout' })
    }
    history.value = made
    stopHistory = made.onChange(() => revision.value++)
    revision.value++
  }

  function readChanges(): { next: FlatDocument; onlyLayout: boolean } | null {
    const current = history.value
    if (!current || authored.size + laidOut.size === 0) return null
    const onlyLayout = authored.size === 0
    const touchedLayers = new Set([...authored, ...laidOut])
    let next: FlatDocument
    try {
      next = refreshFlat(editor.graph, current.current, touchedLayers)
    } catch (error) {
      // An edit never fails over its history: the layers stay noted, so the next entry has them.
      console.error('[Forma] Could not record an edit:', error)
      return null
    }
    authored = new Set()
    laidOut = new Set()
    return { next, onlyLayout }
  }

  function commit(options: RecordOptions): Transaction | null {
    const current = history.value
    if (!current) return null
    // Variables and document settings change without touching a layer.
    authored.add(editor.graph.rootId)
    const read = readChanges()
    const entry = read && current.record(read.next, options)
    if (read) remember(read.next)
    return entry
  }

  function remember(flat: FlatDocument) {
    const known = formaDocuments.get(editor.graph)
    if (known) formaDocuments.set(editor.graph, { id: known.id, flat })
  }

  /** Records what changed outside any undo step, such as sizes once a font loaded. */
  function settle() {
    clearTimeout(settling)
    if (editor.undo.isRecording || editor.undo.isDrafting || editor.state.editingTextId) return
    const read = readChanges()
    if (!read) return
    history.value?.record(
      read.next,
      read.onlyLayout
        ? { actor: { kind: 'system' }, label: 'Layout', join: false }
        : { actor: person(), label: 'Edit', join: false }
    )
    remember(read.next)
  }

  function touched(id: string) {
    if (!history.value) return
    if (editor.graph.isApplyingLayout) laidOut.add(id)
    else authored.add(id)
    clearTimeout(settling)
    settling = setTimeout(settle, SETTLE_MS)
  }

  function optionsFor(label: string): RecordOptions {
    if (own) return own
    if (AGENT_LABEL.test(label)) {
      return {
        actor: { kind: 'agent', name: agent?.name },
        label: toolWords(label),
        task: agent?.task,
        join: false
      }
    }
    return { actor: person(), label, join: false }
  }

  const stops = [
    editor.onEditorEvent('node:created', (node) => touched(node.id)),
    editor.onEditorEvent('node:updated', touched),
    editor.onEditorEvent('node:deleted', touched),
    editor.onEditorEvent('node:reparented', touched),
    editor.onEditorEvent('node:reordered', touched),
    editor.onEditorEvent('graph:replaced', start),
    editor.onEditorEvent('history:changed', (change, step) => {
      const current = history.value
      if (!current || !step) return
      if (change === 'record') {
        const entry = commit(optionsFor(step.label))
        if (entry) entryOfStep.set(step.id, entry.id)
      } else if (change === 'join' || change === 'drop') {
        const same = entryOfStep.get(step.id) === current.newestPending?.id
        const entry = commit({ ...optionsFor(step.label), join: same })
        if (entry && !same) entryOfStep.set(step.id, entry.id)
      } else if (change === 'undo') {
        const reverts = entryOfStep.get(step.id)
        const words = AGENT_LABEL.test(step.label) ? toolWords(step.label) : step.label
        const label = `Undo: ${words}`
        const entry = commit({ actor: person(), label, reverts, exact: true, join: false })
        if (entry) undoOfStep.set(step.id, entry.id)
      } else if (change === 'redo') {
        const reverts = undoOfStep.get(step.id)
        const words = AGENT_LABEL.test(step.label) ? toolWords(step.label) : step.label
        commit({ actor: person(), label: `Redo: ${words}`, reverts, exact: true, join: false })
      }
    })
  ]

  const isDisposed = () => disposed

  /** Waits out a drag, a tool's edit, or typing, so nothing lands in the middle of it. */
  async function idle(graph: SceneGraph) {
    const { undo } = editor
    while (
      !isDisposed() &&
      editor.graph === graph &&
      (undo.isRecording || undo.isDrafting || editor.state.editingTextId)
    ) {
      await wait(IDLE_POLL_MS)
    }
  }

  /** Makes `changes` in the open document as one undo step, laid out and with its fonts loaded. */
  async function apply(changes: readonly Change[], target: FlatDocument, options: RecordOptions) {
    const { graph } = editor
    settle()
    own = { ...options, join: false }
    let relayout: () => void = () => undefined
    try {
      const done = await editor.recordEditAsync({ label: options.label, selection: 'keep' }, () =>
        editor.runMutationWithLayout(
          () => applyToGraph(graph, changes, target),
          editor.state.currentPageId
        )
      )
      relayout = done.relayout
    } finally {
      own = null
    }
    const texts = [...new Set(changes.map(({ e }) => e.slice(2)))].filter(
      (id) => graph.getNode(id)?.type === 'TEXT'
    )
    if (texts.length > 0 && (await ensureGraphFonts(graph, texts, editor.renderer))) {
      if (editor.graph === graph) relayout()
    }
    editor.requestRender()
  }

  /** Whether the document keeps its history: not while it is a .fig, whose pages load as shown. */
  const recording = computed(() => {
    void revision.value
    return history.value !== null
  })

  /**
   * The document's text for its file, with a way to note that it was written. `path` is where it
   * goes; saved to a second file, a document becomes one of its own, with its history copied.
   */
  function prepareSave(path: string | null) {
    if (hasReaderSession(editor.graph)) populateAllFigPages(editor.graph)
    if (!history.value) {
      formaDocuments.adopt(editor.graph, flattenGraph(editor.graph))
      const made = new FormaHistory(formaDocuments.get(editor.graph)?.flat ?? new Map())
      history.value = made
      stopHistory = made.onChange(() => revision.value++)
    }
    settle()
    const current = history.value
    const { graph } = editor
    const previousKnown = formaDocuments.get(graph)
    const previousId = previousKnown?.id ?? formaDocuments.adopt(graph, current.current)
    const previousPlace = place
    const previousSaved = saved
    const originalPending = current.takePending()
    let id = previousId
    let target = historyPlace(path, id)
    let batch = originalPending
    const moved = place !== null && place.key !== target.key
    if (moved) {
      id = randomHex(12)
      formaDocuments.set(graph, { id, flat: current.current })
      target = historyPlace(path, id)
      batch = [...current.all]
    }
    const text = writeFormaText(graph)
    const flat = formaDocuments.get(graph)?.flat ?? current.current
    const seen = new Set(current.all.map((item) => item.id))
    return {
      text,
      /** The file is written: keeps the history that led to it. */
      async written() {
        const nextSaved: SavedState = { flat, seen, conflicts: conflicts.value }
        try {
          await target.save(batch, nextSaved)
          place = target
          saved = nextSaved
        } catch (error) {
          if (moved) formaDocuments.set(graph, { id: previousId, flat: previousKnown?.flat ?? current.current })
          place = previousPlace
          saved = previousSaved
          current.putBack(originalPending)
          throw error
        }
      },
      failed() {
        if (moved) formaDocuments.set(graph, { id: previousId, flat: previousKnown?.flat ?? current.current })
        current.putBack(originalPending)
      }
    }
  }

  /**
   * Brings in the file as another program left it. Changes on both sides are kept wherever they
   * do not touch the same thing; where they do, the document stays as the person has it and the
   * difference is listed for them to choose. Returns null when the file is another document.
   */
  async function mergeText(text: string) {
    return mutex.run(async () => {
      const current = history.value
      const { graph } = editor
      const known = formaDocuments.get(graph)
      if (!current || !known) return null
      const parsed = parseForma(text)
      if (parsed.id !== known.id) return null
      await idle(graph)
      if (disposed || editor.graph !== graph || history.value !== current) return null
      settle()
      for (const [hash, bytes] of parsed.images) {
        if (!graph.images.has(hash)) graph.images.set(hash, bytes)
      }
      const recorded = new Set(current.all.map((item) => item.id))
      const kept = await place?.load().catch(() => null)
      if (disposed || editor.graph !== graph || history.value !== current) return null
      const fresh = (kept?.transactions ?? []).filter((item) => !recorded.has(item.id))
      const ours = current.current
      const base =
        findStartingPoint(parsed.flat, [...current.recentVersions(60, saved ?? undefined)]) ?? ours
      const theirs = carryOrder(parsed.flat, base)
      const merge = mergeDocuments(base, ours, theirs)
      const fromSync = Date.now() < syncedUntil
      const fromTeam = teamMerge === text || fromSync
      teamMerge = null
      const explained =
        fromTeam ||
        (fresh.length > 0 &&
          diffDocuments(
            applyChanges(
              base,
              fresh.flatMap(({ changes }) => changes)
            ),
            theirs
          ).length === 0)
      // Someone's own recorded work passes the locks it was made under; an unexplained edit does not.
      const { allowed, rejected } = explained
        ? { allowed: merge.changes, rejected: [] }
        : checkLocks(ours, merge.changes)
      const target = applyChanges(ours, allowed)
      current.adopt(fresh, current.current)
      if (allowed.length > 0) {
        const names = [...new Set(fresh.map(({ actor }) => actor.name).filter(Boolean))]
        const from = names.length > 0 ? ` from ${names.join(', ')}` : ''
        await apply(allowed, target, {
          actor: explained ? { kind: 'system' } : { kind: 'outside' },
          label: explained ? `Merged changes${from}` : 'Outside edit'
        })
      }
      // A later outside edit starts from this version of the file, whatever was kept here.
      saved = {
        flat: theirs,
        seen: new Set([...(saved?.seen ?? []), ...fresh.map(({ id }) => id)]),
        conflicts: conflicts.value
      }
      const now = current.current
      const left: OpenConflict[] = [
        ...listConflicts(merge.conflicts, now),
        ...rejected.map(({ e, changes }, index) => ({
          id: `locked-${index}-${e}`,
          kind: 'locked' as const,
          e,
          unit: changes[0].f === WHOLE ? WHOLE : unitOf(changes[0].f),
          theirs: changes,
          ours: pickCurrent(changes, now)
        }))
      ]
      addConflicts(left)
      return {
        changed: allowed.length,
        conflicts: left.length,
        fromSync,
        /** Whether the document now says exactly what the file does. */
        same: diffDocuments(current.current, carryOrder(theirs, current.current)).length === 0
      }
    })
  }

  function persistConflicts() {
    if (!place || !saved) return
    const nextSaved: SavedState = { ...saved, conflicts: conflicts.value }
    saved = nextSaved
    void place.save([], nextSaved).catch((error: unknown) => {
      console.warn('[Forma] Could not save conflicts:', error)
    })
  }

  /** Lists differences for the person to decide, each in place of an older one about the same thing. */
  function addConflicts(left: readonly OpenConflict[]) {
    if (left.length === 0) return
    const again = new Set(left.map(({ e, unit }) => `${e}\n${unit}`))
    conflicts.value = [
      ...conflicts.value.filter(({ e, unit }) => !again.has(`${e}\n${unit}`)),
      ...left
    ]
    persistConflicts()
  }

  function dismissConflict(id: string) {
    const next = conflicts.value.filter((item) => item.id !== id)
    if (next.length === conflicts.value.length) return
    conflicts.value = next
    persistConflicts()
  }

  async function takeTheirs(id: string) {
    return mutex.run(async () => {
      const conflict = conflicts.value.find((item) => item.id === id)
      const current = history.value
      if (!conflict || !current) return
      settle()
      const target = applyChanges(current.current, conflict.theirs)
      const changes = diffDocuments(current.current, target)
      await apply(changes, target, { actor: person(), label: 'Use the outside version' })
      dismissConflict(id)
    })
  }

  function planUndo(ids: ReadonlySet<string>): RevertPlan {
    settle()
    return history.value?.planRevert(ids) ?? { changes: [], kept: [] }
  }

  /** Takes back only these entries, leaving everything changed after them. */
  async function undoEntries(ids: ReadonlySet<string>, name: string): Promise<RevertPlan> {
    return mutex.run(async () => {
      const plan = planUndo(ids)
      const current = history.value
      if (!current || plan.changes.length === 0) return plan
      const target = applyChanges(current.current, plan.changes)
      const [first] = ids
      await apply(plan.changes, target, { actor: person(), label: `Undo: ${name}`, reverts: first })
      return plan
    })
  }

  /** Whether the history has each of these undo steps, so they can be taken back on their own. */
  function recordsSteps(steps: readonly string[]): boolean {
    return history.value !== null && steps.every((step) => entryOfStep.has(step))
  }

  /** Takes back undo steps from under later ones. Resolves to the step that did, if any. */
  async function undoSteps(steps: readonly string[]): Promise<string | null> {
    const ids = steps.flatMap((step) => entryOfStep.get(step) ?? [])
    const plan = await undoEntries(new Set(ids), 'AI changes')
    return plan.changes.length > 0 ? (editor.undo.peekUndo()?.id ?? null) : null
  }

  async function restore(id: string, name: string) {
    return mutex.run(async () => {
      settle()
      const current = history.value
      const version = current?.versionAt(id)
      if (!current || !version) return
      const changes = diffDocuments(current.current, version)
      if (changes.length === 0) return
      await apply(changes, version, { actor: person(), label: `Restore: ${name}` })
    })
  }

  /** The document just before or after `id`, for a picture of it. */
  function versionGraph(id: string, side: 'before' | 'after'): SceneGraph | null {
    const current = history.value
    const version = current?.versionAt(id)
    const entry = current?.all.find((item) => item.id === id)
    if (!version || !entry) return null
    const flat = side === 'after' ? version : applyChanges(version, invertChanges(entry.changes))
    return buildGraph(flat, editor.graph.images)
  }

  /** What an edit's changes were, in words. */
  function describe(ids: ReadonlySet<string>): DescribedChange[] {
    const current = history.value
    if (!current) return []
    const entries = current.all.filter((item) => ids.has(item.id))
    const last = entries.at(-1)
    const after = (last && current.versionAt(last.id)) ?? current.current
    const before = applyChanges(after, invertChanges(entries.flatMap(({ changes }) => changes)))
    return describeChanges(diffDocuments(before, after), before, after)
  }

  function checkpoint(name: string) {
    settle()
    history.value?.checkpoint(name, person())
  }

  /** Groups what an agent does next: one chat reply, or an outside agent's calls close together. */
  function agentWorks(name: string, task?: string) {
    settle()
    const now = Date.now()
    const goesOn = agent?.name === name && now - agent.at < AGENT_TASK_GAP_MS
    agent = { name, task: task ?? (goesOn && agent ? agent.task : randomHex(6)), at: now }
  }

  function hasNodeLock(nodeId: string): boolean {
    const found = editor.graph.closest(nodeId, (node) =>
      node.pluginData.some((item) => item.pluginId === 'praxis-forma' && item.key === 'lock')
    )
    return found !== null
  }

  /**
   * Throws when what changed since the last recording breaks a lock, for a tool to be rolled back
   * with the reason. Sizes that only layout changed are nobody's edit.
   */
  function assertUnlocked() {
    if (authored.size === 0) return
    const current = history.value
    if (!current) {
      // On .fig files (no history recorded yet), still enforce any praxis-forma lock on touched nodes.
      for (const id of authored) {
        const node = editor.graph.getNode(id)
        const lockEntry = node?.pluginData.find(
          (item) => item.pluginId === 'praxis-forma' && item.key === 'lock'
        )
        if (lockEntry || hasNodeLock(id)) {
          const rule = lockEntry ? parseLock(safeParseLock(lockEntry.value)) : null
          if (rule?.edit !== 'all') {
            const flat = new Map([
              [
                `n:${id}`,
                {
                  type: node?.type ?? 'FRAME',
                  name: node?.name ?? id,
                  lock: rule ? { edit: rule.edit, ...(rule.reason ? { reason: rule.reason } : {}) } : { edit: 'none' }
                }
              ]
            ])
            throw new LockedError(
              [
                {
                  e: `n:${id}`,
                  kind: 'structure',
                  reason: rule?.reason ? `Locked: ${rule.reason}.` : 'Locked.',
                  changes: []
                }
              ],
              flat
            )
          }
        }
      }
      return
    }
    const before = current.current
    const beforeHasLock = [...before.values()].some((entity) => entity.lock !== undefined)
    const authoredHasLock = [...authored].some((id) =>
      editor.graph
        .getNode(id)
        ?.pluginData.some((item) => item.pluginId === 'praxis-forma' && item.key === 'lock')
    )
    if (!beforeHasLock && !authoredHasLock) return
    const next = refreshFlat(editor.graph, before, authored)
    const { rejected } = checkLocks(before, diffDocuments(before, next))
    if (rejected.length > 0) throw new LockedError(rejected, before)
  }

  function safeParseLock(text: string): unknown {
    try {
      return JSON.parse(text)
    } catch {
      return null
    }
  }

  start(editor.graph)

  return {
    history,
    revision,
    recording,
    conflicts,
    panelOpen,
    naming,
    syncOpen,
    prepareSave,
    mergeText,
    /** A sync is about to change the file, to `text` where it merged the design itself. */
    expectTeamMerge(text: string | null) {
      teamMerge = text
      syncedUntil = Date.now() + SYNC_ARRIVES_MS
    },
    cancelTeamMerge() {
      teamMerge = null
      syncedUntil = 0
    },
    addConflicts,
    takeTheirs,
    dismissConflict,
    planUndo,
    undoEntries,
    recordsSteps,
    undoSteps,
    restore,
    versionGraph,
    describe,
    checkpoint,
    agentWorks,
    assertUnlocked,
    settle,
    dispose() {
      disposed = true
      clearTimeout(settling)
      stopHistory()
      for (const stop of stops) stop()
    }
  }
}
