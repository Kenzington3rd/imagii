import { spawn, type ChildProcess } from 'node:child_process'
import { writeFile, unlink } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { ffmpegPath, uniqueOutputPath } from './paths'
import {
  buildExportAudioFilter,
  buildVideoFilter,
  even,
  EVEN_DIMENSIONS_FILTER,
  type SourceDimensions,
  type TextFileFor
} from './filters'
import { encodeRate, PLATFORM_PRESETS, type PlatformPreset } from './presets'
import { createTextFiles } from './textFiles'
import { probeVideo } from './probe'
import { cancelledOr, killAsCancelled } from './cancelMark'
import { guardOutput } from './partialOutput'
import { CancelledError } from '../../shared/cancel'
import { assertDefined } from '../../shared/assert'
import { clipSpeed, type CompileSegment, type WatermarkSpec } from '../../shared/clip'

export interface ConcatJobSpec {
  jobId: string
  sourcePath: string
  outDir: string
  /** The clips themselves (T-120): crop, speed, grade, text, zoom, shake. */
  segments: CompileSegment[]
  watermark?: WatermarkSpec | null
  fadeMs: number
  width: number
  height: number
  /** T-131: level every segment to the same loudness. */
  evenVolume?: boolean
}

/**
 * The one shape every segment of a compilation is encoded at, so the
 * stream-copy join sees identical streams. Even W/H for libx264; the frame
 * rate follows the source as a platform export does.
 */
export function segmentPreset(width: number, height: number, sourceFps: number): PlatformPreset {
  const w = even(width)
  const h = even(height)
  const base = PLATFORM_PRESETS.youtube
  return { ...base, width: w, height: h, aspectRatio: w / h, fps: encodeRate(base, sourceFps).fps }
}

/**
 * The video filter that makes ONE compilation segment: the same builder, and
 * so the same recipe, as a platform export (T-96, T-120).
 */
export function buildSegmentFilter(
  segment: CompileSegment,
  preset: PlatformPreset,
  source: SourceDimensions,
  watermark?: WatermarkSpec | null,
  textFile?: TextFileFor
): string {
  const clip = { ...segment, cropRect: segment.cropRect ?? null, textOverlays: segment.textOverlays ?? [] }
  return buildVideoFilter(clip, preset, source, watermark, textFile)
}

// M3 fix (round 15): register every spawn so a renderer-initiated cancel or
// app-quit can hard-kill them. Mirrors ffmpeg/export.ts activeJobs. Keys are
// the per-spawn jobId; runConcat splits its key into "<jobId>:seg-N" and
// "<jobId>:concat" so the segment loop can cancel one at a time, and a
// global cancelAllConcatJobs takes the lot.
const activeJobs = new Map<string, ChildProcess>()

function escapeForConcatList(p: string): string {
  return p.replace(/'/g, "'\\''")
}

export function cancelConcatJob(jobId: string): boolean {
  let killed = false
  // Cancel any sub-keyed children too (segment-N, concat).
  for (const [key, child] of activeJobs) {
    if (key === jobId || key.startsWith(`${jobId}:`)) {
      killAsCancelled(child)
      activeJobs.delete(key)
      killed = true
    }
  }
  return killed
}

export function cancelAllConcatJobs(): void {
  for (const [, child] of activeJobs) killAsCancelled(child)
  activeJobs.clear()
}

export async function runConcat(
  spec: ConcatJobSpec,
  isCancelled: () => boolean = () => false
): Promise<{ outputPath: string }> {
  const tempDir = path.join(tmpdir(), 'imagii-concat')
  const fs = await import('node:fs/promises')
  await fs.mkdir(tempDir, { recursive: true })
  // Bug fix: track all paths we create so try/finally can clean them up
  // on every exit path, including a failure mid-loop. Previously, a
  // segment-encode failure left N partially-encoded mp4s in %TEMP%
  // until the OS reaped them.
  const segmentPaths: string[] = []
  let listFile: string | null = null
  const texts = createTextFiles()
  const fade = Math.max(0, Math.min(2, spec.fadeMs / 1000))

  try {
  // The crop is a fraction of the frame, so the frame's pixels are needed once
  // for every segment (main reads them, as a platform export does).
  const probe = await probeVideo(spec.sourcePath)
  const source = { width: probe.width, height: probe.height }
  const preset = segmentPreset(spec.width, spec.height, probe.fps)
  const segCount = spec.segments.length
  for (let i = 0; i < segCount; i++) {
    const seg = assertDefined(spec.segments[i], `segments[${i}]`)
    // Defense in depth: IPC layer also validates this, but reject reversed
    // ranges here too so any non-IPC caller (tests, future scripts) can't
    // produce a -ss > -to ffmpeg invocation that fails silently.
    if (seg.endSec <= seg.startSec) {
      throw new Error(`segments[${i}] range invalid (endSec must exceed startSec)`)
    }
    const segPath = path.join(tempDir, `seg-${spec.jobId}-${i}.mp4`)
    // Output seconds: a 2x clip is half as long, and the fade-out sits there.
    const speed = clipSpeed(seg)
    const dur = Math.max(0.1, (seg.endSec - seg.startSec) / speed)
    const fadeIn = i === 0 ? 0 : fade
    const fadeOut = i === segCount - 1 ? 0 : fade
    const filters: string[] = [
      buildSegmentFilter(seg, preset, source, spec.watermark, texts.textFile)
    ]
    if (fadeIn > 0) filters.push(`fade=t=in:st=0:d=${fadeIn}`)
    if (fadeOut > 0)
      filters.push(`fade=t=out:st=${(dur - fadeOut).toFixed(3)}:d=${fadeOut}`)

    const audioFilters: string[] = []
    // T-131: levelled per segment, so every clip lands at the same loudness,
    // and before the fades, so levelling cannot undo them.
    const audioBase = buildExportAudioFilter(speed, spec.evenVolume)
    if (audioBase) audioFilters.push(audioBase)
    if (fadeIn > 0) audioFilters.push(`afade=t=in:st=0:d=${fadeIn}`)
    if (fadeOut > 0)
      audioFilters.push(`afade=t=out:st=${(dur - fadeOut).toFixed(3)}:d=${fadeOut}`)

    const args = [
      '-y',
      '-ss',
      seg.startSec.toFixed(3),
      '-to',
      seg.endSec.toFixed(3),
      '-i',
      spec.sourcePath,
      '-vf',
      filters.join(',')
    ]
    if (audioFilters.length > 0) args.push('-af', audioFilters.join(','))
    if (spec.evenVolume) args.push('-ar', '48000')
    args.push(
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-r',
      String(preset.fps),
      segPath
    )

    // Track the segment path BEFORE starting ffmpeg so a partial-write
    // failure mid-encode still gets cleaned up by the outer finally.
    segmentPaths.push(segPath)
    // T-98: between segments (and during the probe) there is no child to kill.
    if (isCancelled()) throw new CancelledError()
    texts.write()
    await new Promise<void>((resolve, reject) => {
      const child = spawn(ffmpegPath, args, { windowsHide: true })
      const childKey = `${spec.jobId}:seg-${i}`
      activeJobs.set(childKey, child)
      let stderr = ''
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (c: string) => {
        stderr += c
        // Round 18: cap like every other spawn site (round-16 lesson) — a
        // long many-segment compilation otherwise grows this unboundedly.
        if (stderr.length > 16384) stderr = stderr.slice(-16384)
      })
      child.on('error', (err) => {
        activeJobs.delete(childKey)
        reject(cancelledOr(child, err))
      })
      child.on('close', (code) => {
        activeJobs.delete(childKey)
        if (code === 0) resolve()
        else reject(cancelledOr(child, new Error(`segment ${i} exit ${code}: ${stderr.slice(-500)}`)))
      })
    })
  }

  const listFilePath = path.join(tempDir, `list-${spec.jobId}.txt`)
  listFile = listFilePath
  const listContent = segmentPaths
    .map((p) => `file '${escapeForConcatList(p)}'`)
    .join('\n')
  await writeFile(listFilePath, listContent, 'utf8')

  const base = path.parse(spec.sourcePath).name
  const outputPath = await uniqueOutputPath(spec.outDir, `${base}_compilation.mp4`)
  const discardPartial = await guardOutput(outputPath)
  if (isCancelled()) throw new CancelledError()

  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      ffmpegPath,
      [
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        listFilePath,
        '-c',
        'copy',
        '-movflags',
        '+faststart',
        outputPath
      ],
      { windowsHide: true }
    )
    const childKey = `${spec.jobId}:concat`
    activeJobs.set(childKey, child)
    let stderr = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (c: string) => {
      stderr += c
      // Round 18: cap like every other spawn site (round-16 lesson).
      if (stderr.length > 16384) stderr = stderr.slice(-16384)
    })
    child.on('error', (err) => {
      activeJobs.delete(childKey)
      void discardPartial().then(() => reject(cancelledOr(child, err)))
    })
    child.on('close', (code) => {
      activeJobs.delete(childKey)
      if (code === 0) resolve()
      else {
        const failure = new Error(`concat exit ${code}: ${stderr.slice(-500)}`)
        void discardPartial().then(() => reject(cancelledOr(child, failure)))
      }
    })
  })

  return { outputPath }
  } finally {
    // Cleanup runs on every exit path: success, failure mid-loop, or a
    // throw before listFile was created. Each unlink ignores ENOENT so
    // partial state is fine.
    texts.remove()
    for (const p of segmentPaths) {
      try {
        await unlink(p)
      } catch {
        /* ignore */
      }
    }
    if (listFile !== null) {
      try {
        await unlink(listFile)
      } catch {
        /* ignore */
      }
    }
  }
}

export async function runPipComposite(
  jobId: string,
  basePath: string,
  overlayPath: string,
  requestedPath: string,
  options: {
    overlayWidth: number
    position: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
    margin: number
  },
  isCancelled: () => boolean = () => false
): Promise<{ outputPath: string }> {
  const { position, margin, overlayWidth } = options
  const x = position.includes('left') ? margin : `main_w-overlay_w-${margin}`
  const y = position.includes('top') ? margin : `main_h-overlay_h-${margin}`
  const filter =
    `[0:v]${EVEN_DIMENSIONS_FILTER}[base];` +
    `[1:v]scale=${overlayWidth}:-1,${EVEN_DIMENSIONS_FILTER}[ov];` +
    `[base][ov]overlay=${x}:${y}[v]`
  // T-107: the base decides how long the result is. `-shortest` let a longer
  // overlay run on over a frozen last frame whenever the base had no audio.
  if (isCancelled()) throw new CancelledError()
  const { duration: baseDuration } = await probeVideo(basePath)

  const outputPath = await uniqueOutputPath(
    path.dirname(requestedPath),
    path.basename(requestedPath)
  )
  const discardPartial = await guardOutput(outputPath)
  // T-98: a Cancel during the probe had no child to kill.
  if (isCancelled()) throw new CancelledError()

  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      ffmpegPath,
      [
        '-y',
        '-i',
        basePath,
        '-i',
        overlayPath,
        '-filter_complex',
        filter,
        '-map',
        '[v]',
        '-map',
        '0:a?',
        '-c:v',
        'libx264',
        '-preset',
        'medium',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-t',
        baseDuration.toFixed(3),
        // B5 fix (round 15): PiP composite MP4 needs faststart so web players
        // don't stall while seeking the moov atom.
        '-movflags',
        '+faststart',
        outputPath
      ],
      { windowsHide: true }
    )
    // M3 fix (round 15): register the child so app-quit can SIGKILL it.
    // The IPC layer now passes a real jobId (was `_jobId`).
    activeJobs.set(jobId, child)
    let stderr = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (c: string) => {
      stderr += c
      // Round 18: cap like every other spawn site (round-16 lesson).
      if (stderr.length > 16384) stderr = stderr.slice(-16384)
    })
    child.on('error', (err) => {
      activeJobs.delete(jobId)
      void discardPartial().then(() => reject(cancelledOr(child, err)))
    })
    child.on('close', (code) => {
      activeJobs.delete(jobId)
      if (code === 0) resolve()
      else {
        const failure = new Error(`pip exit ${code}: ${stderr.slice(-500)}`)
        void discardPartial().then(() => reject(cancelledOr(child, failure)))
      }
    })
  })

  return { outputPath }
}
