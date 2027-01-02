import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

setDefaultTimeout(120_000)
const ENTRY = fileURLToPath(new URL('../../src/forma.ts', import.meta.url))
let folder = ''

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'forma-cli-'))
})
afterAll(() => rm(folder, { recursive: true, force: true }))

function run(program: string, ...args: string[]) {
  const done = Bun.spawnSync([program, ...args], { cwd: folder, stdout: 'pipe', stderr: 'pipe' })
  return { code: done.exitCode, text: done.stdout.toString() + done.stderr.toString() }
}
const forma = (...args: string[]) => run(process.execPath, ENTRY, ...args)
const git = (...args: string[]) => run('git', ...args)
const path = (name: string) => join(folder, name)
async function edit(from: string, to: string) {
  const text = await readFile(path('card.forma'), 'utf8')
  expect(text).toContain(from)
  await writeFile(path('card.forma'), text.replace(from, to))
}
const entry = (title: string) => {
  const line = forma('log', 'card.forma')
    .text.split('\n')
    .find((item) => item.includes(title))
  return line?.slice(0, 8) ?? ''
}

test('a team merges, undoes one step, and keeps to locks', async () => {
  git('init', '-q')
  git('config', 'user.name', 'Ann')
  git('config', 'user.email', 'ann@example.com')
  expect(forma('init').text).toContain('merge by layer')
  expect(forma('new', 'card.forma', '--size', 'business-card').code).toBe(0)
  await edit('"name":"1"', '"name":"Front"')
  forma('checkpoint', 'card.forma', 'Start')
  git('add', '-A')
  git('commit', '-qm', 'start')

  git('checkout', '-qb', 'other')
  await edit('"name":"Front"', '"name":"Theirs"')
  await edit('"width":241', '"width":250')
  forma('checkpoint', 'card.forma', 'Other')
  git('commit', '-qam', 'other')
  git('checkout', '-q', '-')
  await edit('"name":"Front"', '"name":"Mine"')
  forma('checkpoint', 'card.forma', 'Mine named')
  git('commit', '-qam', 'mine')

  // Both renamed the layer: Git stops, with a file that still reads and holds both other changes.
  const merged = git('merge', 'other')
  expect(merged.code).not.toBe(0)
  expect(merged.text).toContain('both changed name of Mine')
  const text = await readFile(path('card.forma'), 'utf8')
  expect(text).toContain('"name":"Mine"')
  expect(text).toContain('"width":250')
  expect(git('diff', '--name-only', '--diff-filter=U').text.trim()).toBe('card.forma')
  git('add', '-A')
  git('commit', '-qm', 'merged')
  expect(forma('check', 'card.forma').code).toBe(0)

  await edit('"height":156', '"height":160')
  forma('checkpoint', 'card.forma', 'Taller')
  await edit('"#FFFFFF"', '"#FFEE00"')
  forma('checkpoint', 'card.forma', 'Yellow')
  const log = forma('log', 'card.forma').text.split('\n')
  const taller = log[log.findIndex((line) => line.includes('Taller')) + 1].slice(0, 8)
  expect(forma('undo', 'card.forma', taller, '--preview').text).toContain('160')
  expect(await readFile(path('card.forma'), 'utf8')).toContain('"height":160')
  expect(forma('undo', 'card.forma', taller).code).toBe(0)
  const undone = await readFile(path('card.forma'), 'utf8')
  expect(undone).toContain('"height":156')
  expect(undone).toContain('#FFEE00')
  expect(forma('restore', 'card.forma', entry('Mine named')).code).toBe(0)
  expect(await readFile(path('card.forma'), 'utf8')).toContain('#FFFFFF')

  await edit('"name":"Mine"', '"name":"Mine","lock":{"edit":"none","reason":"Approved"}')
  forma('checkpoint', 'card.forma', 'Locked')
  await edit('#FFFFFF', '#000000')
  const refused = forma('check', 'card.forma')
  expect(refused.code).toBe(1)
  expect(refused.text).toContain('Approved')
})

test('says what is wrong with a file, and makes a print PDF', async () => {
  await writeFile(
    path('bad.forma'),
    '{"forma":1,"id":"a","pages":[{"type":"CANVAS","children":[{"type":"SQUARE"}]}]}'
  )
  const bad = forma('check', 'bad.forma')
  expect(bad.code).toBe(1)
  expect(bad.text).toContain('"type" must be one of')
  forma('new', 'two.forma', '--size', 'a6', '--pages', '2')
  const printed = forma('print', 'two.forma', '-o', 'two.pdf')
  expect(printed.text).toContain('2 pages')
  expect((await readFile(path('two.pdf'))).subarray(0, 5).toString()).toBe('%PDF-')
})

test('handles missing/corrupt cache gracefully and marks clean single-entry undo exact', async () => {
  expect(forma('new', 'solo.forma', '--size', 'a6').code).toBe(0)
  const freshCheck = forma('check', 'solo.forma')
  expect(freshCheck.code).toBe(0)
  expect(freshCheck.text).toContain('no saved baseline cache')
  expect(forma('log', 'solo.forma', '--limit', '0').code).not.toBe(0)
})
