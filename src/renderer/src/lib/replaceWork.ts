import { create } from 'zustand'
import {
  isPristineWholeVideoClip,
  useVideoStore
} from '../modules/video-studio/store/videoStore'
import { useAudioStore } from '../modules/audio-studio/state/audioStore'
import { audioCloseMessage } from '../modules/audio-studio/AudioStudio'
import { useCanvasStore } from '../modules/image-studio/state/canvasStore'

/**
 * T-115 — the one question before anything loads over a studio's work. The
 * dialog is `ReplaceWorkDialog`; keeping the work is its default.
 */
export type WorkStudio = 'video' | 'audio' | 'image'

const STUDIO_NAMES: Record<WorkStudio, string> = {
  video: 'Video Studio',
  audio: 'Audio Studio',
  image: 'Stream Graphics'
}

/** Whether a studio holds anything a load would lose. */
export function hasWork(studio: WorkStudio): boolean {
  if (studio === 'image') return useCanvasStore.getState().doc.layers.length > 0
  if (studio === 'audio') {
    const { source, chain } = useAudioStore.getState()
    return source !== null && audioCloseMessage(chain) !== null
  }
  const { source, clips, srtPath } = useVideoStore.getState()
  if (!source) return false
  const [only] = clips
  const untouched =
    clips.length === 1 && only !== undefined && isPristineWholeVideoClip(only, source.probe.duration)
  return !untouched || srtPath !== null
}

export function replaceWorkMessage(studios: ReadonlyArray<WorkStudio>): string {
  const names = studios.map((s) => STUDIO_NAMES[s])
  const last = names.pop()
  const list = names.length > 0 ? `${names.join(', ')} and ${last}` : last
  return `Replace your current work in ${list}? Unsaved edits will be lost.`
}

interface Question {
  message: string
  answer: (replace: boolean) => void
}

export const useReplaceQuestion = create<{ question: Question | null }>(() => ({ question: null }))

/**
 * Resolves true when it is fine to load over `studios`: nothing there to
 * lose, or the user chose to replace it.
 */
export function confirmReplaceWork(studios: ReadonlyArray<WorkStudio>): Promise<boolean> {
  const busy = studios.filter(hasWork)
  if (busy.length === 0) return Promise.resolve(true)
  // A second ask while one is up answers the first with "keep".
  useReplaceQuestion.getState().question?.answer(false)
  return new Promise((resolve) => {
    useReplaceQuestion.setState({
      question: {
        message: replaceWorkMessage(busy),
        answer: (replace) => {
          useReplaceQuestion.setState({ question: null })
          resolve(replace)
        }
      }
    })
  })
}
