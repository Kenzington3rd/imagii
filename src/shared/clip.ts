import type { CaptionStyle } from './captions'
import type { CustomPreset } from './customPresets'

/** The six built-in platforms, as data. `ALL_PLATFORM_IDS` (renderer) and
 *  `ALL_PRESET_IDS` (main) are the ordered display copies of this list and
 *  are pinned equal to each other by `presetTablesInSync.test.ts`; this one
 *  exists so code with no table in reach — the custom-preset parser — can
 *  still tell a real platform id from a hand-edited one. */
export const PLATFORM_IDS = [
  'youtube',
  'youtube-shorts',
  'reels',
  'tiktok',
  'twitter',
  'facebook'
] as const

export type PlatformId = (typeof PLATFORM_IDS)[number]

export interface CropRect {
  x: number
  y: number
  w: number
  h: number
}

export interface TextOverlay {
  id: string
  text: string
  font: string
  sizePx: number
  colorHex: string
  x: number
  y: number
  startSec: number
  endSec: number
}

export interface ColorGrade {
  brightness: number
  contrast: number
  saturation: number
  temperature: number
}

export const DEFAULT_COLOR_GRADE: ColorGrade = {
  brightness: 0,
  contrast: 1,
  saturation: 1,
  temperature: 0
}

/** T-129: the two boxes of the "Facecam over gameplay" vertical layout, as
 *  fractions of the source picture. `stacked: false` keeps the boxes the user
 *  placed while one of the strip layouts is chosen. */
export interface ReframeLayout {
  stacked: boolean
  facecam: CropRect
  gameplay: CropRect
}

export interface Clip {
  id: string
  name: string
  startSec: number
  endSec: number
  cropRect: CropRect | null
  textOverlays: TextOverlay[]
  selectedPresets: PlatformId[]
  /** Ids of saved custom presets queued for this clip (T-50). They are
   *  export targets exactly like `selectedPresets`; the ids are resolved
   *  against the on-disk list, and one that no longer exists is pruned
   *  rather than queued. */
  customPresetIds?: string[]
  speedMultiplier?: number
  colorGrade?: ColorGrade
  autoZoom?: boolean
  hypeShake?: boolean
  /** Source seconds where the highlight scanner heard the loud moment (T-119).
   *  The clip starts before it, so the hook badge is measured from here. */
  peakSec?: number
  /** Absent means a Reframe strip (T-129). */
  reframeLayout?: ReframeLayout
}

/** The parts of a clip that change what its output looks and sounds like. */
export type ClipRecipe = Pick<
  Clip,
  | 'startSec'
  | 'endSec'
  | 'cropRect'
  | 'textOverlays'
  | 'speedMultiplier'
  | 'colorGrade'
  | 'autoZoom'
  | 'hypeShake'
>

/** One clip as Compile receives it (T-120). The optional parts default to
 *  "none", so a bare range is still a segment. */
export type CompileSegment = Pick<Clip, 'startSec' | 'endSec' | 'name'> & Partial<ClipRecipe>

/** The one reading of a clip's speed: missing, zero, negative or non-finite is 1x. */
export function clipSpeed(clip: Pick<Clip, 'speedMultiplier'>): number {
  const speed = clip.speedMultiplier
  return typeof speed === 'number' && Number.isFinite(speed) && speed > 0 ? speed : 1
}

export interface WatermarkSpec {
  text: string
  position: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
  opacity: number
  fontSizePct: number
}

export interface ExportJobSpec {
  jobId: string
  sourcePath: string
  outDir: string
  clip: Clip
  preset: PlatformId
  /** T-50 — a custom preset the user queued. When present the encode runs
   *  at ITS geometry, fps and bitrates; `preset` stays the platform it was
   *  built on, which is what the advisory tables key off. The whole preset
   *  travels with the job, so a job already handed to main keeps its
   *  dimensions even if the preset is deleted while the batch runs. */
  customPreset?: CustomPreset | null
  watermark?: WatermarkSpec | null
  outputFilename?: string
  /** T-119 — keep the clip's own vertical shape instead of the preset's, so a
   *  tall picture is never cut down to 16:9. */
  keepShape?: boolean
  /** T-131 — bring the audio to -14 LUFS. */
  evenVolume?: boolean
  /** T-118 — burn this transcript into the exported file, after crop and scale. */
  captions?: { srtPath: string; style: CaptionStyle }
}

export interface ExportProgress {
  jobId: string
  percent: number
  fps?: number
  timemark?: string
}

export interface ExportResult {
  jobId: string
  outputPath: string
  durationMs: number
  /** Captions were asked for, but none fall in the clip's range (T-118). */
  captionsSkipped?: boolean
}

/**
 * T-117 — the lowest "Clip N" no clip is using. Counting the list instead
 * handed out a name twice after a delete, and two clips with one name export
 * to one file name.
 */
export function nextClipName(existingNames: readonly string[]): string {
  const used = new Set(existingNames)
  let n = 1
  while (used.has(`Clip ${n}`)) n++
  return `Clip ${n}`
}
