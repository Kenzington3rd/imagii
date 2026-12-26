import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'

// T-122: the .srt bundled in a Clip Kit is timed for the clip, not the source.
// The real handler, driven through a captured ipcMain.handle, on real files.
type Result = { ok: true } | { ok: false; reason: string }
const handlers = new Map<string, (e: unknown, req: unknown) => Promise<Result>>()
const TMP = mkdtempSync(path.join(tmpdir(), 'imagii-t122-'))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (e: unknown, req: unknown) => Promise<Result>) => {
      handlers.set(channel, fn)
    }
  },
  dialog: {},
  BrowserWindow: {},
  shell: {},
  app: { getPath: () => TMP }
}))

const { registerCaptionsIpc } = await import('./captions')

const srcPath = path.join(TMP, 'captions', 'source.srt')
const SOURCE_SRT =
  '1\n00:00:05,000 --> 00:00:07,000\nbefore the clip\n\n' +
  '2\n00:02:11,000 --> 00:02:13,000\ninside the clip\n'
const copy = (destPath: string, extra: Record<string, unknown> = {}): Promise<Result> => {
  const handler = handlers.get('captions:copySrtTo')
  if (!handler) throw new Error('captions:copySrtTo was not registered')
  return handler({}, { srcPath, destPath, ...extra })
}

beforeAll(() => {
  mkdirSync(path.dirname(srcPath), { recursive: true })
  writeFileSync(srcPath, SOURCE_SRT, 'utf8')
  registerCaptionsIpc()
})
afterAll(() => rmSync(TMP, { recursive: true, force: true }))

describe('captions:copySrtTo with a clip range (T-122)', () => {
  it("writes the cues on the clip's clock, dropping those outside it", async () => {
    const dest = path.join(TMP, 'clip.srt')
    await expect(copy(dest, { range: { startSec: 130, endSec: 150 } })).resolves.toEqual({ ok: true })
    expect(readFileSync(dest, 'utf8')).toBe(
      '1\n00:00:01,000 --> 00:00:03,000\ninside the clip\n'
    )
  })

  it('divides the times by the clip speed', async () => {
    const dest = path.join(TMP, 'fast.srt')
    await copy(dest, { range: { startSec: 130, endSec: 150, speed: 2 } })
    expect(readFileSync(dest, 'utf8')).toContain('00:00:00,500 --> 00:00:01,500')
  })

  it('writes no file for a clip with no cue in range, and says why', async () => {
    const dest = path.join(TMP, 'silent.srt')
    await expect(copy(dest, { range: { startSec: 30, endSec: 50 } })).resolves.toEqual({
      ok: false,
      reason: 'no cue in range'
    })
    expect(existsSync(dest)).toBe(false)
  })

  it('refuses a malformed range before writing anything', async () => {
    const dest = path.join(TMP, 'bad.srt')
    for (const range of [
      { startSec: 10, endSec: 10 },
      { startSec: -1, endSec: 5 },
      { startSec: 0, endSec: Number.NaN },
      { startSec: 0, endSec: 5, speed: 0 },
      { startSec: 0 },
      null
    ]) {
      await expect(copy(dest, { range })).rejects.toThrow()
    }
    expect(existsSync(dest)).toBe(false)
  })

  it('copies the file unchanged when no range is given', async () => {
    const dest = path.join(TMP, 'whole.srt')
    await expect(copy(dest)).resolves.toEqual({ ok: true })
    expect(readFileSync(dest, 'utf8')).toBe(SOURCE_SRT)
  })
})
