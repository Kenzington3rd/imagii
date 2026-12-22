import { create } from 'zustand'
import type {
  AudioJobProgress,
  AudioProbe,
  ChainSpec,
  CutRegion,
  SecondaryTrack
} from '@shared/audio'
import { DEFAULT_CHAIN_SPEC } from '@shared/audio'

export interface AudioSource {
  filePath: string
  fileName: string
  url: string
  probe: AudioProbe
  fromVideo: { videoPath: string } | null
}

interface History {
  past: ChainSpec[]
  future: ChainSpec[]
}

interface AudioStudioState {
  source: AudioSource | null
  chain: ChainSpec
  history: History
  currentTime: number
  loading: boolean

  loadSource: (filePath: string, fromVideoPath?: string) => Promise<void>
  clearSource: () => void
  setCurrentTime: (t: number) => void

  patchChain: (patch: Partial<ChainSpec>) => void
  resetChain: () => void
  addCutRegion: (region: CutRegion) => void
  removeCutRegion: (index: number) => void
  updateCutRegion: (index: number, region: CutRegion) => void
  setSecondaryTrack: (track: SecondaryTrack | null) => void

  undo: () => void
  redo: () => void
  canUndo: () => boolean
  canRedo: () => boolean
}

function fileNameFromPath(p: string): string {
  const cleaned = p.replace(/\\/g, '/')
  return cleaned.substring(cleaned.lastIndexOf('/') + 1)
}

const HISTORY_LIMIT = 50

function pushHistory(history: History, spec: ChainSpec): History {
  const past = [...history.past, spec]
  return {
    past: past.length > HISTORY_LIMIT ? past.slice(past.length - HISTORY_LIMIT) : past,
    future: []
  }
}

export const useAudioStore = create<AudioStudioState>((set, get) => ({
  source: null,
  chain: DEFAULT_CHAIN_SPEC,
  history: { past: [], future: [] },
  currentTime: 0,
  loading: false,

  loadSource: async (filePath, fromVideoPath) => {
    set({ loading: true })
    try {
      const probe = await window.api.audio.probe(filePath)
      const url = window.api.video.fileUrl(filePath)
      set({
        source: {
          filePath,
          fileName: fileNameFromPath(filePath),
          url,
          probe,
          fromVideo: fromVideoPath ? { videoPath: fromVideoPath } : null
        },
        chain: DEFAULT_CHAIN_SPEC,
        history: { past: [], future: [] },
        currentTime: 0
      })
      useAudioJob.getState().resetForNewSource()
    } finally {
      set({ loading: false })
    }
  },
  clearSource: () => {
    useAudioJob.getState().resetForNewSource()
    set({
      source: null,
      chain: DEFAULT_CHAIN_SPEC,
      history: { past: [], future: [] },
      currentTime: 0
    })
  },
  setCurrentTime: (t) => set({ currentTime: t }),

  patchChain: (patch) => {
    const prev = get().chain
    const next = { ...prev, ...patch }
    set({ chain: next, history: pushHistory(get().history, prev) })
  },
  resetChain: () => {
    const prev = get().chain
    set({ chain: DEFAULT_CHAIN_SPEC, history: pushHistory(get().history, prev) })
  },
  addCutRegion: (region) => {
    const prev = get().chain
    set({
      chain: { ...prev, cutRegions: [...prev.cutRegions, region] },
      history: pushHistory(get().history, prev)
    })
  },
  removeCutRegion: (index) => {
    const prev = get().chain
    set({
      chain: { ...prev, cutRegions: prev.cutRegions.filter((_, i) => i !== index) },
      history: pushHistory(get().history, prev)
    })
  },
  updateCutRegion: (index, region) => {
    const prev = get().chain
    set({
      chain: {
        ...prev,
        cutRegions: prev.cutRegions.map((r, i) => (i === index ? region : r))
      },
      history: pushHistory(get().history, prev)
    })
  },
  setSecondaryTrack: (track) => {
    const prev = get().chain
    set({
      chain: { ...prev, secondaryTrack: track },
      history: pushHistory(get().history, prev)
    })
  },

  undo: () => {
    const { history, chain } = get()
    if (history.past.length === 0) return
    const last = history.past[history.past.length - 1]!
    set({
      chain: last,
      history: {
        past: history.past.slice(0, -1),
        future: [chain, ...history.future]
      }
    })
  },
  redo: () => {
    const { history, chain } = get()
    if (history.future.length === 0) return
    const next = history.future[0]!
    set({
      chain: next,
      history: {
        past: [...history.past, chain],
        future: history.future.slice(1)
      }
    })
  },
  canUndo: () => get().history.past.length > 0,
  canRedo: () => get().history.future.length > 0
}))

// ─── T-112: the running export ────────────────────────────────────────────
//
// Kept outside the panel so leaving Audio Studio and coming back shows the
// same bar and a working Cancel, and outside `useAudioStore` so progress never
// re-arms the autosave or reaches a project file.

type AudioPass = AudioJobProgress['pass']

/** Which passes this export will make; decides each one's share of the bar. */
export interface AudioPassPlan {
  /** Loudness is on, so a measuring pass comes first. */
  measure: boolean
  /** Video re-attach that must re-encode the picture (the chain has cuts). */
  mux: boolean
}

/**
 * One continuous bar over passes that each count from 0 (T-100): measuring is
 * the first 30%, rendering the rest, and a picture re-encode, when there is
 * one, takes the last 40%.
 */
export function audioOverallPercent(pass: AudioPass, percent: number, plan: AudioPassPlan): number {
  const renderEnd = plan.mux ? 60 : 100
  const renderStart = plan.measure ? (plan.mux ? 20 : 30) : 0
  const [from, to] =
    pass === 'measure'
      ? [0, renderStart]
      : pass === 'render'
        ? [renderStart, renderEnd]
        : [renderEnd, 100]
  return from + ((to - from) * Math.min(100, Math.max(0, percent))) / 100
}

export interface AudioExportJob {
  jobId: string
  pass: AudioPass
  plan: AudioPassPlan
  /** Of the whole export, not of the current pass. */
  percent: number
  outputPath?: string
  stopped?: 'Canceled' | 'Failed'
}

interface AudioJobState {
  running: boolean
  job: AudioExportJob | null
  start: (job: AudioExportJob) => void
  finish: (patch: Partial<AudioExportJob>) => void
  progress: (p: AudioJobProgress) => void
  resetForNewSource: () => void
}

export const useAudioJob = create<AudioJobState>((set, get) => ({
  running: false,
  job: null,
  start: (job) => set({ running: true, job }),
  finish: (patch) => {
    const job = get().job
    set({ running: false, job: job ? { ...job, ...patch } : null })
  },
  progress: (p) => {
    const job = get().job
    if (!job || job.jobId !== p.jobId) return
    const overall = audioOverallPercent(p.pass, p.percent, job.plan)
    // Never backwards.
    set({ job: { ...job, pass: p.pass, percent: Math.max(job.percent, overall) } })
  },
  resetForNewSource: () => {
    if (!get().running) set({ job: null })
  }
}))

let audioListenerOn = false

/** Registered once for the life of the app; see ensureVideoJobListeners. */
export function ensureAudioJobListener(): void {
  if (audioListenerOn) return
  audioListenerOn = true
  window.api.audio.onProgress((p) => useAudioJob.getState().progress(p))
}
