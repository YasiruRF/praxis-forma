// Prepares a checkout to run Praxis Forma without Rust's WebAssembly target: takes the HTML
// engine's module from the npm package built from the same source, then builds the packages.
//   bun scripts/forma-setup.ts
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
const wasmDir = join(root, 'packages/html-engine/wasm')
const wasm = join(wasmDir, 'html-engine.wasm')
const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d]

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
  const pkgRaw: unknown = JSON.parse(
    await readFile(join(root, 'packages/html-engine/package.json'), 'utf8')
  )
  const version =
    typeof pkgRaw === 'object' && pkgRaw !== null && 'version' in pkgRaw && typeof pkgRaw.version === 'string'
      ? pkgRaw.version
      : null
  if (!version) throw new Error('Could not read @open-pencil/html-engine version')
  const temporary = await mkdtemp(join(tmpdir(), 'forma-wasm-'))
  try {
    await run(['npm', 'pack', '--silent', `@open-pencil/html-engine@${version}`], temporary)
    await run(['tar', 'xzf', `open-pencil-html-engine-${version}.tgz`], temporary)
    const bytes = new Uint8Array(
      await Bun.file(join(temporary, 'package/wasm/html-engine.wasm')).arrayBuffer()
    )
    if (bytes.length < 4 || !WASM_MAGIC.every((byte, index) => bytes[index] === byte)) {
      throw new Error('Downloaded html-engine.wasm is not a valid WebAssembly module')
    }
    await mkdir(wasmDir, { recursive: true })
    const partial = `${wasm}.partial`
    await Bun.write(partial, bytes)
    await rename(partial, wasm)
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}
await run(['bun', 'run', 'build:packages'], root, { FORMA_PREBUILT_WASM: '1' })
