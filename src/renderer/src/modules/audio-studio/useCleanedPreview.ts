import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import toast from 'react-hot-toast'
import { nanoid } from 'nanoid'
import type { AudioJobProgress, ChainSpec } from '@shared/audio'
import { useAudioStore, type AudioSource } from './state/audioStore'
import { reportFailure } from '../../lib/reportFailure'

/**
 * T-145: "Hear it cleaned". One request is current at a time, known by its job
 * id; an answer to any other is ignored, so nothing starts playing by itself.
 */
export type PreviewState =
  | { phase: 'idle' }
  /** `percent` null until ffmpeg has reported something. */
  | { phase: 'preparing'; pass: 'measure' | 'render'; percent: number | null }
  | { phase: 'playing'; fromSec: number }

interface Rendered {
  source: AudioSource
  chain: ChainSpec
  playhead: number
  url: string
  fromSec: number
}

/** Measuring reads the whole file, so it takes most of the bar when it runs. */
const MEASURE_SHARE = 90

export function useCleanedPreview(audioRef: RefObject<HTMLAudioElement>): {
  state: PreviewState
  start: (playhead: number) => void
  /** Cancels a render or stops playback. */
  stop: () => void
} {
  const source = useAudioStore((s) => s.source)
  const chain = useAudioStore((s) => s.chain)
  const [state, setState] = useState<PreviewState>({ phase: 'idle' })
  const current = useRef<string | null>(null)
  const last = useRef<Rendered | null>(null)

  const stop = useCallback((): void => {
    const jobId = current.current
    current.current = null
    if (jobId) void window.api.audio.cancel(jobId).catch(() => {})
    audioRef.current?.pause()
    setState({ phase: 'idle' })
  }, [audioRef])

  // A setting changed, or the source closed: what is playing no longer matches.
  useEffect(() => stop, [source, chain, stop])

  // The source closed or the studio was left: the file goes too.
  useEffect(
    () => () => {
      last.current = null
      audioRef.current?.removeAttribute('src')
      audioRef.current?.load()
      void window.api.audio.discardPreview().catch(() => {})
    },
    [source, audioRef]
  )

  useEffect(
    () =>
      window.api.audio.onProgress((p: AudioJobProgress) => {
        if (p.jobId !== current.current || p.pass === 'mux') return
        const pass = p.pass
        setState((s) => {
          if (s.phase !== 'preparing') return s
          const measured = pass === 'measure' || s.pass === 'measure'
          const percent = !measured
            ? p.percent
            : pass === 'measure'
              ? (p.percent * MEASURE_SHARE) / 100
              : MEASURE_SHARE + (p.percent * (100 - MEASURE_SHARE)) / 100
          // `pass` stays 'measure' once seen: it decides the bar's shares.
          return { phase: 'preparing', pass: measured ? 'measure' : 'render', percent }
        })
      }),
    []
  )

  async function play(jobId: string, rendered: Rendered): Promise<void> {
    const audio = audioRef.current
    if (!audio) return
    if (audio.getAttribute('src') !== rendered.url) audio.src = rendered.url
    audio.currentTime = 0
    setState({ phase: 'playing', fromSec: rendered.fromSec })
    try {
      await audio.play()
    } catch (err) {
      // Stop and a setting change both interrupt play(); only report the rest.
      if (current.current !== jobId) return
      last.current = null
      stop()
      reportFailure(err, { failed: "Couldn't play the preview. Press Hear it cleaned to try again." })
    }
  }

  async function prepare(playhead: number): Promise<void> {
    if (!source) return
    const jobId = nanoid(10)
    current.current = jobId
    const done = last.current
    if (done && done.source === source && done.chain === chain && done.playhead === playhead) {
      await play(jobId, done)
      return
    }
    // The last file is about to be replaced; let go of it first.
    last.current = null
    audioRef.current?.removeAttribute('src')
    audioRef.current?.load()
    setState({ phase: 'preparing', pass: 'render', percent: null })
    try {
      const result = await window.api.audio.preview({
        jobId,
        sourcePath: source.filePath,
        chain,
        startSec: playhead
      })
      if (current.current !== jobId) return
      if (result.loudnessSkipped) {
        toast('This audio is silent, so volume levelling was skipped', { duration: 8000 })
      }
      const rendered: Rendered = {
        source,
        chain,
        playhead,
        url: window.api.video.fileUrl(result.outputPath),
        fromSec: result.startSec
      }
      last.current = rendered
      await play(jobId, rendered)
    } catch (err) {
      if (current.current !== jobId) return
      stop()
      reportFailure(err, { failed: "Couldn't make the preview.", canceled: 'Preview canceled.' })
    }
  }

  return { state, start: (playhead) => void prepare(playhead), stop }
}
