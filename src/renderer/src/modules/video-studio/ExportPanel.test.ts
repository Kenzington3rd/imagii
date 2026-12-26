import { describe, it, expect } from 'vitest'
import type { Clip, PlatformId } from '@shared/clip'
import type { CustomPreset } from '@shared/customPresets'
import { NEW_OVERLAY_Y } from '@shared/safeZone'
import { findSafeZoneIssues } from './ExportPanel'

/**
 * The safe-zone pre-flight (Phase 3.4), re-pointed at the clip's EFFECTIVE
 * frame by T-83: the manual crop when it has one, the source otherwise. The
 * pipeline cuts every platform's shape out of that frame, so that frame is
 * what any one platform's cut can take away from another's.
 */

function clip(selected: PlatformId[], cropRect: Clip['cropRect'] = null, name = 'Clip 1'): Clip {
  return {
    id: name,
    name,
    startSec: 0,
    endSec: 30,
    cropRect,
    textOverlays: [],
    selectedPresets: selected
  }
}

// A 9:16 strip out of the middle of a 3840x2160 frame: 1215 x 2160.
const TALL_CROP = { x: 0.34, y: 0, w: 1215 / 3840, h: 1 }

describe('findSafeZoneIssues', () => {
  it('a clip with fewer than two targets has nothing to collide with', () => {
    expect(findSafeZoneIssues([clip(['youtube'])], 1920, 1080)).toEqual([])
    expect(findSafeZoneIssues([clip([])], 1920, 1080)).toEqual([])
  })

  it('wide + tall on a wide source: the wide picture is cut down for the tall platform', () => {
    expect(findSafeZoneIssues([clip(['youtube', 'reels'])], 1920, 1080)).toEqual([
      { clipName: 'Clip 1', clippedZones: ['YouTube frame → cut down for Reels'] }
    ])
  })

  it('a 4:3 source loses in both directions (each cut takes something the other keeps)', () => {
    const rows = findSafeZoneIssues([clip(['youtube', 'reels'])], 320, 240)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.clippedZones.sort()).toEqual([
      'Reels frame → cut down for YouTube',
      'YouTube frame → cut down for Reels'
    ])
  })

  it('two platforms of one shape never collide', () => {
    expect(findSafeZoneIssues([clip(['youtube', 'twitter', 'facebook'])], 1920, 1080)).toEqual([])
    expect(findSafeZoneIssues([clip(['reels', 'tiktok'])], 1920, 1080)).toEqual([])
  })

  it('reads the frame from the crop: with a 9:16 crop it is the WIDE platform that loses', () => {
    // Against the 16:9 source (the pre-T-83 reading) this said the TALL
    // platform's cut loses YouTube's picture; against the crop — which is
    // what the export cuts from — the tall platform keeps all of it and
    // YouTube's is the one cut down.
    expect(findSafeZoneIssues([clip(['youtube', 'tiktok'])], 3840, 2160)).toEqual([
      { clipName: 'Clip 1', clippedZones: ['YouTube frame → cut down for TikTok'] }
    ])
    expect(findSafeZoneIssues([clip(['youtube', 'tiktok'], TALL_CROP)], 3840, 2160)).toEqual([
      { clipName: 'Clip 1', clippedZones: ['TikTok frame → cut down for YouTube'] }
    ])
  })

  it('a crop of the platforms\' own shape silences the warning it would have raised', () => {
    // A 9:16 crop and only tall platforms: nothing is cut from anything.
    expect(findSafeZoneIssues([clip(['reels', 'tiktok'], TALL_CROP)], 3840, 2160)).toEqual([])
    // A 16:9 crop of a 4:3 source with only wide platforms: likewise.
    const wideCrop = { x: 0, y: 0.125, w: 1, h: 0.75 }
    expect(findSafeZoneIssues([clip(['youtube', 'twitter'], wideCrop)], 320, 240)).toEqual([])
  })

  it('each clip is judged on its own crop', () => {
    const rows = findSafeZoneIssues(
      [clip(['youtube', 'tiktok'], null, 'Whole'), clip(['youtube', 'tiktok'], TALL_CROP, 'Cropped')],
      3840,
      2160
    )
    expect(rows).toEqual([
      { clipName: 'Whole', clippedZones: ['YouTube frame → cut down for TikTok'] },
      { clipName: 'Cropped', clippedZones: ['TikTok frame → cut down for YouTube'] }
    ])
  })

  it('custom presets take part, named as the user named them', () => {
    const square: CustomPreset = {
      id: 'p1',
      name: 'Square post',
      basePlatformId: 'youtube',
      width: 1080,
      height: 1080,
      fps: 30,
      videoBitrate: '5M',
      audioBitrate: '128k'
    }
    const c: Clip = { ...clip(['youtube']), customPresetIds: ['p1'] }
    const rows = findSafeZoneIssues([c], 1920, 1080, [square])
    expect(rows).toEqual([
      { clipName: 'Clip 1', clippedZones: ['YouTube frame → cut down for Square post'] }
    ])
  })
})

describe('findSafeZoneIssues: text under app buttons (T-133)', () => {
  function withText(
    selected: PlatformId[],
    patch: Partial<Clip['textOverlays'][number]> = {}
  ): Clip {
    return {
      ...clip(selected),
      textOverlays: [
        {
          id: 'o1',
          text: 'Title',
          font: 'Arial',
          sizePx: 48,
          colorHex: '#ffffff',
          x: 0.1,
          y: 0.85,
          startSec: 0,
          endSec: 30,
          ...patch
        }
      ]
    }
  }
  const covered = (c: Clip, presets: CustomPreset[] = []): string[] =>
    findSafeZoneIssues([c], 1920, 1080, presets).flatMap((r) => r.coveredText ?? [])

  it('one short-form target and text at the bottom is enough to warn', () => {
    expect(findSafeZoneIssues([withText(['tiktok'])], 1920, 1080)).toEqual([
      { clipName: 'Clip 1', clippedZones: [], coveredText: ['"Title" sits under TikTok\'s buttons.'] }
    ])
  })

  it('names every platform that covers it, in one line', () => {
    expect(covered(withText(['tiktok', 'reels', 'youtube-shorts']))).toEqual([
      '"Title" sits under TikTok\'s, Reels\' and Shorts\' buttons.'
    ])
  })

  it('flags text that runs into the right-hand strip', () => {
    expect(covered(withText(['reels'], { x: 0.9, y: 0.2 }))).toHaveLength(1)
  })

  it('stays quiet for text clear of the strips, and at the new-overlay position', () => {
    const atStart = withText(['tiktok', 'reels', 'youtube-shorts'], {
      y: NEW_OVERLAY_Y,
      text: 'one\ntwo\nthree'
    })
    expect(covered(atStart)).toEqual([])
  })

  it('names the title when text is under the top band (T-137)', () => {
    expect(covered(withText(['youtube-shorts'], { y: 0.02 }))).toEqual([
      '"Title" sits under Shorts\' title.'
    ])
    expect(covered(withText(['tiktok', 'youtube-shorts'], { y: 0.02 }))).toEqual([
      '"Title" sits under TikTok\'s and Shorts\' titles.'
    ])
    // A platform that is not ticked is not checked: 0.08 is clear of TikTok only.
    expect(covered(withText(['tiktok'], { y: 0.08 }))).toEqual([])
  })

  it('says both when text is in the top right corner (T-137)', () => {
    expect(covered(withText(['reels'], { x: 0.9, y: 0.02 }))).toEqual([
      '"Title" sits under Reels\' title.',
      '"Title" sits under Reels\' buttons.'
    ])
  })

  it('stays quiet when no target draws over the picture', () => {
    expect(covered(withText(['youtube']))).toEqual([])
  })

  it('ignores text that never shows in the clip, and empty text', () => {
    expect(covered(withText(['tiktok'], { startSec: 40, endSec: 50 }))).toEqual([])
    expect(covered(withText(['tiktok'], { text: '  ' }))).toEqual([])
  })

  it('covers a tall custom preset built on a short-form platform', () => {
    const preset: CustomPreset = {
      id: 'small',
      name: 'My TikTok',
      width: 720,
      height: 1280,
      fps: 30,
      videoBitrate: '6M',
      audioBitrate: '128k',
      basePlatformId: 'tiktok'
    }
    expect(covered({ ...withText([]), customPresetIds: ['small'] }, [preset])).toHaveLength(1)
  })
})

// T-138: a stacked 9:16 file is not a centre cut, so nothing is "cut down" for it.
describe('findSafeZoneIssues — a stacked layout (T-138)', () => {
  const stacked: Clip = {
    ...clip(['youtube', 'tiktok']),
    reframeLayout: {
      stacked: true,
      facecam: { x: 0, y: 0, w: 0.25, h: 0.25 },
      gameplay: { x: 0.25, y: 0, w: 0.5, h: 1 }
    }
  }

  it('does not warn that the stacked TikTok file and the YouTube file cut each other down', () => {
    expect(findSafeZoneIssues([stacked], 1920, 1080)).toEqual([])
  })

  // T-142: overlay text is drawn on the stacked frame, so that is what is judged.
  it('judges text against the stacked frame: a title at its top is under the app title', () => {
    const titled: Clip = {
      ...stacked,
      selectedPresets: ['tiktok'],
      textOverlays: [
        {
          id: 't',
          text: 'Title',
          x: 0.1,
          y: 0.02,
          sizePx: 64,
          colorHex: '#ffffff',
          font: 'Arial',
          startSec: 0,
          endSec: 1
        }
      ]
    }
    expect(findSafeZoneIssues([titled], 1920, 1080)[0]?.coveredText).toEqual([
      '"Title" sits under TikTok\'s title.'
    ])
  })
})
