import { errorMessage } from '@open-pencil/std/errors'

import { openSettingsDialog } from '@/app/settings/dialog'
import { toast } from '@/app/shell/ui'

import { addSkill, skillFromFile } from './add'
import type { StoredSkill } from './sources/uploaded'

/** Adds a skill and says where it went. Resolves to whether it was added. */
export async function addSkillWithFeedback(skill: StoredSkill, replace = false): Promise<boolean> {
  try {
    const added = await addSkill(skill, replace)
    if (added.status === 'exists') {
      toast.warning(`There is already one called “${skill.name}”.`, {
        label: 'Replace it',
        run: () => void addSkillWithFeedback(skill, true)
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

export async function addSkillFiles(files: readonly File[]): Promise<void> {
  for (const file of files) {
    try {
      await addSkillWithFeedback(await skillFromFile(file))
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }
}
