import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createSaveScheduler, createTooBigNotice, watchStudios } from './autosaveSchedule'
import { projectSizeRefusal, PROJECT_SAVE_MAX_BYTES } from '@shared/projectValidation'
import { useVideoStore } from '../modules/video-studio/store/videoStore'
import { useAudioStore } from '../modules/audio-studio/state/audioStore'
import { useCanvasStore } from '../modules/image-studio/state/canvasStore'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('autosave scheduling (T-115)', () => {
  it('waits for a pause in the edits', () => {
    const save = vi.fn()
    const s = createSaveScheduler(save)
    s.poke()
    vi.advanceTimersByTime(4000)
    s.poke()
    vi.advanceTimersByTime(4000)
    expect(save).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('writes within 30 s even when edits never pause, and again after that', () => {
    const save = vi.fn()
    const s = createSaveScheduler(save)
    for (let t = 0; t < 30_000; t += 1000) {
      s.poke()
      vi.advanceTimersByTime(1000)
    }
    expect(save).toHaveBeenCalledTimes(1)
    for (let t = 0; t < 30_000; t += 1000) {
      s.poke()
      vi.advanceTimersByTime(1000)
    }
    expect(save).toHaveBeenCalledTimes(2)
  })

  it('does not schedule a save for a playhead or a view setting', () => {
    const onChange = vi.fn()
    const stop = watchStudios([useVideoStore, useAudioStore, useCanvasStore], onChange)
    useVideoStore.getState().setCurrentTime(12)
    useVideoStore.getState().setMediaDuration(60)
    useVideoStore.getState().requestSeek(3)
    useAudioStore.getState().setCurrentTime(4)
    useCanvasStore.getState().setTool('rect')
    useCanvasStore.getState().setShowGrid(true)
    expect(onChange).not.toHaveBeenCalled()
    useCanvasStore.getState().setBackground('#000000')
    useVideoStore.getState().setSrtPath('/a.srt')
    expect(onChange).toHaveBeenCalledTimes(2)
    stop()
  })
})

describe('the too-big autosave notice (T-115)', () => {
  it('speaks once per session, and only for the size refusal', () => {
    const notify = vi.fn()
    const report = createTooBigNotice(notify)
    const refusal = projectSizeRefusal('a'.repeat(PROJECT_SAVE_MAX_BYTES + 1))!
    expect(report('no studio state to save')).toBe(false)
    expect(report(refusal)).toBe(true)
    expect(report(refusal)).toBe(true)
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0]![0]).toContain(refusal)
  })
})
