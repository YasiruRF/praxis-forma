import { filename } from 'pathe/utils'
import { computed, ref, shallowRef } from 'vue'

import { saveDocument } from '@/app/cloud/integration'
import { isFormaName } from '@/app/document/io/names'
import type { EditorStore } from '@/app/editor/active-store'
import { withConflicts } from '@/app/forma/store'
import { commitMessage, goesAlong, groupFiles } from '@/app/forma/sync/files'
import { mergeDesign } from '@/app/forma/sync/merge'
import {
  nativeSync,
  SyncError,
  toSyncError,
  type ChangedFile,
  type NativeSync,
  type ProjectStatus,
  type Side,
  type Undecided
} from '@/app/forma/sync/native'
import { toast } from '@/app/shell/ui'
import { getTabsSnapshot } from '@/app/tabs'

/** Another person can push between this computer's look and its own push. */
const TRIES = 4

type SyncDocument = Pick<EditorStore, 'forma' | 'getDocumentFilePath' | 'hasUnsavedChanges'>

export interface SyncActions {
  native: NativeSync
  /** Every document open in the app. */
  openDocuments: () => SyncDocument[]
  save: (document: SyncDocument) => Promise<unknown>
  toast: Pick<typeof toast, 'info' | 'warning'>
}

const appActions: SyncActions = {
  native: nativeSync,
  openDocuments: () =>
    getTabsSnapshot()
      .filter(({ kind }) => kind === 'document')
      .map(({ store }) => store),
  save: (document) => saveDocument(document as EditorStore),
  toast
}

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`

/** Shares one document's folder through Git: its state, and the actions of the Sync panel. */
export function createFormaSync(store: SyncDocument, actions: SyncActions = appActions) {
  const { native } = actions
  const status = shallowRef<ProjectStatus | null>(null)
  /** What is being done, in words. */
  const busy = ref<string | null>(null)
  const problem = shallowRef<SyncError | null>(null)
  const undecided = shallowRef<Undecided[]>([])
  const choices = ref<Record<string, Side>>({})
  const message = ref('')
  /** Files the person ticked or unticked themselves. */
  const ticks = ref<Record<string, boolean>>({})
  let again: (() => Promise<void>) | null = null
  let lastPath = store.getDocumentFilePath()

  function syncPathChange() {
    const current = store.getDocumentFilePath()
    if (current === lastPath) return
    lastPath = current
    status.value = null
    problem.value = null
    undecided.value = []
    choices.value = {}
    message.value = ''
    ticks.value = {}
    again = null
  }

  const groups = computed(() => groupFiles(status.value?.files ?? []))
  const isTicked = (file: ChangedFile) => ticks.value[file.path] ?? goesAlong(file)
  const ticked = computed(() => (status.value?.files ?? []).filter(isTicked))
  const suggestedMessage = computed(() => commitMessage(ticked.value))

  function path(): string {
    const found = store.getDocumentFilePath()
    if (!found || !isFormaName(found)) {
      throw new SyncError('other', 'Save this design as a Praxis Forma file first.')
    }
    return found
  }

  async function refresh() {
    syncPathChange()
    status.value = await native.status(path())
  }

  /** Looks again without showing it, unless something else is going on. */
  async function refreshQuietly() {
    syncPathChange()
    if (busy.value || !store.getDocumentFilePath()) return
    try {
      await refresh()
    } catch (error) {
      const found = toSyncError(error)
      if (!status.value) problem.value = found
    }
  }

  /** The open designs of this folder, by their path in it. */
  async function openDesigns(): Promise<Map<string, SyncDocument>> {
    const designs = new Map<string, SyncDocument>()
    const folder =
      status.value?.folder ?? (await native.locate(path()).catch(() => null))?.folder
    if (!folder) return designs
    for (const document of actions.openDocuments()) {
      const at = document.getDocumentFilePath()
      if (!at || !isFormaName(at)) continue
      const place = await native.locate(at).catch(() => null)
      if (place?.folder === folder) designs.set(place.path, document)
    }
    return designs
  }

  async function saveOpen() {
    busy.value = 'Saving…'
    for (const document of (await openDesigns()).values()) {
      if (!document.hasUnsavedChanges()) continue
      await actions.save(document)
      if (document.hasUnsavedChanges()) {
        throw new SyncError('other', 'An open design could not be saved, so nothing was sent.')
      }
    }
  }

  async function commitTicked() {
    await refresh()
    await saveOpen()
    await refresh()
    const files = ticked.value
    if (files.length === 0) return 0
    if (!status.value?.signed) throw new SyncError('identity', 'Say who these changes are by.')
    busy.value = 'Committing…'
    const text = message.value.trim() || commitMessage(files)
    await native.commit(
      path(),
      files.map((file) => file.path),
      text
    )
    message.value = ''
    ticks.value = {}
    await refresh()
    return groupFiles(files).designs.length || files.length
  }

  /** Brings in the team's changes. False when the person has files to choose for first. */
  async function bringIn(): Promise<{ received: number; clashes: string[] } | null> {
    busy.value = 'Getting changes…'
    const incoming = await native.fetch(path())
    if (incoming.behind === 0 || !incoming.theirs) return { received: 0, clashes: [] }
    const designs = await openDesigns()
    const merged = incoming.clashes.flatMap((clash) => mergeDesign(clash) ?? [])
    busy.value = 'Merging…'
    for (const [at, design] of designs) {
      const text = merged.find((file) => file.path === at)?.text ?? null
      design.forma.expectTeamMerge(text)
    }
    let left: Undecided[]
    try {
      left = await native.merge(path(), {
        ours: incoming.ours,
        theirs: incoming.theirs,
        // An open design keeps its own list of what to decide.
        merged: merged.map(({ path: at, text, cache, merged: flat, conflicts }) => ({
          path: at,
          text,
          cache:
            designs.has(at) || conflicts.length === 0 ? null : withConflicts(cache, conflicts, flat)
        })),
        choices: choices.value
      })
    } catch (error) {
      for (const design of designs.values()) design.forma.cancelTeamMerge()
      throw error
    }
    undecided.value = left
    if (left.length > 0) {
      for (const design of designs.values()) design.forma.cancelTeamMerge()
      return null
    }
    choices.value = {}
    const clashes = merged.filter(({ conflicts }) => conflicts.length > 0)
    for (const { path: at, conflicts } of clashes) designs.get(at)?.forma.addConflicts(conflicts)
    return { received: incoming.behind, clashes: clashes.map(({ path: at }) => at) }
  }

  function tell(text: string, clashes: readonly string[]) {
    if (clashes.length === 0) {
      actions.toast.info(text)
      return
    }
    const names = [...new Set(clashes)].map((at) => filename(at)).join(', ')
    actions.toast.warning(
      `${text} You and a teammate changed the same thing in ${names}. Yours was kept. ` +
        'Open History there to choose.',
      store.forma.conflicts.value.length > 0
        ? {
            label: 'Review',
            run: () => {
              store.forma.syncOpen.value = false
              store.forma.panelOpen.value = true
            }
          }
        : undefined
    )
  }

  /** Runs one action at a time, keeping what went wrong for the panel to help with. */
  async function run(action: () => Promise<void>) {
    if (busy.value) return
    busy.value = 'Working…'
    problem.value = null
    again = null
    let failure: SyncError | null = null
    try {
      await action()
    } catch (error) {
      failure = toSyncError(error)
      again = () => run(action)
    }
    // What was done before a failure shows as well.
    await refresh().catch(() => undefined)
    // Together, so the help a problem comes with works as soon as it shows.
    busy.value = null
    problem.value = failure
  }

  const push = async () => {
    busy.value = 'Sending…'
    await native.push(path())
  }

  async function syncNow() {
    await commitTicked()
    let received = 0
    const clashes: string[] = []
    for (let tried = 1; ; tried++) {
      const brought = await bringIn()
      if (!brought) return
      received += brought.received
      for (const clash of brought.clashes) clashes.push(clash)
      await refresh()
      const sent = status.value?.ahead ?? 0
      try {
        if (sent > 0) await push()
      } catch (error) {
        if (toSyncError(error).code === 'behind' && tried < TRIES) continue
        throw error
      }
      const said = [
        sent > 0 ? `${plural(sent, 'commit')} sent` : '',
        received > 0 ? `${received} received` : ''
      ].filter(Boolean)
      tell(said.length > 0 ? `Synced: ${said.join(', ')}.` : 'Everything is up to date.', clashes)
      return
    }
  }

  return {
    status,
    busy,
    problem,
    undecided,
    choices,
    message,
    groups,
    ticked,
    suggestedMessage,
    isTicked,
    tick(file: ChangedFile, on: boolean) {
      ticks.value = { ...ticks.value, [file.path]: on }
    },
    refreshQuietly,
    /** Commits, gets the team's changes, and sends these. */
    sync: () => run(syncNow),
    commit: () =>
      run(async () => {
        const count = await commitTicked()
        actions.toast.info(count > 0 ? 'Committed. Push or Sync sends it.' : 'Nothing to commit.')
      }),
    pull: () =>
      run(async () => {
        await refresh()
        await saveOpen()
        const brought = await bringIn()
        if (!brought) return
        const { received, clashes } = brought
        tell(received > 0 ? `${plural(received, 'commit')} received.` : 'Nothing new.', clashes)
      }),
    push: () =>
      run(async () => {
        await push()
        actions.toast.info('Pushed.')
      }),
    connect: (address: string) => run(async () => void (await native.connect(path(), address))),
    /** Notes whose commits these are, then goes on with what waited for it. */
    async sign(name: string, email: string) {
      const waiting = again
      await run(async () => void (await native.sign(path(), name, email)))
      if (!problem.value) await waiting?.()
    },
    /** Does what failed once more, as after signing in. */
    retry: () => again?.() ?? Promise.resolve()
  }
}

export type FormaSync = ReturnType<typeof createFormaSync>

const sessions = new WeakMap<object, FormaSync>()

/** One document's sync, which goes on while its panel is closed. */
export function formaSyncFor(store: EditorStore): FormaSync {
  let session = sessions.get(store)
  if (!session) {
    session = createFormaSync(store)
    sessions.set(store, session)
  }
  return session
}

/** Shows the Sync panel in the sidebar, in place of History, or puts it away. */
export function toggleSyncPanel(store: EditorStore): void {
  store.forma.panelOpen.value = false
  store.forma.syncOpen.value = !store.forma.syncOpen.value
}
