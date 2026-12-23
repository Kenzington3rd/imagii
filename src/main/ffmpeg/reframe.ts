import { spawn, type ChildProcess } from 'node:child_process'
import path from 'node:path'
import { ffmpegPath, uniqueOutputPath } from './paths'
import { probeVideo } from './probe'
import {
  buildExportAudioFilter,
  buildVideoFilter,
  cropToFrame,
  even,
  type SourceDimensions,
  type TextFileFor
} from './filters'
import { encodeRate, PLATFORM_PRESETS, type PlatformPreset } from './presets'
import { safeFileBase } from './export'
import { createTextFiles } from './textFiles'
import { cancelledOr, killAsCancelled } from './cancelMark'
import { guardOutput } from './partialOutput'
import { shortFormPlatforms } from '../../shared/safeZone'
import { CancelledError } from '../../shared/cancel'
import {
  clipSpeed,
  type Clip,
  type ClipRecipe,
  type CropRect,
  type WatermarkSpec
} from '../../shared/clip'

export type ReframePosition = 'left' | 'center' | 'right'

export interface ReframeJobSpec {
  jobId: string
  sourcePath: string
  outDir: string
  position: ReframePosition
  /** T-129: 'stacked' puts `facecam` over `gameplay`; absent is the strip. */
  layout?: 'strip' | 'stacked'
  facecam?: CropRect
  gameplay?: CropRect
  clip: ClipRecipe & Pick<Clip, 'name'>
  watermark?: WatermarkSpec | null
  outputWidth: number
  outputHeight: number
  /** T-140 — bring the audio to -14 LUFS, as a platform export does. */
  evenVolume?: boolean
}

export interface ReframeProgress {
  jobId: string
  phase: 'analyzing' | 'rendering' | 'done'
  percent: number
}

const activeJobs = new Map<string, ChildProcess>()

// B1 fix (round 16): mirror cancelAllConcatJobs so before-quit can hard-kill
// any in-flight reframe encode. Pre-16, a long reframe survived app quit and
// kept ffmpeg.exe on the CPU after the app icon was gone.
export function cancelAllReframeJobs(): void {
  for (const [, child] of activeJobs) killAsCancelled(child)
  activeJobs.clear()
}

// Round 17 B1: per-job cancel for the renderer's panel-level Cancel button.
// Returns true when there was a matching in-flight reframe to kill.
export function cancelReframeJob(jobId: string): boolean {
  const child = activeJobs.get(jobId)
  if (!child) return false
  killAsCancelled(child)
  activeJobs.delete(jobId)
  return true
}

function durationFromTimemark(t: string): number {
  const m = t.match(/(\d+):(\d+):(\d+(?:\.\d+)?)/)
  if (!m) return 0
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
}

/**
 * T-129 — the facecam in the top third, the game below it, both cut from the
 * same frame. Each box is cut to its slot's shape before it is scaled, so
 * nothing is stretched or letterboxed. The clip's recipe then runs on the
 * stacked frame through `buildVideoFilter`: text and the watermark keep their
 * place on the 9:16 output, and colour, speed and effects cover both halves.
 * The clip's manual crop is not used; the two boxes are the framing.
 */
export function buildStackedFilter(
  clip: ClipRecipe & Pick<Clip, 'name'>,
  preset: PlatformPreset,
  source: SourceDimensions,
  boxes: { facecam: CropRect; gameplay: CropRect },
  watermark?: WatermarkSpec | null,
  textFile?: TextFileFor
): string {
  const { width, height } = preset
  const topHeight = even(height / 3)
  const slot = (rect: CropRect, h: number): string =>
    [...cropToFrame(rect, source, width / h), `scale=${width}:${h}:flags=lanczos`, 'setsar=1'].join(
      ','
    )
  const recipe = buildVideoFilter(
    { ...clip, cropRect: null },
    preset,
    { width, height },
    watermark,
    textFile
  )
  return [
    'split=2[cam][game]',
    `[cam]${slot(boxes.facecam, topHeight)}[top]`,
    `[game]${slot(boxes.gameplay, height - topHeight)}[bottom]`,
    `[top][bottom]vstack,${recipe}`
  ].join(';')
}

export async function runReframe(
  spec: ReframeJobSpec,
  onProgress: (p: ReframeProgress) => void,
  isCancelled: () => boolean = () => false
): Promise<{ outputPath: string; durationMs: number }> {
  const startedAt = Date.now()
  onProgress({ jobId: spec.jobId, phase: 'analyzing', percent: 0 })

  const probe = await probeVideo(spec.sourcePath)
  const source = { width: probe.width, height: probe.height }
  // yuv420p+libx264 refuse an odd output size.
  const width = Math.max(2, even(spec.outputWidth))
  const height = Math.max(2, even(spec.outputHeight))
  const base = PLATFORM_PRESETS.tiktok
  const rate = encodeRate(base, probe.fps)
  const aspectRatio = width / height
  // T-139: this file goes to any of the three, so the watermark clears them all.
  const coveredBy = shortFormPlatforms(
    (['tiktok', 'reels', 'youtube-shorts'] as const).map((id) => ({ id, aspectRatio }))
  )
  const preset = { ...base, width, height, aspectRatio, fps: rate.fps, coveredBy }
  // T-120: the clip's own recipe, through the builder a platform export uses.
  // The position only says where the 9:16 strip sits inside the user's crop.
  const texts = createTextFiles()
  const stacked = spec.layout === 'stacked' && spec.facecam && spec.gameplay
  const filter = stacked
    ? buildStackedFilter(
        spec.clip,
        preset,
        source,
        { facecam: spec.facecam!, gameplay: spec.gameplay! },
        spec.watermark,
        texts.textFile
      )
    : buildVideoFilter(spec.clip, preset, source, spec.watermark, texts.textFile, spec.position)
  const speed = clipSpeed(spec.clip)
  const audioFilter = buildExportAudioFilter(speed, spec.evenVolume)

  const sourceBase = path.parse(spec.sourcePath).name
  const outputPath = await uniqueOutputPath(
    spec.outDir,
    `${safeFileBase(sourceBase)}_${safeFileBase(spec.clip.name)}_vertical_${stacked ? 'stacked' : spec.position}.mp4`
  )

  const args = [
    '-y',
    '-ss',
    spec.clip.startSec.toFixed(3),
    '-to',
    spec.clip.endSec.toFixed(3),
    '-i',
    spec.sourcePath,
    '-vf',
    filter,
    ...(audioFilter ? ['-af', audioFilter] : []),
    ...(spec.evenVolume ? ['-ar', '48000'] : []),
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-pix_fmt',
    'yuv420p',
    '-b:v',
    rate.videoBitrate,
    '-r',
    String(rate.fps),
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-movflags',
    '+faststart',
    '-progress',
    'pipe:1',
    '-nostats',
    outputPath
  ]

  const totalDuration = Math.max(0.1, (spec.clip.endSec - spec.clip.startSec) / speed)
  const discardPartial = await guardOutput(outputPath)
  // T-98: a Cancel during the probe had no child to kill.
  if (isCancelled()) throw new CancelledError()
  onProgress({ jobId: spec.jobId, phase: 'rendering', percent: 0 })
  texts.write()

  await new Promise<void>((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { windowsHide: true })
    activeJobs.set(spec.jobId, child)
    let stderr = ''
    let lastEmitted = 0

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      const lines = chunk.split(/\r?\n/)
      let timemark: string | undefined
      for (const line of lines) {
        const [k, v] = line.split('=')
        if (k === 'out_time' && v !== undefined) timemark = v
      }
      if (timemark) {
        const elapsed = durationFromTimemark(timemark)
        const percent = Math.min(100, (elapsed / totalDuration) * 100)
        if (percent - lastEmitted > 1 || percent === 100) {
          lastEmitted = percent
          onProgress({ jobId: spec.jobId, phase: 'rendering', percent })
        }
      }
    })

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
      if (code === 0) {
        onProgress({ jobId: spec.jobId, phase: 'done', percent: 100 })
        resolve()
      } else {
        const failure = new Error(`reframe exit ${code}: ${stderr.slice(-500)}`)
        void discardPartial().then(() => reject(cancelledOr(child, failure)))
      }
    })
  }).finally(texts.remove)

  return { outputPath, durationMs: Date.now() - startedAt }
}
