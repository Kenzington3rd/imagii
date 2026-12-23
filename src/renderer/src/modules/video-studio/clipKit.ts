import type { Clip, ExportJobSpec, PlatformId, WatermarkSpec } from '@shared/clip'
import { cropFrameSize } from '@shared/safeZone'
import {
  ALL_PLATFORM_IDS,
  PLATFORM_INFO,
  outputDurationSec,
  spanAdjective,
  type PlatformInfo
} from './presets'

/**
 * The pure half of Clip Kit: what it queues, and what it warns about first.
 *
 * Kept out of ClipKitButton so the exact jobs the button hands to main can be
 * driven through the real export runner in the Layer 5 suite (T-85: the kit's
 * watermark is an ffmpeg-bound value, and a string-shape test of the filter
 * says nothing about the spec the kit actually builds).
 */

/** What the kit needs to know about the loaded video. */
export interface KitSource {
  filePath: string
  width: number
  height: number
}

/**
 * T-119 — is the picture this kit starts from taller than it is wide? Judged on
 * the frame the export uses (the clip's crop, else the whole source), so a 9:16
 * crop of a landscape stream counts.
 */
export function isVerticalClip(source: KitSource, clip: Pick<Clip, 'cropRect'>): boolean {
  if (!(source.width > 0 && source.height > 0)) return false
  const frame = cropFrameSize(source.width, source.height, clip.cropRect)
  return Math.round(frame.h) > Math.round(frame.w)
}

/**
 * The presets the kit really exports, in queue order. A vertical clip skips the
 * landscape YouTube 1080p file (it would keep about a third of the picture);
 * the Short is made from every clip.
 */
export function kitEffectivePresets(
  source: KitSource,
  clip: Pick<Clip, 'cropRect'>
): PlatformId[] {
  const vertical = isVerticalClip(source, clip)
  return ALL_PLATFORM_IDS.filter((p) => !(vertical && p === 'youtube'))
}

/** What the kit tells the user it left out, on a vertical clip. */
export const KIT_VERTICAL_NOTE =
  'Your clip is vertical, so the kit skipped YouTube 1080p and made a Short instead'

/**
 * One export job per platform slot for `clip`, written into `kitDir`.
 *
 * `watermark` is whatever the caller resolved (T-85: the one the user saved,
 * read where the Export panel reads it — see `buildWatermark`); it rides on
 * EVERY job, because a kit where one platform's file is marked and another's is
 * not is not a kit.
 */
export function buildKitQueue(args: {
  source: KitSource
  clip: Clip
  kitDir: string
  /** The sanitized clip name the files are named after. */
  safeName: string
  watermark: WatermarkSpec | null
  newJobId: () => string
  /** T-118 — set when "Burn captions into exports" is on. */
  captions?: ExportJobSpec['captions']
  /** T-131 — the Export panel's Even volume box. */
  evenVolume?: boolean
}): ExportJobSpec[] {
  const { source, clip, kitDir, safeName, watermark, newJobId, captions, evenVolume } = args
  const vertical = isVerticalClip(source, clip)
  return kitEffectivePresets(source, clip).map((preset) => {
    const suffix = preset === 'youtube-shorts' ? 'youtube_short' : preset
    const job: ExportJobSpec = {
      jobId: newJobId(),
      sourcePath: source.filePath,
      outDir: kitDir,
      clip: { ...clip, selectedPresets: [preset] },
      preset,
      watermark,
      outputFilename: `${safeName}_${suffix}.mp4`,
      ...(captions && { captions }),
      ...(evenVolume && { evenVolume })
    }
    // X and Facebook take vertical video, so theirs keeps the clip's shape.
    if (vertical && (preset === 'twitter' || preset === 'facebook')) job.keepShape = true
    return job
  })
}

/**
 * T-85 — the kit's one question. Which of the kit's platforms does `clip` run
 * past the TYPICAL upload limit of?
 *
 * The same limits, the same word, AND the same length the export grid uses for
 * its red "Too long" (`evaluateSuccess`, T-83): the clip's length at its speed
 * (`outputDurationSec`, T-97) — a 6-minute range at 2x is a 3-minute file and
 * must not be told it is long for Reels. An account's real cap depends on the
 * account, so this is advice, never "will be rejected". Deduplicated.
 */
export function platformsOverLimit(
  clip: Pick<Clip, 'startSec' | 'endSec' | 'speedMultiplier'>,
  presets: readonly PlatformId[]
): PlatformInfo[] {
  const durationSec = outputDurationSec(clip)
  const seen = new Set<PlatformId>()
  const over: PlatformInfo[] = []
  for (const id of presets) {
    if (seen.has(id)) continue
    seen.add(id)
    const info = PLATFORM_INFO[id]
    if (durationSec > info.durationHardLimit) over.push(info)
  }
  return over
}

/** "Reels — the typical 3-minute limit": one row of the kit's long-clip question. */
export function describeKitLimit(info: PlatformInfo): string {
  return `${info.label} — the typical ${spanAdjective(info.durationHardLimit)} limit`
}

/** A clip's length as m:ss (h:mm:ss from an hour), for the question's first sentence. */
export function formatClipLength(sec: number): string {
  const total = Math.max(0, Math.round(sec))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}
