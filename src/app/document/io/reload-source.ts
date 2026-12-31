import { stat, readFile as tauriRead } from '@tauri-apps/plugin-fs'

import { parseFigFile, readFigFile } from '@open-pencil/core/io/formats/fig'
import { assertReadableArchiveSize } from '@open-pencil/fig'

import { isFormaName } from '@/app/document/io/names'
import { readFormaForOpening } from '@/app/forma/open'
import { isTauri } from '@/app/tauri/env'

export type ReloadSourceOptions = {
  filePath: string | null
  fileHandle: FileSystemFileHandle | null
  signal?: AbortSignal
}

export async function readReloadSource({ filePath, fileHandle, signal }: ReloadSourceOptions) {
  signal?.throwIfAborted()
  if (filePath && isTauri()) {
    assertReadableArchiveSize((await stat(filePath)).size)
    signal?.throwIfAborted()
    const bytes = await tauriRead(filePath)
    signal?.throwIfAborted()
    if (isFormaName(filePath)) return readFormaForOpening(bytes, filePath)
    // Parsed from the bytes as read: copying them into a Blob and a File first held the file
    // three more times while the open document was still in memory.
    const buffer =
      bytes.buffer instanceof ArrayBuffer && bytes.byteLength === bytes.buffer.byteLength
        ? bytes.buffer
        : bytes.slice().buffer
    return parseFigFile(buffer, { populate: 'first-page', signal })
  }

  if (fileHandle) {
    const file = await fileHandle.getFile()
    signal?.throwIfAborted()
    if (isFormaName(file.name)) {
      return readFormaForOpening(new Uint8Array(await file.arrayBuffer()), null)
    }
    return readFigFile(file, { populate: 'first-page', signal })
  }

  return null
}

/** The file's text as it is now, for a `.forma` document to merge. */
export async function readSourceText({ filePath, fileHandle }: ReloadSourceOptions) {
  if (filePath && isTauri()) return new TextDecoder().decode(await tauriRead(filePath))
  return fileHandle ? (await fileHandle.getFile()).text() : null
}
