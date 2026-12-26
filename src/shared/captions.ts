import { assert } from './assert'
import { countOf } from './plural'

export interface CaptionsInstallStatus {
  exeInstalled: boolean
  exePath: string
  modelInstalled: boolean
  modelPath: string
  modelsDir: string
  ready: boolean
}

export interface CaptionSegment {
  startSec: number
  endSec: number
  text: string
}

export interface TranscribeRequest {
  jobId: string
  sourcePath: string
  language?: string
}

export interface TranscribeResult {
  jobId: string
  srtPath: string
  segments: CaptionSegment[]
  durationMs: number
}

export type CaptionPosition = 'top' | 'middle' | 'bottom'

export interface CaptionStyle {
  /**
   * Text height in PIXELS on the exported frame, 24-160 (T-118). libass does
   * not take pixels — `buildForceStyle` converts for the output's height.
   */
  fontSize: number
  /** Vertical placement: top/middle/bottom of the frame. */
  position: CaptionPosition
  /** Hex `#RRGGBB` for the text fill. Translated to ASS &Hbbggrr&. */
  primaryColor: string
  /** Hex `#RRGGBB` for the outline. Translated to ASS &Hbbggrr&. */
  outlineColor: string
}

export const CAPTION_PX_MIN = 24
export const CAPTION_PX_MAX = 160

export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
  fontSize: 64,
  position: 'bottom',
  primaryColor: '#ffffff',
  outlineColor: '#000000'
}

/**
 * Phase 4A.2: named one-click caption styling presets. Each is a complete
 * CaptionStyle the renderer can apply with a single click — most users
 * will never touch the underlying sliders. Order is "most expected first":
 * TikTok-style is the default people reach for; accessibility is the most
 * conservative; subtle is for podcast-style content where captions should
 * never dominate; reels-minimal is the muted take.
 */
export interface CaptionStylePreset {
  id: 'tiktok-bold' | 'reels-minimal' | 'subtle-subtitle' | 'big-outline-accessibility'
  label: string
  hint: string
  style: CaptionStyle
}

export const CAPTION_STYLE_PRESETS: readonly CaptionStylePreset[] = [
  {
    id: 'tiktok-bold',
    label: 'TikTok bold',
    // INIT-B (round 15): the dominant TikTok caption convention sits at the
    // bottom — mid-frame collides with the creator's face. Update the hint
    // and default position to match.
    hint: 'Big white text, thick black outline, lower third — current TikTok convention.',
    style: {
      fontSize: 88,
      position: 'bottom',
      primaryColor: '#ffffff',
      outlineColor: '#000000'
    }
  },
  {
    id: 'reels-minimal',
    label: 'Reels minimal',
    hint: 'Smaller, lower-third, muted — fits Reels/IG aesthetics that punish loud captions.',
    style: {
      fontSize: 56,
      position: 'bottom',
      primaryColor: '#f5f5f5',
      outlineColor: '#222222'
    }
  },
  {
    id: 'subtle-subtitle',
    label: 'Subtle subtitle',
    hint: 'Classic small bottom subtitle. Use for podcasts/long-form where captions should never dominate.',
    style: {
      fontSize: 44,
      position: 'bottom',
      primaryColor: '#ffffff',
      outlineColor: '#000000'
    }
  },
  {
    id: 'big-outline-accessibility',
    label: 'Big-outline accessibility',
    hint: 'High-contrast yellow with thick black outline — maximum readability for low-vision viewers.',
    style: {
      fontSize: 104,
      position: 'bottom',
      primaryColor: '#ffff00',
      outlineColor: '#000000'
    }
  }
] as const

export interface BurnInRequest {
  jobId: string
  videoPath: string
  srtPath: string
  outputPath: string
  /** Legacy field — when style.fontSize is provided, that wins. */
  fontSizePct: number
  /** Phase 3.1: optional libass style overrides. */
  style?: CaptionStyle
  /** Phase 3.1: when set, burn captions only over the trimmed range. */
  startSec?: number
  endSec?: number
}

export interface CaptionsProgress {
  jobId: string
  phase: 'extracting' | 'transcribing' | 'building-srt' | 'burning-in' | 'done'
  /**
   * 0-100, only when main KNOWS how far along the phase is. Absent means the
   * phase has no measurable progress (extracting audio, running the speech
   * engine, writing the SRT) and the UI shows an indeterminate bar — T-89: the
   * transcribe phase used to send `15 + Math.random() * 10`, a number that
   * jittered between 15 and 25 and meant nothing.
   */
  percent?: number
  message?: string
}

/** What each phase is called to the user — never the id ("BUILDING-SRT"). */
const PHASE_LABELS: Record<CaptionsProgress['phase'], string> = {
  extracting: 'Extracting audio…',
  transcribing: 'Transcribing…',
  'building-srt': 'Building captions…',
  'burning-in': 'Burning in…',
  done: 'Done'
}

export function captionPhaseLabel(phase: CaptionsProgress['phase']): string {
  return PHASE_LABELS[phase]
}

/**
 * libass's default script height (PlayResY). An SRT carries no script size, so
 * libass scales every `force_style` FontSize against a 288-line frame: the
 * number is a fraction of the picture, not a pixel count (T-11's lesson, where
 * a nominal 24 measured ~90 px on 1080p).
 */
export const ASS_PLAY_RES_Y = 288

/** The readout beside the Size slider. */
export function captionSizeReadout(fontSize: number): string {
  return `${fontSize} px tall on the exported video`
}

/**
 * Hex `#RRGGBB` → ASS `&H00BBGGRR&`. libass uses 0 = opaque, so the alpha
 * slot is always "00".
 */
export function hexToAssColor(hex: string): string {
  assert(/^#?[0-9a-fA-F]{6}$/.test(hex), `caption color must be #RRGGBB hex, got ${hex}`)
  const clean = hex.startsWith('#') ? hex.slice(1) : hex
  const r = clean.slice(0, 2)
  const g = clean.slice(2, 4)
  const b = clean.slice(4, 6)
  return `&H00${b}${g}${r}&`.toLowerCase().replace('&h', '&H')
}

export function alignmentForPosition(position: CaptionPosition): number {
  // libass INTERNAL alignment, not the numpad values an .ass style block
  // takes: force_style writes this number straight through, skipping the
  // numpad conversion the v4+ style parser applies. The representation is
  // HALIGN_LEFT/CENTRE/RIGHT = 1/2/3 OR-ed with VALIGN_SUB/TOP/CENTER =
  // 0/4/8, so centred is 2 | 0 = 2 (bottom), 2 | 4 = 6 (top), 2 | 8 = 10
  // (middle). Round 21 shipped the numpad values (8/5/2) here, which made
  // top render left+middle and middle render left+top. T-11.
  switch (position) {
    case 'top':
      return 6
    case 'middle':
      return 10
    case 'bottom':
      return 2
  }
}

/** Is this a caption style we may put into a filter graph? (IPC boundary.) */
export function isValidCaptionStyle(v: unknown): v is CaptionStyle {
  if (typeof v !== 'object' || v === null) return false
  const s = v as Record<string, unknown>
  const hex = /^#?[0-9a-fA-F]{6}$/
  return (
    typeof s.fontSize === 'number' &&
    Number.isFinite(s.fontSize) &&
    (s.position === 'top' || s.position === 'middle' || s.position === 'bottom') &&
    typeof s.primaryColor === 'string' &&
    hex.test(s.primaryColor) &&
    typeof s.outlineColor === 'string' &&
    hex.test(s.outlineColor)
  )
}

/**
 * The libass `force_style` for a frame of `output` size (T-118). An SRT has no
 * script size, so libass reads every length against a 288-line frame and
 * stretches it to the picture: each pixel figure is converted with
 * `px * 288 / output.height`. The edge margin is 10% of the height on a
 * portrait frame (phone apps draw their buttons down there) and 5% otherwise;
 * the outline follows the text size.
 */
export function buildForceStyle(
  style: CaptionStyle,
  output: { width: number; height: number }
): string {
  assert(output.width > 0 && output.height > 0, 'output size must be positive')
  const px = Math.max(CAPTION_PX_MIN, Math.min(CAPTION_PX_MAX, style.fontSize))
  const toScript = (pixels: number): number => (pixels * ASS_PLAY_RES_Y) / output.height
  const marginPx =
    style.position === 'middle'
      ? 0
      : output.height * (output.height > output.width ? 0.1 : 0.05)
  return [
    `FontName=Arial`,
    `FontSize=${Math.round(toScript(px))}`,
    `PrimaryColour=${hexToAssColor(style.primaryColor)}`,
    `OutlineColour=${hexToAssColor(style.outlineColor)}`,
    `Outline=${Number(toScript(px * 0.07).toFixed(2))}`,
    `Shadow=0`,
    `Alignment=${alignmentForPosition(style.position)}`,
    `MarginV=${Math.round(toScript(marginPx))}`
  ].join(',')
}

/** A batch failed because the transcript file is gone (export time). */
export const CAPTIONS_MISSING_MESSAGE =
  'The captions file has been moved or deleted. Transcribe again, then export again.'

/** Captions were asked for, but nobody speaks in `count` of the files' ranges. */
export function captionsSkippedMessage(count: number): string {
  return `No captions fall inside the clip's time range, so ${countOf(count, 'file')} ${
    count === 1 ? 'was' : 'were'
  } saved without captions.`
}

/**
 * The one sentence a finished Clip Kit says about its captions, or null when
 * the bundled captions file needs no comment (T-123). Every file in a kit
 * covers the same range, so any skipped video means nothing was said.
 */
export function kitCaptionsOutcomeMessage(outcome: {
  burn: boolean
  skippedVideos: number
  noCueInRange: boolean
}): string | null {
  if (outcome.burn) {
    return outcome.skippedVideos > 0
      ? 'No captions fall inside this clip, so the videos were saved without them.'
      : 'Captions are burned into the videos, so no separate captions file was added.'
  }
  return outcome.noCueInRange
    ? 'No captions fall inside this clip, so no captions file was added to your Clip Kit.'
    : null
}

/** The toast after a transcription: lines of caption, counted properly. */
export function captionsReadyMessage(segmentCount: number): string {
  return `Captions ready (${countOf(segmentCount, 'line')})`
}

/**
 * The toast after a burn-in. A ranged burn over a stretch nobody speaks in
 * still writes the clip — without a subtitle stage (T-81) — and "Captions
 * burned in" over a file with none is a false success.
 */
export function burnInDoneMessage(captioned: boolean): string {
  return captioned
    ? 'Captions burned in'
    : 'No captions in this range — exported without captions.'
}

/** Phase 4E: Whisper model auto-install progress events. */
export interface ModelInstallProgress {
  phase: 'starting' | 'downloading' | 'verifying' | 'done' | 'failed'
  bytesDownloaded?: number
  totalBytes?: number
  percent?: number
  message?: string
}

/** The model file imagii ships against. Pinned to base.en for English-only,
 *  reasonable accuracy, ~141 MB on disk. Changing this requires updating
 *  WHISPER_MODEL_URL together. */
export const WHISPER_MODEL_FILENAME = 'ggml-base.en.bin'

/** Canonical download URL. Hugging Face mirror is used because GitHub LFS
 *  for the same file is rate-limited per IP and unreliable. */
export const WHISPER_MODEL_URL =
  'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin'

/** Sanity-check bounds. Real file is ~141 MB; reject anything outside this
 *  range as either incomplete or wrong-file-served. */
export const WHISPER_MODEL_MIN_BYTES = 100 * 1024 * 1024
export const WHISPER_MODEL_MAX_BYTES = 200 * 1024 * 1024

/**
 * INIT-C (round 15): pinned SHA-256 of the canonical ggml-base.en.bin from
 * the Hugging Face mirror at WHISPER_MODEL_URL. Sourced from the model's
 * file metadata at
 *   https://huggingface.co/ggerganov/whisper.cpp/blob/main/ggml-base.en.bin
 * (use the LFS pointer's `oid sha256:` line, also exposed via the
 * Hugging Face API). Verifying this AT install time defends against:
 *   1. An attacker who controls the mirror serving a backdoored model.
 *   2. A subtle network corruption that gets past the size sanity-check.
 * Mismatch deletes the .partial download and reports failure to the UI.
 *
 * If the upstream rotates this artifact (intentional model revision), the
 * size-bounds check still gates the worst class of failure, and updating
 * this constant is the explicit, auditable handoff for the new file.
 */
export const WHISPER_MODEL_SHA256 =
  'a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002'

/**
 * Round 18: escape a filesystem path for use as the UNQUOTED value of
 * `subtitles=` in an ffmpeg filter graph. The path passes through TWO
 * parsers — the filtergraph parser (splits on , ; and honors '…'/\x) and
 * then the filter-option parser (splits on : and honors \x) — so every
 * special character needs two rounds of backslash-escaping. The prior
 * single-quote-wrapping approach broke on any filename containing an
 * apostrophe ("Sam's Highlight.mp4"-derived SRTs failed to burn in);
 * verified against real ffmpeg for apostrophes, spaces, commas,
 * semicolons, brackets, and Windows drive colons.
 */
export function escapeSubtitlesPath(p: string): string {
  const normalized = p.replace(/\\/g, '/')
  const optionLevel = normalized.replace(/([\\':,;[\]])/g, '\\$1')
  return optionLevel.replace(/([\\':,;[\] ])/g, '\\$1')
}

/**
 * Parse SRT-style timestamps. Supports the standard 3-digit fractional form
 * ("00:00:01,500") AND any variable-length fractional ("00:00:01,5",
 * "00:00:01,50", "00:00:01,1234") — Whisper and other tools occasionally
 * emit non-3-digit fractions and the original Number(m[4]) / 1000 was
 * silently wrong by orders of magnitude. parseFloat('0.' + frac) restores
 * the value regardless of digit count.
 */
export function tsToSeconds(ts: string): number {
  const m = ts.match(/(\d+):(\d+):(\d+)[.,](\d+)/)
  if (!m) return 0
  const h = m[1]
  const min = m[2]
  const s = m[3]
  const frac = m[4]
  if (!h || !min || !s || !frac) return 0
  return Number(h) * 3600 + Number(min) * 60 + Number(s) + parseFloat('0.' + frac)
}

function msToSrtTimestamp(ms: number): string {
  const pad = (n: number, width: number): string => String(n).padStart(width, '0')
  return (
    `${pad(Math.floor(ms / 3_600_000), 2)}:${pad(Math.floor(ms / 60_000) % 60, 2)}:` +
    `${pad(Math.floor(ms / 1000) % 60, 2)},${pad(ms % 1000, 3)}`
  )
}

/** Folder under userData that holds Whisper's SRTs (and the burn-in's temp copies). */
export const CAPTIONS_DIR_NAME = 'captions'

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const SHIFTED_SRT_NAME = new RegExp(`\\.srt\\.clip-${UUID}\\.srt$`, 'i')

/**
 * Where a ranged burn-in writes its shifted copy of `srtPath` (T-81): beside
 * the real SRT, named for it, with a UUID. Naming and sweeping live together
 * so they cannot drift: `isShiftedSrtName` is what the launch-time temp sweep
 * matches, and it is strict on purpose — the folder also holds the user's real
 * transcripts, which must never be mistaken for a temp file.
 */
export function shiftedSrtPath(srtPath: string, id: string): string {
  assert(new RegExp(`^${UUID}$`, 'i').test(id), 'shifted SRT id must be a UUID')
  return `${srtPath}.clip-${id}.srt`
}

/** True iff `fileName` is a leftover shifted copy made by `shiftedSrtPath`. */
export function isShiftedSrtName(fileName: string): boolean {
  return SHIFTED_SRT_NAME.test(fileName)
}

const SRT_TIME_LINE = /^\s*(\d+:\d+:\d+[.,]\d+)\s*-->\s*(\d+:\d+:\d+[.,]\d+)/

/**
 * T-81: re-express a SOURCE-clock SRT on the clock of a clip cut from
 * [startSec, endSec] of that source. Every cue moves by -startSec; a cue
 * wholly outside the range is dropped; a cue straddling an edge is clamped
 * to it (an SRT cannot say "starts at -0.5 s", and the visible half of a
 * sentence in progress is exactly what a viewer of the clip should see).
 * Cues are renumbered from 1 and timestamps re-serialised as hh:mm:ss,mmm
 * whatever shape they arrived in. Returns '' when nothing is left — ffmpeg's
 * `subtitles` filter cannot open a cue-less file, so the caller has to
 * decide what an empty window means.
 *
 * Arithmetic is in whole milliseconds, the SRT's own resolution, so a shift
 * never accumulates float error.
 *
 * `speed` is the export's playback speed: `setpts` runs ahead of the subtitle
 * stage there, so cue times are divided by it.
 *
 * simplification: only the timestamps and the text survive. Cue settings
 * after the end time (X1:/Y1: coordinates) are not carried — libass's SRT
 * reader ignores them anyway. Upgrade path if that ever changes: capture the
 * tail of the time line in SRT_TIME_LINE and re-append it.
 */
export function shiftSrtToRange(
  srt: string,
  startSec: number,
  endSec: number,
  speed = 1
): string {
  assert(Number.isFinite(speed) && speed > 0, 'speed must be finite > 0')
  assert(Number.isFinite(startSec) && startSec >= 0, 'startSec must be finite >= 0')
  assert(Number.isFinite(endSec) && endSec > startSec, 'endSec must be finite > startSec')
  const startMs = Math.round(startSec * 1000)
  const endMs = Math.round(endSec * 1000)
  const cues: string[] = []
  for (const block of srt.replace(/^﻿/, '').split(/\r?\n[ \t]*\r?\n/)) {
    const lines = block.split(/\r?\n/)
    const at = lines.findIndex((l) => l.includes('-->'))
    const times = at === -1 ? null : SRT_TIME_LINE.exec(lines[at] ?? '')
    if (!times?.[1] || !times[2]) continue
    const text = lines.slice(at + 1).filter((l) => l.trim() !== '')
    if (text.length === 0) continue
    const from = Math.max(Math.round(tsToSeconds(times[1]) * 1000), startMs) - startMs
    const to = Math.min(Math.round(tsToSeconds(times[2]) * 1000), endMs) - startMs
    if (to <= from) continue
    const at0 = msToSrtTimestamp(Math.round(from / speed))
    const at1 = msToSrtTimestamp(Math.round(to / speed))
    cues.push(`${cues.length + 1}\n${at0} --> ${at1}\n${text.join('\n')}\n`)
  }
  return cues.join('\n')
}

/**
 * T-118: short cues. A Whisper segment can be a whole sentence, which fills a
 * phone screen. Any cue over `maxWords` words is split into consecutive cues
 * whose spans tile the original; a cue over `maxLines` lines is rejoined.
 * The file keeps its own line endings; cues are renumbered.
 *
 * simplification: linear split by word count; whisper word timestamps would be exact.
 */
export function rechunkSrt(srt: string, opts = { maxWords: 6, maxLines: 2 }): string {
  assert(opts.maxWords >= 1 && opts.maxLines >= 1, 'rechunk limits must be >= 1')
  const eol = srt.includes('\r\n') ? '\r\n' : '\n'
  const cues: string[] = []
  const push = (fromMs: number, toMs: number, lines: string[]): void => {
    const times = `${msToSrtTimestamp(fromMs)} --> ${msToSrtTimestamp(toMs)}`
    cues.push([cues.length + 1, times, ...lines].join(eol) + eol)
  }
  for (const block of srt.replace(/^\uFEFF/, '').split(/\r?\n[ \t]*\r?\n/)) {
    const lines = block.split(/\r?\n/)
    const at = lines.findIndex((l) => l.includes('-->'))
    const times = at === -1 ? null : SRT_TIME_LINE.exec(lines[at] ?? '')
    if (!times?.[1] || !times[2]) continue
    const text = lines.slice(at + 1).filter((l) => l.trim() !== '')
    const words = text.join(' ').split(/\s+/).filter(Boolean)
    if (words.length === 0) continue
    const from = Math.round(tsToSeconds(times[1]) * 1000)
    const to = Math.round(tsToSeconds(times[2]) * 1000)
    const parts = Math.ceil(words.length / opts.maxWords)
    if (parts === 1) {
      push(from, to, text.length <= opts.maxLines ? text : [words.join(' ')])
      continue
    }
    const edge = (i: number): number => Math.round((i * words.length) / parts)
    const timeAt = (word: number): number =>
      from + Math.round(((to - from) * word) / words.length)
    for (let i = 0; i < parts; i++) {
      push(timeAt(edge(i)), timeAt(edge(i + 1)), [words.slice(edge(i), edge(i + 1)).join(' ')])
    }
  }
  return cues.join(eol)
}
