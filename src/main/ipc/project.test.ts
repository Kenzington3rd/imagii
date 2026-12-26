import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { ImagiiProject } from '../../shared/workspace'
import { PROJECT_SAVE_MAX_BYTES, validateProjectJsonString } from '../../shared/projectValidation'

/**
 * T-115 — a project that saved must reopen. `project:save` had no size check
 * while loading refused past 50 MB, so a few screenshots produced "Project
 * saved" and then "Couldn't open".
 */

let dir = ''
let savePath = ''
let openPath = ''
const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()

async function register(): Promise<void> {
  vi.resetModules()
  handlers.clear()
  vi.doMock('electron', () => ({
    app: { getPath: () => dir, getVersion: () => '9.9.9' },
    ipcMain: {
      handle: (channel: string, fn: (...args: unknown[]) => Promise<unknown>) =>
        handlers.set(channel, fn)
    },
    BrowserWindow: { getFocusedWindow: () => ({}), getAllWindows: () => [{}] },
    dialog: {
      showSaveDialog: async () => ({ canceled: false, filePath: savePath }),
      showOpenDialog: async () => ({ canceled: false, filePaths: [openPath] })
    }
  }))
  const { registerProjectIpc } = await import('./project')
  registerProjectIpc()
}

function projectWithImage(bytes: number): ImagiiProject {
  return {
    schemaVersion: 3,
    savedAt: Date.now(),
    appVersion: '1.0.0',
    imageCanvas: {
      doc: {
        width: 100,
        height: 100,
        background: '#ffffff',
        layers: [
          { id: 'a', type: 'image', src: `data:image/png;base64,${'A'.repeat(bytes)}` } as never
        ]
      }
    }
  }
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'imagii-project-'))
  savePath = path.join(dir, 'p.imagii.json')
  openPath = savePath
  await register()
})

afterEach(async () => {
  vi.doUnmock('electron')
  await rm(dir, { recursive: true, force: true })
})

describe('project:save size cap (T-115)', () => {
  it('refuses a project that could not be reopened, naming the cause', async () => {
    const save = handlers.get('project:save')!
    await expect(save({}, projectWithImage(PROJECT_SAVE_MAX_BYTES + 1))).rejects.toThrow(
      /^This project is too big to save \(\d+ MB, mostly images\)\. Export the canvas and start a new project, or remove large images\.$/
    )
    expect(existsSync(savePath)).toBe(false)
  })

  it('whatever it does save, it can open again — the cap is on the bytes written', async () => {
    // Just under the cap when compact, over it once pretty-printed: many
    // small layers, so indentation is most of the difference.
    const layer = { id: 'x', type: 'rect', a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 }
    const per = JSON.stringify(layer).length + 1
    const project = projectWithImage(0)
    project.imageCanvas!.doc.layers = Array.from(
      { length: Math.floor((PROJECT_SAVE_MAX_BYTES - 1000) / per) },
      () => layer
    ) as never
    const save = handlers.get('project:save')!
    const outcome = await save({}, project).then(
      () => 'saved',
      () => 'refused'
    )
    if (outcome === 'saved') {
      expect(validateProjectJsonString(await readFile(savePath, 'utf8')).ok).toBe(true)
    } else {
      expect(existsSync(savePath)).toBe(false)
    }
  }, 60_000)
})
