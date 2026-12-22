import { spawn, type ChildProcess } from 'node:child_process'
import path from 'node:path'
import { ffmpegPath, uniqueOutputPath } from './paths'
import { probeVideo } from './probe'
import { even } from './filters'
import { cancelledOr, killAsCancelled } from './cancelMark'
import { guardOutput } from './partialOutput'
import { CancelledError } from '../../shared/cancel'

export type ReframePosition = 'left' | 'center' | 'right'

export interface ReframeJobSpec {
  jobId: string
  sourcePath: string
  outputPath: string
  position: ReframePosition
  startSec: number
  endSec: number
  outputWidth: number
  outputHeight: number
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

function computeCropOffset(
  position: ReframePosition,
  sourceWidth: number,
  cropWidth: number
): number {
  const margin = sourceWidth - cropWidth
  // M4 fix (round 15): force the offset to an even integer so yuv420p
  // accepts the crop; an odd offset shifts the chroma plane and ffmpeg
  // refuses the encode.
  switch (position) {
    case 'left':
      return Math.max(0, even(margin * 0.15))
    case 'right':
      return Math.max(0, even(margin * 0.85))
    case 'center':
    default:
      return Math.max(0, even(margin / 2))
  }
}

export async function runReframe(
  spec: ReframeJobSpec,
  onProgress: (p: ReframeProgress) => void,
  isCancelled: () => boolean = () => false
): Promise<{ outputPath: string; durationMs: number }> {
  const startedAt = Date.now()
  onProgress({ jobId: spec.jobId, phase: 'analyzing', percent: 0 })

  const probe = await probeVideo(spec.sourcePath)
  const sourceW = probe.width
  const sourceH = probe.height
  const targetAspect = spec.outputWidth / spec.outputHeight

  // M4 fix (round 15): force every crop coordinate to an even integer.
  let cropW: number
  let cropH: number
  if (sourceW / sourceH > targetAspect) {
    cropH = even(sourceH)
    cropW = even(cropH * targetAspect)
  } else {
    cropW = even(sourceW)
    cropH = even(cropW / targetAspect)
  }
  const cropX = computeCropOffset(spec.position, sourceW, cropW)
  const cropY = Math.max(0, even((sourceH - cropH) / 2))

  // Round 18: force the scale target even too — the crop coords already
  // were, but an odd outputWidth/outputHeight from a future caller would
  // make yuv420p+libx264 reject the encode (UI hardcodes 1080x1920 today).
  const outW = Math.max(2, even(spec.outputWidth))
  const outH = Math.max(2, even(spec.outputHeight))
  // T-12: setsar=1 is not cosmetic decoration on the scale — `scale`
  // preserves the SOURCE display aspect, so cropping 1920x1080 to 9:16 and
  // scaling to 1080x1920 emitted SAR 404:405 and a DAR of 101:180. Players
  // honour SAR, so the "vertical" clip was stretched by ~0.2% everywhere it
  // was uploaded. Square pixels are asserted on real output in the Layer 5
  // reframe tests.
  const filter = `crop=${cropW}:${cropH}:${cropX}:${cropY},scale=${outW}:${outH}:flags=lanczos,setsar=1`

  const outputPath = await uniqueOutputPath(
    path.dirname(spec.outputPath),
    path.basename(spec.outputPath)
  )

  const args = [
    '-y',
    '-ss',
    spec.startSec.toFixed(3),
    '-to',
    spec.endSec.toFixed(3),
    '-i',
    spec.sourcePath,
    '-vf',
    filter,
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-pix_fmt',
    'yuv420p',
    '-b:v',
    '6M',
    '-r',
    '30',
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

  const totalDuration = Math.max(0.1, spec.endSec - spec.startSec)
  const discardPartial = await guardOutput(outputPath)
  // T-98: a Cancel during the probe had no child to kill.
  if (isCancelled()) throw new CancelledError()
  onProgress({ jobId: spec.jobId, phase: 'rendering', percent: 0 })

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
  })

  return { outputPath, durationMs: Date.now() - startedAt }
}
