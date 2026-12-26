import { describe, it, expect, afterEach } from 'vitest'
import {
  installWhisperModel,
  runTranscribe,
  __whisperInstallTesting__,
  __whisperTranscribeTesting__
} from './whisperManager'
import { CAPTION_STYLE_PRESETS } from '../../shared/captions'

describe('installWhisperModel — concurrency guard (regression 2026-05-09)', () => {
  afterEach(() => {
    __whisperInstallTesting__.setInstallInProgressForTest(false)
  })

  it('rejects a concurrent install when one is already in progress', async () => {
    // Simulate "install already running" by setting the flag directly.
    // The full install path requires Electron's net module (not available
    // in vitest) — testing the gate logic in isolation is the right level.
    __whisperInstallTesting__.setInstallInProgressForTest(true)
    const result = await installWhisperModel(() => undefined)
    expect(result).toEqual({
      ok: false,
      reason: 'install already in progress'
    })
  })

  it('reports the in-progress flag accurately', () => {
    __whisperInstallTesting__.setInstallInProgressForTest(false)
    expect(__whisperInstallTesting__.isInstallInProgress()).toBe(false)
    __whisperInstallTesting__.setInstallInProgressForTest(true)
    expect(__whisperInstallTesting__.isInstallInProgress()).toBe(true)
  })
})

describe('runTranscribe — concurrency guard (audit round 6)', () => {
  afterEach(() => {
    __whisperTranscribeTesting__.setTranscribeInProgressForTest(false)
  })

  it('rejects a concurrent transcribe when one is already in progress', async () => {
    __whisperTranscribeTesting__.setTranscribeInProgressForTest(true)
    await expect(
      runTranscribe(
        { jobId: 'test', sourcePath: 'C:/test.mp4', language: 'en' },
        () => undefined
      )
    ).rejects.toThrow(/already in progress/)
  })

  it('reports the in-progress flag accurately', () => {
    __whisperTranscribeTesting__.setTranscribeInProgressForTest(false)
    expect(__whisperTranscribeTesting__.isTranscribeInProgress()).toBe(false)
    __whisperTranscribeTesting__.setTranscribeInProgressForTest(true)
    expect(__whisperTranscribeTesting__.isTranscribeInProgress()).toBe(true)
  })
})

describe('CAPTION_STYLE_PRESETS — Phase 4A.2', () => {
  it('exports four presets in the documented order', () => {
    expect(CAPTION_STYLE_PRESETS).toHaveLength(4)
    expect(CAPTION_STYLE_PRESETS.map((p) => p.id)).toEqual([
      'tiktok-bold',
      'reels-minimal',
      'subtle-subtitle',
      'big-outline-accessibility'
    ])
  })

  it('every preset has a non-empty label and hint', () => {
    for (const preset of CAPTION_STYLE_PRESETS) {
      expect(preset.label.length).toBeGreaterThan(0)
      expect(preset.hint.length).toBeGreaterThan(0)
    }
  })
})
