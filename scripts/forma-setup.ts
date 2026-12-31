// Prepares a checkout to run Praxis Forma without Rust's WebAssembly target: takes the HTML
// engine's module from the npm package built from the same source, then builds the packages.
//   bun scripts/forma-setup.ts
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
const wasmDir = join(root, 'packages/html-engine/wasm')
const wasm = join(wasmDir, 'html-engine.wasm')

async function run(command: string[], cwd = root, env: Record<string, string> = {}) {
  const child = Bun.spawn(command, {
    cwd,
    env: { ...process.env, ...env },
    stdout: 'inherit',
    stderr: 'inherit'
  })
  if ((await child.exited) !== 0) throw new Error(`${command.join(' ')} failed`)
}

if (!(await Bun.file(wasm).exists())) {
  const { version } = JSON.parse(
    await readFile(join(root, 'packages/html-engine/package.json'), 'utf8')
  ) as { version: string }
  const temporary = await mkdtemp(join(tmpdir(), 'forma-wasm-'))
  try {
    await run(['npm', 'pack', '--silent', `@open-pencil/html-engine@${version}`], temporary)
    await run(['tar', 'xzf', `open-pencil-html-engine-${version}.tgz`], temporary)
    await mkdir(wasmDir, { recursive: true })
    await Bun.write(wasm, Bun.file(join(temporary, 'package/wasm/html-engine.wasm')))
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}
await run(['bun', 'run', 'build:packages'], root, { FORMA_PREBUILT_WASM: '1' })
