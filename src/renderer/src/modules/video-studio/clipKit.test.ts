import { describe, it, expect } from 'vitest'
import type { Clip, WatermarkSpec } from '@shared/clip'
import {
  buildKitQueue,
  describeKitLimit,
  formatClipLength,
  kitEffectivePresets,
  platformsOverLimit
} from './clipKit'
import { ALL_PLATFORM_IDS, PLATFORM_INFO, evaluateSuccess } from './presets'

/**
 * T-85. The kit's queue used to be built inline in ClipKitButton with
 * `watermark: null` hard-coded, so the watermark a user had saved never
 * reached a kit file. These pin the jobs the button hands to main.
 */

const CLIP: Clip = {
  id: 'c1',
  name: 'Clip 1',
  startSec: 2,
  endSec: 12,
  cropRect: null,
  textOverlays: [],
  selectedPresets: ['youtube']
}
const LANDSCAPE = { filePath: '/v/stream.mp4', width: 1920, height: 1080 }
const PORTRAIT = { filePath: '/v/phone.mp4', width: 1080, height: 1920 }
const WM: WatermarkSpec = { text: '@imagii', position: 'top-left', opacity: 0.85, fontSizePct: 3.5 }

function queue(source = LANDSCAPE, watermark: WatermarkSpec | null = WM) {
  let n = 0
  return buildKitQueue({
    source,
    clip: CLIP,
    kitDir: '/out/Clip_1-kit',
    safeName: 'Clip_1',
    watermark,
    newJobId: () => `job${++n}`
  })
}

describe('buildKitQueue — the saved watermark rides on every platform file', () => {
  it('puts the watermark on all six jobs, not just the first', () => {
    const jobs = queue()
    expect(jobs).toHaveLength(6)
    for (const job of jobs) {
      expect(job.watermark, `${job.preset} carries the watermark`).toEqual(WM)
    }
  })

  it('no saved watermark is no watermark (the kit stays clean for a user who set none)', () => {
    for (const job of queue(LANDSCAPE, null)) expect(job.watermark).toBeNull()
  })
})

describe('buildKitQueue — one job per platform slot', () => {
  it('queues every platform in the order the kit runs them', () => {
    expect(queue().map((j) => j.preset)).toEqual([...ALL_PLATFORM_IDS])
    expect(queue().map((j) => j.outputFilename)).toEqual([
      'Clip_1_youtube.mp4',
      'Clip_1_youtube_short.mp4',
      'Clip_1_reels.mp4',
      'Clip_1_tiktok.mp4',
      'Clip_1_twitter.mp4',
      'Clip_1_facebook.mp4'
    ])
  })

  it('each job is for its own platform only, in the kit folder, from the loaded source', () => {
    for (const job of queue()) {
      expect(job.clip.selectedPresets).toEqual([job.preset])
      expect(job.outDir).toBe('/out/Clip_1-kit')
      expect(job.sourcePath).toBe('/v/stream.mp4')
      // The clip's own range and edits are the user's, untouched.
      expect(job.clip.startSec).toBe(2)
      expect(job.clip.endSec).toBe(12)
    }
  })

  it('gives every job its own id', () => {
    const ids = queue().map((j) => j.jobId)
    expect(new Set(ids).size).toBe(6)
  })

  it('kitEffectivePresets mirrors the queue', () => {
    for (const source of [LANDSCAPE, PORTRAIT]) {
      expect(kitEffectivePresets(source, CLIP)).toEqual(queue(source).map((j) => j.preset))
    }
  })
})

describe('T-119 — Shorts from any clip, and no vertical picture crushed to 16:9', () => {
  const tall = { x: 0.35, y: 0, w: 0.3164, h: 1 }

  it('a landscape source gets a Short of its own beside Reels', () => {
    const jobs = queue(LANDSCAPE)
    expect(jobs.map((j) => j.preset)).toContain('youtube-shorts')
    expect(jobs.find((j) => j.preset === 'youtube-shorts')?.outputFilename).toBe(
      'Clip_1_youtube_short.mp4'
    )
  })

  it.each([
    ['a vertical source', PORTRAIT, null],
    ['a vertical crop of a landscape source', LANDSCAPE, tall]
  ])('%s keeps X and Facebook at its own shape and skips YouTube 1080p', (_l, source, cropRect) => {
    let n = 0
    const jobs = buildKitQueue({
      source,
      clip: { ...CLIP, cropRect },
      kitDir: '/out/kit',
      safeName: 'Clip_1',
      watermark: null,
      newJobId: () => `j${++n}`
    })
    expect(jobs.map((j) => j.preset)).toEqual([
      'youtube-shorts',
      'reels',
      'tiktok',
      'twitter',
      'facebook'
    ])
    for (const job of jobs.filter((j) => j.preset === 'twitter' || j.preset === 'facebook')) {
      expect(job.keepShape, `${job.preset} keeps the clip's shape`).toBe(true)
      expect(job.clip.cropRect).toEqual(cropRect)
    }
  })

  it('a landscape clip keeps the 16:9 X and Facebook files', () => {
    for (const job of queue(LANDSCAPE)) expect(job.keepShape).toBeUndefined()
  })
})

describe('platformsOverLimit — the kit asks once, and only about a platform that is over', () => {
  const kit = kitEffectivePresets(LANDSCAPE, CLIP)
  /** A clip whose range is `sec` source seconds, at `speed`. */
  const range = (sec: number, speed?: number) => ({
    startSec: 5,
    endSec: 5 + sec,
    speedMultiplier: speed
  })

  it('a short clip is inside every typical limit', () => {
    expect(platformsOverLimit(range(30), kit)).toEqual([])
    expect(platformsOverLimit(range(PLATFORM_INFO.reels.durationHardLimit), kit)).toEqual([])
  })

  it('one second past 3 minutes names the two 3-minute platforms', () => {
    const over = platformsOverLimit(range(181), kit)
    expect(over.map((p) => p.id)).toEqual(['youtube-shorts', 'reels'])
  })

  it('a 20-minute clip is still only Shorts and Reels; an hour-plus adds TikTok', () => {
    expect(platformsOverLimit(range(1200), kit).map((p) => p.id)).toEqual(['youtube-shorts', 'reels'])
    expect(platformsOverLimit(range(3601), kit).map((p) => p.id)).toEqual(['youtube-shorts', 'reels', 'tiktok'])
  })

  it('a long enough clip names all six, in the kit order', () => {
    const over = platformsOverLimit(range(13 * 3600), kit)
    expect(over.map((p) => p.id)).toEqual(ALL_PLATFORM_IDS.slice().sort((a, b) => kit.indexOf(a) - kit.indexOf(b)))
    expect(over).toHaveLength(6)
  })

  it('a vertical source is not asked about the YouTube 1080p file it does not make', () => {
    const over = platformsOverLimit(range(13 * 3600), kitEffectivePresets(PORTRAIT, CLIP))
    expect(over.map((p) => p.id)).not.toContain('youtube')
    expect(over).toHaveLength(5)
  })

  it('uses the same limits as the export grid\'s "Too long"', () => {
    // Exactly at the cap is not over; the grid says "Longer than" for more.
    for (const p of Object.values(PLATFORM_INFO)) {
      expect(platformsOverLimit(range(p.durationHardLimit), [p.id])).toEqual([])
      expect(platformsOverLimit(range(p.durationHardLimit + 1), [p.id])).toEqual([p])
    }
  })

  // T-97: the limit is about the file, and the file runs at the clip's speed.
  it('a 2x clip is judged at half its range: 6 minutes at 2x is 3 minutes, not over Reels', () => {
    expect(platformsOverLimit(range(360, 1), kit).map((p) => p.id)).toEqual(['youtube-shorts', 'reels'])
    expect(platformsOverLimit(range(360, 2), kit)).toEqual([])
    // A second of output past the boundary is over again.
    expect(platformsOverLimit(range(362, 2), kit).map((p) => p.id)).toEqual(['youtube-shorts', 'reels'])
  })

  it('a 0.5x clip is judged at double its range: 100 s at 0.5x is 200 s, over Reels', () => {
    expect(platformsOverLimit(range(100, 1), kit)).toEqual([])
    expect(platformsOverLimit(range(100, 0.5), kit).map((p) => p.id)).toEqual(['youtube-shorts', 'reels'])
    expect(platformsOverLimit(range(90, 0.5), kit)).toEqual([])
  })

  it('agrees with the grid at every speed and every platform, at the boundary and a second past', () => {
    // The kit's question and the grid's red "Too long" are one fact. Walk each
    // platform's cap at 0.5x / 1x / 2x and ask both.
    for (const speed of [0.5, 1, 2]) {
      for (const p of Object.values(PLATFORM_INFO)) {
        for (const outputSec of [p.durationHardLimit, p.durationHardLimit + 1]) {
          const c = { ...range(outputSec * speed, speed), cropRect: null }
          const kitSaysOver = platformsOverLimit(c, [p.id]).length === 1
          const gridSaysOver = evaluateSuccess(p, c, 3840, 2160).label.includes('Too long')
          expect(kitSaysOver, `${p.id} at ${speed}x, ${outputSec} s out`).toBe(gridSaysOver)
          expect(kitSaysOver).toBe(outputSec > p.durationHardLimit)
        }
      }
    }
  })
})

describe('the question\'s words', () => {
  it('a row reads as a typical limit, never a fact', () => {
    expect(describeKitLimit(PLATFORM_INFO.reels)).toBe('Reels — the typical 3-minute limit')
    expect(describeKitLimit(PLATFORM_INFO.tiktok)).toBe('TikTok — the typical 60-minute limit')
    expect(describeKitLimit(PLATFORM_INFO.youtube)).toBe('YouTube — the typical 12-hour limit')
    for (const info of Object.values(PLATFORM_INFO)) {
      expect(describeKitLimit(info)).not.toMatch(/reject|refuse|not allowed|fail/i)
    }
  })

  it('formats a clip\'s length as m:ss, with hours when it has them', () => {
    expect(formatClipLength(9)).toBe('0:09')
    expect(formatClipLength(250)).toBe('4:10')
    expect(formatClipLength(1200)).toBe('20:00')
    expect(formatClipLength(3725)).toBe('1:02:05')
    expect(formatClipLength(-5)).toBe('0:00')
  })
})

describe('buildKitQueue — captions (T-118)', () => {
  const captions = {
    srtPath: '/c/a.srt',
    style: { fontSize: 64, position: 'bottom' as const, primaryColor: '#ffffff', outlineColor: '#000000' }
  }
  const args = { source: LANDSCAPE, clip: CLIP, kitDir: '/out', safeName: 'c', watermark: null, newJobId: () => 'j' }

  it('puts the transcript on every job when asked, and on none otherwise', () => {
    for (const job of buildKitQueue({ ...args, captions })) expect(job.captions).toEqual(captions)
    for (const job of buildKitQueue(args)) expect(job.captions).toBeUndefined()
  })
})
