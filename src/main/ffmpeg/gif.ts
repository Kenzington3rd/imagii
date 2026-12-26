import { spawn, type ChildProcess } from 'node:child_process'
import path from 'node:path'
import { ffmpegPath, uniqueOutputPath } from './paths'
import {
  buildVideoFilter,
  even,
  manualCropRegion,
  type SourceDimensions,
  type TextFileFor
} from './filters'
import { PLATFORM_PRESETS } from './presets'
import { createTextFiles } from './textFiles'
import { probeVideo } from './probe'
import { cancelledOr, killAsCancelled } from './cancelMark'
import { guardOutput } from './partialOutput'
import { CancelledError } from '../../shared/cancel'
import type { ClipRecipe, WatermarkSpec } from '../../shared/clip'

export interface GifJobSpec {
  jobId: string
  sourcePath: string
  outDir: string
  /** The clip as the user built it (T-124): range, crop, grade, text, effects. */
  clip: ClipRecipe
  watermark?: WatermarkSpec | null
  width: number
  fps: number
  /** The GIF panel's speed; it replaces the clip's own. */
  speed: number
}

/** The short side of the platform frames an overlay's `sizePx` is chosen for. */
const TEXT_REFERENCE_SIDE = 1080

/**
 * The GIF's whole filter graph: the export's own chain (`buildVideoFilter`,
 * T-124) at the chosen width and the crop's own shape, then the frame rate and
 * the palette. Overlay text is sized in output pixels, so it is scaled with
 * the frame; 48 px on a 480 px GIF would otherwise be four times the size it
 * is on the 1080p export.
 */
export function buildGifFilter(
  spec: Pick<GifJobSpec, 'clip' | 'watermark' | 'width' | 'fps' | 'speed'>,
  source: SourceDimensions,
  textFile?: TextFileFor
): string {
  const region = spec.clip.cropRect ? manualCropRegion(spec.clip.cropRect, source) : null
  const frame = region ? { width: region.w, height: region.h } : source
  const aspectRatio = frame.width / frame.height
  const width = Math.max(2, even(spec.width))
  const height = Math.max(2, 2 * Math.round(width / aspectRatio / 2))
  const textScale = Math.min(width, height) / TEXT_REFERENCE_SIDE
  const clip = {
    ...spec.clip,
    speedMultiplier: spec.speed,
    textOverlays: spec.clip.textOverlays.map((o) => ({ ...o, sizePx: o.sizePx * textScale }))
  }
  // A GIF is not posted as a TikTok, whatever row it borrows: no inset (T-139).
  const preset = { ...PLATFORM_PRESETS.tiktok, width, height, aspectRatio, fps: spec.fps, coveredBy: [] }
  const recipe = buildVideoFilter(clip, preset, source, spec.watermark, textFile)
  return (
    `${recipe},fps=${spec.fps},split[s0][s1];[s0]palettegen=stats_mode=diff[p];` +
    `[s1][p]paletteuse=dither=bayer:bayer_scale=5`
  )
}

const activeJobs = new Map<string, ChildProcess>()

export async function runGifExport(
  spec: GifJobSpec,
  isCancelled: () => boolean = () => false
): Promise<{ outputPath: string }> {
  const base = path.parse(spec.sourcePath).name
  const outputPath = await uniqueOutputPath(
    spec.outDir,
    `${base}_${spec.width}px_${Math.round(spec.fps)}fps.gif`
  )

  const probe = await probeVideo(spec.sourcePath)
  const texts = createTextFiles()
  const filter = buildGifFilter(
    spec,
    { width: probe.width, height: probe.height },
    texts.textFile
  )

  const args = [
    '-y',
    '-ss',
    spec.clip.startSec.toFixed(3),
    '-to',
    spec.clip.endSec.toFixed(3),
    '-i',
    spec.sourcePath,
    '-filter_complex',
    filter,
    '-loop',
    '0',
    outputPath
  ]

  const discardPartial = await guardOutput(outputPath)
  // T-98: a Cancel during the probe had no child to kill.
  if (isCancelled()) throw new CancelledError()
  texts.write()

  await new Promise<void>((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { windowsHide: true })
    activeJobs.set(spec.jobId, child)
    let stderr = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (c: string) => {
      stderr += c
      if (stderr.length > 16384) stderr = stderr.slice(-16384)
    })
    child.on('error', (e) => {
      activeJobs.delete(spec.jobId)
      void discardPartial().then(() => reject(cancelledOr(child, e)))
    })
    child.on('close', (code) => {
      activeJobs.delete(spec.jobId)
      if (code === 0) resolve()
      else {
        const failure = new Error(`gif exit ${code}: ${stderr.slice(-500)}`)
        void discardPartial().then(() => reject(cancelledOr(child, failure)))
      }
    })
  }).finally(texts.remove)

  return { outputPath }
}

export function cancelGifJob(jobId: string): boolean {
  const child = activeJobs.get(jobId)
  if (!child) return false
  killAsCancelled(child)
  activeJobs.delete(jobId)
  return true
}

// B2 fix (round 16): kill all in-flight gif jobs on app quit so an orphan
// ffmpeg.exe can't keep encoding palette+gif after the window is gone.
export function cancelAllGifJobs(): void {
  for (const [, child] of activeJobs) killAsCancelled(child)
  activeJobs.clear()
}
