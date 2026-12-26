import { describe, it, expect } from 'vitest'
import {
  AUDIO_FORMAT_LABELS,
  AUDIO_PASS_LABELS,
  audioCodecLabel,
  AUDIO_SAVE_FORMATS,
  audioFileExtension,
  clampLufs,
  clampLufsTarget,
  type AudioOutputFormat,
  previewWindow
} from './audio'

const EXPORT_FORMATS: AudioOutputFormat[] = ['mp3', 'wav', 'flac', 'aac']

describe('audioFileExtension (T-90)', () => {
  it('saves AAC as .m4a — a bare .aac is a raw stream most players refuse', () => {
    expect(audioFileExtension('aac')).toBe('m4a')
  })

  it('leaves every other format under its own name', () => {
    for (const f of ['mp3', 'wav', 'flac', 'mp4'] as const) expect(audioFileExtension(f)).toBe(f)
  })

  it('has a save format for every export format, plus the re-attach mp4', () => {
    for (const f of EXPORT_FORMATS) expect(AUDIO_SAVE_FORMATS).toContain(f)
    expect(AUDIO_SAVE_FORMATS).toContain('mp4')
    expect(AUDIO_SAVE_FORMATS).toHaveLength(EXPORT_FORMATS.length + 1)
  })
})

describe('the Export panel\'s names', () => {
  it('labels every format, and AAC says what the file will be called', () => {
    for (const f of EXPORT_FORMATS) expect(AUDIO_FORMAT_LABELS[f].length).toBeGreaterThan(0)
    expect(AUDIO_FORMAT_LABELS.aac).toBe('AAC (.m4a)')
    expect(AUDIO_FORMAT_LABELS.mp3).toBe('MP3')
  })

  it('names each phase in plain words, never the pass id', () => {
    expect(AUDIO_PASS_LABELS).toEqual({
      measure: 'Measuring loudness…',
      render: 'Rendering…',
      mux: 'Attaching to video…'
    })
  })
})

describe('the loudness target field (T-111)', () => {
  it('holds a number to what the levelling accepts, -70 to -5', () => {
    expect(clampLufs(0)).toBe(-5)
    expect(clampLufs(-200)).toBe(-70)
    expect(clampLufs(-18.5)).toBe(-18.5)
  })

  it('takes what someone actually types', () => {
    expect(clampLufsTarget('-18', -16)).toBe(-18)
    expect(clampLufsTarget(' \u221218 ', -16)).toBe(-18)
    expect(clampLufsTarget('-14 LUFS', -16)).toBe(-14)
    // A target is always below zero, so a bare "18" means -18, not "as loud as allowed".
    expect(clampLufsTarget('18', -16)).toBe(-18)
    expect(clampLufsTarget('-2', -16)).toBe(-5)
    expect(clampLufsTarget('-99', -16)).toBe(-70)
  })

  it('keeps the previous number when the box is empty or not a number', () => {
    for (const text of ['', '  ', '-', 'loud', 'Infinity']) {
      expect(clampLufsTarget(text, -14)).toBe(-14)
    }
  })
})

describe('audioCodecLabel (T-100)', () => {
  it('names the format, never the codec id', () => {
    expect(
      ['pcm_s16le', 'pcm_f32le', 'aac', 'mp3', 'opus', 'flac', 'wmav2'].map(audioCodecLabel)
    ).toEqual(['WAV', 'WAV', 'AAC', 'MP3', 'Opus', 'FLAC', 'audio'])
  })
})

describe('previewWindow (T-145)', () => {
  const cut = (startSec: number, endSec: number) => ({ startSec, endSec })

  it('plays 15 s from the playhead, with pre-roll and post-roll to trim', () => {
    expect(previewWindow(100, 300, [])).toEqual({
      startSec: 100,
      lengthSec: 15,
      seekSec: 40,
      readSec: 80,
      skipSec: 60,
      cutRegions: []
    })
  })

  it('reads from 0:00 when there is less than a pre-roll behind the playhead', () => {
    expect(previewWindow(5, 300, [])).toMatchObject({ seekSec: 0, skipSec: 5, readSec: 25 })
  })

  it('starts early enough near the end, and at the end', () => {
    for (const playhead of [95, 100, 500]) {
      expect(previewWindow(playhead, 100, [])).toMatchObject({ startSec: 85, lengthSec: 15 })
    }
  })

  it('plays the whole of a file shorter than 15 s', () => {
    expect(previewWindow(3, 4, [])).toMatchObject({ startSec: 0, lengthSec: 4, readSec: 4 })
  })

  it('starts past a removed part the playhead is inside', () => {
    expect(previewWindow(22, 100, [cut(20, 30)])!.startSec).toBe(30)
  })

  it('gives 15 s of KEPT sound, with the cuts timed from where reading starts', () => {
    const w = previewWindow(100, 300, [cut(104, 110)])!
    expect(w.startSec).toBe(100)
    // 60 s of pre-roll, 15 heard and 5 after, plus the 6 removed.
    expect(w).toMatchObject({ seekSec: 40, readSec: 86, skipSec: 60 })
    expect(w.cutRegions).toEqual([cut(64, 70)])
  })

  it('counts only kept sound back from the playhead, and clips cuts to what is read', () => {
    const w = previewWindow(200, 300, [cut(150, 160), cut(0, 10), cut(290, 300)])!
    expect(w).toMatchObject({ startSec: 200, seekSec: 130, skipSec: 60 })
    expect(w.cutRegions).toEqual([cut(20, 30)])
  })

  it('handles overlapping and reversed cuts, and a cut to the end', () => {
    const w = previewWindow(90, 100, [cut(50, 80), cut(60, 100), cut(30, 20)])!
    expect(w).toMatchObject({ startSec: 35, lengthSec: 15, readSec: 50, seekSec: 0 })
  })

  it('is null when everything is removed', () => {
    expect(previewWindow(0, 40, [cut(0, 40)])).toBeNull()
    expect(previewWindow(0, 40, [cut(0, 20), cut(15, 45)])).toBeNull()
  })

  it('treats a playhead that is not a number as the start', () => {
    expect(previewWindow(Number.NaN, 100, [])!.startSec).toBe(0)
  })
})
