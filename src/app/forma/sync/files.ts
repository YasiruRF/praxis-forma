import { basename } from 'pathe'
import { filename } from 'pathe/utils'

import { isFormaName } from '@/app/document/io/names'
import type { ChangedFile } from '@/app/forma/sync/native'

/** Files Forma writes beside designs: their history, and what agents and Git are told about them. */
function isOwn(path: string): boolean {
  return (
    /(^|\/)\.forma\//.test(path) ||
    /(^|\/)\.(agents|claude)\/skills\//.test(path) ||
    path === '.gitattributes'
  )
}

export interface FileGroups {
  designs: ChangedFile[]
  /** Forma's own files, which go along without being listed one by one. */
  own: ChangedFile[]
  others: ChangedFile[]
}

export function groupFiles(files: readonly ChangedFile[]): FileGroups {
  const groups: FileGroups = { designs: [], own: [], others: [] }
  for (const file of files) {
    if (isFormaName(file.path)) groups.designs.push(file)
    else if (isOwn(file.path)) groups.own.push(file)
    else groups.others.push(file)
  }
  return groups
}

/**
 * Whether a file goes along unless the person says otherwise. A new file that is not a design
 * waits for them to tick it: a folder can hold what was never meant for the team.
 */
export function goesAlong(file: ChangedFile): boolean {
  return file.state !== 'new' || isFormaName(file.path) || isOwn(file.path)
}

/** What a commit says when the person wrote nothing. */
export function commitMessage(files: readonly ChangedFile[]): string {
  const { designs, others } = groupFiles(files)
  const named = designs.length > 0 ? designs : others
  if (named.length === 0) return 'Update design history'
  const states = new Set(named.map(({ state }) => state))
  let verb = 'Update'
  if (states.size === 1 && states.has('new')) verb = 'Add'
  if (states.size === 1 && states.has('deleted')) verb = 'Remove'
  if (named.length > 3) return `${verb} ${named.length} ${designs.length > 0 ? 'designs' : 'files'}`
  const names = named.map(({ path }) => (isFormaName(path) ? filename(path) : basename(path)))
  const last = names.pop()
  return `${verb} ${names.length > 0 ? `${names.join(', ')} and ` : ''}${last}`
}

/** The project's page on GitHub, when its address leads to one. */
export function githubPage(address: string | null): string | null {
  const found = address?.match(
    /^(?:https:\/\/|ssh:\/\/git@|git@)github\.com[/:]([^/]+)\/(.+?)(?:\.git)?\/?$/
  )
  return found ? `https://github.com/${found[1]}/${found[2]}` : null
}
