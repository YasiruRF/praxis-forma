import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { invokeNative } from '#tests/helpers/tauri/invoke'

/** Runs Git as a teammate would from a terminal. */
function git(folder: string, ...args: string[]): string {
  const who = ['-c', 'user.name=Ben', '-c', 'user.email=ben@example.com']
  return execFileSync('git', [...who, ...args], { cwd: folder, encoding: 'utf8' }).trim()
}

/** Waits in the page for an element, then presses it or types into it: one trip for a whole step. */
async function act(selector: string, text?: string) {
  await browser.execute(
    async (selector, text) => {
      for (let tried = 0; tried < 300; tried++) {
        const found = document.querySelector<HTMLInputElement | HTMLButtonElement>(selector)
        if (found && !found.disabled) {
          if (text === null) found.click()
          else {
            found.value = text
            found.dispatchEvent(new Event('input', { bubbles: true }))
          }
          return
        }
        await new Promise((done) => setTimeout(done, 100))
      }
      throw new Error(`${selector} cannot be used`)
    },
    selector,
    text ?? null
  )
}

const test = (id: string) => `[data-test-id="${id}"]`
const press = (id: string) => act(test(id))

/** Waits for `done`, which looks at files rather than the page. */
async function until(done: () => boolean) {
  for (let tried = 0; tried < 300; tried++) {
    if (done()) return
    await new Promise((next) => setTimeout(next, 100))
  }
  assert.fail(`waited too long for ${done}`)
}

/** Changes a layer of the open design the way its panel does. */
async function change(name: string, fields: Record<string, unknown>) {
  await browser.execute(
    (name, fields) => {
      const store = window.openPencil?.getStore?.() as unknown as {
        graph: { getAllNodes(): Iterable<{ id: string; name: string }> }
        updateNodeWithUndo(id: string, fields: Record<string, unknown>, label: string): void
      }
      const node = [...store.graph.getAllNodes()].find((item) => item.name === name)
      if (!node) throw new Error(`no layer ${name}`)
      store.updateNodeWithUndo(node.id, fields, 'Edit')
    },
    name,
    fields
  )
}

/** Waits until an action is over, and shows what stopped one that failed. */
async function settled() {
  const problem = await browser.execute(async () => {
    const say = (id: string) => document.querySelector(`[data-test-id="${id}"]`)?.textContent ?? ''
    for (let tried = 0; tried < 300; tried++) {
      if (say('forma-sync-now').trim() === 'Sync') break
      await new Promise((done) => setTimeout(done, 100))
    }
    return say('forma-sync-problem')
  })
  assert.equal(problem, '')
}

describe('syncing with buttons', function () {
  // A trip to the page can take seconds.
  this.timeout(180_000)

  const folder = mkdtempSync(join(tmpdir(), 'forma-sync-'))
  const [shared, ada, ben] = ['shared', 'ada', 'ben'].map((name) => join(folder, name))
  const design = (copy: string) => readFileSync(join(copy, 'poster.forma'), 'utf8')
  const edit = (from: string, to: string) => {
    const text = design(ben)
    assert.ok(text.includes(from), `no ${from} in the design`)
    writeFileSync(join(ben, 'poster.forma'), text.replace(from, to))
  }

  before(async () => {
    git(folder, 'init', '-q', '--bare', '--initial-branch=main', shared)
    git(folder, 'clone', '-q', shared, ada)
    execFileSync(
      'bun',
      ['packages/cli/src/forma.ts', 'new', join(ada, 'poster.forma'), '--from', 'event-poster-a3'],
      { cwd: process.cwd() }
    )
    writeFileSync(join(ada, 'private.txt'), 'not for the team')
    await invokeNative('native_test_open_file', { path: join(ada, 'poster.forma') })
    await browser.execute(async () => {
      const layers = () => {
        const store = window.openPencil?.getStore?.() as unknown as {
          graph: { getAllNodes(): Iterable<{ name: string }> }
        }
        return [...store.graph.getAllNodes()].map(({ name }) => name)
      }
      for (let tried = 0; tried < 300 && !layers().includes('Organiser'); tried++) {
        await new Promise((done) => setTimeout(done, 100))
      }
    })
    await press('forma-sync-button')
  })

  after(() => rmSync(folder, { recursive: true, force: true }))

  it('sends a design, and only what is ticked', async () => {
    await press('forma-sync-now')
    const identity = test('forma-sync-identity')
    await act(`${identity} input:not([type=email])`, 'Ada')
    await act(`${identity} input[type=email]`, 'ada@example.com')
    await act(`${identity} button[type=submit]`)
    await until(() => git(shared, 'branch', '--list', 'main') !== '')
    await settled()
    git(folder, 'clone', '-q', shared, ben)
    assert.match(git(ben, 'log', '-1', '--format=%an: %s'), /^Ada: Add poster/i)
    assert.ok(!git(ben, 'ls-files').includes('private.txt'))
  })

  it('merges what a teammate changed into the open design, and sends both', async () => {
    edit('"name":"Title"', '"name":"Heading"')
    git(ben, 'commit', '-qam', 'Rename the title')
    git(ben, 'push', '-q')
    await change('Date', { fontSize: 77 })
    await press('forma-sync-now')
    await until(() => git(shared, 'log', '-1', '--format=%s').startsWith('Merge'))
    await settled()
    const text = design(ada)
    assert.ok(text.includes('"name":"Heading"') && text.includes('"fontSize":77'))
    const shown = await browser.execute(async () => {
      const store = window.openPencil?.getStore?.() as unknown as {
        graph: { getAllNodes(): Iterable<{ name: string }> }
      }
      for (let tried = 0; tried < 100; tried++) {
        if ([...store.graph.getAllNodes()].some(({ name }) => name === 'Heading')) return true
        await new Promise((done) => setTimeout(done, 100))
      }
      return false
    })
    assert.ok(shown, 'the open design shows the teammate’s change')
    assert.equal(git(ada, 'status', '--porcelain', '--', 'poster.forma'), '')
  })

  it('commits and pushes one at a time', async () => {
    await change('Date', { fontSize: 78 })
    await press('forma-sync-commit')
    await settled()
    assert.equal(git(ada, 'rev-list', '--count', 'origin/main..main'), '1')
    await press('forma-sync-push')
    await settled()
    assert.equal(git(shared, 'rev-parse', 'main'), git(ada, 'rev-parse', 'main'))
  })

  it('keeps this side of a clash and lists it in History', async () => {
    git(ben, 'pull', '-q')
    edit('"fontSize":78', '"fontSize":90')
    git(ben, 'commit', '-qam', 'Bigger date')
    git(ben, 'push', '-q')
    await change('Date', { fontSize: 60 })
    await press('forma-sync-now')
    await until(() => git(shared, 'log', '-1', '--format=%an').startsWith('Ada'))
    await settled()
    assert.ok(design(ada).includes('"fontSize":60'))
    const listed = await browser.execute(async () => {
      const buttons = [...document.querySelectorAll('button')]
      buttons.find((button) => button.textContent?.trim() === 'Review')?.click()
      await new Promise((done) => setTimeout(done, 1000))
      return document.querySelector('[data-test-id="forma-conflicts"]')?.textContent ?? ''
    })
    assert.match(listed, /1 to decide/)
  })
})
