export interface AudioProbe {
  duration: number
  sampleRate: number
  channels: number
  codec: string
  bitrate: number
  format: string
  sizeBytes: number
}

export type DenoiseStrength = 'off' | 'light' | 'medium' | 'aggressive' | 'parametric'

/** Phase 3.3: parametric denoise. Maps to ffmpeg's afftdn filter. */
export interface DenoiseParams {
  /** Noise floor in dB. afftdn `nf` parameter. Real afftdn range: -80..-20. */
  noiseFloorDb: number
  /** Reduction in dB. afftdn `nr` parameter. Real afftdn floor is 0.01; UI uses 1..50. */
  reductionDb: number
  /**
   * Round 18: no longer emitted — afftdn has no `ns` option (every export
   * that included it failed to parse). Kept optional so presets saved by
   * older builds still round-trip.
   */
  sensitivity?: number
}

export const DEFAULT_DENOISE_PARAMS: DenoiseParams = {
  noiseFloorDb: -25,
  reductionDb: 12,
  sensitivity: 0
}

export type CompressorPreset = 'off' | 'voice' | 'music' | 'mixed'

export interface CutRegion {
  startSec: number
  endSec: number
}

export type SecondaryTrackRole = 'music' | 'mic2' | 'gameaudio'

/** Phase 3.2: parameters for the FFmpeg sidechaincompress filter. */
export interface DuckingParams {
  /** Primary's level above which the secondary starts compressing. -60..0 dBFS. */
  thresholdDb: number
  /** Compression ratio. 1..20. */
  ratio: number
  /** Attack in ms. 1..200. */
  attackMs: number
  /** Release in ms. 50..2000. */
  releaseMs: number
}

export const DEFAULT_DUCK_PARAMS: DuckingParams = {
  // Equivalent in linear: ~0.05 (the previous hardcoded threshold).
  thresholdDb: -26,
  ratio: 8,
  attackMs: 20,
  releaseMs: 400
}

export interface SecondaryTrack {
  filePath: string
  fileName: string
  role: SecondaryTrackRole
  gainDb: number
  duckUnderPrimary: boolean
  matchLoudness?: boolean
  /** Phase 3.2: optional ducking params; falls back to DEFAULT_DUCK_PARAMS. */
  duckParams?: DuckingParams
}

/**
 * T-90: the mains frequency the hum notch is tuned to. 60 Hz is the US/Canada
 * grid, 50 Hz most of the rest of the world — a notch at the wrong one removes
 * nothing. It is a TWO-value type on purpose: `chain.ts` interpolates it into
 * a filter string, so only these literals may ever reach ffmpeg.
 */
export type MainsHz = 50 | 60

export interface ChainSpec {
  denoise: DenoiseStrength
  /** Phase 3.3: parameters used when denoise === 'parametric'. */
  denoiseParams?: DenoiseParams
  /**
   * Hum removal on/off. The name is from when 60 Hz was the only choice and
   * is kept because it is stored in saved projects and presets; the
   * frequency is `humHz`.
   */
  hum60: boolean
  /** T-90: which mains the notch targets. Absent (every project and preset
   *  saved before 50 Hz existed) means 60, which is what they always did. */
  humHz?: MainsHz
  rumbleHighpass: boolean
  deEss: boolean
  compressor: CompressorPreset
  loudnorm: boolean
  loudnormTargetLufs: number
  gainDb: number
  cutRegions: CutRegion[]
  secondaryTrack?: SecondaryTrack | null
}

export const DEFAULT_CHAIN_SPEC: ChainSpec = {
  denoise: 'off',
  hum60: false,
  rumbleHighpass: false,
  deEss: false,
  compressor: 'off',
  loudnorm: false,
  loudnormTargetLufs: -16,
  gainDb: 0,
  cutRegions: [],
  secondaryTrack: null
}

/** The loudness targets ffmpeg's levelling accepts, -70 to -5 (T-111). */
export function clampLufs(target: number): number {
  return Math.min(-5, Math.max(-70, target))
}

/**
 * What the loudness box means by what was typed in it. A target is always
 * below zero, so "18" is read as -18 (not clamped to "as loud as allowed");
 * an empty box or a non-number keeps `fallback`.
 */
export function clampLufsTarget(text: string, fallback: number): number {
  const cleaned = text.replace(/\u2212/g, '-').replace(/lufs/i, '').trim()
  const n = Number(cleaned)
  if (cleaned === '' || !Number.isFinite(n)) return fallback
  return clampLufs(-Math.abs(n))
}

export type AudioOutputFormat = 'mp3' | 'wav' | 'flac' | 'aac'

/**
 * What the save dialog and the suggested file name are asked for: an export
 * format, or `mp4` for "Re-attach to video" (the cleaned sound back on the
 * picture). The renderer has always asked for the second with the first
 * list's validator in the way — see `audio:pickOutputFile`.
 */
export const AUDIO_SAVE_FORMATS = ['mp3', 'wav', 'flac', 'aac', 'mp4'] as const
export type AudioSaveFormat = (typeof AUDIO_SAVE_FORMATS)[number]

/**
 * The file extension a format is saved under (T-90). The AAC option writes
 * `.m4a`: ffmpeg picks the container from the extension, and a bare `.aac` is
 * a raw ADTS stream that most players, editors and upload forms do not treat
 * as a normal audio file. The codec is the same either way — only the
 * container around it changes.
 */
export function audioFileExtension(format: AudioSaveFormat): string {
  return format === 'aac' ? 'm4a' : format
}

/** The Export panel's format names. AAC says what the file will be called. */
export const AUDIO_FORMAT_LABELS: Record<AudioOutputFormat, string> = {
  mp3: 'MP3',
  wav: 'WAV',
  flac: 'FLAC',
  aac: 'AAC (.m4a)'
}

/** Plain words for the phase an audio export is in (never the raw pass id). */
export const AUDIO_PASS_LABELS: Record<AudioJobProgress['pass'], string> = {
  measure: 'Measuring loudness…',
  render: 'Rendering…',
  mux: 'Attaching to video…'
}

export interface AudioExportSpec {
  jobId: string
  sourcePath: string
  outputPath: string
  chain: ChainSpec
  format: AudioOutputFormat
  bitrate?: string
}

/**
 * "Re-attach to video": render `chain` over `sourcePath` (the video's own
 * extracted track) and put the result back on `videoPath`'s picture as
 * `outputPath` (.mp4). The intermediate audio file never crosses the IPC
 * boundary — main names it, and main deletes it.
 */
export interface AudioMuxSpec {
  jobId: string
  /** The recording whose picture is kept — and cut where the audio is. */
  videoPath: string
  /** The audio the chain is rendered from (the video's extracted track). */
  sourcePath: string
  outputPath: string
  chain: ChainSpec
}

// ─── T-145: hear the cleaned sound before exporting ──────────────────────

/** How much kept sound "Hear it cleaned" plays. */
export const PREVIEW_SECONDS = 15
/** Kept sound rendered before and after the span, then trimmed off, so the
 *  filters that adapt over time are where the export would have them. */
export const PREVIEW_PREROLL_SECONDS = 60
export const PREVIEW_POSTROLL_SECONDS = 5

export interface PreviewWindow {
  /** Source time of the first sound heard. */
  startSec: number
  /** Kept seconds heard. */
  lengthSec: number
  /** Source time ffmpeg starts reading at (start minus the pre-roll). */
  seekSec: number
  /** Source seconds read from there. */
  readSec: number
  /** Kept seconds of pre-roll to trim from the front of the render. */
  skipSec: number
  /** The cuts, timed from `seekSec` and clipped to what is read. */
  cutRegions: CutRegion[]
}

/**
 * Which part of a `totalSec` file to play from `playheadSec`: 15 seconds of
 * what the export KEEPS, from past a removed part if the playhead is inside
 * one, and earlier when there is not that much left after the playhead. Null
 * when the cuts leave nothing.
 */
export function previewWindow(
  playheadSec: number,
  totalSec: number,
  cuts: CutRegion[]
): PreviewWindow | null {
  const kept: Array<[number, number]> = []
  let at = 0
  for (const cut of [...cuts].sort((a, b) => a.startSec - b.startSec)) {
    if (cut.endSec <= cut.startSec) continue
    const from = Math.min(totalSec, cut.startSec)
    if (from > at) kept.push([at, from])
    at = Math.max(at, Math.min(totalSec, cut.endSec))
  }
  if (totalSec > at) kept.push([at, totalSec])
  const keptTotal = kept.reduce((sum, [a, b]) => sum + (b - a), 0)
  if (keptTotal < 0.05) return null

  // Source time <-> "seconds of kept sound so far". A boundary belongs to the
  // part after the cut for a start, and to the part before it for an end.
  const toKept = (t: number): number =>
    kept.reduce((sum, [a, b]) => sum + Math.min(b - a, Math.max(0, t - a)), 0)
  const toSource = (keptSec: number, isEnd: boolean): number => {
    let left = keptSec
    for (const [a, b] of kept) {
      if (isEnd ? left <= b - a : left < b - a) return a + left
      left -= b - a
    }
    return kept[kept.length - 1]![1]
  }

  const lengthSec = Math.min(PREVIEW_SECONDS, keptTotal)
  const playhead = Number.isFinite(playheadSec) ? playheadSec : 0
  const pos = Math.max(0, Math.min(toKept(playhead), keptTotal - lengthSec))
  const skipSec = Math.min(PREVIEW_PREROLL_SECONDS, pos)
  const seekSec = toSource(pos - skipSec, false)
  const endSec = toSource(Math.min(keptTotal, pos + lengthSec + PREVIEW_POSTROLL_SECONDS), true)
  const readSec = endSec - seekSec
  return {
    startSec: toSource(pos, false),
    lengthSec,
    seekSec,
    readSec,
    skipSec,
    cutRegions: cuts
      .map((c) => ({
        startSec: Math.max(0, c.startSec - seekSec),
        endSec: Math.min(readSec, c.endSec - seekSec)
      }))
      .filter((c) => c.endSec > c.startSec)
  }
}

/** Main names the output file; the renderer never passes a path to write. */
export interface AudioPreviewSpec {
  jobId: string
  sourcePath: string
  chain: ChainSpec
  /** The playhead. */
  startSec: number
}

export interface AudioPreviewResult {
  jobId: string
  outputPath: string
  /** Source time of the first sound in the file. */
  startSec: number
  loudnessSkipped?: boolean
}

export interface AudioJobProgress {
  jobId: string
  pass: 'measure' | 'render' | 'mux'
  percent: number
  timemark?: string
}

export interface AudioJobResult {
  jobId: string
  outputPath: string
  durationMs: number
  /** Even volume was on but the audio is silent, so it was left unlevelled. */
  loudnessSkipped?: boolean
}

/** The format a probed codec id means to a person (never "pcm_s16le", T-100). */
export function audioCodecLabel(codec: string): string {
  if (codec.startsWith('pcm_')) return 'WAV'
  const known: Record<string, string> = {
    aac: 'AAC',
    mp3: 'MP3',
    opus: 'Opus',
    flac: 'FLAC'
  }
  return known[codec] ?? 'audio'
}
