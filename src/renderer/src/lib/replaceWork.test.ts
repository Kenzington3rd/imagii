import { describe, it, expect, beforeEach } from 'vitest'
import type { Clip } from '@shared/clip'
import { DEFAULT_CHAIN_SPEC } from '@shared/audio'
import { confirmReplaceWork, hasWork, useReplaceQuestion } from './replaceWork'
import { useVideoStore } from '../modules/video-studio/store/videoStore'
import { useAudioStore } from '../modules/audio-studio/state/audioStore'
import { useCanvasStore } from '../modules/image-studio/state/canvasStore'

const WHOLE: Clip = {
  id: 'c',
  name: 'Clip 1',
  startSec: 0,
  endSec: 10,
  cropRect: null,
  textOverlays: [],
  selectedPresets: ['youtube']
}
const video = (clips: Clip[], srtPath: string | null = null): void =>
  useVideoStore.setState({ source: { probe: { duration: 10 } } as never, clips, srtPath })

beforeEach(() => {
  useVideoStore.getState().clearSource()
  useAudioStore.getState().clearSource()
  useCanvasStore.getState().resetDocument()
  useReplaceQuestion.setState({ question: null })
})

describe('what counts as work (T-115)', () => {
  it('is nothing for empty studios and a just-loaded file', () => {
    video([WHOLE])
    useAudioStore.setState({ source: {} as never })
    expect(['video', 'audio', 'image'].map((s) => hasWork(s as never))).toEqual([
      false,
      false,
      false
    ])
  })

  it('is a trimmed clip, captions, a changed chain, or a layer', () => {
    video([{ ...WHOLE, endSec: 5 }])
    expect(hasWork('video')).toBe(true)
    video([WHOLE], '/a.srt')
    expect(hasWork('video')).toBe(true)
    useAudioStore.setState({ source: {} as never, chain: { ...DEFAULT_CHAIN_SPEC, deEss: true } })
    expect(hasWork('audio')).toBe(true)
    useCanvasStore.getState().addLayer({ id: 'a' } as never)
    expect(hasWork('image')).toBe(true)
  })
})

describe('confirmReplaceWork (T-115)', () => {
  it('does not ask when there is nothing to lose', async () => {
    await expect(confirmReplaceWork(['video', 'audio', 'image'])).resolves.toBe(true)
    expect(useReplaceQuestion.getState().question).toBeNull()
  })

  it('asks, naming only the studios with work, and resolves with the answer', async () => {
    useCanvasStore.getState().addLayer({ id: 'a' } as never)
    video([{ ...WHOLE, name: 'Intro' }])
    const asked = confirmReplaceWork(['video', 'audio', 'image'])
    const question = useReplaceQuestion.getState().question!
    expect(question.message).toBe(
      'Replace your current work in Video Studio and Stream Graphics? Unsaved edits will be lost.'
    )
    question.answer(false)
    await expect(asked).resolves.toBe(false)
    expect(useReplaceQuestion.getState().question).toBeNull()
  })
})
