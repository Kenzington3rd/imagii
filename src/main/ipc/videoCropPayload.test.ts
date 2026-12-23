import { describe, it, expect, vi, beforeEach } from 'vitest'
import path from 'node:path'
import { tmpdir } from 'node:os'

// T-96: video:concat and video:exportGif now carry the clip's crop, and the
// crop becomes `crop=` arguments in an ffmpeg filter string — so both handlers
// refuse a malformed one at the IPC boundary, before any ffmpeg is spawned,
// and hand a good one to the runner untouched. Driven through a captured
// ipcMain.handle with the two runners mocked (the captionsBurnIn.test.ts
// technique): "rejected" and "runner never called" are the two halves of
// "before any work". Layer 5 runs the real runners.
const handlers = new Map<string, (e: unknown, req: unknown) => Promise<unknown>>()
const runConcat = vi.fn(async () => ({ outputPath: '/out/compilation.mp4' }))
const runGifExport = vi.fn(async () => ({ outputPath: '/out/clip.gif' }))
const runExportJob = vi.fn(async () => ({ outputPath: '/out/a.mp4' }))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (e: unknown, req: unknown) => Promise<unknown>) => {
      handlers.set(channel, fn)
    }
  },
  dialog: {},
  BrowserWindow: {},
  shell: {},
  app: { getPath: () => tmpdir() }
}))
vi.mock('../ffmpeg/concat', () => ({
  runConcat: (...args: unknown[]) => (runConcat as (...a: unknown[]) => unknown)(...args),
  runPipComposite: vi.fn(),
  cancelConcatJob: vi.fn()
}))
vi.mock('../ffmpeg/gif', () => ({
  runGifExport: (...args: unknown[]) => (runGifExport as (...a: unknown[]) => unknown)(...args),
  cancelGifJob: vi.fn()
}))

vi.mock('../ffmpeg/export', () => ({
  runExportJob: (...args: unknown[]) => (runExportJob as (...a: unknown[]) => unknown)(...args),
  cancelExportJob: vi.fn(),
  cancelAllExportJobs: vi.fn()
}))

const { registerVideoIpc } = await import('./video')

const source = path.join(tmpdir(), 'in.mp4')
const outDir = tmpdir()
const GOOD_CROP = { x: 0.25, y: 0.1, w: 0.5, h: 0.8 }

const call = (channel: string, params: Record<string, unknown>): Promise<unknown> => {
  const handler = handlers.get(channel)
  if (!handler) throw new Error(`${channel} was not registered`)
  return handler({ sender: { send: vi.fn() } }, params)
}
const concat = (segment: Record<string, unknown>): Promise<unknown> =>
  call('video:concat', {
    jobId: 'job-1',
    sourcePath: source,
    outDir,
    segments: [{ startSec: 0, endSec: 2, name: 'a', ...segment }],
    fadeMs: 0,
    width: 1920,
    height: 1080
  })
const gif = (clip: Record<string, unknown>, extra = {}): Promise<unknown> =>
  call('video:exportGif', {
    jobId: 'job-1',
    sourcePath: source,
    outDir,
    clip: { name: 'Clip 1', startSec: 0, endSec: 3, ...clip },
    width: 480,
    fps: 15,
    speed: 1,
    ...extra
  })

beforeEach(() => {
  runConcat.mockClear()
  runGifExport.mockClear()
  runExportJob.mockClear()
  handlers.clear()
  registerVideoIpc()
})

const BAD_CROPS: Array<[string, unknown, RegExp]> = [
  ['a string', '0,0,1,1', /plain object/],
  ['an array', [0, 0, 1, 1], /plain object/],
  ['a missing field', { x: 0, y: 0, w: 0.5 }, /\.h/],
  ['a numeric string', { ...GOOD_CROP, x: '0.25' }, /\.x/],
  ['NaN', { ...GOOD_CROP, w: Number.NaN }, /\.w/],
  ['an infinite height', { ...GOOD_CROP, h: Number.POSITIVE_INFINITY }, /\.h/],
  ['no area', { ...GOOD_CROP, w: 0 }, /\.w/],
  ['a negative origin', { ...GOOD_CROP, y: -0.2 }, /\.y/],
  ['a thousand-times-the-frame width', { ...GOOD_CROP, w: 1000 }, /\.w/],
  ['a rectangle past the right edge', { x: 0.6, y: 0, w: 0.6, h: 1 }, /right edge/]
]

describe('video:concat Even volume flag (T-131)', () => {
  const send = (evenVolume: unknown): Promise<unknown> =>
    call('video:concat', {
      sourcePath: '/in/a.mp4',
      outDir: '/out',
      segments: [{ name: 'a', startSec: 0, endSec: 1 }],
      fadeMs: 0,
      width: 1920,
      height: 1080,
      evenVolume
    })

  it('accepts true, false and absent, and refuses anything else', async () => {
    await expect(send(true)).resolves.toBeDefined()
    await expect(send(false)).resolves.toBeDefined()
    await expect(send(undefined)).resolves.toBeDefined()
    await expect(send('loudnorm,volume=9')).rejects.toThrow(/evenVolume must be true or false/)
  })
})

describe('video:concat segment crops (T-96)', () => {
  it('hands a good crop, no crop and an absent crop to the runner untouched', async () => {
    await expect(concat({ cropRect: GOOD_CROP })).resolves.toEqual({ outputPath: '/out/compilation.mp4' })
    await expect(concat({ cropRect: null })).resolves.toBeDefined()
    await expect(concat({})).resolves.toBeDefined()
    expect(runConcat).toHaveBeenCalledTimes(3)
    const first = (runConcat.mock.calls[0] as unknown[])[0] as {
      segments: Array<{ cropRect?: unknown }>
    }
    expect(first.segments[0]?.cropRect).toEqual(GOOD_CROP)
  })

  it.each(BAD_CROPS)('refuses %s, naming the segment, before the runner is touched', async (_l, crop, message) => {
    await expect(concat({ cropRect: crop })).rejects.toThrow(message)
    await expect(concat({ cropRect: crop })).rejects.toThrow(/segments\[0\]\.cropRect/)
    expect(runConcat).not.toHaveBeenCalled()
  })

  it('checks every segment, not just the first', async () => {
    await expect(
      call('video:concat', {
        sourcePath: source,
        outDir,
        segments: [
          { startSec: 0, endSec: 2, name: 'ok', cropRect: GOOD_CROP },
          { startSec: 3, endSec: 5, name: 'bad', cropRect: { ...GOOD_CROP, w: Number.NaN } }
        ],
        fadeMs: 0,
        width: 1920,
        height: 1080
      })
    ).rejects.toThrow(/segments\[1\]\.cropRect/)
    expect(runConcat).not.toHaveBeenCalled()
  })
})

describe('video:concat and video:reframe take the whole clip (T-120)', () => {
  const grade = { brightness: 0, contrast: 1, saturation: 0, temperature: 0 }
  const reframe = (clip: Record<string, unknown>, extra = {}): Promise<unknown> =>
    call('video:reframe', {
      jobId: 'job-1',
      sourcePath: source,
      outDir,
      position: 'left',
      clip: { name: 'Clip 1', startSec: 0, endSec: 2, ...clip },
      targetWidth: 1080,
      targetHeight: 1920,
      ...extra
    })

  it('video:reframe refuses an Even volume flag that is not true or false (T-140)', async () => {
    // A good flag gets past validation: the next thing to fail is the probe.
    await expect(reframe({}, { evenVolume: true })).rejects.toThrow(/ffprobe/)
    await expect(reframe({}, { evenVolume: 'loudnorm,volume=9' })).rejects.toThrow(
      /evenVolume must be true or false/
    )
  })

  it('hands the recipe and a sanitized watermark to the compile runner', async () => {
    await call('video:concat', {
      sourcePath: source,
      outDir,
      segments: [{ startSec: 0, endSec: 2, name: 'a', speedMultiplier: 2, colorGrade: grade }],
      watermark: { text: ' @me ', position: 'nowhere', opacity: 'x', fontSizePct: 900 },
      fadeMs: 0,
      width: 1920,
      height: 1080
    })
    const spec = (runConcat.mock.calls[0] as unknown[])[0] as Record<string, any>
    expect(spec.segments[0]).toMatchObject({ speedMultiplier: 2, colorGrade: grade })
    expect(spec.watermark).toEqual({
      text: '@me',
      position: 'bottom-right',
      opacity: 0.85,
      fontSizePct: 3.5
    })
  })

  const BAD: Array<[string, Record<string, unknown>, RegExp]> = [
    ['a crop outside the frame', { cropRect: { x: 0, y: 0, w: 5, h: 1 } }, /cropRect/],
    ['a grade that is not numbers', { colorGrade: { ...grade, saturation: '0' } }, /saturation/],
    ['a malformed overlay', { textOverlays: [{ text: 'a', colorHex: 'red,movie=x' }] }, /textOverlays\[0\]/],
    ['a reversed range', { startSec: 3, endSec: 1 }, /range invalid/]
  ]

  it.each(BAD)('both refuse %s before any work', async (_l, clip, message) => {
    await expect(concat(clip)).rejects.toThrow(message)
    await expect(reframe(clip)).rejects.toThrow(message)
    expect(runConcat).not.toHaveBeenCalled()
  })

  it('reframe refuses a clip with no name', async () => {
    await expect(reframe({ name: 5 })).rejects.toThrow(/clip\.name/)
  })
})

describe('video:exportGif crop (T-96)', () => {
  it('hands a good crop, no crop and an absent crop to the runner untouched', async () => {
    await expect(gif({ cropRect: GOOD_CROP })).resolves.toEqual({ outputPath: '/out/clip.gif' })
    await expect(gif({ cropRect: null })).resolves.toBeDefined()
    await expect(gif({})).resolves.toBeDefined()
    expect(runGifExport).toHaveBeenCalledTimes(3)
    const first = (runGifExport.mock.calls[0] as unknown[])[0] as { clip?: { cropRect?: unknown } }
    expect(first.clip?.cropRect).toEqual(GOOD_CROP)
  })

  it.each(BAD_CROPS)('refuses %s before the runner is touched', async (_l, crop, message) => {
    await expect(gif({ cropRect: crop })).rejects.toThrow(message)
    await expect(gif({ cropRect: crop })).rejects.toThrow(/cropRect/)
    expect(runGifExport).not.toHaveBeenCalled()
  })
})

describe('video:exportGif takes the whole clip (T-124)', () => {
  const grade = { brightness: 0, contrast: 1, saturation: 0, temperature: 0 }

  it('hands the recipe and a sanitized watermark to the runner', async () => {
    await gif(
      { speedMultiplier: 2, colorGrade: grade, autoZoom: true },
      { watermark: { text: ' @me ', position: 'nowhere', opacity: 'x', fontSizePct: 900 } }
    )
    const spec = (runGifExport.mock.calls[0] as unknown[])[0] as Record<string, any>
    expect(spec.clip).toMatchObject({ colorGrade: grade, autoZoom: true, textOverlays: [] })
    expect(spec.watermark).toEqual({
      text: '@me',
      position: 'bottom-right',
      opacity: 0.85,
      fontSizePct: 3.5
    })
  })

  it.each([
    ['a grade that is not numbers', { colorGrade: { ...grade, saturation: '0' } }, /saturation/],
    ['a malformed overlay', { textOverlays: [{ text: 'a', colorHex: 'red,movie=x' }] }, /textOverlays\[0\]/],
    ['a reversed range', { startSec: 3, endSec: 1 }, /range invalid/]
  ])('refuses %s before any work', async (_l, clip, message) => {
    await expect(gif(clip)).rejects.toThrow(message)
    expect(runGifExport).not.toHaveBeenCalled()
  })
})

// T-117: the export batch is the third door a crop and a file name come
// through, and it was the one that checked neither.
describe('video:exportBatch refuses what it must not write', () => {
  const batch = (
    over: Record<string, unknown>,
    clip: Record<string, unknown> = {}
  ): Promise<unknown> =>
    call('video:exportBatch', [
      {
        jobId: 'job-1',
        sourcePath: source,
        outDir,
        preset: 'youtube',
        clip: { id: 'c', name: 'Clip 1', startSec: 0, endSec: 2, textOverlays: [], ...clip },
        ...over
      }
    ] as unknown as Record<string, unknown>)

  it.each([
    ['../x.mp4'],
    ['sub/x.mp4'],
    ['sub\\x.mp4'],
    [path.join(outDir, 'x.mp4')],
    ['..'],
    ['.'],
    ['   '],
    [42]
  ])('a file name of %j, in plain words', async (outputFilename) => {
    await expect(batch({ outputFilename })).rejects.toThrow(
      /^Couldn't start that export: the file name has to be a plain name, not a path\./
    )
    expect(runExportJob).not.toHaveBeenCalled()
  })

  it('a damaged crop, naming the clip and the way out', async () => {
    await expect(batch({}, { cropRect: { x: 0, y: 0, w: 5, h: 1 } })).rejects.toThrow(
      /^Couldn't start that export: the crop on "Clip 1" is damaged\. Tick Crop above the player, press Reset/
    )
    expect(runExportJob).not.toHaveBeenCalled()
  })

  it.each([['source_Wait..._youtube.mp4'], ['clip (2).mp4']])(
    'but lets an ordinary name like %j through',
    async (outputFilename) => {
      await batch({ outputFilename }, { cropRect: GOOD_CROP })
      expect(runExportJob).toHaveBeenCalledTimes(1)
    }
  )
})
