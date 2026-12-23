import { describe, expect, it } from 'vitest'
import {
  defaultReframeBoxes,
  FACECAM_SLOT_ASPECT,
  GAMEPLAY_SLOT_ASPECT,
  isStacked,
  reframeBoxes,
  usesStackedLayout
} from './reframeLayout'

describe('reframe layout boxes (T-129)', () => {
  it('starts with the facecam top-left and the game in the centre, each its slot shape', () => {
    for (const [w, h] of [[1920, 1080], [1280, 960], [3440, 1440], [1100, 1080]] as const) {
      const { facecam, gameplay } = defaultReframeBoxes(w, h)
      expect([facecam.x, facecam.y]).toEqual([0, 0])
      expect((facecam.w * w) / (facecam.h * h)).toBeCloseTo(FACECAM_SLOT_ASPECT, 5)
      expect((gameplay.w * w) / (gameplay.h * h)).toBeCloseTo(GAMEPLAY_SLOT_ASPECT, 5)
      expect(gameplay.x + gameplay.w / 2).toBeCloseTo(0.5, 5)
      for (const r of [facecam, gameplay]) {
        expect(r.x + r.w).toBeLessThanOrEqual(1)
        expect(r.y + r.h).toBeLessThanOrEqual(1)
      }
    }
  })

  it('keeps the stored boxes, and reads a damaged one as the default', () => {
    const facecam = { x: 0.7, y: 0.6, w: 0.2, h: 0.2 }
    const layout = { stacked: true, facecam, gameplay: { x: 0, y: 0, w: Number.NaN, h: 1 } }
    const boxes = reframeBoxes({ reframeLayout: layout }, 1920, 1080)
    expect(boxes.facecam).toEqual(facecam)
    expect(boxes.gameplay).toEqual(defaultReframeBoxes(1920, 1080).gameplay)
    expect(reframeBoxes({}, 1920, 1080)).toEqual(defaultReframeBoxes(1920, 1080))
  })

  it('is stacked only when the clip says so', () => {
    const boxes = defaultReframeBoxes(1920, 1080)
    expect(isStacked({})).toBe(false)
    expect(isStacked({ reframeLayout: { stacked: false, ...boxes } })).toBe(false)
    expect(isStacked({ reframeLayout: { stacked: true, ...boxes } })).toBe(true)
  })
})

describe('usesStackedLayout (T-138)', () => {
  const on = { reframeLayout: { stacked: true, ...defaultReframeBoxes(1920, 1080) } }

  it('is the chosen layout on a 9:16 shape, and nothing else', () => {
    expect(usesStackedLayout(on, 1080 / 1920)).toBe(true)
    expect(usesStackedLayout(on, 16 / 9)).toBe(false)
    expect(usesStackedLayout(on, 4 / 5)).toBe(false)
    expect(usesStackedLayout({}, 9 / 16)).toBe(false)
    expect(usesStackedLayout(undefined, 9 / 16)).toBe(false)
  })
})
