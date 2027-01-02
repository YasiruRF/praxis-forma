import { compact } from 'es-toolkit'
import { escape } from 'es-toolkit/string'

import guidance from './catalog.md?raw'
import type { Skill } from './types'

/** The specification's description limit, applied to every listing so no skill crowds the rest. */
const MAX_LISTED_DESCRIPTION = 1024

function listedDescription(description: string): string {
  return description.length > MAX_LISTED_DESCRIPTION
    ? `${description.slice(0, MAX_LISTED_DESCRIPTION - 1)}…`
    : description
}

/** What guidelines may take of every request's instructions, so they never crowd out the rest. */
const MAX_GUIDELINES_LENGTH = 40_000

/** Guidelines the team set, whole, as every design must follow them. Empty when there are none. */
function guidelinesSection(skills: readonly Skill[]): string {
  let left = MAX_GUIDELINES_LENGTH
  const sections: string[] = []
  for (const { name, instructions } of skills) {
    if (left <= 0) break
    const cut = instructions.length > left
    const text = cut ? `${instructions.slice(0, left)}\n(The rest did not fit.)` : instructions
    left -= text.length
    sections.push(`<guidelines name="${escape(name)}">\n${text}\n</guidelines>`)
  }
  if (sections.length === 0) return ''
  return [
    '## Design guidelines',
    '',
    'The team set these rules. Follow them in every design you make or change, ahead of your own taste and of any skill. When a request goes against one, say which, and ask unless the person clearly means to make an exception.',
    '',
    ...sections
  ].join('\n')
}

/**
 * The part of the model's instructions that lists skills by name and description, in the
 * `<available_skills>` form pi and Claude Code use; the instructions themselves load on demand.
 * Skills the user runs only by name are left out. Empty when nothing is listed.
 */
export function skillCatalog(skills: readonly Skill[]): string {
  const guidelines = guidelinesSection(skills.filter((skill) => skill.always))
  const listed = skills.filter((skill) => skill.modelInvocable && !skill.always)
  if (listed.length === 0) return guidelines
  const entries = listed.map((skill) =>
    [
      '  <skill>',
      `    <name>${escape(skill.name)}</name>`,
      `    <description>${escape(listedDescription(skill.description))}</description>`,
      '  </skill>'
    ].join('\n')
  )
  const catalog = [guidance.trim(), '<available_skills>', ...entries, '</available_skills>']
  return compact([catalog.join('\n'), guidelines]).join('\n\n')
}
