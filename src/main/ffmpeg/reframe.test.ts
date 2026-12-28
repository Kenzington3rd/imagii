import { describe, expect, it } from 'vitest'
import { buildStackedFilter } from './filters'
import { PLATFORM_PRESETS } from './presets'
import type { Clip } from '../../shared/clip'

const preset = { ...PLATFORM_PRESETS.tiktok, width: 1080, height: 1920, aspectRatio: 9 / 16 }
const source = { width: 1920, height: 1080 }
const clip: Clip = {
  id: 'c',
  name: 'Clip 1',
  startSec: 0,
  endSec: 1,
  // The manual crop is not the framing of this layout.
  cropRect: { x: 0.5, y: 0, w: 0.5, h: 1 },
  textOverlays: [],
  selectedPresets: []
}
const boxes = {
  facecam: { x: 0, y: 0, w: 0.25, h: 0.25 },
  gameplay: { x: 0.25, y: 0, w: 0.5, h: 1 }
}

describe('buildStackedFilter (T-129)', () => {
  it('cuts each box to its slot shape, scales and stacks them', () => {
    expect(buildStackedFilter(clip, preset, source, boxes)).toBe(
      'split=2[cam][game];' +
        '[cam]crop=480:270:0:0,crop=454:270:12:0,scale=1080:640:flags=lanczos,setsar=1[top];' +
        '[game]crop=960:1080:480:0,crop=910:1080:24:0,scale=1080:1280:flags=lanczos,setsar=1[bottom];' +
        '[top][bottom]vstack,scale=1080:1920:flags=lanczos,setsar=1'
    )
  })

  // T-138: a platform export burns captions, after the stack like any text.
  it('draws captions last, on the stacked frame', () => {
    const graph = buildStackedFilter(clip, preset, source, boxes, null, undefined, {
      srtPath: '/tmp/cues.srt',
      forceStyle: 'Fontsize=20'
    })
    expect(graph).toMatch(/vstack,.*,subtitles=.*cues\.srt.*:force_style='Fontsize=20'$/)
  })

  it('runs the clip recipe on the stacked frame', () => {
    const graph = buildStackedFilter(
      {
        ...clip,
        speedMultiplier: 2,
        colorGrade: { brightness: 0, contrast: 1, saturation: 0, temperature: 0 }
      },
      preset,
      source,
      boxes
    )
    expect(graph).toMatch(/vstack,setpts=PTS\/2\.0000,fps=30,scale=1080:1920.*eq=saturation=0\.000$/)
  })
})
