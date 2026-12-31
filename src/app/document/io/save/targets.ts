import { save } from '@tauri-apps/plugin-dialog'

import { DOCUMENT_EXTENSIONS } from '@open-pencil/core/io'
import { FORMA_EXTENSION } from '@open-pencil/core/io/formats/forma'
import type { DocumentKind } from '@open-pencil/scene-graph'
import { messageStores } from '@open-pencil/vue/i18n'

import { pickBrowserSaveFile } from '@/app/document/io/capability'
import { newDocumentFileName } from '@/app/document/io/names'

/** What the save dialog calls a document's file type. */
function fileTypeName(kind: DocumentKind): string {
  const files = messageStores.files.get()
  const names: Record<DocumentKind, string> = {
    design: files.figmaFileType,
    board: files.figJamFileType,
    slides: files.figmaSlidesFileType
  }
  return names[kind]
}

/** Asks where to save a document, suggesting the name it already has. */
export async function chooseTauriFigSavePath(name: string, kind: DocumentKind) {
  return save({
    defaultPath: newDocumentFileName(name),
    filters: [
      { name: 'Praxis Forma', extensions: [FORMA_EXTENSION] },
      { name: fileTypeName(kind), extensions: [DOCUMENT_EXTENSIONS[kind]] }
    ]
  })
}

export function chooseBrowserFigSaveHandle(name: string, kind: DocumentKind) {
  return pickBrowserSaveFile({
    suggestedName: newDocumentFileName(name),
    types: [
      {
        description: 'Praxis Forma',
        accept: { 'application/x-forma+json': [`.${FORMA_EXTENSION}`] }
      },
      {
        description: fileTypeName(kind),
        accept: { 'application/octet-stream': [`.${DOCUMENT_EXTENSIONS[kind]}`] }
      }
    ]
  })
}
