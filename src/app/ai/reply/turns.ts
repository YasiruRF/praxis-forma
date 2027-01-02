import type { UIMessage } from 'ai'
import { isEqual } from 'es-toolkit'
import { shallowReactive, shallowRef, type ShallowRef } from 'vue'

import type { UndoneCalls } from '@/app/ai/chat/context'
import { undoOf, type ReplyUndo } from '@/app/ai/chat/metadata'
import type { RunUndoCall } from '@/app/ai/reply/run'
import { currentRun } from '@/app/ai/tools'
import type { EditorStore } from '@/app/editor/active-store'

interface TurnRecord {
  store: EditorStore
  /** The reply's edits, oldest first. */
  calls: readonly RunUndoCall[]
  /** The calls whose edit is undone, as the undo history last showed them. */
  undone: ReadonlySet<string>
  /** Calls taken back from under later edits, each with the step that did it. */
  separate?: ReadonlyMap<string, string>
}

/** Keyed by the assistant message the turn produced. The undo stack lives as long as the session. */
const turns = shallowReactive(new Map<string, TurnRecord>())
const undoListeners = new Set<(messageId: string, undone: readonly string[]) => void>()

/** Bumped on every undo stack change of a store, so turn state reads stay reactive. */
const historyVersions = new WeakMap<EditorStore, ShallowRef<number>>()

function historyVersion(store: EditorStore): number {
  let version = historyVersions.get(store)
  if (!version) {
    const created = shallowRef(0)
    // The store's emitter goes away with the store, and the listener with it.
    store.onEditorEvent('history:changed', () => {
      created.value++
      noticeUndoneCalls(store)
    })
    historyVersions.set(store, created)
    version = created
  }
  return version.value
}

/**
 * The calls whose edit is undone now. An edit that left the history keeps what it was last:
 * undone and then dropped by a later edit stays undone, applied and trimmed stays applied.
 */
function undoneNow({ store, calls, undone, separate }: TurnRecord): Set<string> {
  return new Set(
    calls
      .filter(({ stepId, toolCallId }) => {
        // Taken back from under later edits, by a step of its own, which Undo can take back too.
        const by = separate?.get(toolCallId)
        if (by) {
          const byState = store.undo.stateOf(by)
          if (byState === 'applied' || (byState === null && undone.has(toolCallId))) return true
          if (byState === 'undone') return false
        }
        const state = store.undo.stateOf(stepId)
        return state === 'undone' || (state === null && undone.has(toolCallId))
      })
      .map(({ toolCallId }) => toolCallId)
  )
}

/** Undo, Redo, or the chat's Revert and Restore changed which of a store's AI edits apply. */
function noticeUndoneCalls(store: EditorStore): void {
  for (const [messageId, turn] of turns) {
    if (turn.store !== store) continue
    const undone = undoneNow(turn)
    if (isEqual(undone, turn.undone)) continue
    turns.set(messageId, { ...turn, undone })
    for (const listener of undoListeners) listener(messageId, [...undone])
  }
}

/** Calls `listener` with a reply and its undone calls whenever the history changes them. */
export function onTurnUndoChanged(
  listener: (messageId: string, undone: readonly string[]) => void
): () => void {
  undoListeners.add(listener)
  return () => undoListeners.delete(listener)
}

/**
 * Records a reply's edits. `undone` holds those already undone, which stay so once a later edit
 * drops them from the history.
 */
export function recordTurn(
  messageId: string,
  store: EditorStore,
  calls: readonly RunUndoCall[],
  undone: ReadonlySet<string> = new Set()
): void {
  if (calls.length === 0) {
    turns.delete(messageId)
    return
  }
  historyVersion(store)
  const record: TurnRecord = {
    store,
    calls: [...calls],
    undone
  }
  turns.set(messageId, { ...record, undone: undoneNow(record) })
}

/**
 * Records a reply's turn from its run once the run's last edit landed, so an edit a stopped
 * reply's tool finishes afterwards still belongs to it. Returns what the reply's message
 * keeps: its edits, those undone already, and those the run told the model about. A reply that
 * went on after the person answered its tool calls `continues` the edits its earlier runs made.
 */
export async function recordReplyTurn(
  messageId: string,
  store: EditorStore,
  { continues = false }: { continues?: boolean } = {}
): Promise<ReplyUndo | null> {
  const run = currentRun(store)
  await run.settled()
  const earlier = continues ? turns.get(messageId) : undefined
  recordTurn(messageId, store, [...(earlier?.calls ?? []), ...run.undoCalls], earlier?.undone)
  const turn = turns.get(messageId)
  if (!turn) return null
  return {
    edits: turn.calls.map(({ tool, toolCallId }) => ({ tool, toolCallId })),
    undone: [...turn.undone],
    reported:
      run.reportedUndone.size > 0 ? { undone: [...run.reportedUndone], in: messageId } : undefined
  }
}

export interface TurnEdits {
  count: number
  undone: number
  /** Whether the edits still applied are the newest on the undo stack, so undoing them touches nothing else. */
  revertable: boolean
  /** Whether the edits can be taken back from under later ones, which stay. */
  separable: boolean
  /** Whether Redo would bring back exactly the undone edits next. */
  restorable: boolean
}

function split(turn: TurnRecord) {
  const undone = turn.calls.filter((call) => turn.undone.has(call.toolCallId))
  const applied = turn.calls.filter((call) => !turn.undone.has(call.toolCallId))
  return { undone, applied }
}

/** Reactive: follows both the recorded turns and the store's undo stack. */
export function turnEdits(messageId: string): TurnEdits | null {
  const turn = turns.get(messageId)
  if (!turn) return null
  historyVersion(turn.store)
  const { undone, applied } = split(turn)
  const { undo } = turn.store
  const revertable =
    applied.length > 0 &&
    applied.every(({ stepId }, index) => undo.peekUndo(applied.length - 1 - index)?.id === stepId)
  return {
    count: turn.calls.length,
    undone: undone.length,
    revertable,
    separable:
      !revertable &&
      applied.length > 0 &&
      turn.store.forma.recordsSteps(applied.map(({ stepId }) => stepId)),
    restorable:
      undone.length > 0 && undone.every(({ stepId }, index) => undo.peekRedo(index)?.id === stepId)
  }
}

/** Undoes the turn's edits still applied, when nothing has been pushed on top of them. */
export function revertTurn(messageId: string): boolean {
  const turn = turns.get(messageId)
  if (!turn || !turnEdits(messageId)?.revertable) return false
  // Each step undoes one of the turn's entries, newest first; the history change marks them.
  for (const _call of split(turn).applied) turn.store.undoAction()
  return true
}

const revertingMessages = new Set<string>()

/**
 * Takes back the turn's edits, also from under later ones: what was changed after them stays as
 * it is now. Resolves to false when nothing could be taken back.
 */
export async function revertTurnAnywhere(messageId: string): Promise<boolean> {
  if (revertingMessages.has(messageId)) return false
  if (revertTurn(messageId)) return true
  const turn = turns.get(messageId)
  if (!turn || !turnEdits(messageId)?.separable) return false
  const { applied } = split(turn)
  revertingMessages.add(messageId)
  try {
    const by = await turn.store.forma.undoSteps(applied.map(({ stepId }) => stepId))
    if (!by) return false
    const latest = turns.get(messageId)
    if (!latest) return false
    const separate = new Map(latest.separate)
    for (const { toolCallId } of applied) separate.set(toolCallId, by)
    turns.set(messageId, { ...latest, separate })
    noticeUndoneCalls(latest.store)
    return true
  } finally {
    revertingMessages.delete(messageId)
  }
}

/** Redoes the turn's undone edits while nothing has been edited since they were undone. */
export function restoreTurn(messageId: string): boolean {
  const turn = turns.get(messageId)
  if (!turn || !turnEdits(messageId)?.restorable) return false
  // Each step redoes one of the turn's entries, oldest first.
  for (const _call of split(turn).undone) turn.store.redoAction()
  return true
}

export function clearTurns(): void {
  turns.clear()
}

/** A reply whose undone edits changed since the model last heard, and how. */
export interface UndoReport {
  messageId: string
  undone: readonly string[]
  calls: UndoneCalls
}

/**
 * What a request after `messages` must tell the model about undone edits: for each reply,
 * those undone or redone since the model last heard. A report counts while the message that
 * carried it is still in `messages`; one being sent again is left out, so it is made again.
 */
export function undoToReport(messages: readonly UIMessage[]): UndoReport[] {
  const ids = new Set(messages.map((message) => message.id))
  return messages.flatMap((message) => {
    const undo = undoOf(message)
    if (!undo) return []
    const known = new Set(undo.reported && ids.has(undo.reported.in) ? undo.reported.undone : [])
    const now = new Set(undo.undone)
    const undone = undo.edits.filter(
      (call) => now.has(call.toolCallId) && !known.has(call.toolCallId)
    )
    const redone = undo.edits.filter(
      (call) => !now.has(call.toolCallId) && known.has(call.toolCallId)
    )
    if (undone.length === 0 && redone.length === 0) return []
    return [{ messageId: message.id, undone: undo.undone, calls: { undone, redone } }]
  })
}
