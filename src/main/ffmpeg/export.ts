import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { nanoid } from 'nanoid'
import { ffmpegPath, uniqueOutputPath } from './paths'
import { encodeRate, keepShapeVariant, resolveExportPreset } from './presets'
import {
  buildVideoFilter,
  buildStackedFilter,
  buildExportAudioFilter,
  type TextFileFor
} from './filters'
import { probeVideo } from './probe'
import { cancelledOr, killAsCancelled } from './cancelMark'
import { guardOutput } from './partialOutput'
import { CancelledError } from '../../shared/cancel'
import { reframeBoxes, usesStackedLayout } from '../../shared/reframeLayout'
import {
  CAPTIONS_MISSING_MESSAGE,
  buildForceStyle,
  rechunkSrt,
  shiftSrtToRange
} from '../../shared/captions'
import { clipSpeed, type ExportJobSpec, type ExportProgress, type ExportResult } from '../../shared/clip'

export type ProgressListener = (p: ExportProgress) => void

const activeJobs = new Map<string, ChildProcess>()

export function safeFileBase(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'clip'
}

/**
 * The job's transcript on the CLIP's clock (T-118): `-ss` before `-i` and
 * `setpts` mean the subtitle stage counts from the clip's start at its speed,
 * while the SRT is on the source's clock. '' = nobody speaks in the range.
 */
async function clipCaptions(job: ExportJobSpec, speed: number): Promise<string> {
  if (!job.captions) return ''
  let srt: string
  try {
    srt = await readFile(job.captions.srtPath, 'utf8')
  } catch {
    throw new Error(CAPTIONS_MISSING_MESSAGE)
  }
  // Rechunked here too: a project may carry a transcript from an older build.
  return shiftSrtToRange(rechunkSrt(srt), job.clip.startSec, job.clip.endSec, speed)
}

function durationFromTimemark(timemark: string): number {
  // HH:MM:SS.ms
  const m = timemark.match(/(\d+):(\d+):(\d+(?:\.\d+)?)/)
  if (!m) return 0
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
}

export async function runExportJob(
  job: ExportJobSpec,
  onProgress: ProgressListener,
  isCancelled: () => boolean = () => false
): Promise<ExportResult> {
  // T-50: a job that carries a custom preset encodes at ITS geometry and
  // bitrates. The resolved preset is a full PlatformPreset, so every filter
  // and flag below reads it exactly as it read the platform row.
  const base = resolveExportPreset(job.preset, job.customPreset)
  const probe = await probeVideo(job.sourcePath)
  const source = { width: probe.width, height: probe.height }
  const shaped =
    job.keepShape === true ? keepShapeVariant(base, source, job.clip.cropRect) : base
  const rate = encodeRate(shaped, probe.fps)
  // The filters work at the rate the file is written at (T-148).
  const preset = { ...shaped, fps: rate.fps }
  // T-107: drawtext reads its text from these files; written just before the
  // spawn and removed when the child is gone.
  const textDir = path.join(tmpdir(), 'imagii-export')
  const textFiles = new Map<string, string>()
  const speed = clipSpeed(job.clip)
  const cues = await clipCaptions(job, speed)
  let captions: { srtPath: string; forceStyle: string } | undefined
  if (job.captions && cues) {
    // Same folder as the text files: removed with them, swept after a crash.
    const srtPath = path.join(textDir, `${nanoid()}.srt`)
    textFiles.set(srtPath, cues)
    captions = { srtPath, forceStyle: buildForceStyle(job.captions.style, preset) }
  }
  const captionsSkipped = job.captions !== undefined && !cues
  const textFile: TextFileFor = (text) => {
    const file = path.join(textDir, `${nanoid()}.txt`)
    textFiles.set(file, text)
    return file
  }
  // T-138: a 9:16 file of a stacked clip is the two boxes, not a centre strip.
  const filterChain = usesStackedLayout(job.clip, preset.aspectRatio)
    ? buildStackedFilter(
        job.clip,
        preset,
        source,
        reframeBoxes(job.clip, source.width, source.height),
        job.watermark,
        textFile,
        captions
      )
    : buildVideoFilter(job.clip, preset, source, job.watermark, textFile, 'center', captions)
  // Progress is measured against OUTPUT time (ffmpeg's out_time), and a
  // 2x-speed clip produces half as much output — divide by the speed or
  // the bar stalls at 50% until the job completes (round 18).
  const clipDuration = Math.max(0.1, (job.clip.endSec - job.clip.startSec) / speed)

  const sourceBase = path.parse(job.sourcePath).name
  // The fallback name has to distinguish two custom presets sharing a base
  // platform, so it uses the preset's own name rather than `preset.id`.
  const presetTag = job.customPreset ? safeFileBase(job.customPreset.name) : preset.id
  const outputName =
    job.outputFilename && job.outputFilename.trim()
      ? job.outputFilename
      : `${safeFileBase(sourceBase)}_${safeFileBase(job.clip.name)}_${presetTag}.mp4`
  // T-117: never over a file that is already there.
  const outputPath = await uniqueOutputPath(job.outDir, outputName)

  const audioFilter = buildExportAudioFilter(speed, job.evenVolume)

  const args: string[] = [
    '-y',
    '-ss',
    job.clip.startSec.toFixed(3),
    '-to',
    job.clip.endSec.toFixed(3),
    '-i',
    job.sourcePath,
    '-vf',
    filterChain
  ]
  if (audioFilter) args.push('-af', audioFilter)
  if (job.evenVolume) args.push('-ar', '48000')
  args.push(
    '-c:v',
    preset.videoCodec,
    '-preset',
    'medium',
    '-pix_fmt',
    preset.pixFmt,
    '-b:v',
    rate.videoBitrate,
    '-r',
    String(rate.fps),
    '-c:a',
    preset.audioCodec,
    '-b:a',
    preset.audioBitrate,
    '-movflags',
    '+faststart',
    '-progress',
    'pipe:1',
    '-nostats',
    outputPath
  )

  const discardPartial = await guardOutput(outputPath)
  // T-98: the probe above has no child to kill, so a Cancel that landed
  // during it is read here. Nothing awaits between this and the spawn.
  if (isCancelled()) throw new CancelledError()
  const startedAt = Date.now()

  if (textFiles.size > 0) mkdirSync(textDir, { recursive: true })
  for (const [file, text] of textFiles) writeFileSync(file, text, 'utf8')
  const removeTextFiles = (): void => {
    for (const file of textFiles.keys()) {
      try {
        unlinkSync(file)
      } catch {
        /* already gone; the startup sweep covers a locked one */
      }
    }
  }

  return new Promise<ExportResult>((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { windowsHide: true })
    activeJobs.set(job.jobId, child)

    let stderrBuffer = ''
    let lastEmitted = 0

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      const lines = chunk.split(/\r?\n/)
      let timemark: string | undefined
      let fps: number | undefined
      for (const line of lines) {
        const [key, value] = line.split('=')
        if (!key || value === undefined) continue
        if (key === 'out_time') timemark = value
        else if (key === 'fps') {
          const n = Number(value)
          if (Number.isFinite(n)) fps = n
        }
      }
      if (timemark) {
        const elapsed = durationFromTimemark(timemark)
        const percent = clipDuration > 0 ? Math.min(100, (elapsed / clipDuration) * 100) : 0
        if (percent - lastEmitted > 0.5 || percent === 100) {
          lastEmitted = percent
          onProgress({ jobId: job.jobId, percent, fps, timemark })
        }
      }
    })

    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      stderrBuffer += chunk
      if (stderrBuffer.length > 16384) stderrBuffer = stderrBuffer.slice(-16384)
    })

    child.on('error', (err) => {
      activeJobs.delete(job.jobId)
      removeTextFiles()
      void discardPartial().then(() => reject(cancelledOr(child, err)))
    })

    child.on('close', (code) => {
      activeJobs.delete(job.jobId)
      removeTextFiles()
      if (code === 0) {
        onProgress({ jobId: job.jobId, percent: 100 })
        resolve({
          jobId: job.jobId,
          outputPath,
          durationMs: Date.now() - startedAt,
          ...(captionsSkipped && { captionsSkipped })
        })
      } else {
        // T-84: a child the cancel functions below killed rejects with the
        // sentinel; one that died by itself keeps its exit-code error.
        const failure = new Error(`FFmpeg exit ${code}: ${stderrBuffer.trim().slice(-1000)}`)
        void discardPartial().then(() => reject(cancelledOr(child, failure)))
      }
    })
  })
}

export function cancelExportJob(jobId: string): boolean {
  const child = activeJobs.get(jobId)
  if (!child) return false
  killAsCancelled(child)
  activeJobs.delete(jobId)
  return true
}

export function cancelAllExportJobs(): void {
  for (const [, child] of activeJobs) killAsCancelled(child)
  activeJobs.clear()
}
