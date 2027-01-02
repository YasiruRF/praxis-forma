import { execFileSync } from 'node:child_process'
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { hasErrorCode } from '@open-pencil/std/errors'

const SKILLS = fileURLToPath(new URL('../../../../skills/praxis-forma/', import.meta.url))
const ENTRY = fileURLToPath(new URL('../forma.ts', import.meta.url))
const SKILL_FILES = ['SKILL.md', 'format.md', 'design.md', 'print.md']
/** Where agents look for skills: the shared folder, and Claude's own. */
const AGENT_FOLDERS = ['.agents/skills', '.claude/skills']
const NOTE =
  'Designs are `.forma` files. Read `.agents/skills/praxis-forma/SKILL.md` before changing one.'

const shellQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`

/** Adds `line` to a file that does not have it, making the file if there is none. */
async function addLine(path: string, line: string): Promise<boolean> {
  let text = ''
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (!hasErrorCode(error, 'ENOENT')) throw error
  }
  if (text.split(/\r?\n/).some((entry) => entry.trim() === line)) return false
  await appendFile(path, `${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`)
  return true
}

/** Readies a folder for a team and its agents. Answers with what it did. */
export async function setUpProject(folder: string, git: boolean): Promise<string[]> {
  const done: string[] = []
  for (const parent of AGENT_FOLDERS) {
    for (const name of SKILL_FILES) {
      const path = join(folder, parent, 'praxis-forma', name)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, await readFile(join(SKILLS, name)))
    }
  }
  done.push('Agents: added the praxis-forma skill.')
  for (const name of ['AGENTS.md', 'CLAUDE.md']) {
    if (await addLine(join(folder, name), NOTE)) done.push(`Agents: noted it in ${name}.`)
  }
  if (!git) return [...done, 'This folder is not a Git repository, so merging was not set up.']
  await addLine(join(folder, '.gitattributes'), '*.forma text eol=lf merge=forma')
  // One computer on two branches adds to one history file; both sides' lines are kept.
  await addLine(join(folder, '.gitattributes'), '**/.forma/history/** text eol=lf merge=union')
  const set = (key: string, value: string) =>
    execFileSync('git', ['config', `merge.forma.${key}`, value], { cwd: folder })
  set('name', 'Praxis Forma merge')
  set('driver', `${shellQuote(process.execPath)} ${shellQuote(ENTRY)} merge %O %A %B %P`)
  return [
    ...done,
    'Git: .forma files now merge by layer. Everyone runs forma init once in their own copy.'
  ]
}
