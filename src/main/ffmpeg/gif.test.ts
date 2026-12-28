import { describe, it, expect } from 'vitest'
import { buildGifFilter, type GifJobSpec } from './gif'
import { cropToFrame } from './filters'
import type { ClipRecipe } from '../../shared/clip'

/**
 * T-96 / T-124 — the GIF's filter graph: the export's own chain
 * (`buildVideoFilter`) at a GIF-shaped size, then the frame rate and the
 * palette. Layer 5 ("a GIF runs the clip the user built", "a cropped clip
 * compiled or GIF'd keeps its crop") proves real ffmpeg agrees.
 */

const src = { width: 1920, height: 1080 }
const TAIL =
  'split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=5'
// 960x720 at (480, 180).
const fourThree = { x: 480.25 / 1920, y: 180.25 / 1080, w: 960.25 / 1920, h: 720.25 / 1080 }

const clip = (over: Partial<ClipRecipe> = {}): ClipRecipe => ({
  startSec: 10,
  endSec: 14,
  textOverlays: [],
  cropRect: null,
  ...over
})
const graph = (
  over: Partial<ClipRecipe> = {},
  spec: Partial<GifJobSpec> = {}
): string =>
  buildGifFilter(
    { width: 480, fps: 15, speed: 1, clip: clip(over), ...spec },
    src,
    () => '/tmp/t.txt'
  )

describe('buildGifFilter', () => {
  it('a plain clip is scaled, given the frame rate and paletted', () => {
    expect(graph()).toBe(`scale=480:270:flags=lanczos,setsar=1,fps=15,${TAIL}`)
  })

  it('the panel speed replaces the clip speed, and is applied once', () => {
    const g = graph({ speedMultiplier: 3 }, { speed: 2 })
    expect(g.startsWith('setpts=PTS/2.0000,fps=15,scale=')).toBe(true)
    expect(g.match(/setpts/g)).toHaveLength(1)
    expect(graph({ speedMultiplier: 3 }, { speed: 1 })).not.toContain('setpts')
  })

  it('a crop comes first, through the same stages as every other export', () => {
    const stages = cropToFrame(fourThree, src, null).join(',')
    expect(graph({ cropRect: fourThree }).startsWith(`${stages},scale=480:360:`)).toBe(true)
    expect(graph({ cropRect: fourThree }).match(/crop=/g)).toHaveLength(1)
  })

  it('keeps the crop shape, with both sides even', () => {
    const tall = { x: 690 / 1920, y: 60 / 1080, w: 540 / 1920, h: 960.25 / 1080 }
    const g = graph({ cropRect: tall }, { width: 320 })
    expect(g.startsWith('crop=540:960:690:60,scale=320:568:')).toBe(true)
    expect(graph({}, { width: 240 })).toContain('scale=240:136:')
  })

  it('carries the grade, the effects, the text and the watermark', () => {
    const g = graph(
      {
        colorGrade: { brightness: 0, contrast: 1, saturation: 0, temperature: 0 },
        autoZoom: true,
        hypeShake: true,
        textOverlays: [
          { id: 't', text: 'GG', x: 0.5, y: 0.5, sizePx: 96, font: 'Arial', colorHex: '#ffffff', startSec: 11, endSec: 13 }
        ]
      },
      { watermark: { text: '@me', position: 'top-left', opacity: 0.8, fontSizePct: 10 } }
    )
    expect(g).toContain('eq=saturation=0.000')
    expect(g).toContain('zoompan=')
    expect(g).toContain('s=480x270')
    expect(g).toContain('crop=iw-6:ih-6')
    expect(g.match(/drawtext=/g)).toHaveLength(2)
    expect(g).toContain("enable='between(t,1.000,3.000)'")
  })

  it('draws the text at the same share of the frame a 1080p export does', () => {
    const overlay = {
      id: 't', text: 'GG', x: 0.5, y: 0.5, sizePx: 96, font: 'Arial', colorHex: '#ffffff', startSec: 10, endSec: 14
    }
    // 480x270 is a quarter of 1920x1080.
    expect(graph({ textOverlays: [overlay] })).toContain('fontsize=24:')
  })
})
