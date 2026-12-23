import type { Clip, WatermarkSpec } from './clip'
import type { ChainSpec } from './audio'
import type { CleanupSettings } from './audioPreset'
import type { CanvasDocument } from './canvas'

/** The tabs the References studio can be sitting on. Declared here rather
 *  than in the store because a snapshot records it — `referencesStore.ts`
 *  re-exports this so there is exactly one list. */
export type ReferencesTab = 'reference' | 'moodboards' | 'assets'

/**
 * T-47 — where the user WAS, as opposed to what they had. Every field is
 * optional and independently validated: a snapshot with a malformed place
 * still restores the user's WORK, which is the load-bearing half. See
 * `sanitizePlace` in shared/projectValidation.ts for the per-field
 * degradation rules.
 */
export interface PlaceRecord {
  /** Active route, e.g. `/video`. One of the app's real routes or absent. */
  route?: string
  /** Selected clip in Video Studio. */
  videoClipId?: string
  /** Selected layer on the image canvas. */
  canvasLayerId?: string
  /** Selected References tab. */
  referencesTab?: ReferencesTab
  /** Player playhead, in seconds from the start of the source. */
  videoTimeSec?: number
}

/**
 * Schema versions:
 *   1 — initial
 *   2 — adds optional videoStudio.srtPath (path to a previously-transcribed
 *       SRT file). Migration is automatic on load: v1 projects get an
 *       implicit srtPath: undefined and are bumped to v2 in memory.
 *   3 — adds the optional `place` record (T-47: session continuity). Older
 *       snapshots have no place and restore exactly as they always did;
 *       migration is a version bump with no data change.
 */
export interface ImagiiProject {
  schemaVersion: 1 | 2 | 3
  savedAt: number
  appVersion: string
  /** Where the user was when this snapshot was taken (v3+). */
  place?: PlaceRecord
  videoStudio?: {
    sourcePath: string | null
    clips: Clip[]
    selectedClipId: string | null
    watermark?: WatermarkSpec | null
    /** Phase 4-tech-debt: persisted across sessions so Clip Kit can
     *  bundle SRT and the user doesn't lose the transcribed file. */
    srtPath?: string | null
  }
  audioStudio?: {
    sourcePath: string | null
    fromVideoPath?: string | null
    chain: ChainSpec
  }
  imageCanvas?: {
    doc: CanvasDocument
  }
}

export interface ChainPreset {
  id: string
  name: string
  /** T-90: cleanup settings only — never cut regions or a second track. */
  chain: CleanupSettings
  createdAt: number
}

export interface RecordingSource {
  id: string
  name: string
  thumbnailDataUrl: string
  type: 'screen' | 'window'
}

/**
 * Round 18 H1: options for `recording:finalize` in the streaming save
 * protocol (begin → appendChunk* → finalize). Bytes travel per-chunk via
 * `recording:appendChunk`.
 */
/** T-132: a global hotkey as main set it up; `ok` false means it is off. */
export interface RecordingHotkey {
  key: string
  ok: boolean
}

export interface RecordingHotkeys {
  stop: RecordingHotkey
  marker: RecordingHotkey
}

export interface RecordingFinalizeSpec {
  filename: string
  durationMs?: number
  convertToMp4: boolean
  /** T-130: 'auto' writes into the recordings folder; 'saveAs' asks. */
  mode: 'auto' | 'saveAs'
}

/** T-130: a saved recording, as the card shows it. */
export interface RecordingFile {
  path: string
  name: string
  mtimeMs: number
  /** Null when the file could not be read for its length. */
  durationMs: number | null
}

/** T-108: the save dialog was closed; the take is still held, unsaved. */
export interface RecordingSaveCancelled {
  canceled: true
}

export interface RecordingResult {
  outputPath: string
  sizeBytes: number
  format: 'webm' | 'mp4'
  durationMs: number
  /** T-132: marker times that could not be written beside the file. */
  lostMarkers?: number[]
}
