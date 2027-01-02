import { isCanvasTextInput } from '@open-pencil/vue/canvas/text-edit'

import {
  isCloudBinding,
  openVersionDialog,
  openVersionHistory,
  saveDocument
} from '@/app/cloud/integration'
import { saveWithFeedback } from '@/app/document/io/save/feedback'
import { getActiveEditorStore, type EditorStore } from '@/app/editor/active-store'
import { whenDocumentOpened } from '@/app/editor/preparation/opened'
import { openFromGitHubDialogOpen } from '@/app/forma/sync/github'
import { toggleSyncPanel } from '@/app/forma/sync/session'
import { printDialogOpen } from '@/app/print/dialog'
import { openSaveTo } from '@/app/storage/save-to/session'
import { getTabForStore, showsDocument } from '@/app/tabs'

/**
 * Commits the field being typed in, such as a layer name or a number, which commit on blur, so a
 * save writes what the field shows rather than its previous value. Text edited on the canvas is
 * written to the document as it is typed and keeps its focus.
 */
export function commitFocusedField(): void {
  if (typeof document === 'undefined') return
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || isCanvasTextInput(active)) return
  const typing =
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement ||
    active.isContentEditable
  if (typing) active.blur()
}

/**
 * Runs a save only while a document is in front: Home and a New tab have none. A field still
 * being typed in commits first, whether the save came from a menu or a key. A document still
 * opening is saved once it is in, since until then its tab holds a placeholder, and not at all
 * when the open fails or its tab closes meanwhile.
 */
function onDocument(run: (store: EditorStore) => void): () => void {
  return () => {
    if (!showsDocument()) return
    commitFocusedField()
    void saveOnceOpened(getActiveEditorStore(), run)
  }
}

async function saveOnceOpened(store: EditorStore, run: (store: EditorStore) => void) {
  if ((await whenDocumentOpened(store)) && getTabForStore(store)) run(store)
}

export function createSaveMenuActions() {
  return {
    save: onDocument((store) => {
      void saveWithFeedback(() => saveDocument(store), {
        key: store,
        isOpen: () => getTabForStore(store) !== undefined,
        hasUnsavedChanges: () => store.hasUnsavedChanges()
      })
    }),
    'save-as': onDocument((store) => {
      void saveWithFeedback(() => store.saveFigFileAs(), {
        key: store,
        isOpen: () => getTabForStore(store) !== undefined,
        hasUnsavedChanges: () => store.hasUnsavedChanges()
      })
    }),
    'export-print': onDocument(() => {
      printDialogOpen.value = true
    }),
    'save-to': onDocument((store) => void openSaveTo(store)),
    'save-version': onDocument((store) => {
      if (isCloudBinding(store.getStorageBinding())) openVersionDialog(store)
      else {
        store.forma.panelOpen.value = true
        store.forma.naming.value = true
      }
    }),
    'version-history': onDocument((store) => {
      if (isCloudBinding(store.getStorageBinding())) openVersionHistory(store)
      else {
        store.forma.syncOpen.value = false
        store.forma.panelOpen.value = !store.forma.panelOpen.value
      }
    }),
    sync: onDocument(toggleSyncPanel),
    'open-from-github': () => {
      openFromGitHubDialogOpen.value = true
    }
  }
}
