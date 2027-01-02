import { invoke } from '@tauri-apps/api/core'

import { errorMessage } from '@open-pencil/std/errors'
import { isRecord } from '@open-pencil/std/records'

/** What the app answers about a document's folder in Git (`desktop/src/sync`). */
export interface ProjectStatus {
  folder: string
  repository: boolean
  branch: string | null
  address: string | null
  ahead: number
  behind: number
  files: ChangedFile[]
  moreFiles: boolean
  /** Whether Git knows whose commits these are. */
  signed: boolean
}

export interface ChangedFile {
  path: string
  state: 'new' | 'changed' | 'deleted'
}

export interface Clash {
  path: string
  base: string
  ours: string
  theirs: string
  cache: string | null
}

export interface Incoming {
  ours: string | null
  theirs: string | null
  behind: number
  clashes: Clash[]
}

export interface MergedFile {
  path: string
  text: string
  cache: string | null
}

export type Side = 'ours' | 'theirs'

/** A file both sides changed that only a person can choose for. */
export interface Undecided {
  path: string
  ours: boolean
  theirs: boolean
}

export type SyncProblem =
  | 'no-git'
  | 'no-repository'
  | 'sign-in'
  | 'not-found'
  | 'offline'
  | 'behind'
  | 'blocked'
  | 'unfinished'
  | 'identity'
  | 'other'

export class SyncError extends Error {
  constructor(
    readonly code: SyncProblem,
    message: string
  ) {
    super(message)
    this.name = 'SyncError'
  }
}

export function toSyncError(error: unknown): SyncError {
  if (error instanceof SyncError) return error
  if (isRecord(error) && typeof error.message === 'string' && typeof error.code === 'string') {
    return new SyncError(error.code as SyncProblem, error.message)
  }
  return new SyncError('other', errorMessage(error))
}

async function call<T>(command: string, args: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args)
  } catch (error) {
    throw toSyncError(error)
  }
}

export const nativeSync = {
  status: (document: string) => call<ProjectStatus>('sync_status', { document }),
  locate: (document: string) =>
    call<{ folder: string; path: string } | null>('sync_locate', { document }),
  sign: (document: string, name: string, email: string) =>
    call<null>('sync_sign', { document, name, email }),
  commit: (document: string, paths: readonly string[], message: string) =>
    call<null>('sync_commit', { document, paths, message }),
  fetch: (document: string) => call<Incoming>('sync_fetch', { document }),
  merge: (
    document: string,
    args: {
      ours: string | null
      theirs: string
      merged: readonly MergedFile[]
      choices: Readonly<Record<string, Side>>
    }
  ) => call<Undecided[]>('sync_merge', { document, ...args }),
  push: (document: string) => call<null>('sync_push', { document }),
  connect: (document: string, address: string) => call<null>('sync_connect', { document, address }),
  clone: (parent: string, address: string) =>
    call<{ folder: string; designs: string[] }>('sync_clone', { parent, address })
}

export type NativeSync = typeof nativeSync
