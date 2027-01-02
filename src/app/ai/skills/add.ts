import { invoke } from '@tauri-apps/api/core'

import { IS_TAURI } from '@open-pencil/core/constants'
import { errorMessage } from '@open-pencil/std/errors'

import { getActiveEditorStoreOrNull } from '@/app/editor/active-store'

import { keepSkill, refreshSkills } from './library'
import { isSkillsFolderTrusted, skillPreferences } from './preferences'
import { skillFromUpload, type StoredSkill } from './sources/uploaded'

/** Matches `MAX_SKILL_FILE_BYTES` in `desktop/src/agents/skills.rs`. */
const MAX_SKILL_FILE_BYTES = 256 * 1024

const ADDABLE = /\.(zip|skill|md|markdown|txt)$/i

/** Whether a file dropped on the chat is a skill or guidelines, rather than a picture or design. */
export function isSkillFile(file: File): boolean {
  return ADDABLE.test(file.name)
}

/** A name a skill and its folder can have: lower-case words joined by hyphens. */
export function skillName(title: string): string {
  const name = title
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 64)
    .replace(/^-+|-+$/g, '')
  return name || 'design-guidelines'
}

/** Plain writing as guidelines: a skill every design follows, which other agents read too. */
export function guidelinesSkill(title: string, text: string, uploadedAt = Date.now()): StoredSkill {
  const name = skillName(title)
  const description = `Design guidelines: ${title.trim() || 'the team’s rules'}. Read and follow these before making or changing any design.`
  const skillFile = [
    '---',
    `name: ${name}`,
    `description: ${JSON.stringify(description.slice(0, 1024))}`,
    'always-apply: true',
    '---',
    '',
    text.trim(),
    ''
  ].join('\n')
  return { name, skillFile, files: [], uploadedAt }
}

export class SkillFileError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SkillFileError'
  }
}

/**
 * What a picked file adds. A skill says so in its first lines; any other writing is guidelines,
 * named after its file.
 */
export async function skillFromFile(file: File): Promise<StoredSkill> {
  if (/\.(md|markdown|txt)$/i.test(file.name)) {
    if (file.size > MAX_SKILL_FILE_BYTES) {
      throw new SkillFileError(`${file.name} was not added. It is too large.`)
    }
    const text = await file.text()
    if (!text.trim()) throw new SkillFileError(`${file.name} is empty.`)
    if (!/^\uFEFF?---\r?\n/.test(text)) {
      const title = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ')
      return guidelinesSkill(/^(skill|readme)$/i.test(title) ? 'Design guidelines' : title, text)
    }
  } else if (!ADDABLE.test(file.name)) {
    throw new SkillFileError('Use a text file (.md or .txt), or a skill (.zip or .skill).')
  }
  const upload = await skillFromUpload(file)
  if (upload.ok) return { ...upload.skill, name: upload.skill.name }
  const reasons = {
    'too-large': 'It is too large.',
    'no-skill': 'It has no SKILL.md.',
    'several-skills': 'It holds more than one skill. Add them one at a time.',
    unreadable: 'It could not be read as text or a ZIP.',
    invalid: 'Its SKILL.md needs a name and a description at the top.'
  }
  throw new SkillFileError(`${file.name} was not added. ${reasons[upload.reason]}`)
}

export type AddedSkill =
  | { status: 'exists' }
  /** In the project, for everyone who shares it. Off until its folder is trusted. */
  | { status: 'project'; trusted: boolean }
  /** In the app, for this person only. */
  | { status: 'app' }

type WrittenSkill = { status: 'exists' } | { status: 'written'; root: string; alone: boolean }

/**
 * Saves a skill where the open document's project keeps them, so it is shared with the designs,
 * or in the app when there is no project: in the browser, or before the document is saved.
 */
export async function addSkill(
  skill: StoredSkill,
  replace = false,
  documentPath?: string | null
): Promise<AddedSkill> {
  const document = IS_TAURI
    ? (documentPath !== undefined
        ? documentPath
        : (getActiveEditorStoreOrNull()?.getDocumentFilePath() ?? null))
    : null
  if (!document) return { status: (await keepSkill(skill, replace)) ? 'app' : 'exists' }
  let written: WrittenSkill
  try {
    written = await invoke<WrittenSkill>('write_project_skill', {
      document,
      name: skillName(skill.name),
      skillFile: skill.skillFile,
      files: skill.files,
      replace
    })
  } catch (error) {
    // A document saved directly in the home folder has no project folder; keep the skill in the app.
    if (errorMessage(error) === 'The document is not in a project folder.') {
      return { status: (await keepSkill(skill, replace)) ? 'app' : 'exists' }
    }
    throw error
  }
  if (written.status === 'exists') return { status: 'exists' }
  const preferences = skillPreferences.value
  // A folder with only what this person added is theirs to trust. One that came with other
  // skills, as from a repository, still waits for them to look at it.
  if (written.alone && !isSkillsFolderTrusted(written.root, preferences)) {
    skillPreferences.value = {
      ...preferences,
      trustedFolders: { ...preferences.trustedFolders, [written.root]: true }
    }
  }
  await refreshSkills()
  return { status: 'project', trusted: isSkillsFolderTrusted(written.root, skillPreferences.value) }
}
