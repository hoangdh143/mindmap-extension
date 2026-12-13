import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

export const PORT = 47190

/** Start the built extension server on an empty temporary maps folder. */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const root = path.resolve(import.meta.dirname, '..')
  const entry = path.join(root, 'extension', 'server', 'index.js')
  if (!existsSync(entry) || !existsSync(path.join(root, 'extension', 'app', 'index.html'))) {
    throw new Error('Build the extension first: npm run build')
  }
  const dir = await mkdtemp(path.join(tmpdir(), 'mindmap-e2e-'))
  process.env['MINDMAP_E2E_DIR'] = dir
  // stdin stays open: the MCP server exits when its stdio closes.
  const server = spawn(process.execPath, [entry], {
    env: {
      ...process.env,
      MINDMAP_DIR: dir,
      MINDMAP_PORT: String(PORT),
      // Keep the user's own MindMap settings out of the test.
      MINDMAP_SETTINGS: path.join(dir, '.settings.json'),
    },
    stdio: ['pipe', 'ignore', 'pipe'],
  })
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The extension server did not start')), 15_000)
    server.stderr.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes('MindMap app at')) {
        clearTimeout(timer)
        resolve()
      }
    })
    server.once('exit', (code) =>
      reject(new Error(`The extension server exited (${String(code)})`))
    )
  })
  return async () => {
    server.kill()
    await rm(dir, { recursive: true, force: true })
  }
}
