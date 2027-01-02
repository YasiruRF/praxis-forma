import { errorMessage } from '@open-pencil/std/errors'

import { IS_TAURI } from '@open-pencil/core/constants'

import { getActiveEditorStoreOrNull } from '@/app/editor/active-store'
import { openSettingsDialog } from '@/app/settings/dialog'
import { toast } from '@/app/shell/ui'

import { addSkill, skillFromFile } from './add'
import type { StoredSkill } from './sources/uploaded'

/** Adds a skill and says where it went. Resolves to whether it was added. */
export async function addSkillWithFeedback(
  skill: StoredSkill,
  replace = false,
  documentPath?: string | null
): Promise<boolean> {
  let target: string | null
  if (documentPath !== undefined) target = documentPath
  else if (IS_TAURI) target = getActiveEditorStoreOrNull()?.getDocumentFilePath() ?? null
  else target = null
  try {
    const added = await addSkill(skill, replace, target)
    if (added.status === 'exists') {
      toast.warning(`There is already one called “${skill.name}”.`, {
        label: 'Replace it',
        run: () => void addSkillWithFeedback(skill, true, target)
      })
      return false
    }
    if (added.status === 'app') {
      toast.info(
        `Added “${skill.name}” for your chats. To share it, save the design in your project folder with the desktop app, then add it again.`
      )
    } else if (added.trusted) {
      toast.info(`Added “${skill.name}” to the project, for everyone who shares it.`)
    } else {
      toast.warning(
        `Added “${skill.name}”. This project came with other skills, so check them first.`,
        {
          label: 'Review',
          run: () => openSettingsDialog('skills')
        }
      )
    }
    return true
  } catch (error) {
    toast.error(errorMessage(error))
    return false
  }
}

export async function addSkillFiles(
  files: readonly File[],
  documentPath?: string | null
): Promise<void> {
  let target: string | null
  if (documentPath !== undefined) target = documentPath
  else if (IS_TAURI) target = getActiveEditorStoreOrNull()?.getDocumentFilePath() ?? null
  else target = null
  for (const file of files) {
    try {
      await addSkillWithFeedback(await skillFromFile(file), false, target)
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }
}
