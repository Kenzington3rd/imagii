import { spawn, type ChildProcess } from 'node:child_process'
import { unlinkSync } from 'node:fs'
import { mkdir, stat, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { nanoid } from 'nanoid'
import { ffmpegPath } from '../ffmpeg/paths'
import { cancelledOr, killAsCancelled } from '../ffmpeg/cancelMark'
import { guardOutput } from '../ffmpeg/partialOutput'
import {
  aselectForCuts,
  buildChain,
  chainEndsWithLoudnorm,
  LIMITER,
  parseLoudnormJson,
  vselectForCuts,
  type LoudnormMeasurement
} from './chain'
import { probeAudio } from './probe'
import { probeVideo } from '../ffmpeg/probe'
import type {
  AudioExportSpec,
  AudioJobProgress,
  AudioJobResult,
  AudioMuxSpec,
  AudioOutputFormat,
  AudioPreviewResult,
  AudioPreviewSpec,
  CutRegion,
  PreviewWindow
} from '../../shared/audio'
import { DEFAULT_DUCK_PARAMS, previewWindow } from '../../shared/audio'
import { PREVIEW_DIR_NAME } from '../tempCleanup'
import { assert } from '../../shared/assert'
import { CancelledError } from '../../shared/cancel'

export type AudioProgressListener = (p: AudioJobProgress) => void

const activeJobs = new Map<string, ChildProcess>()

// T-98: Cancel is a latch, not only a kill. A click while the source is still
// being read, or between two passes, has no child to reach, so it is
// remembered for as long as the job runs.
const pendingJobs = new Set<string>()
const cancelledJobs = new Set<string>()
const isCancelled = (jobId: string): boolean => cancelledJobs.has(jobId)

/** Run a job under the latch. A re-attach's inner passes share its claim. */
async function latched<T>(jobId: string, run: () => Promise<T>): Promise<T> {
  if (pendingJobs.has(jobId)) return run()
  pendingJobs.add(jobId)
  try {
    return await run()
  } finally {
    pendingJobs.delete(jobId)
    cancelledJobs.delete(jobId)
  }
}

function codecArgsFor(format: AudioOutputFormat, bitrate?: string): string[] {
  switch (format) {
    case 'mp3':
      return ['-c:a', 'libmp3lame', '-b:a', bitrate ?? '192k']
    case 'wav':
      return ['-c:a', 'pcm_s16le']
    case 'flac':
      return ['-c:a', 'flac', '-compression_level', '5']
    case 'aac':
      return ['-c:a', 'aac', '-b:a', bitrate ?? '192k']
  }
}

function durationFromTimemark(timemark: string): number {
  const m = timemark.match(/(\d+):(\d+):(\d+(?:\.\d+)?)/)
  if (!m) return 0
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
}

async function runFfmpegJob(
  args: string[],
  jobId: string,
  totalDuration: number,
  pass: 'measure' | 'render' | 'mux',
  onProgress: AudioProgressListener,
  collectStderr = false
): Promise<{ stderr: string }> {
  return new Promise((resolve, reject) => {
    if (isCancelled(jobId)) return reject(new CancelledError())
    const child = spawn(ffmpegPath, args, { windowsHide: true })
    activeJobs.set(jobId, child)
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
        const percent =
          totalDuration > 0 ? Math.min(100, (elapsed / totalDuration) * 100) : 0
        if (percent - lastEmitted > 1 || percent === 100) {
          lastEmitted = percent
          onProgress({ jobId, pass, percent, timemark })
        }
      }
    })

    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      if (collectStderr || stderr.length < 32768) stderr += chunk
      if (!collectStderr && stderr.length > 16384) stderr = stderr.slice(-16384)
    })

    child.on('error', (err) => {
      activeJobs.delete(jobId)
      reject(cancelledOr(child, err))
    })
    child.on('close', (code) => {
      activeJobs.delete(jobId)
      if (code === 0) resolve({ stderr })
      else reject(cancelledOr(child, new Error(`FFmpeg exit ${code}: ${stderr.trim().slice(-1000)}`)))
    })
  })
}

export function runAudioExport(
  spec: AudioExportSpec,
  onProgress: AudioProgressListener
): Promise<AudioJobResult> {
  return latched(spec.jobId, () => exportAudio(spec, onProgress))
}

// T-145: the last preview's loudness measure, so the second listen is quick.
// `value` null is a silent take.
let measured: { key: string; value: LoudnormMeasurement | null } | null = null

/** `preview` renders only that span of the same chain (T-145). */
async function exportAudio(
  spec: AudioExportSpec,
  onProgress: AudioProgressListener,
  preview?: PreviewWindow
): Promise<AudioJobResult> {
  const startedAt = Date.now()
  if (isCancelled(spec.jobId)) throw new CancelledError()
  const probe = await probeAudio(spec.sourcePath)

  let measurement: LoudnormMeasurement | undefined
  let silent = false

  const chain = buildChain(spec.chain)
  const secondary = spec.chain.secondaryTrack
  // Mixing into stereo would pan a mono mic to the centre, 3 dB down in each
  // speaker. Copying it to both sides first keeps the voice at its own level,
  // and the loudness measure then hears what the render plays (T-111).
  const upmix = secondary && probe.channels === 1 ? 'pan=stereo|c0=c0|c1=c0,' : ''

  if (chain.needsTwoPass && chain.filterPass1) {
    // The WHOLE file, with the cuts where the user made them, preview or not.
    const filter = `${upmix}${chain.filterPass1}`
    let key: string | null = null
    if (preview) {
      const file = await stat(spec.sourcePath)
      key = JSON.stringify([spec.sourcePath, file.mtimeMs, file.size, filter])
    }
    let value: LoudnormMeasurement | null
    if (key !== null && measured?.key === key) {
      value = measured.value
    } else {
      const args = [
        '-y',
        '-i',
        spec.sourcePath,
        '-af',
        filter,
        '-f',
        'null',
        '-progress',
        'pipe:1',
        '-nostats',
        '-'
      ]
      const { stderr } = await runFfmpegJob(args, spec.jobId, probe.duration, 'measure', onProgress, true)
      value = parseLoudnormJson(stderr)
      if (key !== null) measured = { key, value }
    }
    if (value) measurement = value
    else silent = true
  }

  // T-82: the cut belongs to the FINAL audio. With a secondary track the
  // chain used to cut only the primary input, so the music ran uncut beside a
  // cut voice (and the mix came out as long as the music). Here the primary's
  // own stages are built without it and the cut is applied once, to the mix —
  // the same `aselect` for voice and music, on one clock, so they cannot
  // drift. Without a secondary track the primary IS the final audio and the
  // cut stays first in its chain, ahead of the loudnorm that should measure
  // only what is kept. (The measure pass above stays cut-first on purpose:
  // loudnorm is linear there, so a gain measured on the kept audio is the
  // right constant to apply before or after the cut.)
  // With a second track the gain moves to the end of the mix too, after its
  // levelling, so the slider is audible whatever else is on (T-111).
  const cutAfterMix = Boolean(secondary)
  // A preview reads from part way in, where the clock starts again at 0.
  const cutRegions = preview ? preview.cutRegions : spec.chain.cutRegions
  const finalChain = buildChain(
    {
      ...spec.chain,
      cutRegions,
      ...(secondary ? { cutRegions: [], gainDb: 0 } : {}),
      // A silent take cannot be measured, so it is not levelled (T-111).
      loudnorm: spec.chain.loudnorm && !silent
    },
    measurement
  )
  const mixCut = cutAfterMix ? aselectForCuts(cutRegions) : null
  // Both inputs are sought to the same moment, so the music is where the
  // export will have it.
  const span = preview ? ['-ss', preview.seekSec.toFixed(3), '-t', preview.readSec.toFixed(3)] : []
  const args: string[] = ['-y', ...span, '-i', spec.sourcePath]
  if (secondary) {
    // Music that is over before the span starts is silence, not a seek past
    // the end of the file. An unreadable one is left for ffmpeg to report.
    const over =
      preview !== undefined &&
      (await probeAudio(secondary.filePath).then(
        (p) => p.duration > 0 && p.duration <= preview.seekSec,
        () => false
      ))
    args.push(
      ...(over
        ? ['-f', 'lavfi', '-t', preview.readSec.toFixed(3), '-i', 'anullsrc=r=48000:cl=stereo']
        : [...span, '-i', secondary.filePath])
    )
  }
  args.push('-vn')
  if (secondary) {
    const ducking = secondary.duckUnderPrimary
    const gainDb = secondary.gainDb
    // Match-loudness mode runs both tracks through single-pass loudnorm at the
    // same target before mixing — handy for co-host mics or game audio that
    // arrives at very different levels.
    //
    // Bug-fix (Phase 2.9): if ChainSpec.loudnorm is on, finalChain.filterPass2
    // already ends with a measurement-aware loudnorm. Appending a second
    // loudnorm produced a double-pass (the redundant filter blew up the LRA
    // and TP measurements before mixing). Skip the append in that case.
    const matchLoudness = secondary.matchLoudness === true
    const target = spec.chain.loudnormTargetLufs ?? -16
    const primaryAlreadyLoudnormed = chainEndsWithLoudnorm(finalChain.filterPass2)
    const primaryStage =
      upmix +
      (matchLoudness && !primaryAlreadyLoudnormed
        ? `${finalChain.filterPass2},loudnorm=I=${target}:TP=-1.5:LRA=11`
        : finalChain.filterPass2)
    // M5 fix (round 15): amix requires both inputs at the same sample rate
    // and channel layout. The output is forced to 48 kHz stereo below, so
    // resample + format the secondary first. Without this, a 44.1 kHz music
    // track mixed with a 48 kHz mic either silently auto-resamples (lossy)
    // or fails the filter graph entirely.
    const secondaryNormalize = 'aresample=48000,aformat=channel_layouts=stereo'
    const secondaryGainOrLoud = matchLoudness
      ? `${secondaryNormalize},loudnorm=I=${target}:TP=-1.5:LRA=11`
      : `${secondaryNormalize},volume=${gainDb}dB`
    // Phase 3.2: replace hardcoded sidechain params with duckParams from
    // the SecondaryTrack (falls back to defaults that preserve previous
    // behavior). Threshold is dBFS in the UI; ffmpeg expects linear.
    const dp = secondary.duckParams ?? DEFAULT_DUCK_PARAMS
    const thresholdLinear = Math.pow(10, dp.thresholdDb / 20)
    // INIT-A (round 15): when sidechain ducking is on, the duck already
    // attenuates the secondary; double-attenuating with amix weights 1 0.7
    // made the secondary inaudible during quiet primary passages too. Use
    // even weights and let the sidechain do its job.
    // Round 18: normalize the primary to the same 48 kHz stereo the
    // secondary is forced to — the round-15 M5 fix only covered the
    // secondary side, leaving a 44.1 kHz mono mic to hit amix mismatched.
    const primaryNormalize = 'aresample=48000,aformat=channel_layouts=stereo'
    // Round 18: a filtergraph label can only be consumed ONCE. The prior
    // ducking graph fed [primary] to sidechaincompress AND amix, which
    // ffmpeg rejects outright ("Invalid stream specifier: primary") — every
    // duck-under-primary export failed. asplit the primary: one copy keys
    // the sidechain, the other carries the audible mix. Caught by the
    // real-ffmpeg integration layer.
    // `normalize=0`: amix's default scales each input by 1/N, which dropped
    // the voice 6 dB and let it jump back when the music ended.
    // `duration=first`: the export is as long as the voice, ducked or not.
    // The limiter catches the sum before anything else reads it (T-111).
    const mix = `amix=inputs=2:duration=first:dropout_transition=0:normalize=0:weights='1 1',${LIMITER}`
    // Levelling runs on the mix, so two tracks together land on the target,
    // and a silent voice still leaves the music levelled. The cut sits ahead
    // of it so it measures only what is kept; the gain sits after it.
    const gain = spec.chain.gainDb
    const postMixStages = [
      mixCut,
      matchLoudness || spec.chain.loudnorm ? `loudnorm=I=${target}:TP=-1.5:LRA=11` : null,
      gain !== 0 ? `volume=${gain}dB` : null,
      gain > 0 ? LIMITER : null
    ].filter((stage): stage is string => stage !== null)
    const postMix = postMixStages.length > 0 ? `;[premix]${postMixStages.join(',')}[mix]` : ''
    const mixLabel = postMix ? '[premix]' : '[mix]'
    const filterGraph = ducking
      ? `[0:a]${primaryStage},${primaryNormalize},asplit=2[primary][primary_sc];` +
        `[1:a]${secondaryGainOrLoud}[secondary_pre];` +
        `[secondary_pre][primary_sc]sidechaincompress=` +
        `threshold=${thresholdLinear.toFixed(4)}:` +
        `ratio=${dp.ratio}:` +
        `attack=${dp.attackMs}:` +
        `release=${dp.releaseMs}[secondary_ducked];` +
        `[primary][secondary_ducked]${mix}${mixLabel}` +
        postMix
      : `[0:a]${primaryStage},${primaryNormalize}[primary];` +
        `[1:a]${secondaryGainOrLoud}[secondary];` +
        `[primary][secondary]${mix}${mixLabel}` +
        postMix
    args.push('-filter_complex', filterGraph, '-map', '[mix]')
  } else {
    args.push('-af', finalChain.filterPass2)
  }
  // Trim the pre-roll and post-roll off the preview.
  // simplification: a levelled second track (and Even volume when loudnorm
  // cannot use one constant gain) adapts from where reading starts, not from
  // 0:00, so deep into a long file the preview can sit up to about 1 dB from
  // the export. A longer pre-roll is the fix, at the cost of a slower preview.
  if (preview) args.push('-ss', preview.skipSec.toFixed(3), '-t', preview.lengthSec.toFixed(3))
  args.push(
    ...codecArgsFor(spec.format, spec.bitrate),
    '-ar',
    '48000',
    '-progress',
    'pipe:1',
    '-nostats',
    spec.outputPath
  )
  const discardPartial = await guardOutput(spec.outputPath)
  try {
    const total = preview ? preview.lengthSec : probe.duration
    await runFfmpegJob(args, spec.jobId, total, 'render', onProgress)
  } catch (err) {
    await discardPartial()
    throw err
  }
  onProgress({ jobId: spec.jobId, pass: 'render', percent: 100 })

  return {
    jobId: spec.jobId,
    outputPath: spec.outputPath,
    durationMs: Date.now() - startedAt,
    // With a second track the mix is still levelled, so nothing was skipped.
    loudnessSkipped: silent && !secondary
  }
}

// ─── T-145: preview files ─────────────────────────────────────────────────
// Main names every one and removes it: the next preview, `discard`, quit, and
// (after a crash) the launch sweep of imagii-preview in tempCleanup.ts.
const previewFiles = new Set<string>()
const previewJobs = new Set<string>()

/** Render the 15 seconds at the playhead exactly as the export would. */
export function runAudioPreview(
  spec: AudioPreviewSpec,
  onProgress: AudioProgressListener
): Promise<AudioPreviewResult> {
  return latched(spec.jobId, async () => {
    // Only the newest request matters.
    for (const jobId of previewJobs) cancelAudioJob(jobId)
    previewJobs.add(spec.jobId)
    try {
      const { duration } = await probeAudio(spec.sourcePath)
      const span = previewWindow(spec.startSec, duration, spec.chain.cutRegions)
      if (!span) {
        throw new Error(
          'Everything is marked to be removed, so there is nothing to hear. Click a mark to put a part back.'
        )
      }
      const dir = path.join(tmpdir(), PREVIEW_DIR_NAME)
      await mkdir(dir, { recursive: true })
      const outputPath = path.join(dir, `${nanoid(10)}.wav`)
      const { loudnessSkipped } = await exportAudio(
        { jobId: spec.jobId, sourcePath: spec.sourcePath, outputPath, chain: spec.chain, format: 'wav' },
        onProgress,
        span
      )
      if (isCancelled(spec.jobId)) {
        await unlink(outputPath).catch(() => {})
        throw new CancelledError()
      }
      // Listed before the last one goes, so a discard meanwhile finds it.
      previewFiles.add(outputPath)
      await removePreviewFiles(outputPath)
      return { jobId: spec.jobId, outputPath, startSec: span.startSec, loudnessSkipped }
    } finally {
      previewJobs.delete(spec.jobId)
    }
  })
}

async function removePreviewFiles(keep?: string): Promise<void> {
  for (const file of previewFiles) {
    if (file === keep) continue
    // One still held open (Windows) stays listed for the next try.
    await unlink(file).then(
      () => previewFiles.delete(file),
      (err: NodeJS.ErrnoException) => err.code === 'ENOENT' && previewFiles.delete(file)
    )
  }
}

/** Stop any preview being made and remove the files of finished ones. */
export function discardAudioPreview(): Promise<void> {
  for (const jobId of previewJobs) cancelAudioJob(jobId)
  return removePreviewFiles()
}

/**
 * Put `audioPath` on `videoPath`'s picture. `audioPath` is already the FINAL
 * audio: when the chain closed cut regions in it (it is shorter by their total
 * length), pass the same `cutRegions` here and the picture drops them too.
 *
 * T-82 — the two cases are different jobs:
 *  - No cuts: the picture is stream-copied (byte-cheap, untouched).
 *  - Cuts: the picture is cut with the SAME expression the audio was
 *    (`vselectForCuts`, built from the same list by the same builder), which
 *    needs a re-encode — select/setpts cannot run on copied packets.
 *    Settings match the other whole-file re-encodes (burn-in, reframe):
 *    libx264 medium, yuv420p, default CRF — no bitrate cap, so the file is
 *    not squeezed to a platform preset the user never chose; frame rate is
 *    the source's average, made constant first (T-111).
 *
 * `-shortest` stays on BOTH paths, and its job is not the one it used to
 * have. Before T-82 it papered over a mismatch: the audio was cut and the
 * picture was not, so it silently threw away the video's last N seconds
 * (N = the total cut length) while the sound ran N seconds ahead of the
 * picture. Now the cut picture and the cut audio are equal by construction
 * and `-shortest` hides nothing about the desync — the Layer 5 content reads
 * (burst positions, frame luma) are what prove that. A mix is as long as the
 * voice (amix `duration=first`), so what is left to trim is the
 * few-millisecond tail difference between a video and the audio track
 * extracted from it.
 */
export function runAudioMux(
  jobId: string,
  videoPath: string,
  audioPath: string,
  outputPath: string,
  onProgress: AudioProgressListener,
  cutRegions: CutRegion[] = []
): Promise<AudioJobResult> {
  return latched(jobId, () =>
    muxAudio(jobId, videoPath, audioPath, outputPath, onProgress, cutRegions)
  )
}

async function muxAudio(
  jobId: string,
  videoPath: string,
  audioPath: string,
  outputPath: string,
  onProgress: AudioProgressListener,
  cutRegions: CutRegion[]
): Promise<AudioJobResult> {
  const startedAt = Date.now()
  if (isCancelled(jobId)) throw new CancelledError()
  let pictureCut = vselectForCuts(cutRegions)
  if (pictureCut) {
    // An unreadable video is left for ffmpeg below to report.
    const fps = await probeVideo(videoPath).then((p) => p.fps, () => 0)
    // A header that claims 1000 fps is a timebase, not a frame rate.
    const rate = fps > 0 && fps <= 240 ? fps : 30
    // The literal is the even-dimension stage (T-107): yuv420p refuses odd sizes.
    pictureCut = `${vselectForCuts(cutRegions, rate)},scale=trunc(iw/2)*2:trunc(ih/2)*2`
  }
  const args = [
    '-y',
    '-i',
    videoPath,
    '-i',
    audioPath,
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    ...(pictureCut
      ? [
          '-vf',
          pictureCut,
          '-c:v',
          'libx264',
          '-preset',
          'medium',
          '-pix_fmt',
          'yuv420p',
          // `setpts` leaves the filter graph's output frame rate unknown, so
          // by default ffmpeg warns "No information about the input
          // framerate" and forces 25 fps CFR — duplicating frames, and
          // turning a 60 fps recording into a 25 fps one. Passthrough keeps
          // exactly the frames `select` kept, on the timestamps `setpts` gave.
          '-fps_mode',
          'passthrough'
        ]
      : ['-c:v', 'copy']),
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-shortest',
    // B7 fix (round 15): muxed MP4 also needs faststart so web players
    // (and most browser previewers) don't stall on the moov atom.
    '-movflags',
    '+faststart',
    '-progress',
    'pipe:1',
    '-nostats',
    outputPath
  ]
  // A stream-copy mux is instant and needs no bar; the re-encode is minutes
  // on a long recording, and the output is exactly as long as the (already
  // cut) audio.
  const total = pictureCut ? (await probeAudio(audioPath)).duration : 0
  const discardPartial = await guardOutput(outputPath)
  try {
    await runFfmpegJob(args, jobId, total, 'mux', onProgress)
  } catch (err) {
    await discardPartial()
    throw err
  }
  onProgress({ jobId, pass: 'mux', percent: 100 })
  return { jobId, outputPath, durationMs: Date.now() - startedAt }
}

/**
 * "Re-attach to video" (the Export panel's mux-back branch): render the
 * cleaned audio to an intermediate WAV beside the output, then mux it onto
 * the video's picture — cutting the picture wherever the chain cut the sound
 * (T-82; see runAudioMux).
 *
 * The WAV is an implementation detail of this one job (~0.7 GB per hour of
 * audio), so it dies with the job: removed after the mux on success AND on
 * any failure or cancel, whichever pass it came from. A `.cleaned.wav` that
 * was already there and that this run never opened is left alone (T-100). It lives here, in main,
 * rather than in the renderer, because only main can delete it on every exit
 * path — and because with mux-back OFF the exported audio file IS the
 * deliverable, which never goes through this function.
 */
export function runAudioReattach(
  spec: AudioMuxSpec,
  onProgress: AudioProgressListener
): Promise<AudioJobResult> {
  return latched(spec.jobId, () => reattachAudio(spec, onProgress))
}

async function reattachAudio(
  spec: AudioMuxSpec,
  onProgress: AudioProgressListener
): Promise<AudioJobResult> {
  const startedAt = Date.now()
  const tempAudioPath = `${spec.outputPath.replace(/\.mp4$/i, '')}.cleaned.wav`
  // The delete below must never be aimed at a file the job did not make. spec.outputPath cannot collide by construction
  // (the suffix differs); the two inputs can, if a file already sits there.
  assert(
    tempAudioPath !== spec.sourcePath && tempAudioPath !== spec.videoPath,
    `intermediate audio path ${tempAudioPath} would overwrite a file this job reads`
  )
  const discardIntermediate = await guardOutput(tempAudioPath)
  try {
    const { loudnessSkipped } = await runAudioExport(
      {
        jobId: spec.jobId,
        sourcePath: spec.sourcePath,
        outputPath: tempAudioPath,
        chain: spec.chain,
        format: 'wav'
      },
      onProgress
    )
    await runAudioMux(
      spec.jobId,
      spec.videoPath,
      tempAudioPath,
      spec.outputPath,
      onProgress,
      spec.chain.cutRegions
    )
    return {
      jobId: spec.jobId,
      outputPath: spec.outputPath,
      durationMs: Date.now() - startedAt,
      loudnessSkipped
    }
  } finally {
    await discardIntermediate()
  }
}

/**
 * Put a child spawned elsewhere (audio/extract.ts) in this registry, so
 * `cancelAudioJob(key)` and the before-quit sweep reach it. Returns the
 * function that takes it out again.
 */
export function trackAudioChild(key: string, child: ChildProcess): () => void {
  activeJobs.set(key, child)
  return () => {
    activeJobs.delete(key)
  }
}

export function cancelAudioJob(jobId: string): boolean {
  if (pendingJobs.has(jobId)) cancelledJobs.add(jobId)
  const child = activeJobs.get(jobId)
  if (!child) return false
  killAsCancelled(child)
  activeJobs.delete(jobId)
  return true
}

/**
 * M10 fix (round 15): take down every in-flight audio job at once. Used by
 * the app-level before-quit handler so a half-finished long export doesn't
 * keep an orphaned ffmpeg child alive after the window closes.
 */
export function cancelAllAudioJobs(): void {
  // A job still reading its source must not start ffmpeg after the sweep.
  for (const jobId of pendingJobs) cancelledJobs.add(jobId)
  for (const [, child] of activeJobs) killAsCancelled(child)
  activeJobs.clear()
  // T-145: synchronous, because the process is about to go.
  for (const file of previewFiles) {
    try {
      unlinkSync(file)
    } catch {
      /* in use or gone: the launch sweep has it */
    }
  }
  previewFiles.clear()
}
