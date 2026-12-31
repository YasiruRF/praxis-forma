import { basename, dirname, join } from 'pathe'
import { filename } from 'pathe/utils'

import { DOCUMENT_EXTENSIONS } from '@open-pencil/core/io'
import { FORMA_EXTENSION } from '@open-pencil/core/io/formats/forma'
import { fileName } from '@open-pencil/core/io/file-names'
import type { DocumentKind } from '@open-pencil/scene-graph'

/** Whether a file is a Figma archive: a design's `.fig`, a FigJam board's `.jam`, or a Slides `.deck`. */
export function isFigArchiveName(name: string): boolean {
  const lower = name.toLowerCase()
  return Object.values(DOCUMENT_EXTENSIONS).some((extension) => lower.endsWith(`.${extension}`))
}

/** Whether a file is Praxis Forma's own open format. */
export function isFormaName(name: string | null | undefined): boolean {
  return name?.toLowerCase().endsWith(`.${FORMA_EXTENSION}`) ?? false
}

/** The file name a new document saves under, whatever its kind. */
export function newDocumentFileName(name: string): string {
  return fileName(name, { tail: `.${FORMA_EXTENSION}` })
}

/** The Figma archive a document of this kind saves as: `.fig` for a design, `.jam` for a board, `.deck` for slides. */
export function documentFileName(name: string, kind: DocumentKind): string {
  return fileName(name, { tail: `.${DOCUMENT_EXTENSIONS[kind]}` })
}

/** The same path with the extension a document of this kind saves under, for `notes.pen` → `notes.fig`. */
export function documentPathFor(path: string, kind: DocumentKind): string {
  return join(dirname(path), documentFileName(filename(path) || 'Untitled', kind))
}

export function documentNameFromFigPath(path: string): string {
  return filename(path) || 'Untitled'
}

export function downloadNameFromPath(path: string): string {
  return basename(path) || 'Untitled.forma'
}

export function figDownloadName(fileName: string, sourceFormat: string): string {
  const native = sourceFormat === 'fig' || sourceFormat === 'forma'
  return native ? fileName : `${filename(fileName) ?? fileName}.${FORMA_EXTENSION}`
}
