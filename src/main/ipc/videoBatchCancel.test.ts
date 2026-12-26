import { describe, it, expect, vi, beforeEach } from 'vitest'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { CANCELLED_MESSAGE } from '../../shared/cancel'
import { CAPTIONS_MISSING_MESSAGE } from '../../shared/captions'

/**
 * T-98 / T-112 — Cancel is a latch, and it is per batch. The runners are
 * mocked (captionsBurnIn.test.ts's technique) so a Cancel can be landed at
 * exactly the moment there is no child to kill.
 */

const handlers = new Map<string, (e: unknown, ...args: unknown[]) => unknown>()

type Runner = (spec: unknown, ...rest: unknown[]) => Promise<{ outputPath: string }>
const runExportJob = vi.fn<Runner>()
const cancelExportJob = vi.fn()
const cancelAllExportJobs = vi.fn()
const extractFrame = vi.fn(async () => ({ outputPath: '/out/t.jpg' }))
const cancelFrameJobs = vi.fn()
const runGifExport = vi.fn<Runner>()

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (e: unknown, ...args: unknown[]) => unknown) => {
      handlers.set(channel, fn)
    }
  },
  dialog: {},
  BrowserWindow: {},
  shell: {},
  app: { getPath: () => tmpdir() }
}))
vi.mock('../ffmpeg/export', () => ({ runExportJob, cancelExportJob, cancelAllExportJobs }))
vi.mock('../ffmpeg/frame', () => ({ extractFrame, cancelFrameJobs, makeKitDir: vi.fn() }))
vi.mock('../ffmpeg/gif', () => ({ runGifExport, cancelGifJob: vi.fn(() => false) }))

const { registerVideoIpc } = await import('./video')
registerVideoIpc()

const source = path.join(tmpdir(), 'in.mp4')
const sender = { send: vi.fn() }
const call = async (channel: string, ...args: unknown[]): Promise<unknown> => {
  const handler = handlers.get(channel)
  if (!handler) throw new Error(`${channel} was not registered`)
  return handler({ sender }, ...args)
}
const job = (jobId: string): Record<string, unknown> => ({
  jobId,
  sourcePath: source,
  outDir: tmpdir(),
  clip: { id: 'c', name: 'c', startSec: 0, endSec: 2, textOverlays: [], selectedPresets: [] },
  preset: 'youtube'
})

beforeEach(() => {
  runExportJob.mockReset()
  runExportJob.mockImplementation(async () => ({ outputPath: '/out/a.mp4' }))
  cancelExportJob.mockClear()
})

describe('a Cancel that lands between two jobs', () => {
  it('stops the batch: the next job never starts', async () => {
    runExportJob.mockImplementationOnce(async () => {
      // The click arrives as job 1 finishes: nothing is left to kill.
      await call('video:cancelBatch', 'batch-gap')
      return { outputPath: '/out/a.mp4' }
    })
    await expect(
      call('video:exportBatch', [job('g1'), job('g2'), job('g3')], 'batch-gap')
    ).rejects.toThrow(CANCELLED_MESSAGE)
    expect(runExportJob).toHaveBeenCalledTimes(1)
  })

  it('stops only its own batch — the other one runs every job', async () => {
    runExportJob.mockImplementationOnce(async () => {
      await call('video:cancelBatch', 'batch-someone-else')
      return { outputPath: '/out/a.mp4' }
    })
    await call('video:exportBatch', [job('o1'), job('o2')], 'batch-mine')
    expect(runExportJob).toHaveBeenCalledTimes(2)
    expect(cancelAllExportJobs).not.toHaveBeenCalled()
  })

  it('kills the running job of that batch and hands the runner the latch', async () => {
    let latched: (() => boolean) | undefined
    runExportJob.mockImplementationOnce(async (_job, _progress, isCancelled) => {
      latched = isCancelled as () => boolean
      expect(latched()).toBe(false)
      await call('video:cancelBatch', 'batch-live')
      return { outputPath: '/out/a.mp4' }
    })
    await call('video:exportBatch', [job('live-1')], 'batch-live')
    expect(cancelExportJob).toHaveBeenCalledWith('live-1')
    expect(cancelFrameJobs).toHaveBeenCalledWith('batch-live')
    // What the runner reads after its probe.
    expect(latched?.()).toBe(true)
  })

  it('a kit cancelled before its thumbnails extracts none', async () => {
    await call('video:cancelBatch', 'batch-thumbs')
    await expect(
      call('video:extractFrame', {
        sourcePath: source,
        timeSec: 1,
        outputPath: path.join(tmpdir(), 't.jpg'),
        batchId: 'batch-thumbs'
      })
    ).rejects.toThrow(CANCELLED_MESSAGE)
    expect(extractFrame).not.toHaveBeenCalled()
  })

  it('a GIF cancelled during its probe is told so', async () => {
    let latched = false
    runGifExport.mockImplementationOnce(async (_spec, isCancelled) => {
      await call('video:cancelGif', 'gif-probe')
      latched = (isCancelled as () => boolean)()
      return { outputPath: '/out/a.gif' }
    })
    await call('video:exportGif', {
      jobId: 'gif-probe',
      sourcePath: source,
      outDir: tmpdir(),
      clip: { startSec: 0, endSec: 1, textOverlays: [], cropRect: null },
      width: 320,
      fps: 15,
      speed: 1
    })
    expect(latched).toBe(true)
  })
})

describe('captions on an export batch (T-118)', () => {
  const style = { fontSize: 64, position: 'bottom', primaryColor: '#ffffff', outlineColor: '#000000' }
  const captioned = (jobId: string, captions: unknown): Record<string, unknown> => ({
    ...job(jobId),
    captions
  })
  const srtPath = path.join(tmpdir(), 'a.srt')

  it('refuses a path that is not a safe .srt, and a malformed style', async () => {
    for (const captions of [
      { srtPath: 'relative.srt', style },
      { srtPath: path.join(tmpdir(), 'secrets.txt'), style },
      { srtPath, style: { ...style, primaryColor: 'red' } }
    ]) {
      await expect(call('video:exportBatch', [captioned('a', captions)])).rejects.toThrow()
    }
    expect(runExportJob).not.toHaveBeenCalled()
  })

  it('a missing captions file fails its own job; the others still run, then it says why', async () => {
    runExportJob.mockImplementationOnce(async () => {
      throw new Error(CAPTIONS_MISSING_MESSAGE)
    })
    await expect(
      call('video:exportBatch', [captioned('a', { srtPath, style }), job('b')], 'batch-captions')
    ).rejects.toThrow(
      'The captions file has been moved or deleted. Transcribe again, then export again.'
    )
    expect(runExportJob).toHaveBeenCalledTimes(2)
    expect(sender.send).toHaveBeenCalledWith('video:jobComplete', {
      jobId: 'b',
      outputPath: '/out/a.mp4'
    })
  })
})
