import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, it, expect, vi, beforeEach } from 'vitest'

/** T-119 — what extractFrame hands ffmpeg. The pixels are Layer 5's job. */

const calls: string[][] = []
vi.mock('node:child_process', () => ({
  spawn: (_bin: string, args: string[]) => {
    calls.push(args)
    const child = Object.assign(new EventEmitter(), {
      stderr: Object.assign(new EventEmitter(), { setEncoding: () => undefined }),
      exitCode: null
    })
    queueMicrotask(() => child.emit('close', 0, null))
    return child
  }
}))
vi.mock('./probe', () => ({
  probeVideo: async () => ({ width: 1920, height: 1080 })
}))

const { extractFrame, makeKitDir } = await import('./frame')
const out = path.join(os.tmpdir(), 'imagii-frame-test', 't.jpg')
const vf = (): string | undefined => {
  const args = calls[calls.length - 1] ?? []
  const i = args.indexOf('-vf')
  return i < 0 ? undefined : args[i + 1]
}

describe('extractFrame — a thumbnail is the picture the clip shows', () => {
  beforeEach(() => {
    calls.length = 0
  })

  it('crops to the clip, then fits and pads to the requested size', async () => {
    await extractFrame('/v/a.mp4', 1, out, {
      cropRect: { x: 0.25, y: 0, w: 0.5, h: 1 },
      width: 1280,
      height: 720
    })
    expect(vf()).toBe(
      'crop=960:1080:480:0,scale=1280:720:force_original_aspect_ratio=decrease,' +
        'pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1'
    )
  })

  it('with no crop it only fits and pads', async () => {
    await extractFrame('/v/a.mp4', 1, out, { cropRect: null, width: 1280, height: 720 })
    expect(vf()).toBe(
      'scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1'
    )
  })

  it('with no options it takes the frame as it is', async () => {
    await extractFrame('/v/a.mp4', 1, out)
    expect(vf()).toBeUndefined()
  })
})

describe('makeKitDir — a second kit does not write over the first (T-117)', () => {
  it('gives the same clip on the same day a new folder', async () => {
    const parent = await mkdtemp(path.join(os.tmpdir(), 'imagii-kitdir-'))
    try {
      const first = await makeKitDir(parent, 'Clip 1')
      await writeFile(path.join(first, 'Clip_1_thumb_1.jpg'), 'kept')
      const second = await makeKitDir(parent, 'Clip 1')
      expect(second).toBe(`${first} (2)`)
      expect(await readFile(path.join(first, 'Clip_1_thumb_1.jpg'), 'utf8')).toBe('kept')
    } finally {
      await rm(parent, { recursive: true, force: true })
    }
  })
})
