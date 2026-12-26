import { describe, it, expect } from 'vitest'
import { assertEnum } from '../../shared/validators'
import {
  ALL_PRESET_IDS,
  PLATFORM_PRESETS,
  encodeRate,
  keepShapeVariant,
  resolveExportPreset
} from './presets'
import type { CustomPreset } from '../../shared/customPresets'

/**
 * Regression tests for bug round 11 — FIX 1.
 *
 * validateExportJob (src/main/ipc/video.ts) previously validated `preset`
 * with assertNonEmptyString, so any non-empty string passed the IPC guard.
 * An unknown key then made PLATFORM_PRESETS[job.preset] return `undefined`,
 * and buildVideoFilter read `preset.aspectRatio` → an uncaught TypeError
 * thrown across the IPC boundary. The fix swaps in
 * `assertEnum(job.preset, ALL_PRESET_IDS, ...)`.
 *
 * The guard is only as strong as ALL_PRESET_IDS staying in lockstep with
 * the actual PLATFORM_PRESETS keys — if they ever drift, assertEnum would
 * accept a preset PLATFORM_PRESETS lacks and reintroduce the crash. Pin
 * both the list and the assertEnum behavior here.
 */
describe('ALL_PRESET_IDS', () => {
  it('exactly matches the keys of PLATFORM_PRESETS', () => {
    expect([...ALL_PRESET_IDS].sort()).toEqual(Object.keys(PLATFORM_PRESETS).sort())
  })

  it('every id resolves to a preset with an aspectRatio', () => {
    for (const id of ALL_PRESET_IDS) {
      const preset = PLATFORM_PRESETS[id]
      expect(preset).toBeDefined()
      expect(typeof preset.aspectRatio).toBe('number')
    }
  })
})

describe('assertEnum over ALL_PRESET_IDS (the validateExportJob guard)', () => {
  it('accepts every real platform id', () => {
    for (const id of ALL_PRESET_IDS) {
      expect(() => assertEnum(id, ALL_PRESET_IDS, 'preset')).not.toThrow()
    }
  })

  it('rejects an unknown platform key such as "instagram"', () => {
    expect(() => assertEnum('instagram', ALL_PRESET_IDS, 'preset')).toThrow()
  })

  it('rejects a non-empty but invalid string that the old guard let through', () => {
    expect(() => assertEnum('shorts', ALL_PRESET_IDS, 'preset')).toThrow()
  })
})

/**
 * T-50 — a saved custom preset is an export target, and `resolveExportPreset`
 * is the single place its numbers replace the base platform's. Everything
 * downstream (the scale filter, the drawtext coordinates, zoompan's `s=`,
 * `-b:v`, `-r`, `-b:a`) reads the resolved row, so getting this wrong writes
 * a file at the wrong size with green string-shape tests either side of it.
 */
describe('resolveExportPreset (T-50)', () => {
  const custom: CustomPreset = {
    id: 'cp1',
    name: 'Discord 1080p',
    width: 1280,
    height: 720,
    fps: 60,
    videoBitrate: '5M',
    audioBitrate: '256k',
    basePlatformId: 'reels'
  }

  it('returns the platform row untouched when there is no custom preset', () => {
    for (const id of ALL_PRESET_IDS) {
      expect(resolveExportPreset(id, null)).toBe(PLATFORM_PRESETS[id])
      expect(resolveExportPreset(id, undefined)).toBe(PLATFORM_PRESETS[id])
    }
  })

  it('takes geometry, fps and both bitrates from the custom preset', () => {
    const resolved = resolveExportPreset('reels', custom)
    expect(resolved.width).toBe(1280)
    expect(resolved.height).toBe(720)
    expect(resolved.fps).toBe(60)
    expect(resolved.videoBitrate).toBe('5M')
    expect(resolved.audioBitrate).toBe('256k')
  })

  it('re-derives aspectRatio from the custom dimensions, not the base row', () => {
    // Reels is 9:16. A 1280x720 custom preset built on it must come out
    // 16:9 — the base aspect would auto-crop the frame to a vertical strip
    // and then stretch it back out to 1280x720.
    expect(PLATFORM_PRESETS.reels.aspectRatio).toBeCloseTo(9 / 16, 10)
    expect(resolveExportPreset('reels', custom).aspectRatio).toBeCloseTo(16 / 9, 10)
  })

  it('shows the user their own preset name as the label', () => {
    expect(resolveExportPreset('reels', custom).label).toBe('Discord 1080p')
  })

  it('keeps codec, pixel format and the base platform id', () => {
    const resolved = resolveExportPreset('reels', custom)
    expect(resolved.videoCodec).toBe('libx264')
    expect(resolved.audioCodec).toBe('aac')
    expect(resolved.pixFmt).toBe('yuv420p')
    expect(resolved.id).toBe('reels')
  })

  it('keeps the base platform duration advisories', () => {
    const resolved = resolveExportPreset('reels', custom)
    expect(resolved.durationSweetSpot).toEqual(PLATFORM_PRESETS.reels.durationSweetSpot)
    expect(resolved.durationHardLimit).toBe(PLATFORM_PRESETS.reels.durationHardLimit)
  })

  it('never mutates the shared platform table', () => {
    resolveExportPreset('reels', custom)
    expect(PLATFORM_PRESETS.reels.width).toBe(1080)
    expect(PLATFORM_PRESETS.reels.height).toBe(1920)
    expect(PLATFORM_PRESETS.reels.label).toBe('Instagram Reels')
  })
})

describe('encodeRate (T-119)', () => {
  it('keeps the source rate up to 60, with the bitrate row for that rate', () => {
    const yt = PLATFORM_PRESETS.youtube
    expect(encodeRate(yt, 29.97)).toEqual({ fps: 30, videoBitrate: '8M' })
    expect(encodeRate(yt, 59.94)).toEqual({ fps: 60, videoBitrate: '12M' })
    expect(encodeRate(yt, 144)).toEqual({ fps: 60, videoBitrate: '12M' })
    expect(encodeRate(yt, 24)).toEqual({ fps: 24, videoBitrate: '8M' })
    expect(encodeRate(PLATFORM_PRESETS.reels, 60)).toEqual({ fps: 60, videoBitrate: '12M' })
    expect(encodeRate(PLATFORM_PRESETS.twitter, 30)).toEqual({ fps: 30, videoBitrate: '5M' })
    expect(encodeRate(PLATFORM_PRESETS.facebook, 60)).toEqual({ fps: 60, videoBitrate: '7.5M' })
  })

  it('falls back to 30 when the source reports no rate', () => {
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(encodeRate(PLATFORM_PRESETS.youtube, bad).fps).toBe(30)
    }
  })
})

describe('keepShapeVariant (T-119)', () => {
  const x = PLATFORM_PRESETS.twitter

  it('a 9:16 source comes out 1080x1920', () => {
    const p = keepShapeVariant(x, { width: 1080, height: 1920 }, null)
    expect([p.width, p.height]).toEqual([1080, 1920])
  })

  it('a 4:5 crop stays 4:5 rather than being cut to 9:16', () => {
    const p = keepShapeVariant(x, { width: 1000, height: 1000 }, { x: 0, y: 0, w: 0.8, h: 1 })
    expect([p.width, p.height]).toEqual([1080, 1350])
    expect(p.aspectRatio).toBeCloseTo(0.8, 10)
  })

  it('a frame taller than 9:16 is fitted by height, in even pixels', () => {
    const p = keepShapeVariant(x, { width: 500, height: 2000 }, null)
    expect([p.width, p.height]).toEqual([480, 1920])
  })
})
