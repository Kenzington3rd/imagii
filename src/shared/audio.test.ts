import { describe, it, expect } from 'vitest'
import {
  AUDIO_FORMAT_LABELS,
  AUDIO_PASS_LABELS,
  audioCodecLabel,
  AUDIO_SAVE_FORMATS,
  audioFileExtension,
  clampLufs,
  clampLufsTarget,
  type AudioOutputFormat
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
