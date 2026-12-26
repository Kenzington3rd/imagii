import { PLATFORM_IDS, type CropRect, type PlatformId } from '../../shared/clip'
import { cropFrameSize, type ShortFormPlatform } from '../../shared/safeZone'
import type { CustomPreset } from '../../shared/customPresets'

export interface PlatformPreset {
  id: PlatformId
  label: string
  width: number
  height: number
  /** The rate used when the source reports none (and a custom preset's own). */
  fps: number
  /** T-119 — follow the source's frame rate up to this. Absent on a custom
   *  preset, whose `fps` is fixed. */
  maxFps?: number
  videoBitrate: string
  /** The bitrate above 30 fps: twice the frames need more bits. */
  videoBitrateHighFps?: string
  audioBitrate: string
  videoCodec: 'libx264'
  audioCodec: 'aac'
  pixFmt: 'yuv420p'
  durationSweetSpot: { min: number; max: number }
  durationHardLimit: number
  aspectRatio: number
  /** T-139 — the apps whose buttons the watermark stays clear of, when the
   *  file's destination is not `id`: Reframe's goes to all three, a GIF to
   *  none. Absent: judged from `id` and the shape. */
  coveredBy?: readonly ShortFormPlatform[]
}

export const PLATFORM_PRESETS: Record<PlatformId, PlatformPreset> = {
  youtube: {
    id: 'youtube',
    label: 'YouTube 1080p',
    width: 1920,
    height: 1080,
    fps: 30,
    maxFps: 60,
    videoBitrate: '8M',
    videoBitrateHighFps: '12M',
    audioBitrate: '192k',
    videoCodec: 'libx264',
    audioCodec: 'aac',
    pixFmt: 'yuv420p',
    durationSweetSpot: { min: 60, max: 600 },
    durationHardLimit: 12 * 60 * 60,
    aspectRatio: 16 / 9
  },
  'youtube-shorts': {
    id: 'youtube-shorts',
    label: 'YouTube Shorts',
    width: 1080,
    height: 1920,
    fps: 30,
    maxFps: 60,
    videoBitrate: '8M',
    videoBitrateHighFps: '12M',
    audioBitrate: '192k',
    videoCodec: 'libx264',
    audioCodec: 'aac',
    pixFmt: 'yuv420p',
    durationSweetSpot: { min: 15, max: 60 },
    durationHardLimit: 180,
    aspectRatio: 9 / 16
  },
  reels: {
    id: 'reels',
    label: 'Instagram Reels',
    width: 1080,
    height: 1920,
    fps: 30,
    maxFps: 60,
    videoBitrate: '8M',
    videoBitrateHighFps: '12M',
    audioBitrate: '128k',
    videoCodec: 'libx264',
    audioCodec: 'aac',
    pixFmt: 'yuv420p',
    // Round 18: synced with the renderer's PLATFORM_INFO — the round-15
    // duration updates (Reels 3 min, TikTok 60 min, X Premium 3 h) only
    // landed in the renderer copy of this table. A cross-table test now
    // pins the two against each other (presetTablesInSync.test.ts).
    durationSweetSpot: { min: 15, max: 90 },
    durationHardLimit: 180,
    aspectRatio: 9 / 16
  },
  tiktok: {
    id: 'tiktok',
    label: 'TikTok',
    width: 1080,
    height: 1920,
    fps: 30,
    maxFps: 60,
    videoBitrate: '8M',
    videoBitrateHighFps: '12M',
    audioBitrate: '128k',
    videoCodec: 'libx264',
    audioCodec: 'aac',
    pixFmt: 'yuv420p',
    durationSweetSpot: { min: 21, max: 34 },
    durationHardLimit: 60 * 60,
    aspectRatio: 9 / 16
  },
  twitter: {
    id: 'twitter',
    label: 'X / Twitter',
    width: 1280,
    height: 720,
    fps: 30,
    maxFps: 60,
    videoBitrate: '5M',
    videoBitrateHighFps: '7.5M',
    audioBitrate: '128k',
    videoCodec: 'libx264',
    audioCodec: 'aac',
    pixFmt: 'yuv420p',
    durationSweetSpot: { min: 5, max: 140 },
    durationHardLimit: 4 * 60 * 60,
    aspectRatio: 16 / 9
  },
  facebook: {
    id: 'facebook',
    label: 'Facebook',
    width: 1280,
    height: 720,
    fps: 30,
    maxFps: 60,
    videoBitrate: '5M',
    videoBitrateHighFps: '7.5M',
    audioBitrate: '128k',
    videoCodec: 'libx264',
    audioCodec: 'aac',
    pixFmt: 'yuv420p',
    durationSweetSpot: { min: 15, max: 240 },
    durationHardLimit: 240 * 60,
    aspectRatio: 16 / 9
  }
}

export const ALL_PRESET_IDS: PlatformId[] = [...PLATFORM_IDS]

/**
 * T-50 — the one place a job's encoder settings are decided.
 *
 * Without a custom preset this is the platform row, unchanged. With one, the
 * custom preset's own geometry, frame rate and bitrates REPLACE the base
 * platform's, and `aspectRatio` is re-derived from those dimensions — the
 * base row's aspect would auto-crop a 1280x720 custom preset built on Reels
 * to 9:16 and then stretch it, which is the wrong picture, not just the
 * wrong number. Codec, pixel format and the duration advisories stay with
 * the base platform: those are the parts the user chose a base FOR.
 */
export function resolveExportPreset(
  baseId: PlatformId,
  custom?: CustomPreset | null
): PlatformPreset {
  const base = PLATFORM_PRESETS[baseId]
  if (!custom) return base
  return {
    ...base,
    label: custom.name,
    width: custom.width,
    height: custom.height,
    fps: custom.fps,
    maxFps: undefined,
    videoBitrate: custom.videoBitrate,
    videoBitrateHighFps: undefined,
    audioBitrate: custom.audioBitrate,
    aspectRatio: custom.width / custom.height
  }
}

/**
 * T-119 — the frame rate and video bitrate a file is encoded at. A platform
 * preset keeps the source's rate up to `maxFps`; 29.97 and 59.94 land on 30
 * and 60, and anything above 50 (a variable-rate 58) counts as 60. A custom
 * preset, or a source with no readable rate, uses the preset's own `fps`.
 * Mirrored by `exportFps` in the renderer's table (presetTablesInSync).
 */
export function encodeRate(
  preset: PlatformPreset,
  sourceFps: number
): { fps: number; videoBitrate: string } {
  let fps = preset.fps
  if (preset.maxFps && Number.isFinite(sourceFps) && sourceFps > 0) {
    fps = sourceFps > 50.5 ? preset.maxFps : Math.max(1, Math.round(sourceFps))
    fps = Math.min(fps, preset.maxFps)
  }
  const videoBitrate =
    fps > 30 && preset.videoBitrateHighFps ? preset.videoBitrateHighFps : preset.videoBitrate
  return { fps, videoBitrate }
}

/**
 * T-119 — `preset` reshaped to the clip's own frame (its crop, else the whole
 * source), fitted inside 1080x1920, so nothing is cut off. X and Facebook take
 * vertical video; the kit uses this for a vertical clip.
 */
export function keepShapeVariant(
  preset: PlatformPreset,
  source: { width: number; height: number },
  cropRect: CropRect | null
): PlatformPreset {
  const frame = cropFrameSize(source.width, source.height, cropRect)
  const aspect = frame.w / frame.h
  const even = (n: number): number => Math.round(n / 2) * 2
  const tall = aspect < 9 / 16
  return {
    ...preset,
    width: tall ? even(1920 * aspect) : 1080,
    height: tall ? 1920 : even(1080 / aspect),
    aspectRatio: aspect,
    videoBitrate: '8M',
    videoBitrateHighFps: '12M'
  }
}
