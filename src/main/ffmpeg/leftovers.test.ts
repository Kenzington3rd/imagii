import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { CANCELLED_MESSAGE } from '../../shared/cancel'

/**
 * T-100 — a cancelled or failed job takes its half-written output with it, and
 * only that. Real runners and a real folder; only the child is faked, so the
 * test decides what was written before the child died.
 */

class FakeChild extends EventEmitter {
  stdout = Object.assign(new EventEmitter(), { setEncoding: () => undefined })
  stderr = Object.assign(new EventEmitter(), { setEncoding: () => undefined })
  constructor(readonly args: string[]) {
    super()
  }
  kill(): boolean {
    return true
  }
}
let children: FakeChild[] = []

vi.mock('node:child_process', () => ({
  spawn: (_bin: string, args: string[]) => {
    const child = new FakeChild(args)
    children.push(child)
    return child
  }
}))
vi.mock('./probe', () => ({
  probeVideo: async () => ({ duration: 60, width: 1920, height: 1080 })
}))

const { runExportJob, cancelExportJob } = await import('./export')
const { runGifExport } = await import('./gif')
const { runReframe } = await import('./reframe')

let dir = ''
beforeEach(() => {
  children = []
  dir = mkdtempSync(path.join(tmpdir(), 'imagii-leftovers-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const clip = {
  id: 'c',
  name: 'c',
  startSec: 0,
  endSec: 2,
  cropRect: null, textOverlays: [],
  selectedPresets: ['youtube' as const]
}
const exportJob = (jobId: string) => ({
  jobId,
  sourcePath: '/in.mp4',
  outDir: dir,
  clip,
  preset: 'youtube' as const,
  outputFilename: 'out.mp4'
})
const spawned = async (): Promise<FakeChild> => {
  await vi.waitFor(() => expect(children).toHaveLength(1))
  return children[0]!
}

describe('half-written outputs', () => {
  it('a cancelled export removes the file it was writing', async () => {
    const out = path.join(dir, 'out.mp4')
    const run = runExportJob(exportJob('j1'), () => undefined)
    const child = await spawned()
    writeFileSync(out, 'half')
    cancelExportJob('j1')
    child.emit('close', null)
    await expect(run).rejects.toThrow(CANCELLED_MESSAGE)
    expect(existsSync(out)).toBe(false)
  })

  it('a failed GIF removes the file it was writing', async () => {
    const run = runGifExport({
      jobId: 'g',
      sourcePath: '/in.mp4',
      outDir: dir,
      startSec: 0,
      endSec: 1,
      width: 320,
      fps: 15,
      speed: 1
    })
    const child = await spawned()
    const out = child.args[child.args.length - 1]!
    writeFileSync(out, 'half')
    child.emit('close', 1)
    await expect(run).rejects.toThrow(/gif exit 1/)
    expect(existsSync(out)).toBe(false)
  })

  it('a finished file that was never reopened is kept', async () => {
    const out = path.join(dir, 'out.mp4')
    writeFileSync(out, 'yesterday’s good export')
    const run = runExportJob(exportJob('j2'), () => undefined)
    const child = await spawned()
    child.emit('close', 1) // died at graph setup: the output was never opened
    await expect(run).rejects.toThrow(/FFmpeg exit 1/)
    expect(readFileSync(out, 'utf8')).toBe('yesterday’s good export')
  })

  it('a Cancel during the probe spawns nothing (T-98)', async () => {
    await expect(
      runExportJob(exportJob('j3'), () => undefined, () => true)
    ).rejects.toThrow(CANCELLED_MESSAGE)
    await expect(
      runReframe(
        {
          jobId: 'r',
          sourcePath: '/in.mp4',
          outputPath: path.join(dir, 'r.mp4'),
          position: 'center',
          startSec: 0,
          endSec: 1,
          outputWidth: 1080,
          outputHeight: 1920
        },
        () => undefined,
        () => true
      )
    ).rejects.toThrow(CANCELLED_MESSAGE)
    expect(children).toHaveLength(0)
  })
})
