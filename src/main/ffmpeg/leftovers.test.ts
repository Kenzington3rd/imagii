import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

vi.mock('../audio/probe', () => ({
  probeAudio: async () => ({ duration: 60, channels: 2 })
}))

const { runExportJob, cancelExportJob } = await import('./export')
const { runAudioExport, runAudioReattach, cancelAudioJob } = await import('../audio/process')
const { DEFAULT_CHAIN_SPEC } = await import('../../shared/audio')
const { runGifExport } = await import('./gif')
const { runReframe } = await import('./reframe')
const { runPipComposite } = await import('./concat')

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
      clip: { startSec: 0, endSec: 1, textOverlays: [], cropRect: null },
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
          outDir: dir,
          position: 'center',
          clip: { name: 'c', startSec: 0, endSec: 1, cropRect: null, textOverlays: [] },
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

describe('audio export leftovers (T-100)', () => {
  const chain = { ...DEFAULT_CHAIN_SPEC, loudnorm: false }
  const audioExport = (jobId: string) =>
    runAudioExport(
      { jobId, sourcePath: '/in.wav', outputPath: path.join(dir, 'a.mp3'), chain, format: 'mp3' },
      () => undefined
    )
  const reattach = (jobId: string) =>
    runAudioReattach(
      { jobId, videoPath: '/in.mp4', sourcePath: '/in.wav', outputPath: path.join(dir, 'v.mp4'), chain },
      () => undefined
    )

  it('a cancelled audio export removes the file it was writing', async () => {
    const run = audioExport('a1')
    const child = await spawned()
    writeFileSync(path.join(dir, 'a.mp3'), 'half')
    cancelAudioJob('a1')
    child.emit('close', null)
    await expect(run).rejects.toThrow(CANCELLED_MESSAGE)
    expect(existsSync(path.join(dir, 'a.mp3'))).toBe(false)
  })

  it('a finished audio file that was never reopened is kept', async () => {
    writeFileSync(path.join(dir, 'a.mp3'), 'yesterday')
    const run = audioExport('a2')
    const child = await spawned()
    child.emit('close', 1)
    await expect(run).rejects.toThrow(/FFmpeg exit 1/)
    expect(readFileSync(path.join(dir, 'a.mp3'), 'utf8')).toBe('yesterday')
  })

  it('a re-attach that fails in the mux pass leaves neither file', async () => {
    const run = reattach('a3')
    const render = await spawned()
    writeFileSync(path.join(dir, 'v.cleaned.wav'), 'audio')
    render.emit('close', 0)
    await vi.waitFor(() => expect(children).toHaveLength(2))
    writeFileSync(path.join(dir, 'v.mp4'), 'half')
    children[1]!.emit('close', 1)
    await expect(run).rejects.toThrow(/FFmpeg exit 1/)
    expect(readdirSync(dir)).toEqual([])
  })

  it('a Cancel during the probe spawns nothing (T-98)', async () => {
    for (const [id, start] of [['a4', audioExport], ['a5', reattach]] as const) {
      const outcome = start(id).then(
        () => 'finished',
        (e: Error) => e.message
      )
      cancelAudioJob(id) // no child yet: the source is still being read
      const settled = await Promise.race([
        outcome,
        new Promise((r) => setTimeout(() => r(`spawned ${children.length}`), 300))
      ])
      expect(settled).toBe(CANCELLED_MESSAGE)
    }
    expect(children).toHaveLength(0)
  })

  it('a re-attach cancelled during the probe keeps an older .cleaned.wav', async () => {
    writeFileSync(path.join(dir, 'v.cleaned.wav'), 'kept from before')
    const run = reattach('a6')
    cancelAudioJob('a6')
    const failed = expect(run).rejects.toThrow()
    await new Promise((r) => setTimeout(r, 50))
    for (const c of children) c.emit('close', 1) // without the latch a render starts: end it
    await failed
    expect(readFileSync(path.join(dir, 'v.cleaned.wav'), 'utf8')).toBe('kept from before')
  })
})

describe('picture-in-picture Cancel during the probe (T-98)', () => {
  it('spawns nothing and rejects with the sentinel', async () => {
    let cancelled = false
    const outcome = runPipComposite(
      'p1',
      '/base.mp4',
      '/cam.mp4',
      path.join(dir, 'pip.mp4'),
      { overlayWidth: 360, position: 'top-left', margin: 8 },
      () => cancelled
    ).then(
      () => 'finished',
      (e: Error) => e.message
    )
    cancelled = true // the base video is still being read
    const settled = await Promise.race([
      outcome,
      new Promise((r) => setTimeout(() => r(`spawned ${children.length}`), 300))
    ])
    expect(settled).toBe(CANCELLED_MESSAGE)
    expect(children).toHaveLength(0)
  })
})
