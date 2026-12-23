import { create } from 'zustand'
import { nanoid } from 'nanoid'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type { VideoProbe } from '@shared/api'
import type { ChatSpike } from '@shared/chatLog'
import { DEFAULT_COLOR_GRADE, nextClipName } from '@shared/clip'
import { NON_TEXT_INPUT_TYPES, endGestureFor, recordStep } from '@shared/undoHistory'
import type {
  Clip,
  ColorGrade,
  CropRect,
  PlatformId,
  ReframeLayout,
  TextOverlay
} from '@shared/clip'
import { DEFAULT_CAPTION_STYLE } from '@shared/captions'
import type {
  CaptionSegment,
  CaptionStyle,
  CaptionsProgress,
  ModelInstallProgress
} from '@shared/captions'
import type { AudioCandidate } from '@shared/highlights'

export interface VideoSource {
  filePath: string
  fileName: string
  url: string
  probe: VideoProbe
}

/** One undo step: the clip-editing state as it was before a mutation.
 *  selectedClipId travels with the clips so undoing a removal also
 *  restores which clip was active — the pair is always captured
 *  atomically, so the selection can never dangle after undo/redo. */
interface ClipsSnapshot {
  clips: Clip[]
  selectedClipId: string | null
}

interface History {
  past: ClipsSnapshot[]
  future: ClipsSnapshot[]
}

interface VideoStudioState {
  source: VideoSource | null
  currentTime: number
  /** The media element's OWN duration, published by the Player on
   *  `durationchange`. ffprobe reports the container's rounded number and the
   *  decoder has the real one (the E2E fixture probes 2.000 s and decodes
   *  2.020136 s), so anything built on the probe stops ~20 ms short of the end
   *  of the file — which is where the Timeline's right edge used to sit,
   *  leaving the last frames unreachable by click or End (T-56). null until an
   *  element has spoken; every consumer falls back to the probe until then. */
  mediaDuration: number | null
  /** A seek asked for by a scrubbing surface (the Timeline track's click,
   *  drag, and arrow keys). The Player owns the `<video>`, so it is the one
   *  that applies it — this is the only channel between them. A FRESH object
   *  every call: identity is the signal, so two requests for the same second
   *  both reach the media element. null until something scrubs. */
  seekRequest: { seconds: number } | null
  clips: Clip[]
  selectedClipId: string | null
  /** Path to a transcribed SRT file from a prior captions run for the
   *  current source. Persisted across sessions via the project schema
   *  (videoStudio.srtPath). null when no transcription has been done. */
  srtPath: string | null
  /** T-118 — the Captions panel's style choice and the Export panel's "Burn
   *  captions into exports" tick. Here because Export and Clip Kit use them. */
  captionStyle: CaptionStyle
  burnCaptionsOnExport: boolean
  setCaptionStyle: (patch: Partial<CaptionStyle>) => void
  setBurnCaptionsOnExport: (on: boolean) => void
  /** Undo history for clip edits (UX round 18). Same shape and cap as
   *  audioStore/canvasStore so useGlobalUndo can treat all three studios
   *  uniformly. Source load/clear resets it rather than snapshotting. */
  history: History
  /** Coalescing marker for high-frequency actions ("<action>:<clipId>").
   *  While consecutive mutations carry the same key (a trim drag firing
   *  setClipRange per mousemove, a speed slider, typing a name), only the
   *  first pushes a snapshot — so one drag equals one undo step. Discrete
   *  actions, undo/redo and `endGesture` reset it to null. */
  historyKey: string | null

  loadSource: (filePath: string) => Promise<void>
  clearSource: () => void
  setCurrentTime: (t: number) => void
  /** Trust boundary: the element reports NaN before metadata and Infinity for
   *  a live stream, and neither is a duration. Both land as null. */
  setMediaDuration: (seconds: number) => void
  requestSeek: (seconds: number) => void
  setSrtPath: (p: string | null) => void

  addClip: () => void
  /** T-94 — the highlight scanners' add. A range that cannot be a clip (no
   *  source, non-finite, reversed, or collapsed after clamping) is refused, so
   *  the panel never claims a clip it did not make (T-48). One undo step, plus
   *  one thing the scanners are entitled to: if the untouched whole-video clip that `loadSource` created
   *  is still in the list, it steps aside IN THE SAME ACTION. Someone who
   *  scans a VOD for highlights and presses "+ Clip" wants those excerpts, not
   *  the 3-hour original re-encoded beside them in every export. The answer
   *  says which of the three things happened so the caller can tell the user:
   *  'refused' (nothing changed), 'added', or 'added-dropped-whole-video'. One
   *  Ctrl+Z restores the whole-video clip and removes the highlight together. */
  /** `peakSec`: where the loud moment is, when the scanner knows (T-119). */
  addScannedClip: (
    name: string,
    startSec: number,
    endSec: number,
    peakSec?: number
  ) => ScannedClipResult
  /** T-132 — one clip per range, all in one undo step. Like a highlight, it
   *  retires the untouched whole-video clip and nothing else. */
  addMarkerClips: (
    ranges: ReadonlyArray<{ startSec: number; endSec: number }>
  ) => ScannedClipResult
  removeClip: (id: string) => void
  selectClip: (id: string) => void
  renameClip: (id: string, name: string) => void
  setClipRange: (id: string, startSec: number, endSec: number) => void
  setClipStart: (id: string, startSec: number) => void
  setClipEnd: (id: string, endSec: number) => void
  togglePreset: (id: string, preset: PlatformId) => void
  setSelectedPresets: (id: string, presets: PlatformId[]) => void
  /** T-50 — queue / unqueue a saved custom preset on one clip. Mirrors
   *  `togglePreset`; the two lists are separate because one holds platform
   *  ids and the other holds preset ids that only exist on disk. */
  toggleCustomPreset: (id: string, presetId: string) => void
  /** T-50 — drop every queued custom-preset id that is no longer on disk.
   *  Called whenever the saved list is (re)read, which is what makes a
   *  deleted preset stop being an export target on every clip at once. */
  pruneCustomPresets: (existingIds: ReadonlyArray<string>) => void
  setClipSpeed: (id: string, speedMultiplier: number) => void
  /** `slider` names the control being dragged, so its input events coalesce;
   *  leave it out for a one-off change (Reset), which is its own undo step. */
  setClipColorGrade: (id: string, grade: ColorGrade, slider?: keyof ColorGrade) => void
  setClipAutoZoom: (id: string, on: boolean) => void
  setClipHypeShake: (id: string, on: boolean) => void
  setClipCrop: (id: string, cropRect: CropRect | null) => void
  setClipReframeLayout: (id: string, reframeLayout: ReframeLayout) => void
  addTextOverlay: (id: string, overlay: Omit<TextOverlay, 'id'>) => void
  updateTextOverlay: (clipId: string, overlayId: string, patch: Partial<TextOverlay>) => void
  removeTextOverlay: (clipId: string, overlayId: string) => void

  /** T-40 — close the coalescing window. A key alone can only tell "the same
   *  kind of edit as last time" from "a different kind"; it cannot tell one
   *  gesture from the next one just like it, so two consecutive trim drags,
   *  two crop drags, or a slider nudged twice all collapsed into a single
   *  undo step (and a Reset button sharing the key vanished into the drag
   *  before it). The surfaces that own a gesture call this when it ENDS —
   *  Timeline's mouseup, the crop rectangle's drag/resize stop, a slider
   *  release or blur, an in/out marker press — so the next mutation starts a
   *  fresh step even though it carries the same key. */
  endGesture: (historyKey?: string) => void

  undo: () => void
  redo: () => void
  canUndo: () => boolean
  canRedo: () => boolean
}

function fileNameFromPath(p: string): string {
  const cleaned = p.replace(/\\/g, '/')
  return cleaned.substring(cleaned.lastIndexOf('/') + 1)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

/**
 * How long the loaded video actually PLAYS — the ceiling for every scrubbing
 * surface (T-56).
 *
 * The media element's own duration is the authority when it has published one
 * (the Player does, on `durationchange`); ffprobe's rounded number is the
 * stand-in until then, and for a source with no element at all. The two differ
 * by a frame or less, which is exactly the gap that made the end of a file
 * unreachable from the Timeline while the Player's own nudge could reach it.
 */
export function playableDuration(
  source: VideoSource | null,
  mediaDuration: number | null
): number {
  if (mediaDuration !== null) return mediaDuration
  return source?.probe.duration ?? 0
}

function makeDefaultClip(duration: number, name: string): Clip {
  return {
    id: nanoid(8),
    name,
    startSec: 0,
    endSec: duration,
    cropRect: null,
    textOverlays: [],
    selectedPresets: ['youtube']
  }
}

/** What `addScannedClip` did (T-94). */
export type ScannedClipResult = 'refused' | 'added' | 'added-dropped-whole-video'

/** The toast a scanner shows when `addScannedClip` answers
 *  'added-dropped-whole-video'. Neutral on purpose — nothing was lost, and the
 *  last clause is how to say "no, keep it". */
export const WHOLE_VIDEO_DROPPED_MESSAGE =
  'Removed the whole-video clip — the highlights are your clips now. Press Ctrl+Z to keep it.'

/** Ids of clips made with "+ Add clip": the user's, never a scanner's to
 *  retire, even when untouched and named "Clip 1" (T-117). */
const handAddedIds = new Set<string>()

/**
 * T-94 — is this the whole-video clip `loadSource` made, untouched since?
 *
 * "Pristine" is exact: `makeDefaultClip(duration, 'Clip 1')` and nothing else. It is
 * the one clip in the list the user never chose to make — loading a file
 * creates it so the editor has something to select — which is what lets a
 * highlight scan retire it without second-guessing anyone. Every field a user
 * could have touched breaks it: a trim, a rename, a crop, an overlay, a grade,
 * speed, auto-zoom, hype-shake, or any change to the platforms it will
 * export to. A field set BACK to its default (speed dragged to 1x again, the
 * grade reset) is the default, and counts as untouched — what matters is what
 * the export would do, and it would do the same.
 */
export function isPristineWholeVideoClip(clip: Clip, durationSec: number): boolean {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return false
  const grade = clip.colorGrade
  const gradeUntouched =
    grade === undefined ||
    (grade.brightness === DEFAULT_COLOR_GRADE.brightness &&
      grade.contrast === DEFAULT_COLOR_GRADE.contrast &&
      grade.saturation === DEFAULT_COLOR_GRADE.saturation &&
      grade.temperature === DEFAULT_COLOR_GRADE.temperature)
  return (
    clip.name === nextClipName([]) &&
    clip.startSec === 0 &&
    clip.endSec === durationSec &&
    !clip.cropRect &&
    !clip.reframeLayout &&
    clip.textOverlays.length === 0 &&
    gradeUntouched &&
    (clip.speedMultiplier === undefined || clip.speedMultiplier === 1) &&
    !clip.autoZoom &&
    !clip.hypeShake &&
    clip.selectedPresets.length === 1 &&
    clip.selectedPresets[0] === 'youtube' &&
    (clip.customPresetIds ?? []).length === 0
  )
}

/** The coalescing keys that a control also needs, to end only its own gesture. */
export const historyKeys = {
  rename: (clipId: string): string => `rename:${clipId}`,
  range: (clipId: string): string => `range:${clipId}`,
  speed: (clipId: string): string => `speed:${clipId}`,
  overlay: (clipId: string, overlayId: string, field: string): string =>
    `overlay:${clipId}:${overlayId}:${field}`
}

const EMPTY_HISTORY: History = { past: [], future: [] }

export const useVideoStore = create<VideoStudioState>((set, get) => {
  /** Snapshot the current clip state into history before a mutation.
   *  Returns the state fields to spread into the mutating set() call.
   *  `key` null = discrete action (always pushes, resets coalescing);
   *  non-null = coalescible action (skips the push while the previous
   *  mutation carried the same key — the first event of the gesture
   *  already captured the pre-gesture state). */
  function snapshot(key: string | null): Partial<VideoStudioState> {
    const { clips, selectedClipId } = get()
    return recordStep(get(), key, { clips, selectedClipId })
  }

  function applyRange(id: string, startSec: number, endSec: number, key: string): void {
    const duration = get().source?.probe.duration ?? endSec
    const safeStart = clamp(startSec, 0, duration)
    const safeEnd = clamp(endSec, safeStart, duration)
    set({
      ...snapshot(key),
      clips: get().clips.map((c) =>
        c.id === id ? { ...c, startSec: safeStart, endSec: safeEnd } : c
      )
    })
  }

  return {
    source: null,
    currentTime: 0,
    mediaDuration: null,
    seekRequest: null,
    clips: [],
    selectedClipId: null,
    srtPath: null,
    captionStyle: DEFAULT_CAPTION_STYLE,
    burnCaptionsOnExport: false,
    setCaptionStyle: (patch) => set({ captionStyle: { ...get().captionStyle, ...patch } }),
    setBurnCaptionsOnExport: (on) => set({ burnCaptionsOnExport: on }),
    history: EMPTY_HISTORY,
    historyKey: null,

    loadSource: async (filePath: string) => {
      const probe = await window.api.video.probe(filePath)
      const url = window.api.video.fileUrl(filePath)
      const initial = makeDefaultClip(probe.duration, nextClipName([]))
      // Loading a new source invalidates any prior SRT — captions belong
      // to the previous video, not this one. It also resets undo history:
      // steps recorded against the old source's duration make no sense here.
      set({
        source: {
          filePath,
          fileName: fileNameFromPath(filePath),
          url,
          probe
        },
        currentTime: 0,
        // A new file's element duration is unknown until its element loads;
        // carrying the previous file's number over would size the track to the
        // wrong video for as long as the load takes.
        mediaDuration: null,
        seekRequest: null,
        clips: [initial],
        selectedClipId: initial.id,
        srtPath: null,
        history: EMPTY_HISTORY,
        historyKey: null
      })
      useVideoJobs.getState().resetForNewSource()
    },
    clearSource: () => {
      useVideoJobs.getState().resetForNewSource()
      set({
        source: null,
        currentTime: 0,
        mediaDuration: null,
        seekRequest: null,
        clips: [],
        selectedClipId: null,
        srtPath: null,
        history: EMPTY_HISTORY,
        historyKey: null
      })
    },
    setCurrentTime: (t: number) => set({ currentTime: t }),
    setMediaDuration: (seconds: number) =>
      set({
        mediaDuration: Number.isFinite(seconds) && seconds > 0 ? seconds : null
      }),
    requestSeek: (seconds: number) => {
      // Trust boundary: `seconds` comes from pointer geometry (a click x
      // against a track width that can be 0 mid-layout) and from key handlers
      // doing arithmetic on it, so NaN is reachable — never hand one to a
      // media element.
      if (!Number.isFinite(seconds)) return
      // The element's own duration when it has published one (T-56): the
      // probe's rounded number as the ceiling is what stopped a scrub, an End
      // press, and a restored playhead ~20 ms short of the end of the file.
      const duration = playableDuration(get().source, get().mediaDuration)
      const target = clamp(seconds, 0, duration)
      // currentTime moves with the request rather than waiting for the media
      // element's `timeupdate`: on a long recording a seek can take a moment,
      // and the marker has to stay under the cursor while it does. The next
      // timeupdate reconciles it with where the element actually landed.
      set({ currentTime: target, seekRequest: { seconds: target } })
    },
    setSrtPath: (p: string | null) => set({ srtPath: p }),

    addClip: () => {
      const { source, clips } = get()
      if (!source) return
      const next = makeDefaultClip(
        source.probe.duration,
        nextClipName(clips.map((c) => c.name))
      )
      handAddedIds.add(next.id)
      set({
        ...snapshot(null),
        clips: [...clips, next],
        selectedClipId: next.id
      })
    },
    // The highlight scanners' add: one range, one undo step (T-94).
    addScannedClip: (name, startSec, endSec, peakSec) => {
      const { source, clips } = get()
      if (!source) return 'refused'
      // Bug-fix (Phase 2.12): callers (auto-highlight finder, chat-spike
      // panel) sometimes hand us a reversed range. Reject outright rather than
      // producing a clip with negative duration that breaks export math.
      if (!Number.isFinite(startSec) || !Number.isFinite(endSec)) return 'refused'
      if (endSec <= startSec) return 'refused'
      const duration = source.probe.duration
      const safeStart = Math.max(0, Math.min(startSec, duration))
      const safeEnd = Math.max(safeStart + 0.1, Math.min(endSec, duration))
      const base = makeDefaultClip(duration, name)
      const next: Clip = { ...base, startSec: safeStart, endSec: safeEnd }
      if (peakSec !== undefined && Number.isFinite(peakSec)) next.peakSec = peakSec
      const kept = clips.filter(
        (c) => handAddedIds.has(c.id) || !isPristineWholeVideoClip(c, duration)
      )
      // ONE snapshot of the state before either change: the retirement and the
      // add are a single undo step, so Ctrl+Z puts the whole-video clip back
      // and takes the highlight away together (T-94).
      set({
        ...snapshot(null),
        clips: [...kept, next],
        selectedClipId: next.id
      })
      return kept.length < clips.length ? 'added-dropped-whole-video' : 'added'
    },
    addMarkerClips: (ranges) => {
      const { source, clips } = get()
      if (!source || ranges.length === 0) return 'refused'
      const duration = source.probe.duration
      const kept = clips.filter(
        (c) => handAddedIds.has(c.id) || !isPristineWholeVideoClip(c, duration)
      )
      let n = 0
      const added = ranges.map(({ startSec, endSec }): Clip => {
        do n++
        while (kept.some((c) => c.name === `Marker ${n}`))
        return { ...makeDefaultClip(duration, `Marker ${n}`), startSec, endSec }
      })
      set({
        ...snapshot(null),
        clips: [...kept, ...added],
        selectedClipId: added[0]!.id
      })
      return kept.length < clips.length ? 'added-dropped-whole-video' : 'added'
    },
    removeClip: (id) => {
      const { clips, selectedClipId } = get()
      const filtered = clips.filter((c) => c.id !== id)
      // Unknown id: nothing mutates, so don't record a phantom undo step.
      if (filtered.length === clips.length) return
      set({
        ...snapshot(null),
        clips: filtered,
        selectedClipId:
          selectedClipId === id ? (filtered[0]?.id ?? null) : selectedClipId
      })
    },
    // Selection is not undoable on its own, but it breaks a coalescing
    // run: after switching clips, the next gesture starts a fresh step.
    // T-113: switching to a clip also jumps the player to its In, so the clip
    // you picked is the one you are looking at. Re-clicking the selected clip
    // (to rename it, say) leaves the playhead where you put it.
    selectClip: (id) => {
      const { clips, selectedClipId } = get()
      set({ selectedClipId: id, historyKey: null })
      const clip = clips.find((c) => c.id === id)
      if (clip && id !== selectedClipId) get().requestSeek(clip.startSec)
    },
    renameClip: (id, name) =>
      // Fired per keystroke by the inline name input — coalesce.
      set({
        ...snapshot(historyKeys.rename(id)),
        clips: get().clips.map((c) => (c.id === id ? { ...c, name } : c))
      }),
    // Fired per mousemove while dragging a timeline handle — coalesce so
    // one drag equals one undo step.
    setClipRange: (id, startSec, endSec) => applyRange(id, startSec, endSec, historyKeys.range(id)),
    setClipStart: (id, startSec) => {
      const clip = get().clips.find((c) => c.id === id)
      if (!clip) return
      applyRange(id, startSec, Math.max(clip.endSec, startSec + 0.1), `start:${id}`)
    },
    setClipEnd: (id, endSec) => {
      const clip = get().clips.find((c) => c.id === id)
      if (!clip) return
      applyRange(id, Math.min(clip.startSec, endSec - 0.1), endSec, `end:${id}`)
    },
    togglePreset: (id, preset) =>
      set({
        ...snapshot(null),
        clips: get().clips.map((c) => {
          if (c.id !== id) return c
          const has = c.selectedPresets.includes(preset)
          return {
            ...c,
            selectedPresets: has
              ? c.selectedPresets.filter((p) => p !== preset)
              : [...c.selectedPresets, preset]
          }
        })
      }),
    setSelectedPresets: (id, presets) =>
      set({
        ...snapshot(null),
        clips: get().clips.map((c) => (c.id === id ? { ...c, selectedPresets: presets } : c))
      }),
    toggleCustomPreset: (id, presetId) =>
      set({
        ...snapshot(null),
        clips: get().clips.map((c) => {
          if (c.id !== id) return c
          const current = c.customPresetIds ?? []
          return {
            ...c,
            customPresetIds: current.includes(presetId)
              ? current.filter((p) => p !== presetId)
              : [...current, presetId]
          }
        })
      }),
    pruneCustomPresets: (existingIds) => {
      const alive = new Set(existingIds)
      const { clips } = get()
      const next = clips.map((c) =>
        c.customPresetIds && c.customPresetIds.some((id) => !alive.has(id))
          ? { ...c, customPresetIds: c.customPresetIds.filter((id) => alive.has(id)) }
          : c
      )
      // Nothing to drop: return without touching state so the panel's
      // refresh-on-mount cannot churn every subscriber.
      if (next.every((c, i) => c === clips[i])) return
      // Deliberately NOT snapshotted into history. This is a reconciliation
      // with what is on disk, not an edit the user made — an undo step here
      // would offer to re-queue a preset whose file is gone, which is the
      // ghost row this prune exists to prevent.
      set({ clips: next })
    },
    setClipSpeed: (id, speedMultiplier) =>
      // Fired continuously by the speed slider — coalesce.
      set({
        ...snapshot(historyKeys.speed(id)),
        clips: get().clips.map((c) =>
          c.id === id
            ? {
                ...c,
                speedMultiplier:
                  Number.isFinite(speedMultiplier) && speedMultiplier > 0
                    ? speedMultiplier
                    : 1
              }
            : c
        )
      }),
    setClipColorGrade: (id, grade, slider) =>
      // Fired continuously by the grade sliders — coalesce, per slider (T-125).
      set({
        ...snapshot(slider ? `grade:${id}:${slider}` : null),
        clips: get().clips.map((c) => (c.id === id ? { ...c, colorGrade: grade } : c))
      }),
    setClipAutoZoom: (id, on) =>
      set({
        ...snapshot(null),
        clips: get().clips.map((c) => (c.id === id ? { ...c, autoZoom: on } : c))
      }),
    setClipHypeShake: (id, on) =>
      set({
        ...snapshot(null),
        clips: get().clips.map((c) => (c.id === id ? { ...c, hypeShake: on } : c))
      }),
    setClipCrop: (id, cropRect) =>
      // Fired per mousemove while dragging the reframe rectangle — coalesce.
      set({
        ...snapshot(`crop:${id}`),
        clips: get().clips.map((c) => (c.id === id ? { ...c, cropRect } : c))
      }),
    setClipReframeLayout: (id, reframeLayout) =>
      set({
        ...snapshot(`reframe:${id}`),
        clips: get().clips.map((c) => (c.id === id ? { ...c, reframeLayout } : c))
      }),
    addTextOverlay: (id, overlay) =>
      set({
        ...snapshot(null),
        clips: get().clips.map((c) =>
          c.id === id
            ? { ...c, textOverlays: [...c.textOverlays, { ...overlay, id: nanoid(8) }] }
            : c
        )
      }),
    updateTextOverlay: (clipId, overlayId, patch) =>
      // Fired per keystroke / per drag-move by the overlay editor — coalesce,
      // per field: a new field is a new edit even if no blur came between.
      set({
        ...snapshot(historyKeys.overlay(clipId, overlayId, Object.keys(patch).join())),
        clips: get().clips.map((c) =>
          c.id === clipId
            ? {
                ...c,
                textOverlays: c.textOverlays.map((o) =>
                  o.id === overlayId ? { ...o, ...patch } : o
                )
              }
            : c
        )
      }),
    removeTextOverlay: (clipId, overlayId) =>
      set({
        ...snapshot(null),
        clips: get().clips.map((c) =>
          c.id === clipId
            ? { ...c, textOverlays: c.textOverlays.filter((o) => o.id !== overlayId) }
            : c
        )
      }),

    endGesture: (historyKey) => {
      // No write when there is nothing to end: gesture ends are frequent (every
      // pointerup in the studio reaches one) and writing the same null back
      // would notify every subscriber for nothing.
      const end = endGestureFor(get(), historyKey)
      if (end) set(end)
    },

    undo: () => {
      const { history, clips, selectedClipId } = get()
      if (history.past.length === 0) return
      const last = history.past[history.past.length - 1]!
      set({
        clips: last.clips,
        selectedClipId: last.selectedClipId,
        history: {
          past: history.past.slice(0, -1),
          future: [{ clips, selectedClipId }, ...history.future]
        },
        historyKey: null
      })
    },
    redo: () => {
      const { history, clips, selectedClipId } = get()
      if (history.future.length === 0) return
      const next = history.future[0]!
      set({
        clips: next.clips,
        selectedClipId: next.selectedClipId,
        history: {
          past: [...history.past, { clips, selectedClipId }],
          future: history.future.slice(1)
        },
        historyKey: null
      })
    },
    canUndo: () => get().history.past.length > 0,
    canRedo: () => get().history.future.length > 0
  }
})

/**
 * T-80 — does this pointerup end the coalescing window?
 *
 * T-40 put one `onPointerUp` on each editing panel so that releasing ANY
 * control in it closes the window (the alternative was a prop on every
 * control, and a control added later would have been missed). pointerup
 * bubbles, though, and a click inside a text field you are already typing in
 * bubbles exactly the same event: repositioning the caret mid-caption, or
 * double-clicking a word to replace it, ended the edit and split one rename
 * into several undo steps. For a text field the gesture ends on BLUR — each
 * field ends its own key there (`endGesture(historyKeys...)`, T-128) — so a
 * release inside the focused one is not an end at all.
 *
 * Focus is half the question: only the field the user is typing in is
 * mid-edit. A release over a text input that is NOT focused (a slider drag
 * that happens to finish over one) still ends the gesture it belongs to.
 *
 * Pure and DOM-free on purpose — the three things the decision needs are
 * strings and a boolean, so it is unit-testable under the node vitest config
 * while `handleGestureEndPointerUp` keeps the one line that touches the DOM.
 */
export function endsGestureOnPointerUp(
  tagName: string,
  inputType: string | null,
  isActiveElement: boolean
): boolean {
  if (!isActiveElement) return true
  const tag = tagName.toUpperCase()
  if (tag === 'TEXTAREA') return false
  if (tag !== 'INPUT') return true
  return NON_TEXT_INPUT_TYPES.has((inputType ?? 'text').toLowerCase())
}

/**
 * The panel-level `onPointerUp` for every editing panel that holds text
 * fields (ClipList, TextOverlayEditor). ColorGradePanel has only sliders,
 * checkboxes and a button, so its bare `endGesture` is already correct.
 */
export function handleGestureEndPointerUp(event: ReactPointerEvent<HTMLElement>): void {
  const target = event.target instanceof HTMLElement ? event.target : null
  if (target !== null) {
    const type = target instanceof HTMLInputElement ? target.type : null
    if (!endsGestureOnPointerUp(target.tagName, type, target === document.activeElement)) return
  }
  useVideoStore.getState().endGesture()
}

// ─── T-112: running jobs ──────────────────────────────────────────────────
//
// What a panel is DOING lives here, not in the panel, so visiting another
// studio and coming back shows the same bar and the same working Cancel.
//
// A store of its own, on purpose: none of this is project state (captureProject
// never sees it), none of it is undoable, and progress arriving several times a
// second must not keep re-arming the autosave debounce on `useVideoStore`.

/** One row of the Export queue. */
export interface ExportRow {
  jobId: string
  clipName: string
  /** What the queue row shows — a platform's label or the user's own preset
   *  name. Carried rather than looked up, because a custom preset deleted
   *  mid-batch would otherwise leave the row with nothing to render (T-50). */
  presetLabel: string
  percent: number
  outputPath?: string
  /** Why the row did not finish — the sentence the toast showed. Set on a
   *  failure AND a cancel; `canceled` says which. */
  error?: string
  canceled?: boolean
}

export type ChatPeak = ChatSpike

export interface VideoJobs {
  export: { running: boolean; batchId: string | null; outDir: string | null; rows: ExportRow[] }
  clipKit: {
    running: boolean
    batchId: string | null
    clipId: string | null
    clipName: string
    phase: string
    cancelRequested: boolean
  }
  highlights: {
    running: boolean
    percent: number
    candidates: AudioCandidate[] | null
    /** The pasted chat log. It is the user's text, so no reset clears it. */
    chatText: string
  }
  chatSpikes: { chatText: string; bucketSec: number; padSec: number; peaks: ChatPeak[] | null }
  captions: {
    running: boolean
    kind: 'transcribe' | 'burn' | null
    jobId: string | null
    cancelRequested: boolean
    /** The video the running or finished transcription belongs to. */
    forPath: string | null
    progress: CaptionsProgress | null
    segments: CaptionSegment[] | null
    /** How the last job ended when it did not finish. */
    stopped: 'Transcription canceled' | 'Transcription failed' | 'Burn-in canceled' | 'Burn-in failed' | null
  }
  model: { running: boolean; progress: ModelInstallProgress | null }
  reframe: { running: boolean; jobId: string | null; phase: string; percent: number }
  gif: { running: boolean; jobId: string | null }
  compile: { running: boolean; jobId: string | null }
  /** The picks live here too: a panel showing "Base: none" beside a running
   *  composite would not say what is being made. They are not tied to the
   *  open video, so a new one leaves them alone. */
  pip: {
    running: boolean
    jobId: string | null
    basePath: string | null
    overlayPath: string | null
    outDir: string | null
  }
  import: { running: boolean; jobId: string | null; fileName: string; percent: number | null }
}

function idleJobs(): VideoJobs {
  return {
    export: { running: false, batchId: null, outDir: null, rows: [] },
    clipKit: {
      running: false,
      batchId: null,
      clipId: null,
      clipName: '',
      phase: '',
      cancelRequested: false
    },
    highlights: { running: false, percent: 0, candidates: null, chatText: '' },
    chatSpikes: { chatText: '', bucketSec: 10, padSec: 15, peaks: null },
    captions: {
      running: false,
      kind: null,
      jobId: null,
      cancelRequested: false,
      forPath: null,
      progress: null,
      segments: null,
      stopped: null
    },
    model: { running: false, progress: null },
    reframe: { running: false, jobId: null, phase: '', percent: 0 },
    gif: { running: false, jobId: null },
    compile: { running: false, jobId: null },
    pip: { running: false, jobId: null, basePath: null, overlayPath: null, outDir: null },
    import: { running: false, jobId: null, fileName: '', percent: null }
  }
}

interface VideoJobsState extends VideoJobs {
  patch: <K extends keyof VideoJobs>(key: K, patch: Partial<VideoJobs[K]>) => void
  /** A different video: finished results go, running jobs and typed text stay. */
  resetForNewSource: () => void
  /** Attach a finished transcription, unless the user has since loaded another
   *  video (T-112). False means it was dropped. */
  applyTranscript: (
    startedForPath: string,
    result: { srtPath: string; segments: CaptionSegment[] }
  ) => boolean
}

export const useVideoJobs = create<VideoJobsState>((set, get) => ({
  ...idleJobs(),
  patch: (key, patch) =>
    set((state) => ({ [key]: { ...state[key], ...patch } }) as Partial<VideoJobsState>),
  resetForNewSource: () => {
    const state = get()
    const idle = idleJobs()
    set({
      export: state.export.running ? state.export : idle.export,
      highlights: state.highlights.running
        ? { ...state.highlights, candidates: null }
        : { ...idle.highlights, chatText: state.highlights.chatText },
      chatSpikes: { ...state.chatSpikes, peaks: null },
      captions: state.captions.running ? { ...state.captions, segments: null } : idle.captions
    })
  },
  applyTranscript: (startedForPath, result) => {
    if (useVideoStore.getState().source?.filePath !== startedForPath) return false
    useVideoStore.getState().setSrtPath(result.srtPath)
    get().patch('captions', { segments: result.segments, forPath: startedForPath })
    return true
  }
}))

let jobListenersOn = false

/**
 * Hear main's progress events for as long as the app runs. Registered once,
 * from whichever panel mounts first, and never removed: a listener that lived
 * with the panel stopped hearing the job the moment the user looked away.
 */
export function ensureVideoJobListeners(): void {
  if (jobListenersOn) return
  jobListenersOn = true
  const jobs = (): VideoJobsState => useVideoJobs.getState()
  const patchRow = (jobId: string, patch: Partial<ExportRow>): void => {
    const rows = jobs().export.rows
    // Clip Kit's jobs report on the same channel; they have no row here.
    if (!rows.some((r) => r.jobId === jobId)) return
    jobs().patch('export', { rows: rows.map((r) => (r.jobId === jobId ? { ...r, ...patch } : r)) })
  }
  window.api.video.onProgress((p) => patchRow(p.jobId, { percent: p.percent }))
  window.api.video.onJobComplete(({ jobId, outputPath }) =>
    patchRow(jobId, { outputPath, percent: 100 })
  )
  window.api.video.onHighlightProgress((p) => jobs().patch('highlights', { percent: p.percent }))
  window.api.video.onReframeProgress((p) => {
    if (p.jobId === jobs().reframe.jobId) {
      jobs().patch('reframe', { percent: p.percent, phase: p.phase })
    }
  })
  window.api.video.onConvertProgress((p) => {
    if (p.jobId === jobs().import.jobId) jobs().patch('import', { percent: p.percent ?? null })
  })
  window.api.captions.onProgress((p) => {
    const captions = jobs().captions
    // While a job runs, only its own events move the bar.
    if (captions.running && captions.jobId && p.jobId !== captions.jobId) return
    jobs().patch('captions', { progress: p })
  })
  window.api.captions.onModelProgress((p) => jobs().patch('model', { progress: p }))
}
