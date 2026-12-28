import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { spawn } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, rm, readFile, readdir, writeFile } from 'node:fs/promises'
import { existsSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { ffmpegPath, ffprobePath } from '../../src/main/ffmpeg/paths'
import { runExportJob, cancelExportJob } from '../../src/main/ffmpeg/export'
import { runGifExport } from '../../src/main/ffmpeg/gif'
import {
  runAudioExport,
  runAudioMux,
  runAudioReattach,
  runAudioPreview,
  discardAudioPreview,
  cancelAudioJob
} from '../../src/main/audio/process'
import { probeVideo } from '../../src/main/ffmpeg/probe'
import { extractFrame } from '../../src/main/ffmpeg/frame'
import { probeAudio } from '../../src/main/audio/probe'
import {
  convertForImport,
  convertToMp4,
  cancelConverts,
  cancelImport,
  ConvertCancelledError
} from '../../src/main/ffmpeg/convert'
import { extractAudioFromVideo } from '../../src/main/audio/extract'
import { remuxWebm } from '../../src/main/ffmpeg/remux'
import { runReframe } from '../../src/main/ffmpeg/reframe'
import { runConcat, runPipComposite } from '../../src/main/ffmpeg/concat'
import { analyzeClipHook, findHighlights } from '../../src/main/ffmpeg/highlights'
import { runBurnIn, cancelBurnIn } from '../../src/main/sidecars/whisperManager'
import type {
  Clip,
  ExportJobSpec,
  PlatformId,
  TextOverlay,
  WatermarkSpec
} from '../../src/shared/clip'
import type { CustomPreset } from '../../src/shared/customPresets'
import {
  DEFAULT_CHAIN_SPEC,
  audioFileExtension,
  type AudioExportSpec,
  type ChainSpec
} from '../../src/shared/audio'
import { escapeSubtitlesPath } from '../../src/shared/captions'
import { ALL_PRESET_IDS, PLATFORM_PRESETS } from '../../src/main/ffmpeg/presets'
import { buildWatermark } from '../../src/shared/watermark'
import { buildKitQueue } from '../../src/renderer/src/modules/video-studio/clipKit'

/**
 * Layer 5: real-media integration tests.
 *
 * Every other test layer stops short of spawning ffmpeg. This one drives the
 * actual production job runners (runExportJob, runAudioExport, runGifExport,
 * runAudioMux) against tiny generated sources and asserts on the bytes that
 * come out — dimensions, codecs, faststart layout, loudness, duration. It is
 * the layer that catches "the filter string parses in a unit test but ffmpeg
 * rejects the graph at runtime".
 *
 * Run with: npm run test:media   (not part of `npm run verify` — see
 * vitest.integration.config.ts for why).
 */

let workDir = ''
let landscapeSrc = '' // 1920x1080 + stereo audio
let oddSrc = '' // 1919x1079 (odd dims) + audio
let portraitSrc = '' // 1080x1920 + audio
let noAudioSrc = '' // 1280x720, video only
let voiceWav = '' // 8s mono 44.1k tone bursts (speech stand-in)
let musicWav = '' // 8s stereo 44.1k constant 3 kHz tone (secondary stand-in)
// 640x480 @ 24fps, 20s. Every frame is a flat gray whose value encodes its
// own timestamp (luma = 12 * t), so any cut/concat output can be checked for
// "does this frame come from the second we asked for". Audio is a quiet
// 440 Hz bed with one unmistakable 1.5s burst at 10.0-11.5s.
let rampSrc = ''
// Flat green 640x360, video only — the PiP overlay fixture. A single flat
// color makes "is the overlay actually in the output" a pixel readback.
let pipOverlaySrc = ''
const PIP_OVERLAY_RGB: readonly [number, number, number] = [30, 223, 74]
// Flat mid-gray 1920x1080 + stereo audio — the drawtext fixture (T-51).
// Featureless on purpose: see the block comment on the drawtext describe.
let flatGraySrc = ''

function ff(args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args)
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (b) => (stdout += String(b)))
    child.stderr.on('data', (b) => (stderr += String(b)))
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve({ stdout, stderr })
      else reject(new Error(`ffmpeg exit ${code}: ${stderr.slice(-800)}`))
    })
  })
}

function ffprobeJson(file: string): Promise<{
  streams: Array<{
    codec_type: string
    codec_name?: string
    width?: number
    height?: number
    pix_fmt?: string
    sample_rate?: string
    channels?: number
    avg_frame_rate?: string
    nb_frames?: string
    sample_aspect_ratio?: string
    display_aspect_ratio?: string
    duration?: string
  }>
  format: { duration?: string; format_name?: string }
}> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffprobePath, [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      file
    ])
    let out = ''
    child.stdout.on('data', (b) => (out += String(b)))
    child.on('error', reject)
    child.on('close', (code) => {
      if (code !== 0) reject(new Error(`ffprobe exit ${code} for ${file}`))
      else resolve(JSON.parse(out))
    })
  })
}

/** moov atom must precede mdat for a faststart (streamable) MP4. */
async function assertFaststart(file: string): Promise<void> {
  const buf = await readFile(file)
  const moov = buf.indexOf('moov')
  const mdat = buf.indexOf('mdat')
  expect(moov, `moov atom present in ${path.basename(file)}`).toBeGreaterThan(-1)
  expect(mdat, `mdat atom present in ${path.basename(file)}`).toBeGreaterThan(-1)
  expect(moov, `moov before mdat (faststart) in ${path.basename(file)}`).toBeLessThan(mdat)
}

/** Integrated LUFS of a file, measured with ebur128. */
async function measureLufs(file: string): Promise<number> {
  const { stderr } = await ff([
    '-hide_banner',
    '-i',
    file,
    '-af',
    'ebur128=framelog=verbose',
    '-f',
    'null',
    '-'
  ])
  const m = stderr.match(/I:\s+(-?[\d.]+)\s+LUFS/g)
  if (!m || m.length === 0) throw new Error('no ebur128 summary found')
  const last = m[m.length - 1]
  const v = last.match(/(-?[\d.]+)/)
  if (!v) throw new Error('unparseable ebur128 summary')
  return Number(v[1])
}

/**
 * Mean volume (dB) of `file` in [start, start+len), band-passed around
 * `freqHz` so a single tone can be isolated out of a mix.
 */
async function bandMeanVolume(
  file: string,
  start: number,
  len: number,
  freqHz: number
): Promise<number> {
  const { stderr } = await ff([
    '-hide_banner',
    '-ss',
    String(start),
    '-t',
    String(len),
    '-i',
    file,
    '-af',
    `bandpass=f=${freqHz}:width_type=q:w=5,volumedetect`,
    '-f',
    'null',
    '-'
  ])
  const m = stderr.match(/mean_volume:\s*(-?[\d.]+)\s*dB/)
  if (!m) throw new Error('no volumedetect output')
  return Number(m[1])
}

/**
 * Raw pixel bytes of `crop` (an ffmpeg crop= argument) at `timeSec`, decoded
 * to `pixFmt`. Written to a scratch file rather than piped, because the `ff`
 * helper accumulates stdout as a string and would mangle binary.
 */
let pixelSampleSeq = 0
async function samplePixels(
  file: string,
  timeSec: number,
  crop: string,
  pixFmt: 'gray' | 'rgb24'
): Promise<Buffer> {
  const raw = path.join(workDir, `sample-${pixelSampleSeq++}.raw`)
  await ff([
    '-y',
    '-ss', String(timeSec),
    '-i', file,
    '-vf', `${crop},format=${pixFmt}`,
    '-frames:v', '1',
    '-f', 'rawvideo',
    raw
  ])
  return readFile(raw)
}

/** Mean luma (0-255) of a centered 8x8 patch — reads the ramp fixture's clock. */
async function meanLuma(file: string, timeSec: number): Promise<number> {
  const buf = await samplePixels(file, timeSec, 'crop=8:8:(iw-8)/2:(ih-8)/2', 'gray')
  let sum = 0
  for (const b of buf) sum += b
  return sum / buf.length
}

/** Mean R/G/B of the 2x2 patch whose top-left corner is (x, y). */
async function meanRgb(
  file: string,
  timeSec: number,
  x: number,
  y: number
): Promise<[number, number, number]> {
  const buf = await samplePixels(file, timeSec, `crop=2:2:${x}:${y}`, 'rgb24')
  const acc = [0, 0, 0]
  for (let i = 0; i < buf.length; i += 3) {
    acc[0] += buf[i] ?? 0
    acc[1] += buf[i + 1] ?? 0
    acc[2] += buf[i + 2] ?? 0
  }
  const n = buf.length / 3
  return [acc[0] / n, acc[1] / n, acc[2] / n] as [number, number, number]
}

/**
 * min / max / mean luma (0-255) over an arbitrary crop region of one frame.
 * On the flat-gray fixture an untouched region reports min === max, so a
 * spread is proof that something was painted there.
 */
async function regionLuma(
  file: string,
  timeSec: number,
  crop: string
): Promise<{ min: number; max: number; mean: number }> {
  const buf = await samplePixels(file, timeSec, crop, 'gray')
  let min = 255
  let max = 0
  let sum = 0
  for (const v of buf) {
    if (v < min) min = v
    if (v > max) max = v
    sum += v
  }
  return { min, max, mean: sum / buf.length }
}

/**
 * How many pixels in `crop` are unmistakably tinted toward `dominant`
 * (0=R, 1=G, 2=B) — that channel more than 60 levels above BOTH the others.
 * The gray fixture is achromatic by construction, so a region with no
 * coloured text scores exactly 0 and any nonzero count is glyph pixels that
 * carry the overlay's own `colorHex`.
 */
async function countTintedPixels(
  file: string,
  timeSec: number,
  crop: string,
  dominant: 0 | 1 | 2
): Promise<number> {
  const buf = await samplePixels(file, timeSec, crop, 'rgb24')
  let n = 0
  for (let i = 0; i + 2 < buf.length; i += 3) {
    const r = buf[i]
    const g = buf[i + 1]
    const b = buf[i + 2]
    const lead = dominant === 0 ? r : dominant === 1 ? g : b
    const rest = Math.max(dominant === 0 ? g : r, dominant === 2 ? g : b)
    if (lead - rest > 60) n++
  }
  return n
}

/**
 * Bounding box of the bright (> 128 luma) region of the WHOLE frame of `file`
 * at `timeSec` (`width` x `height` is the frame's known size, so a short read
 * fails loudly instead of measuring a different picture). The marker fixtures
 * (T-83, T-96) are black frames carrying a white square; a square that comes
 * out non-square was resampled by different factors on its two axes.
 */
async function brightBox(
  file: string,
  timeSec: number,
  width: number,
  height: number
): Promise<{ w: number; h: number; cx: number; cy: number }> {
  const buf = await samplePixels(file, timeSec, 'null', 'gray')
  expect(buf.length, 'the whole output frame was decoded').toBe(width * height)
  let minX = width
  let maxX = -1
  let minY = height
  let maxY = -1
  for (let i = 0; i < buf.length; i++) {
    if ((buf[i] ?? 0) <= 128) continue
    const x = i % width
    const y = (i - x) / width
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  expect(maxX, 'a bright marker exists in the output at all').toBeGreaterThan(-1)
  return { w: maxX - minX + 1, h: maxY - minY + 1, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 }
}

/**
 * Every filter name compiled into the bundled ffmpeg, parsed out of the
 * `-filters` table (`flags name in->out description`). Asking the binary
 * what it can do is the only way to tell a per-platform capability gap from
 * a bug in our own filter string.
 */
async function ffFilterNames(): Promise<Set<string>> {
  const { stdout } = await ff(['-hide_banner', '-filters'])
  const names = new Set<string>()
  for (const line of stdout.split('\n')) {
    const m = line.match(/^\s*[A-Z.]{3}\s+(\S+)\s+\S+->\S+/)
    if (m) names.add(m[1])
  }
  return names
}

/** Largest per-channel absolute difference between two RGB samples. */
function rgbDelta(
  a: readonly [number, number, number],
  b: readonly [number, number, number]
): number {
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]))
}

/**
 * Average PSNR (dB) between the same `crop` region of two same-size videos.
 * Identical regions report `inf`, normalized here to 99. Low PSNR means the
 * region genuinely differs; high means it is untouched.
 */
async function regionPsnr(fileA: string, fileB: string, crop: string): Promise<number> {
  const { stderr } = await ff([
    '-hide_banner',
    '-i', fileA,
    '-i', fileB,
    '-lavfi', `[0:v]${crop}[a];[1:v]${crop}[b];[a][b]psnr`,
    '-f', 'null',
    '-'
  ])
  const m = stderr.match(/average:\s*(inf|[\d.]+)/)
  if (!m) throw new Error(`no psnr summary for ${path.basename(fileA)}`)
  return m[1] === 'inf' ? 99 : Number(m[1])
}

/**
 * Decode every stream of `file` to /dev/null and report how much raw output
 * each produced. `-xerror` turns any decode error into a non-zero exit, so
 * `ff` rejects; a non-zero audio figure proves the audio stream really
 * decoded rather than merely being listed by ffprobe.
 */
async function decodeSizes(file: string): Promise<{ videoKiB: number; audioKiB: number }> {
  const { stderr } = await ff(['-hide_banner', '-xerror', '-i', file, '-f', 'null', '-'])
  // Both unit spellings, deliberately: ffmpeg 7 prints the decode summary
  // as `KiB` (IEC), ffmpeg 6 as `kB` — and ffmpeg-static ships 7.0.2 on
  // linux but 6.1.1 (gyan.dev) on win32, the shipping platform. Both mean
  // 1024 bytes here; the v1.5.0 release run (the only win32 execution of
  // this suite) caught the 7-only regex returning "no decode summary" for
  // every PiP/concat output. Same per-platform-builder split documented in
  // shared/mediaFormats.ts.
  const v = stderr.match(/video:\s*(\d+)\s*[kK]i?B/)
  const a = stderr.match(/audio:\s*(\d+)\s*[kK]i?B/)
  if (!v || !a) throw new Error(`no decode summary for ${path.basename(file)}`)
  return { videoKiB: Number(v[1]), audioKiB: Number(a[1]) }
}

/**
 * Count the ebur128 momentary-loudness samples ffmpeg prints for a window,
 * using `framelog=info` — the setting that actually reaches stderr at the
 * default log level. Used to prove the highlight fixtures carry a real
 * loudness contrast independent of what highlights.ts manages to parse.
 */
async function momentaryLoudness(
  file: string,
  startSec: number,
  lenSec: number
): Promise<number[]> {
  const { stderr } = await ff([
    '-hide_banner',
    '-ss', String(startSec),
    '-t', String(lenSec),
    '-i', file,
    '-vn',
    '-af', 'ebur128=metadata=1:framelog=info:peak=true',
    '-f', 'null',
    '-'
  ])
  const out: number[] = []
  const re = /M:\s*(-?[\d.]+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(stderr)) !== null) {
    const v = Number(m[1])
    if (Number.isFinite(v)) out.push(v)
  }
  return out
}

function makeClip(overrides: Partial<Clip> = {}): Clip {
  return {
    id: 'clip1',
    name: 'test clip',
    startSec: 1,
    endSec: 4,
    cropRect: null,
    textOverlays: [],
    selectedPresets: ['youtube'],
    ...overrides
  }
}

function makeJob(
  sourcePath: string,
  preset: PlatformId,
  clip: Clip,
  jobId: string
): ExportJobSpec {
  return { jobId, sourcePath, outDir: workDir, clip, preset }
}

/** The stand-in box, in the same band the glyphs it replaces would occupy. */
const STAND_IN_BOX_W = 200
const STAND_IN_BOX_H = 120

/**
 * T-74 — run a REAL export with `drawtext` swapped for `drawbox`.
 *
 * The bundled linux ffmpeg has no drawtext (see the T-51 block), so the one
 * thing a text overlay's `enable` window can be proven against on this
 * platform is a filter every build has. The swap is the filter NAME and
 * nothing else: the chain is still whatever the production `buildVideoFilter`
 * returned, the `enable` expression is carried across byte for byte, the box
 * takes the x/y and the colour out of the drawtext string it replaces, and
 * the command around it — above all the `-ss` before `-i` that makes the
 * graph's clock clip-relative — is `runExportJob`'s own. A regression in
 * either half fails the tests that use this; a hand-written ffmpeg command in
 * the test would only ever prove what ffmpeg does, not what we ask it.
 */
async function exportWithDrawboxStandIn(job: ExportJobSpec): Promise<string> {
  vi.resetModules()
  vi.doMock('../../src/main/ffmpeg/filters', async () => {
    const real = await vi.importActual<typeof import('../../src/main/ffmpeg/filters')>(
      '../../src/main/ffmpeg/filters'
    )
    return {
      ...real,
      buildVideoFilter: (...args: Parameters<typeof real.buildVideoFilter>): string => {
        const chain = real.buildVideoFilter(...args)
        let swapped = 0
        const standIn = chain.replace(
          /drawtext=([\s\S]*?):x=(-?\d+):y=(-?\d+):enable='(between\(t,[-\d.]+,[-\d.]+\))'/g,
          (_all: string, head: string, x: string, y: string, enable: string): string => {
            const color = /fontcolor=([^:]+)/.exec(head)
            if (!color) throw new Error(`drawbox stand-in: no fontcolor in "${head}"`)
            swapped += 1
            return `drawbox=x=${x}:y=${y}:w=${STAND_IN_BOX_W}:h=${STAND_IN_BOX_H}:color=${color[1]}@1:t=fill:enable='${enable}'`
          }
        )
        const expected = args[0].textOverlays.length
        if (swapped !== expected) {
          throw new Error(
            `drawbox stand-in: swapped ${swapped} of ${expected} overlays in "${chain}"`
          )
        }
        return standIn
      }
    }
  })
  try {
    const { runExportJob: run } = await import('../../src/main/ffmpeg/export')
    const res = await run(job, () => {})
    return res.outputPath
  } finally {
    vi.doUnmock('../../src/main/ffmpeg/filters')
    vi.resetModules()
  }
}

beforeAll(async () => {
  workDir = await mkdtemp(path.join(os.tmpdir(), 'imagii-media-'))

  landscapeSrc = path.join(workDir, 'land.mp4')
  await ff([
    '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=6',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=6',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-ac', '2', '-shortest', landscapeSrc
  ])

  // Odd-dimension source: yuv444p lets libx264 encode 1919x1079 so we can
  // prove the even() crop handling end-to-end.
  oddSrc = path.join(workDir, 'odd.mp4')
  await ff([
    '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=1919x1079:rate=30:duration=4',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=4',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv444p',
    '-c:a', 'aac', '-shortest', oddSrc
  ])

  portraitSrc = path.join(workDir, 'portrait.mp4')
  await ff([
    '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:rate=30:duration=4',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=4',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest', portraitSrc
  ])

  noAudioSrc = path.join(workDir, 'noaudio.mp4')
  await ff([
    '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=4',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    noAudioSrc
  ])

  // Primary: 300 Hz bursts — on 0-2s and 4-6s, silent 2-4s and 6-8s. Noisy
  // enough for denoise/loudnorm to have something to chew on.
  voiceWav = path.join(workDir, 'voice.wav')
  await ff([
    '-y',
    '-f', 'lavfi',
    '-i',
    "sine=frequency=300:sample_rate=44100:duration=8,volume='if(lt(mod(t,4),2),1,0.001)':eval=frame",
    voiceWav
  ])

  // Secondary: constant 3 kHz tone, isolable with a bandpass.
  musicWav = path.join(workDir, 'music.wav')
  await ff([
    '-y',
    '-f', 'lavfi', '-i', 'sine=frequency=3000:sample_rate=44100:duration=8',
    '-ac', '2', musicWav
  ])

  // Self-timestamping source: geq paints every frame a flat gray equal to
  // 12 * T, so meanLuma(file, t) reads back the second that frame came from.
  // That turns "did the cut/concat start where we asked" into an arithmetic
  // assertion instead of an eyeball. Deliberately 640x480 @ 24 fps mono
  // 44.1k — every property differs from the 1280x720 @ 30 fps stereo 48k
  // shape the concat runner normalizes to.
  rampSrc = path.join(workDir, 'ramp.mp4')
  await ff([
    '-y',
    '-f', 'lavfi',
    '-i', "color=c=black:s=640x480:r=24:d=20,format=gray,geq=lum='clip(12*T,0,255)'",
    '-f', 'lavfi',
    '-i',
    "sine=frequency=440:sample_rate=44100:duration=20,volume='if(between(t,10,11.5),1,0.02)':eval=frame",
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-ac', '1', '-shortest', rampSrc
  ])

  // PiP overlay: flat green, no audio (a real webcam feed is a separate
  // file; the composite maps audio from input 0 only).
  pipOverlaySrc = path.join(workDir, 'pip-overlay.mp4')
  await ff([
    '-y',
    '-f', 'lavfi', '-i', 'color=c=0x1fe04a:size=640x360:rate=30:duration=6',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    pipOverlaySrc
  ])

  // T-51: featureless mid-gray at the youtube preset's own geometry, so the
  // export's crop/scale stage is a no-op and the ONLY thing that can change
  // a pixel is drawtext. Every other fixture here is testsrc2, whose busy
  // pattern makes x264 re-allocate bits the moment a watermark appears — on
  // that, "the rest of the frame is untouched" can only ever be a PSNR band.
  // On flat frames an untouched region re-encodes bit-identically (measured
  // on a control render: min == max == 128 in all four quadrants), which
  // turns it into an exact assertion.
  // 6 s rather than the 4 s it was: since T-74 every clip cut from it starts
  // at CLIP_START = 2, which is the whole point of that block.
  flatGraySrc = path.join(workDir, 'flat-gray.mp4')
  await ff([
    '-y',
    '-f', 'lavfi', '-i', 'color=c=0x808080:size=1920x1080:rate=30:duration=6',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=6',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-ac', '2', '-shortest', flatGraySrc
  ])
}, 240_000)

afterAll(async () => {
  if (workDir) await rm(workDir, { recursive: true, force: true })
})

describe('video export presets (real ffmpeg)', () => {
  it.each(ALL_PRESET_IDS)('%s preset produces upload-ready mp4', async (presetId) => {
    const preset = PLATFORM_PRESETS[presetId]
    const clip = makeClip({ selectedPresets: [presetId] })
    const res = await runExportJob(makeJob(landscapeSrc, presetId, clip, `job-${presetId}`), () => {})
    expect(existsSync(res.outputPath)).toBe(true)

    const info = await ffprobeJson(res.outputPath)
    const v = info.streams.find((s) => s.codec_type === 'video')
    const a = info.streams.find((s) => s.codec_type === 'audio')
    expect(v?.codec_name).toBe('h264')
    expect(v?.pix_fmt).toBe('yuv420p')
    expect(v?.width).toBe(preset.width)
    expect(v?.height).toBe(preset.height)
    expect(a?.codec_name).toBe('aac')
    const dur = Number(info.format.duration)
    expect(dur).toBeGreaterThan(2.5)
    expect(dur).toBeLessThan(3.6)
    await assertFaststart(res.outputPath)
  })

  // T-119: every preset forced `-r 30`, so a 60 fps gameplay capture lost
  // every other frame on the way out.
  it('a 60 fps source exports at 60 fps, and a 24 fps one stays at 24', async () => {
    for (const rate of [60, 24]) {
      const src = path.join(workDir, `rate-${rate}.mp4`)
      await ff([
        '-y',
        '-f', 'lavfi', '-i', `testsrc2=size=640x360:rate=${rate}:duration=2`,
        '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', src
      ])
      const clip = makeClip({ startSec: 0, endSec: 2 })
      const res = await runExportJob(makeJob(src, 'youtube', clip, `job-rate-${rate}`), () => {})
      const info = await ffprobeJson(res.outputPath)
      const v = info.streams.find((s) => s.codec_type === 'video') as { r_frame_rate?: string }
      expect(v.r_frame_rate, `${rate} fps in`).toBe(`${rate}/1`)
    }
  }, 120_000)

  // T-119: the kit's thumbnails ignored the clip's crop and came out at the
  // source's own size.
  it('a kit thumbnail is 1280x720 and shows the cropped picture', async () => {
    const src = path.join(workDir, 'thumb-src.mp4')
    // Left half red, right half white; a crop of the left half must have no white.
    await ff([
      '-y',
      '-f', 'lavfi', '-i', 'color=c=red:size=640x360:rate=30:duration=2',
      '-vf', 'drawbox=x=320:y=0:w=320:h=360:color=white:t=fill',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', src
    ])
    const out = path.join(workDir, 'thumb.jpg')
    await extractFrame(src, 1, out, {
      cropRect: { x: 0, y: 0, w: 0.5, h: 1 },
      width: 1280,
      height: 720
    })
    const v = (await ffprobeJson(out)).streams.find((s) => s.codec_type === 'video')
    expect([v?.width, v?.height]).toEqual([1280, 720])
    // The 320x360 crop fits as 640x720, pillarboxed: centre is red, sides black.
    // Read the whole frame: `-ss` on a still image yields no picture at all.
    const raw = path.join(workDir, 'thumb.raw')
    await ff(['-y', '-i', out, '-pix_fmt', 'rgb24', '-f', 'rawvideo', raw])
    const pixels = await readFile(raw)
    const at = (x: number, y: number): number[] => [...pixels.subarray((y * 1280 + x) * 3).subarray(0, 3)]
    const [r, g] = at(640, 360)
    expect(r).toBeGreaterThan(200)
    expect(g).toBeLessThan(60)
    expect(at(100, 360)[0]).toBeLessThan(30)
  }, 120_000)

  it('survives an odd-dimension source (1919x1079)', async () => {
    const clip = makeClip()
    const res = await runExportJob(makeJob(oddSrc, 'youtube', clip, 'job-odd'), () => {})
    const info = await ffprobeJson(res.outputPath)
    const v = info.streams.find((s) => s.codec_type === 'video')
    expect(v?.width).toBe(1920)
    expect(v?.height).toBe(1080)
    expect(v?.pix_fmt).toBe('yuv420p')
  })

  it('auto-crops portrait source to landscape preset', async () => {
    const clip = makeClip({ startSec: 0.5, endSec: 3 })
    const res = await runExportJob(makeJob(portraitSrc, 'youtube', clip, 'job-p2l'), () => {})
    const info = await ffprobeJson(res.outputPath)
    const v = info.streams.find((s) => s.codec_type === 'video')
    expect(v?.width).toBe(1920)
    expect(v?.height).toBe(1080)
  })

  it('an auto-crop that cannot land on the exact target aspect still ships square pixels', async () => {
    // T-65. `autoCropForAspect` snaps the crop to even pixels, so a 16:9
    // target off a 1080x1920 source crops 1080x606 — 1.7822:1, not
    // 1.7778:1. `scale` alone preserves the SOURCE display aspect, so
    // ffmpeg banked that ~0.25% as SAR 405:404 and every player stretched
    // the "1920x1080" upload back to 1.782:1. Same disease T-12 fixed in
    // runReframe, one table over; only a real encode can see it, which is
    // why it survived every string-shape unit test on this path.
    const clip = makeClip({ startSec: 0.5, endSec: 3 })
    const res = await runExportJob(makeJob(portraitSrc, 'youtube', clip, 'job-p2l-sar'), () => {})
    const info = await ffprobeJson(res.outputPath)
    const v = info.streams.find((s) => s.codec_type === 'video')
    expect(v?.width).toBe(1920)
    expect(v?.height).toBe(1080)
    expect(v?.sample_aspect_ratio).toBe('1:1')
    expect(v?.display_aspect_ratio).toBe('16:9')
  })

  it('speed 2x halves output duration and keeps audio in sync', async () => {
    const clip = makeClip({ speedMultiplier: 2, startSec: 0, endSec: 4 })
    const res = await runExportJob(makeJob(landscapeSrc, 'youtube', clip, 'job-speed'), () => {})
    const info = await ffprobeJson(res.outputPath)
    const dur = Number(info.format.duration)
    expect(dur).toBeGreaterThan(1.6)
    expect(dur).toBeLessThan(2.4)
    expect(info.streams.some((s) => s.codec_type === 'audio')).toBe(true)
  })

  it('speed change on a source with no audio stream still exports', async () => {
    const clip = makeClip({ speedMultiplier: 2, startSec: 0, endSec: 3 })
    const res = await runExportJob(makeJob(noAudioSrc, 'youtube', clip, 'job-speed-noaudio'), () => {})
    const info = await ffprobeJson(res.outputPath)
    const dur = Number(info.format.duration)
    expect(dur).toBeGreaterThan(1.2)
    expect(dur).toBeLessThan(1.8)
  })

  it('autoZoom export keeps the preset dimensions on a portrait preset', async () => {
    const clip = makeClip({ autoZoom: true, selectedPresets: ['tiktok'] })
    const res = await runExportJob(makeJob(landscapeSrc, 'tiktok', clip, 'job-zoom'), () => {})
    const info = await ffprobeJson(res.outputPath)
    const v = info.streams.find((s) => s.codec_type === 'video')
    expect(v?.width).toBe(1080)
    expect(v?.height).toBe(1920)
    // T-65: this is the auto-crop path too (1920x1080 -> 9:16 snaps to a
    // 606x1080 crop), and zoompan runs AFTER the setsar. Pin square pixels
    // here so a filter appended past the scale can't undo them.
    expect(v?.sample_aspect_ratio).toBe('1:1')
  })

  it('autoZoom export succeeds on a landscape preset too', async () => {
    // Pre-round-18 the zoompan expression used a `t` variable that doesn't
    // exist in zoompan's evaluator, so EVERY autoZoom export failed — this
    // pins the fixed `time`-based expression against real ffmpeg.
    const clip = makeClip({ autoZoom: true })
    const res = await runExportJob(makeJob(landscapeSrc, 'youtube', clip, 'job-zoom-land'), () => {})
    const info = await ffprobeJson(res.outputPath)
    const v = info.streams.find((s) => s.codec_type === 'video')
    expect(v?.width).toBe(1920)
    expect(v?.height).toBe(1080)
  })

  it('hypeShake export succeeds and keeps preset dimensions', async () => {
    const clip = makeClip({ hypeShake: true })
    const res = await runExportJob(makeJob(landscapeSrc, 'youtube', clip, 'job-shake'), () => {})
    const info = await ffprobeJson(res.outputPath)
    const v = info.streams.find((s) => s.codec_type === 'video')
    expect(v?.width).toBe(1920)
    expect(v?.height).toBe(1080)
  })

  it('color grade + custom crop rect export succeeds', async () => {
    const clip = makeClip({
      cropRect: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 },
      colorGrade: { brightness: 0.05, contrast: 1.1, saturation: 1.2, temperature: 0.3 }
    })
    const res = await runExportJob(makeJob(landscapeSrc, 'youtube', clip, 'job-grade'), () => {})
    const info = await ffprobeJson(res.outputPath)
    const v = info.streams.find((s) => s.codec_type === 'video')
    expect(v?.width).toBe(1920)
    expect(v?.height).toBe(1080)
  })
})

/**
 * T-83 — a manual crop is the new source frame, so nothing is ever stretched.
 *
 * The bug shipped with every dimension right: `buildVideoFilter` applied
 * `clip.cropRect` verbatim and then `scale` forced the preset's exact WxH, so
 * a 4:3 crop exported to Reels came out 1080x1920 with the picture squeezed
 * ~2.4x tall. ffprobe saw nothing wrong — a stretched file is a valid file.
 * The only instrument that can tell is a marker whose true shape is known.
 *
 * The fixtures are black frames carrying one white SQUARE, centered where
 * every crop below is centered. A square that comes out non-square was
 * resampled by different factors on its two axes, which is the definition of
 * a stretch; and because the square sits at the crop's centre, a sub-crop
 * that was centered keeps it at the output's centre (a sub-crop taken from
 * the corner would not). The output frame is decoded whole and the marker's
 * bounding box is measured from the pixels: no filter string is read, so the
 * test cannot agree with a wrong implementation about what it should say.
 *
 * Rect fractions carry a quarter-pixel nudge (`px(480, 1920)`) because
 * `cropToFilter` floors to an even pixel, and a fraction like 960 / 1080
 * lands a hair under 960 in floating point and would floor to 958.
 */
describe('manual crop exported to a mismatched preset (real ffmpeg, T-83)', () => {
  const MARKER = 160
  let markerSrc = '' // 1920x1080, marker centered at (960, 540)
  let oddMarkerSrc = '' // 1919x1079 yuv444p, same marker — odd source dimensions

  const px = (pixels: number, of: number): number => (pixels + 0.25) / of
  const cropOf = (x: number, y: number, w: number, h: number, srcW = 1920, srcH = 1080) => ({
    x: px(x, srcW),
    y: px(y, srcH),
    w: px(w, srcW),
    h: px(h, srcH)
  })

  beforeAll(async () => {
    markerSrc = path.join(workDir, 'marker.mp4')
    await ff([
      '-y',
      '-f', 'lavfi',
      '-i', `color=c=black:s=1920x1080:r=30:d=3,drawbox=x=880:y=460:w=${MARKER}:h=${MARKER}:color=white:t=fill`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', markerSrc
    ])
    oddMarkerSrc = path.join(workDir, 'marker-odd.mp4')
    await ff([
      '-y',
      '-f', 'lavfi',
      '-i', `color=c=black:s=1919x1079:r=30:d=3,format=yuv444p,drawbox=x=880:y=460:w=${MARKER}:h=${MARKER}:color=white:t=fill`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv444p', oddMarkerSrc
    ])
  }, 60_000)

  /** Bounding box of the bright (> 128 luma) region of the output's frame at 0.5 s. */
  const markerBox = (file: string, width: number, height: number) =>
    brightBox(file, 0.5, width, height)

  const CASES: ReadonlyArray<{
    label: string
    src: () => string
    srcW: number
    srcH: number
    /** The user's crop, in source pixels, centered on the marker. */
    crop: [number, number, number, number]
    preset: PlatformId
    /** The side of the marker once the crop's full width or height has been
     *  mapped onto the preset (derived by hand, not from the filter). */
    expectedMarker: number
  }> = [
    {
      // 4:3 crop -> 9:16 preset. The sub-crop is the crop's full height
      // (720 px) mapped onto 1920 px: 160 * 1920 / 720.
      label: '4:3 crop -> Reels',
      src: () => markerSrc,
      srcW: 1920,
      srcH: 1080,
      crop: [480, 180, 960, 720],
      preset: 'reels',
      expectedMarker: (MARKER * 1920) / 720
    },
    {
      // 9:16 crop -> 16:9 preset. The sub-crop is the crop's full width
      // (540 px) mapped onto 1920 px: 160 * 1920 / 540.
      label: '9:16 crop -> YouTube',
      src: () => markerSrc,
      srcW: 1920,
      srcH: 1080,
      crop: [690, 60, 540, 960],
      preset: 'youtube',
      expectedMarker: (MARKER * 1920) / 540
    },
    {
      // 1:1 crop -> 16:9 preset: a square crop is the worst case for a
      // stretch (1.78x on one axis).
      label: '1:1 crop -> X / Twitter',
      src: () => markerSrc,
      srcW: 1920,
      srcH: 1080,
      crop: [420, 0, 1080, 1080],
      preset: 'twitter',
      expectedMarker: (MARKER * 1280) / 1080
    },
    {
      // The control, and the identity the fix must not disturb: a crop that
      // already has the preset's shape is scaled and nothing else. Green on
      // the old code too; it is here so a fix that "solves" the mismatch by
      // cropping everything cannot pass.
      label: '16:9 crop -> YouTube (matching shape, untouched)',
      src: () => markerSrc,
      srcW: 1920,
      srcH: 1080,
      crop: [480, 270, 960, 540],
      preset: 'youtube',
      expectedMarker: (MARKER * 1920) / 960
    },
    {
      // Odd source dimensions: every crop in the chain has to land on an even
      // pixel or libx264 refuses the frame. 4:3 crop -> Reels again.
      label: '4:3 crop of an odd-sized source -> Reels',
      src: () => oddMarkerSrc,
      srcW: 1919,
      srcH: 1079,
      crop: [480, 180, 960, 720],
      preset: 'reels',
      expectedMarker: (MARKER * 1920) / 720
    }
  ]

  it.each(CASES)(
    '$label keeps the marker square, centered, and at the right scale',
    async ({ src, srcW, srcH, crop, preset, expectedMarker }) => {
      const clip = makeClip({
        startSec: 0,
        endSec: 2,
        cropRect: cropOf(crop[0], crop[1], crop[2], crop[3], srcW, srcH),
        selectedPresets: [preset]
      })
      const res = await runExportJob(
        makeJob(src(), preset, clip, `job-t83-${preset}-${crop[2]}x${crop[3]}-${srcW}`),
        () => {}
      )
      const target = PLATFORM_PRESETS[preset]
      const info = await ffprobeJson(res.outputPath)
      const v = info.streams.find((s) => s.codec_type === 'video')
      expect(v?.width).toBe(target.width)
      expect(v?.height).toBe(target.height)
      expect(v?.sample_aspect_ratio).toBe('1:1')

      const box = await markerBox(res.outputPath, target.width, target.height)
      const message = `marker came out ${box.w}x${box.h} (expected a ${Math.round(expectedMarker)}px square)`
      // The squareness is the point: a stretch scales the two axes differently.
      expect(box.w / box.h, message).toBeGreaterThan(0.97)
      expect(box.w / box.h, message).toBeLessThan(1.03)
      expect(box.w, message).toBeGreaterThan(expectedMarker * 0.97)
      expect(box.w, message).toBeLessThan(expectedMarker * 1.03)
      // A centered sub-crop of a crop centered on the marker keeps it central.
      expect(Math.abs(box.cx - target.width / 2), 'marker horizontal offset from centre').toBeLessThan(8)
      expect(Math.abs(box.cy - target.height / 2), 'marker vertical offset from centre').toBeLessThan(8)
    },
    120_000
  )
})

/**
 * T-96 — a clip cropped in the editor is cropped in the compilation and the GIF.
 *
 * Compile and GIF export took only a clip's start and end, so a clip the user
 * cropped to 9:16 for a vertical post came out at the full frame in both,
 * silently: the file opened, played and was the size it was asked to be. T-83
 * made the crop the frame an export starts from; these two runners now take the
 * crop through that same chain (`cropToFrame`, filters.ts).
 *
 * The fixture is a black 1920x1080 frame carrying a RED block that every crop
 * below excludes (x 100-300, y 100-300; the crops all start at x >= 480) and a
 * white SQUARE at the centre of every crop. "Honored" is therefore three
 * pixel facts, none of which reads a filter string: the red is gone (its
 * colour is not in the output at all), the white square is still SQUARE (a crop
 * that was stretched to fit would not be), and it has the hand-derived size
 * (the crop's full width, or the crop's shape, mapped onto the output). Each
 * case carries its control — the same source uncropped, where the red block IS
 * in the output — so a test that passes because the red was never visible
 * cannot.
 */
describe('a cropped clip compiled or GIF\'d keeps its crop (real ffmpeg, T-96)', () => {
  const MARKER = 160
  let src = '' // 1920x1080, 4 s: red block top-left, white MARKER square at the centre
  let fourThreeSrc = '' // 640x480, 3 s: white 120 px square at the centre

  const px = (pixels: number, of: number): number => (pixels + 0.25) / of
  const cropOf = (x: number, y: number, w: number, h: number, srcW = 1920, srcH = 1080) => ({
    x: px(x, srcW),
    y: px(y, srcH),
    w: px(w, srcW),
    h: px(h, srcH)
  })
  /** Pixels strongly red — R more than 60 levels above both G and B. */
  const redPixels = (file: string, timeSec: number): Promise<number> =>
    countTintedPixels(file, timeSec, 'null', 0)

  beforeAll(async () => {
    src = path.join(workDir, 't96-marker.mp4')
    await ff([
      '-y',
      '-f', 'lavfi',
      '-i',
      `color=c=black:s=1920x1080:r=30:d=4,drawbox=x=100:y=100:w=200:h=200:color=red:t=fill,drawbox=x=880:y=460:w=${MARKER}:h=${MARKER}:color=white:t=fill`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', src
    ])
    fourThreeSrc = path.join(workDir, 't96-four-three.mp4')
    await ff([
      '-y',
      '-f', 'lavfi',
      '-i', 'color=c=black:s=640x480:r=30:d=3,drawbox=x=260:y=180:w=120:h=120:color=white:t=fill',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', fourThreeSrc
    ])
  }, 60_000)

  // A crop centered on the marker, in source pixels, and what the marker
  // becomes in a 1280x720 compilation: the user's crop, cut to the
  // compilation's 16:9 (T-83's second stage), scaled to 1280 wide.
  const COMPILE_CASES: ReadonlyArray<{
    label: string
    crop: [number, number, number, number]
    /** Hand-derived: the cut's full width maps onto 1280 px. */
    expectedMarker: number
  }> = [
    // 4:3 crop -> cut to its widest 16:9 (960 x 540) -> 960 px onto 1280.
    { label: '4:3 crop', crop: [480, 180, 960, 720], expectedMarker: (MARKER * 1280) / 960 },
    // 9:16 crop -> cut to a 540 x 304 strip -> 540 px onto 1280.
    { label: '9:16 crop', crop: [690, 60, 540, 960], expectedMarker: (MARKER * 1280) / 540 },
    // The control for the chain's second stage: already 16:9, so it is only scaled.
    {
      label: '16:9 crop (the shape already matches)',
      crop: [480, 270, 960, 540],
      expectedMarker: (MARKER * 1280) / 960
    }
  ]

  it.each(COMPILE_CASES)(
    'compile: a $label segment leaves the red block out and stays square; the uncropped segment beside it keeps both',
    async ({ crop, expectedMarker }) => {
      const { outputPath } = await runConcat({
        jobId: `t96-compile-${crop[2]}x${crop[3]}`,
        sourcePath: src,
        outDir: workDir,
        segments: [
          { startSec: 0, endSec: 1.5, name: 'cropped', cropRect: cropOf(...crop) },
          { startSec: 2, endSec: 3.5, name: 'whole' }
        ],
        fadeMs: 0,
        width: 1280,
        height: 720
      })
      const info = await ffprobeJson(outputPath)
      const v = info.streams.find((s) => s.codec_type === 'video')
      expect([v?.width, v?.height]).toEqual([1280, 720])
      expect(v?.sample_aspect_ratio).toBe('1:1')

      // Segment 1 (output 0-1.5 s): cropped. The red is not in the frame at all.
      const croppedRed = await redPixels(outputPath, 0.5)
      expect(croppedRed, `the crop excludes the red block, but ${croppedRed} red pixels came out`).toBe(0)
      const box = await brightBox(outputPath, 0.5, 1280, 720)
      const message = `marker came out ${box.w}x${box.h} (expected a ${Math.round(expectedMarker)}px square)`
      expect(box.w / box.h, message).toBeGreaterThan(0.97)
      expect(box.w / box.h, message).toBeLessThan(1.03)
      expect(box.w, message).toBeGreaterThan(expectedMarker * 0.97)
      expect(box.w, message).toBeLessThan(expectedMarker * 1.03)
      expect(Math.abs(box.cx - 640), 'marker horizontal offset from centre').toBeLessThan(8)
      expect(Math.abs(box.cy - 360), 'marker vertical offset from centre').toBeLessThan(8)

      // Segment 2 (output 1.5-3 s): no crop, so the whole frame, red block
      // included — the control that makes the absence above mean something.
      const wholeRed = await redPixels(outputPath, 2.5)
      expect(wholeRed, 'the uncropped segment still has its red block').toBeGreaterThan(5000)
      const whole = await brightBox(outputPath, 2.5, 1280, 720)
      expect(whole.w / whole.h).toBeGreaterThan(0.97)
      expect(whole.w / whole.h).toBeLessThan(1.03)
      expect(whole.w).toBeGreaterThan(((MARKER * 1280) / 1920) * 0.97)
      expect(whole.w).toBeLessThan(((MARKER * 1280) / 1920) * 1.03)
    },
    120_000
  )

  it('compile: a segment that is not 16:9 and has no crop is cut to the compilation\'s shape, not stretched', async () => {
    // The same chain with the whole source as the frame (T-83's no-crop path):
    // 640x480 is cut to its widest 16:9 (640 x 360) and doubled. A plain
    // `scale=1280:720` — what this runner did — made the 120 px square
    // 240 wide by 180 tall.
    const { outputPath } = await runConcat({
      jobId: 't96-compile-uncropped-43',
      sourcePath: fourThreeSrc,
      outDir: workDir,
      segments: [{ startSec: 0, endSec: 2, name: 'whole' }],
      fadeMs: 0,
      width: 1280,
      height: 720
    })
    const box = await brightBox(outputPath, 0.5, 1280, 720)
    const message = `marker came out ${box.w}x${box.h} (expected a 240px square)`
    expect(box.w / box.h, message).toBeGreaterThan(0.97)
    expect(box.w / box.h, message).toBeLessThan(1.03)
    expect(box.w, message).toBeGreaterThan(240 * 0.97)
    expect(box.w, message).toBeLessThan(240 * 1.03)
  }, 120_000)

  // The GIF keeps the crop's own shape: there is no preset to cut it to, so the
  // chain stops after the user's crop and `scale=<width>:-1` sizes it.
  const GIF_CASES: ReadonlyArray<{
    label: string
    crop: [number, number, number, number]
    /** The crop's shape at the requested 320 px width. */
    size: [number, number]
  }> = [
    { label: '4:3 crop', crop: [480, 180, 960, 720], size: [320, 240] },
    { label: '9:16 crop', crop: [690, 60, 540, 960], size: [320, 569] }
  ]

  it.each(GIF_CASES)(
    'gif: a $label comes out in the crop\'s shape without the red block, and the uncropped GIF beside it keeps both',
    async ({ crop, size }) => {
      const cropped = await runGifExport({
        jobId: `t96-gif-${crop[2]}x${crop[3]}`,
        sourcePath: src,
        outDir: workDir,
        clip: makeClip({ startSec: 0, endSec: 2, cropRect: cropOf(...crop) }),
        width: 320,
        fps: 10,
        speed: 1
      })
      // The headline first: the red block the crop excludes is not in the GIF.
      const croppedRed = await redPixels(cropped.outputPath, 0.3)
      expect(croppedRed, `the crop excludes the red block, but ${croppedRed} red pixels came out`).toBe(0)
      const v = (await ffprobeJson(cropped.outputPath)).streams.find((s) => s.codec_type === 'video')
      expect(v?.codec_name).toBe('gif')
      expect(v?.width).toBe(size[0])
      expect(Math.abs((v?.height ?? 0) - size[1])).toBeLessThanOrEqual(1)
      // The marker is the crop's full width mapped onto 320 px: still square.
      const expected = (MARKER * 320) / crop[2]
      const box = await brightBox(cropped.outputPath, 0.3, size[0], v?.height ?? 0)
      const message = `marker came out ${box.w}x${box.h} (expected a ${Math.round(expected)}px square)`
      expect(box.w / box.h, message).toBeGreaterThan(0.94)
      expect(box.w / box.h, message).toBeLessThan(1.06)
      expect(box.w, message).toBeGreaterThan(expected * 0.94)
      expect(box.w, message).toBeLessThan(expected * 1.06)

      // The control: the same call with no crop is the whole frame.
      const whole = await runGifExport({
        jobId: `t96-gif-whole-${crop[2]}x${crop[3]}`,
        sourcePath: src,
        outDir: workDir,
        clip: makeClip({ startSec: 0, endSec: 2 }),
        width: 320,
        fps: 10,
        speed: 1
      })
      const wv = (await ffprobeJson(whole.outputPath)).streams.find((s) => s.codec_type === 'video')
      expect([wv?.width, wv?.height]).toEqual([320, 180])
      expect(await redPixels(whole.outputPath, 0.3), 'the uncropped GIF still has its red block').toBeGreaterThan(300)
    },
    120_000
  )
})

/**
 * T-51 — watermark and text-overlay PIXELS.
 *
 * PER-PLATFORM CAVEAT, same class as the mpegts segfault further down:
 * ffmpeg-static ships binaries from DIFFERENT upstream builders per
 * platform, and the linux x64 one (johnvansickle 7.0.2-static) is built
 * without libfreetype, so it has no `drawtext` filter at all — the only
 * filter a watermark or a text overlay produces. Every dev box and every CI
 * run of this suite is linux, so until this block the pixels those two
 * features paint were proven on NO platform: the deepest coverage anywhere
 * asserted the command string, or (in the E2E) asserted that the export
 * FAILS naming drawtext. The shipped win32 binary (gyan.dev 6.1.1) has the
 * filter, and the release workflow — windows-latest, the de facto Windows
 * CI (LESSONS 2026-08-15) — now runs `npm run test:media`, so the gated
 * tests below execute exactly where the product ships. The linux pins at
 * the bottom fail the moment ffmpeg-static gains the filter, which is what
 * forces the gate to be lifted rather than left to rot.
 *
 * Technique: the caption burn-in bands (render, re-render the identical
 * pipeline without the thing under test, diff the regions), with the
 * fixture swapped for a featureless gray so "nothing else moved" is an
 * exact pixel assertion rather than an encoder-drift band. Region luma is
 * the primary evidence — it needs no font metrics, only "these pixels are
 * not the flat value" — and PSNR corroborates it on the named technique.
 *
 * Timebase note for the `enable` windows (rewritten by T-74): `-ss` before
 * `-i` is input seeking, so frames reach the filter graph starting at t=0 and
 * a drawtext `enable` window is CLIP-relative. What the editor STORES is
 * source-absolute, though, so `buildVideoFilter` converts — and until T-74 it
 * did not, which meant an overlay only ever appeared on a clip starting at
 * 0.00. These tests used to be written at `startSec: 0`, where the two
 * timebases coincide and the bug is invisible; every clip below now starts at
 * CLIP_START = 2 so they run in the regime that was broken. The overlays
 * carry the source-absolute numbers the editor would have written for such a
 * clip, and the probe times stay clip-relative because that is what the
 * output file's own clock is.
 */
describe('watermark + text-overlay pixels (drawtext, T-51)', () => {
  // The exact font files the filter graph hardcodes (src/main/ffmpeg/
  // filters.ts). Named here so a runner image without Arial fails as
  // "the font this filter demands is missing" instead of as "drawtext
  // painted nothing" — see the known-and-accepted note in LESSONS.
  const WATERMARK_FONT = 'C:/Windows/Fonts/arialbd.ttf'
  const OVERLAY_FONT = 'C:/Windows/Fonts/arial.ttf'

  // The values ExportPanel actually builds a WatermarkSpec with, so this
  // proves the shipped configuration rather than a synthetic one.
  const WATERMARK_TEXT = '@imagii_test'
  const WATERMARK_OPACITY = 0.85
  const WATERMARK_FONT_SIZE_PCT = 3.5

  const POSITIONS: readonly WatermarkSpec['position'][] = [
    'top-left',
    'top-right',
    'bottom-left',
    'bottom-right'
  ]
  // Quadrants of the 1920x1080 youtube export. A whole quadrant rather than
  // a tight box on purpose: containment must not depend on the substituted
  // font's metrics, only on which corner the text was anchored to.
  const QUADRANT: Record<WatermarkSpec['position'], string> = {
    'top-left': 'crop=960:540:0:0',
    'top-right': 'crop=960:540:960:0',
    'bottom-left': 'crop=960:540:0:540',
    'bottom-right': 'crop=960:540:960:540'
  }
  const DIAGONAL: Record<WatermarkSpec['position'], WatermarkSpec['position']> = {
    'top-left': 'bottom-right',
    'top-right': 'bottom-left',
    'bottom-left': 'top-right',
    'bottom-right': 'top-left'
  }

  // A clip that does NOT start at 0 (T-74). SAMPLE_T and the 2.5 s probe
  // below are positions in the 3-second OUTPUT, which starts at 0 whatever
  // the clip's source range is.
  const CLIP_START = 2
  const CLIP_END = 5
  const SAMPLE_T = 1.0

  function watermarkClip(): Clip {
    return makeClip({ startSec: CLIP_START, endSec: CLIP_END })
  }

  // The control: the identical export, identical encoder settings, no
  // drawtext in the chain. Every assertion below is a diff against this.
  let controlOut = ''
  let flatLuma = 0

  beforeAll(async () => {
    if (process.platform !== 'win32') return
    const res = await runExportJob(
      {
        ...makeJob(flatGraySrc, 'youtube', watermarkClip(), 'job-drawtext-control'),
        outputFilename: 'drawtext-control.mp4'
      },
      () => {}
    )
    controlOut = res.outputPath
    const whole = await regionLuma(controlOut, SAMPLE_T, 'crop=1920:1080:0:0')
    flatLuma = whole.min
  }, 180_000)

  it.skipIf(process.platform !== 'win32')(
    'preflight: this build has drawtext, the hardcoded fonts exist, and the control render is genuinely flat',
    async () => {
      const names = await ffFilterNames()
      expect(names.size, 'the -filters table parsed').toBeGreaterThan(100)
      expect(
        names.has('drawtext'),
        'the shipped win32 ffmpeg has drawtext (if false, the gated tests below prove nothing and the product is broken on its own platform)'
      ).toBe(true)
      expect(existsSync(WATERMARK_FONT), `watermark font present: ${WATERMARK_FONT}`).toBe(true)
      expect(existsSync(OVERLAY_FONT), `text-overlay font present: ${OVERLAY_FONT}`).toBe(true)

      // Everything below reads "differs from flat" as "text was painted".
      // That inference is only sound if the control really is flat.
      const whole = await regionLuma(controlOut, SAMPLE_T, 'crop=1920:1080:0:0')
      expect(
        whole.max - whole.min,
        `control render is featureless (luma ${whole.min}..${whole.max})`
      ).toBeLessThanOrEqual(2)
    },
    120_000
  )

  it.skipIf(process.platform !== 'win32')(
    'a watermark paints its own corner and leaves the other three untouched',
    async () => {
      for (const position of POSITIONS) {
        const watermark: WatermarkSpec = {
          text: WATERMARK_TEXT,
          position,
          opacity: WATERMARK_OPACITY,
          fontSizePct: WATERMARK_FONT_SIZE_PCT
        }
        const res = await runExportJob(
          {
            ...makeJob(flatGraySrc, 'youtube', watermarkClip(), `job-wm-${position}`),
            watermark,
            outputFilename: `watermark-${position}.mp4`
          },
          () => {}
        )

        // Its own corner carries BOTH halves of the watermark: white@0.85
        // glyphs well above the flat value, and the black@0.34 box behind
        // them well below it.
        const own = await regionLuma(res.outputPath, SAMPLE_T, QUADRANT[position])
        expect(
          own.max,
          `"${position}": white glyph pixels in the ${position} quadrant (max luma ${own.max}, flat ${flatLuma})`
        ).toBeGreaterThan(flatLuma + 60)
        expect(
          own.min,
          `"${position}": the watermark's dark box in the ${position} quadrant (min luma ${own.min}, flat ${flatLuma})`
        ).toBeLessThan(flatLuma - 15)

        // The other three quadrants are the flat value, full stop.
        for (const other of POSITIONS.filter((p) => p !== position)) {
          const q = await regionLuma(res.outputPath, SAMPLE_T, QUADRANT[other])
          expect(
            q.max,
            `"${position}": ${other} quadrant untouched (luma ${q.min}..${q.max}, flat ${flatLuma})`
          ).toBeLessThanOrEqual(flatLuma + 4)
          expect(
            q.min,
            `"${position}": ${other} quadrant untouched (luma ${q.min}..${q.max}, flat ${flatLuma})`
          ).toBeGreaterThanOrEqual(flatLuma - 4)
        }

        // Same claim in the caption tests' currency. The watermark covers a
        // few percent of a quadrant, so its band sits far higher than a
        // burned-in caption's ~18 dB — the separation is what carries the
        // assertion, not the absolute number.
        const ownPsnr = await regionPsnr(res.outputPath, controlOut, QUADRANT[position])
        const farPsnr = await regionPsnr(res.outputPath, controlOut, QUADRANT[DIAGONAL[position]])
        expect(
          ownPsnr,
          `"${position}": its own quadrant differs from the control (${ownPsnr} dB)`
        ).toBeLessThan(45)
        expect(
          farPsnr,
          `"${position}": the ${DIAGONAL[position]} quadrant matches the control (${farPsnr} dB)`
        ).toBeGreaterThan(60)
        expect(
          farPsnr - ownPsnr,
          `"${position}": painted vs clean quadrants are clearly separated`
        ).toBeGreaterThan(15)
      }
    },
    600_000
  )

  // Two overlays in one export: it also proves the chain survives more than
  // one drawtext. `lower` spans the whole clip (the shape the editor
  // produces, whose window is the clip's own range); `timed` carries a
  // sub-range, which is the only thing `enable` is for. Both carry
  // SOURCE-absolute seconds, because that is what the editor stores and what
  // `buildVideoFilter` has to rebase (T-74).
  const lower: TextOverlay = {
    id: 'ov-lower',
    text: 'LOWER THIRD',
    font: 'Arial',
    sizePx: 48,
    colorHex: '#ff3b30',
    x: 0.1,
    y: 0.85,
    startSec: CLIP_START,
    endSec: CLIP_END
  }
  const timed: TextOverlay = {
    id: 'ov-timed',
    text: 'TIMED',
    font: 'Arial',
    sizePx: 48,
    colorHex: '#30d158',
    x: 0.1,
    y: 0.1,
    startSec: CLIP_START + 0.4,
    endSec: CLIP_START + 1.6
  }
  // x=0.1 -> 192 px, y -> 918 / 108 px, drawn downward from there.
  const LOWER_REGION = 'crop=768:160:128:900'
  const TIMED_REGION = 'crop=768:160:128:90'
  // The same band on the far side of the frame: proves the mark landed at
  // the x it named rather than merely somewhere on that row.
  const MIRROR_REGION = 'crop=768:160:1152:900'
  const OFF_T = 2.5

  function overlayClip(): Clip {
    return makeClip({ startSec: CLIP_START, endSec: CLIP_END, textOverlays: [lower, timed] })
  }

  /**
   * What both overlays must do, asserted identically whether the marks were
   * painted by the real `drawtext` (win32) or by the drawbox stand-in below.
   * Every probe time is a position in the OUTPUT — the file starts at 0 even
   * though its clip starts at CLIP_START, which is exactly the confusion
   * T-74 fixed.
   */
  async function assertOverlayWindows(out: string, painter: string): Promise<void> {
    // ── inside both windows ──
    const lowerOn = await countTintedPixels(out, SAMPLE_T, LOWER_REGION, 0)
    expect(
      lowerOn,
      `${painter}: "LOWER THIRD" paints red at x=0.1,y=0.85 (${lowerOn} red px at t=${SAMPLE_T})`
    ).toBeGreaterThan(100)
    const timedOn = await countTintedPixels(out, SAMPLE_T, TIMED_REGION, 1)
    expect(
      timedOn,
      `${painter}: "TIMED" paints green at x=0.1,y=0.1 inside its window (${timedOn} green px at t=${SAMPLE_T})`
    ).toBeGreaterThan(50)

    // Each overlay's colour is its own: neither region carries the other's.
    const lowerGreen = await countTintedPixels(out, SAMPLE_T, LOWER_REGION, 1)
    expect(
      lowerGreen,
      `${painter}: the lower band carries no green — colorHex is per-overlay (${lowerGreen} green px)`
    ).toBe(0)
    const mirrorRed = await countTintedPixels(out, SAMPLE_T, MIRROR_REGION, 0)
    expect(
      mirrorRed,
      `${painter}: the mirrored band at x=1152..1920 is untouched, so the mark landed at the x it named (${mirrorRed} red px)`
    ).toBe(0)

    // ── the whole-clip window really covers the WHOLE clip ──
    // The first frame is the one T-74 lost: with a source-absolute window on
    // a clip starting at CLIP_START, nothing was painted until the graph's
    // clock reached CLIP_START — seconds into a clip that may not last that
    // long. Both ends of the output are probed.
    const lowerFirst = await countTintedPixels(out, 0.05, LOWER_REGION, 0)
    expect(
      lowerFirst,
      `${painter}: "LOWER THIRD" is already on at the FIRST frame of the clip (${lowerFirst} red px at t=0.05)`
    ).toBeGreaterThan(100)
    const lowerLast = await countTintedPixels(out, CLIP_END - CLIP_START - 0.1, LOWER_REGION, 0)
    expect(
      lowerLast,
      `${painter}: and still on at the last (${lowerLast} red px at t=${CLIP_END - CLIP_START - 0.1})`
    ).toBeGreaterThan(100)

    // ── outside the timed window ──
    // 2.5 s is past `timed`'s clip-relative 1.6 s end but inside `lower`'s
    // range, so one assertion proves the gate closes and the other proves
    // the export did not simply stop drawing.
    const timedOff = await countTintedPixels(out, OFF_T, TIMED_REGION, 1)
    expect(timedOff, `${painter}: "TIMED" is gone at t=${OFF_T} (${timedOff} green px)`).toBe(0)
    const timedOffLuma = await regionLuma(out, OFF_T, TIMED_REGION)
    expect(
      timedOffLuma.max - timedOffLuma.min,
      `${painter}: and its band is flat again at t=${OFF_T} (luma ${timedOffLuma.min}..${timedOffLuma.max})`
    ).toBeLessThanOrEqual(4)
    const lowerStill = await countTintedPixels(out, OFF_T, LOWER_REGION, 0)
    expect(
      lowerStill,
      `${painter}: "LOWER THIRD" is still painted at t=${OFF_T} (${lowerStill} red px)`
    ).toBeGreaterThan(100)
  }

  it.skipIf(process.platform !== 'win32')(
    'text overlays paint their own colour at the x/y they name, and only inside their enable window',
    async () => {
      const res = await runExportJob(
        {
          ...makeJob(flatGraySrc, 'youtube', overlayClip(), 'job-overlays'),
          outputFilename: 'text-overlays.mp4'
        },
        () => {}
      )
      await assertOverlayWindows(res.outputPath, 'drawtext')
    },
    600_000
  )

  /**
   * T-74 — the same claim on a build with no drawtext, which is every build
   * this suite normally runs on.
   *
   * `drawbox` exists in every ffmpeg and takes the same `enable` expression,
   * so this substitutes the FILTER NAME and nothing else. The chain still
   * comes from the production `buildVideoFilter`; the enable expression is
   * production's own, byte for byte; the box's position and colour are read
   * back out of the drawtext string it produced; and the args around it —
   * above all the `-ss` before `-i` that makes the graph's clock
   * clip-relative in the first place — are `runExportJob`'s own. A
   * regression in EITHER half fails this test, which is what a hand-written
   * ffmpeg command in the test would not catch.
   *
   * Not gated by platform: it is the same evidence on win32, where it runs
   * beside the real drawtext case above.
   */
  it(
    'the enable window is clip-relative on a clip that starts at 2 s (drawbox stand-in, every build)',
    async () => {
      const out = await exportWithDrawboxStandIn({
        ...makeJob(flatGraySrc, 'youtube', overlayClip(), 'job-overlays-drawbox'),
        outputFilename: 'text-overlays-drawbox.mp4'
      })
      await assertOverlayWindows(out, 'drawbox stand-in')
    },
    600_000
  )

  /**
   * The second half of the same conversion: `setpts=PTS/speed` sits ahead of
   * the overlay in the chain, so the graph's clock is divided as well as
   * shifted. At 2x the clip's 3 source seconds are 1.5 output seconds and
   * `timed`'s source 2.4 -> 3.6 window has to land at 0.2 -> 0.8.
   */
  it(
    'a sped-up clip divides the window too (drawbox stand-in, every build)',
    async () => {
      const out = await exportWithDrawboxStandIn({
        ...makeJob(
          flatGraySrc,
          'youtube',
          makeClip({
            startSec: CLIP_START,
            endSec: CLIP_END,
            speedMultiplier: 2,
            textOverlays: [timed]
          }),
          'job-overlays-drawbox-2x'
        ),
        outputFilename: 'text-overlays-drawbox-2x.mp4'
      })
      const on = await countTintedPixels(out, 0.5, TIMED_REGION, 1)
      expect(on, `"TIMED" is on at t=0.5 of the 2x output (${on} green px)`).toBeGreaterThan(50)
      const off = await countTintedPixels(out, 1.2, TIMED_REGION, 1)
      expect(off, `and gone by t=1.2, not still running to 3.6 (${off} green px)`).toBe(0)
    },
    600_000
  )

  it.skipIf(process.platform === 'win32')(
    'KNOWN linux-binary gap: the bundled ffmpeg has NO drawtext filter (if this FAILS, ffmpeg-static gained it — lift the win32 gate on the pixel tests above and delete both pins)',
    async () => {
      const names = await ffFilterNames()
      // Prove the table was really read before trusting an absence. The two
      // positives also show this build has SOME text rendering — `subtitles`
      // is the libass path the caption burn-in relies on — so the gap is
      // specifically drawtext/libfreetype, not "no text at all".
      expect(names.size, 'the -filters table parsed').toBeGreaterThan(100)
      expect(names.has('scale'), 'a filter every build has').toBe(true)
      expect(names.has('subtitles'), 'the libass path the caption tests use').toBe(true)
      expect(names.has('drawtext'), 'drawtext is absent from the linux build').toBe(false)
    },
    60_000
  )

  it.skipIf(process.platform === 'win32')(
    'KNOWN linux-binary gap: a real watermarked export dies at graph init naming drawtext (same obsolescence condition as the pin above)',
    async () => {
      // The consequence the capability probe implies, taken through the real
      // production runner: this is why the pixel tests above are gated
      // rather than merely slow. Note the exact message — when ffmpeg-static
      // does gain drawtext this stops being "no such filter" and becomes a
      // font error, because the filter hardcodes a C:/Windows path, so this
      // pin fails on the upgrade either way.
      const watermark: WatermarkSpec = {
        text: WATERMARK_TEXT,
        position: 'bottom-right',
        opacity: WATERMARK_OPACITY,
        fontSizePct: WATERMARK_FONT_SIZE_PCT
      }
      await expect(
        runExportJob(
          {
            ...makeJob(flatGraySrc, 'youtube', makeClip({ startSec: 0, endSec: 1 }), 'job-wm-pin'),
            watermark,
            outputFilename: 'watermark-linux-pin.mp4'
          },
          () => {}
        )
      ).rejects.toThrow(/No such filter: 'drawtext'/)
    },
    120_000
  )

  /**
   * T-139 — the default corner sat under TikTok's caption and buttons. The
   * painted pixels of a bottom-right watermark stay in the area the apps
   * leave clear, on a platform export and on Reframe's vertical file.
   */
  async function expectClearOf(file: string, rightInset: number, bottomInset: number): Promise<void> {
    const w = 1080
    const h = 1920
    const right = Math.round(w * rightInset)
    const bottom = Math.round(h * bottomInset)
    for (const [name, crop] of [
      ['bottom band', `crop=${w}:${bottom}:0:${h - bottom}`],
      ['right band', `crop=${right}:${h}:${w - right}:0`]
    ] as const) {
      const band = await regionLuma(file, SAMPLE_T, crop)
      expect(band.max - band.min, `${name} untouched (luma ${band.min}..${band.max})`).toBeLessThanOrEqual(4)
    }
    // ...and it is still in that corner: just inside both bands.
    const corner = await regionLuma(file, SAMPLE_T, `crop=${w / 2}:200:${w / 2 - right}:${h - bottom - 200}`)
    expect(corner.max - corner.min, 'the watermark is inside the clear corner').toBeGreaterThan(60)
  }

  const cornerMark = (): WatermarkSpec => ({
    text: WATERMARK_TEXT,
    position: 'bottom-right',
    opacity: WATERMARK_OPACITY,
    fontSizePct: WATERMARK_FONT_SIZE_PCT
  })

  it.skipIf(process.platform !== 'win32')(
    'a TikTok export keeps a bottom-right watermark clear of the caption and buttons (T-139)',
    async () => {
      const res = await runExportJob(
        {
          ...makeJob(flatGraySrc, 'tiktok', watermarkClip(), 'job-wm-clear'),
          watermark: cornerMark(),
          outputFilename: 'watermark-clear.mp4'
        },
        () => {}
      )
      await expectClearOf(res.outputPath, 0.12, 0.2)
    },
    120_000
  )

  it.skipIf(process.platform !== 'win32')(
    "Reframe's vertical file keeps the watermark clear of all three apps (T-139)",
    async () => {
      const res = await runReframe(
        {
          jobId: 'reframe-wm-clear',
          sourcePath: flatGraySrc,
          outDir: workDir,
          position: 'center',
          clip: { ...watermarkClip(), name: 'wmclear' },
          watermark: cornerMark(),
          outputWidth: 1080,
          outputHeight: 1920
        },
        () => {}
      )
      await expectClearOf(res.outputPath, 0.16, 0.3)
    },
    120_000
  )

  /**
   * T-85 — Clip Kit and the saved watermark.
   *
   * The kit queued `watermark: null` on all five jobs, so a user who had saved
   * a handle got a watermarked Export and an unmarked kit from the same clip.
   * It resolves the saved handle and corner now, and these cases drive the job
   * the kit really builds — `buildKitQueue`, the same function the button
   * calls — through the real `runExportJob`, because a unit test of the filter
   * string cannot say whether ffmpeg accepts the spec the kit produces.
   *
   * One kit-representative export (the YouTube slot, at the preset's own
   * geometry so the crop/scale stage is a no-op on the flat fixture): the
   * other four slots differ only in their preset, and the unit test
   * (tests/unit/clipKitWatermark.test.ts) shows all five carry the watermark
   * into the graph. Same platform rule as the block above: the pixels are
   * win32-only, and the linux pin below fails the moment drawtext appears.
   */
  async function kitYoutubeJob(
    watermark: WatermarkSpec | null,
    name: string
  ): Promise<ExportJobSpec> {
    const kitDir = path.join(workDir, `kit-${name}`)
    await mkdir(kitDir, { recursive: true })
    const jobs = buildKitQueue({
      source: { filePath: flatGraySrc, width: 1920, height: 1080 },
      clip: watermarkClip(),
      kitDir,
      safeName: 'Kit',
      watermark,
      newJobId: () => `job-kit-${name}-${Math.random().toString(36).slice(2, 8)}`
    })
    const job = jobs.find((j) => j.preset === 'youtube')
    if (!job) throw new Error('the kit queued no YouTube slot')
    return job
  }

  // What ClipKitButton does with what an earlier Export saved.
  const SAVED_CORNER: WatermarkSpec['position'] = 'top-right'
  const savedWatermark = (): WatermarkSpec | null => buildWatermark(WATERMARK_TEXT, SAVED_CORNER)

  it.skipIf(process.platform !== 'win32')(
    'a Clip Kit file carries the saved watermark in the saved corner, and a kit with none saved stays clean',
    async () => {
      const spec = savedWatermark()
      expect(spec, 'the saved handle builds a watermark').not.toBeNull()
      expect(spec?.position).toBe(SAVED_CORNER)

      // ── watermark saved: its own corner is painted, the other three are flat ──
      const marked = await runExportJob(await kitYoutubeJob(spec, 'marked'), () => {})
      const own = await regionLuma(marked.outputPath, SAMPLE_T, QUADRANT[SAVED_CORNER])
      expect(
        own.max,
        `kit file: white glyph pixels in the ${SAVED_CORNER} quadrant (max luma ${own.max}, flat ${flatLuma})`
      ).toBeGreaterThan(flatLuma + 60)
      expect(
        own.min,
        `kit file: the watermark's dark box in the ${SAVED_CORNER} quadrant (min luma ${own.min}, flat ${flatLuma})`
      ).toBeLessThan(flatLuma - 15)
      for (const other of POSITIONS.filter((p) => p !== SAVED_CORNER)) {
        const q = await regionLuma(marked.outputPath, SAMPLE_T, QUADRANT[other])
        expect(q.max, `kit file: ${other} quadrant untouched (luma ${q.min}..${q.max})`).toBeLessThanOrEqual(flatLuma + 4)
        expect(q.min, `kit file: ${other} quadrant untouched (luma ${q.min}..${q.max})`).toBeGreaterThanOrEqual(flatLuma - 4)
      }
      // Against the control render of the same clip: the saved corner differs,
      // the opposite one does not.
      const ownPsnr = await regionPsnr(marked.outputPath, controlOut, QUADRANT[SAVED_CORNER])
      const farPsnr = await regionPsnr(marked.outputPath, controlOut, QUADRANT[DIAGONAL[SAVED_CORNER]])
      expect(ownPsnr, `kit file: saved corner differs from the control (${ownPsnr} dB)`).toBeLessThan(45)
      expect(farPsnr, `kit file: opposite corner matches the control (${farPsnr} dB)`).toBeGreaterThan(60)

      // ── nothing saved: the same kit job is the control, pixel for pixel flat ──
      const clean = await runExportJob(await kitYoutubeJob(null, 'clean'), () => {})
      for (const position of POSITIONS) {
        const q = await regionLuma(clean.outputPath, SAMPLE_T, QUADRANT[position])
        expect(
          q.max - q.min,
          `a kit with no saved watermark paints nothing in ${position} (luma ${q.min}..${q.max})`
        ).toBeLessThanOrEqual(4)
        const psnr = await regionPsnr(clean.outputPath, controlOut, QUADRANT[position])
        expect(psnr, `kit with none saved matches the control in ${position} (${psnr} dB)`).toBeGreaterThan(60)
      }
    },
    600_000
  )

  it.skipIf(process.platform === 'win32')(
    'KNOWN linux-binary gap: a Clip Kit job that carries the saved watermark dies at graph init naming drawtext, and the same job without it renders (same obsolescence condition as the pins above)',
    async () => {
      // The linux-runnable half of the kit's evidence. The two jobs below
      // differ in exactly one field, and that field is what decides whether
      // ffmpeg reaches `drawtext` at all: with the watermark the real runner
      // dies naming the filter (so the kit's job spec DID carry it into the
      // graph), without it the very same kit job encodes a 1080p file. A kit
      // that drops the watermark — the pre-T-85 behaviour — fails the first
      // assertion.
      await expect(
        runExportJob(await kitYoutubeJob(savedWatermark(), 'pin-marked'), () => {})
      ).rejects.toThrow(/No such filter: 'drawtext'/)

      const clean = await runExportJob(await kitYoutubeJob(null, 'pin-clean'), () => {})
      const probe = await ffprobeJson(clean.outputPath)
      const video = probe.streams.find((st) => st.codec_type === 'video')
      expect(video?.width).toBe(1920)
      expect(video?.height).toBe(1080)
    },
    180_000
  )
})

/**
 * T-50 — custom presets became real export targets, which means
 * `runExportJob` now resolves its encoder settings through
 * `resolveExportPreset` instead of indexing PLATFORM_PRESETS directly. The
 * unit tests either side of that assert what the resolved row LOOKS like;
 * only this layer proves ffmpeg accepts it and writes the bytes the user was
 * shown. (Auto Zoom shipped 100% broken behind green unit tests for exactly
 * this reason — see the round-18 zoompan lesson.)
 */
describe('custom export presets (real ffmpeg)', () => {
  const discord: CustomPreset = {
    id: 'cp-discord',
    name: 'Discord 1080p',
    width: 1280,
    height: 720,
    fps: 24,
    videoBitrate: '3M',
    audioBitrate: '96k',
    basePlatformId: 'reels'
  }

  function customJob(
    sourcePath: string,
    custom: CustomPreset,
    clip: Clip,
    jobId: string
  ): ExportJobSpec {
    return {
      jobId,
      sourcePath,
      outDir: workDir,
      clip,
      preset: custom.basePlatformId,
      customPreset: custom,
      outputFilename: `${jobId}.mp4`
    }
  }

  it('encodes at the custom size, NOT the base platform size', async () => {
    // The base is Reels (1080x1920 portrait). If the resolution ever falls
    // back to the platform row, this comes out portrait and fails loudly.
    const clip = makeClip()
    const res = await runExportJob(customJob(landscapeSrc, discord, clip, 'job-custom'), () => {})
    expect(existsSync(res.outputPath)).toBe(true)

    const info = await ffprobeJson(res.outputPath)
    const v = info.streams.find((s) => s.codec_type === 'video')
    const a = info.streams.find((s) => s.codec_type === 'audio')
    expect(v?.width).toBe(1280)
    expect(v?.height).toBe(720)
    expect(v?.width).not.toBe(PLATFORM_PRESETS.reels.width)
    expect(v?.height).not.toBe(PLATFORM_PRESETS.reels.height)
    expect(v?.codec_name).toBe('h264')
    expect(v?.pix_fmt).toBe('yuv420p')
    expect(a?.codec_name).toBe('aac')
    await assertFaststart(res.outputPath)
  })

  it('honours the custom frame rate', async () => {
    // Every platform row is 30 fps, so 24 can only have come from the
    // custom preset's own `-r`.
    const clip = makeClip()
    const res = await runExportJob(customJob(landscapeSrc, discord, clip, 'job-custom-fps'), () => {})
    const info = await ffprobeJson(res.outputPath)
    const v = info.streams.find((s) => s.codec_type === 'video')
    expect(v?.avg_frame_rate).toBe('24/1')
  })

  it('crops to the CUSTOM aspect — the same geometry the equivalent platform preset produces', async () => {
    // Reels is 9:16. A 16:9 custom preset built on it must auto-crop the
    // 9:16 source to 16:9 and scale, NOT squash a portrait frame into a
    // landscape box. The reference is X/Twitter: same 1280x720, same 16:9,
    // straight off the platform table — so if the custom path resolves its
    // aspect correctly the two files are geometrically identical.
    const clip = makeClip({ startSec: 0.5, endSec: 3 })
    const custom = await runExportJob(
      customJob(portraitSrc, discord, clip, 'job-custom-crop'),
      () => {}
    )
    const platform = await runExportJob(
      makeJob(portraitSrc, 'twitter', clip, 'job-platform-crop'),
      () => {}
    )
    const cv = (await ffprobeJson(custom.outputPath)).streams.find((s) => s.codec_type === 'video')
    const pv = (await ffprobeJson(platform.outputPath)).streams.find(
      (s) => s.codec_type === 'video'
    )
    expect(cv?.width).toBe(1280)
    expect(cv?.height).toBe(720)
    expect(cv?.width).toBe(pv?.width)
    expect(cv?.height).toBe(pv?.height)
    // Sample and display aspect included. The point of the equality is that
    // a custom preset does exactly what a platform preset does, whatever
    // that is — it holds independently of what the shared value happens to
    // be, which is why it survived T-65 unchanged. What that value IS was
    // the finding recorded here in round 37: both came out SAR 405:404
    // (`autoCropForAspect` snaps the crop to even pixels and ffmpeg banked
    // the ~0.25% as sample aspect). T-65 fixed that in the shared
    // scaleFilter, so both now read 1:1 / 16:9 — pinned absolutely below so
    // this test also fails if the two paths agree on the WRONG value.
    expect(cv?.sample_aspect_ratio).toBe(pv?.sample_aspect_ratio)
    expect(cv?.display_aspect_ratio).toBe(pv?.display_aspect_ratio)
    expect(cv?.sample_aspect_ratio).toBe('1:1')
    expect(cv?.display_aspect_ratio).toBe('16:9')
  })

  it('runs a custom preset with the same effects the platform presets take', async () => {
    // autoZoom writes the preset dimensions into zoompan's `s=`; on a custom
    // preset that has to be the custom size or ffmpeg silently resizes to
    // hd720 (the round-18 bug, one table over).
    const clip = makeClip({ autoZoom: true, hypeShake: true, speedMultiplier: 2, endSec: 3 })
    const res = await runExportJob(customJob(landscapeSrc, discord, clip, 'job-custom-fx'), () => {})
    const info = await ffprobeJson(res.outputPath)
    const v = info.streams.find((s) => s.codec_type === 'video')
    expect(v?.width).toBe(1280)
    expect(v?.height).toBe(720)
  })

  it('two custom presets on the same base land in separate files', async () => {
    // The fallback filename used to be keyed on the base platform id, which
    // made two custom presets built on Reels overwrite each other.
    const small: CustomPreset = { ...discord, id: 'cp-small', name: 'Discord small', width: 640, height: 360 }
    const clip = makeClip({ endSec: 2.5 })
    const a = await runExportJob(
      { jobId: 'job-dup-a', sourcePath: landscapeSrc, outDir: workDir, clip, preset: 'reels', customPreset: discord },
      () => {}
    )
    const b = await runExportJob(
      { jobId: 'job-dup-b', sourcePath: landscapeSrc, outDir: workDir, clip, preset: 'reels', customPreset: small },
      () => {}
    )
    expect(a.outputPath).not.toBe(b.outputPath)
    expect((await ffprobeJson(a.outputPath)).streams.find((s) => s.codec_type === 'video')?.width).toBe(1280)
    expect((await ffprobeJson(b.outputPath)).streams.find((s) => s.codec_type === 'video')?.width).toBe(640)
  })

  it('a job with no customPreset is byte-for-byte the platform path', async () => {
    // The negative half: adding the field must not have changed what a
    // plain platform export produces.
    const clip = makeClip()
    const res = await runExportJob(makeJob(landscapeSrc, 'reels', clip, 'job-nocustom'), () => {})
    const info = await ffprobeJson(res.outputPath)
    const v = info.streams.find((s) => s.codec_type === 'video')
    expect(v?.width).toBe(PLATFORM_PRESETS.reels.width)
    expect(v?.height).toBe(PLATFORM_PRESETS.reels.height)
    expect(v?.avg_frame_rate).toBe('30/1')
  })
})

describe('gif export (real ffmpeg)', () => {
  it('produces a real palette gif at requested width and fps', async () => {
    const { outputPath } = await runGifExport({
      jobId: 'gif1',
      sourcePath: landscapeSrc,
      outDir: workDir,
      clip: makeClip({ startSec: 0, endSec: 2 }),
      width: 320,
      fps: 12,
      speed: 1
    })
    const info = await ffprobeJson(outputPath)
    const v = info.streams.find((s) => s.codec_type === 'video')
    expect(v?.codec_name).toBe('gif')
    expect(v?.width).toBe(320)
    expect(v?.height).toBe(180)
    expect(v?.avg_frame_rate).toBe('12/1')
  })

  it('speed 2x gif runs and shortens playback', async () => {
    const { outputPath } = await runGifExport({
      jobId: 'gif2',
      sourcePath: landscapeSrc,
      outDir: workDir,
      clip: makeClip({ startSec: 0, endSec: 2 }),
      width: 160,
      fps: 10,
      speed: 2
    })
    // GIF containers don't carry format.duration reliably — count frames
    // instead: 2s of source at 2x speed and 10 fps ≈ 10 frames.
    const info = await ffprobeJson(outputPath)
    const v = info.streams.find((s) => s.codec_type === 'video')
    expect(v?.avg_frame_rate).toBe('10/1')
    const frames = await new Promise<number>((resolve, reject) => {
      const child = spawn(ffprobePath, [
        '-v', 'error', '-count_frames', '-select_streams', 'v:0',
        '-show_entries', 'stream=nb_read_frames',
        '-print_format', 'json', outputPath
      ])
      let out = ''
      child.stdout.on('data', (b) => (out += String(b)))
      child.on('error', reject)
      child.on('close', () =>
        resolve(Number(JSON.parse(out).streams?.[0]?.nb_read_frames ?? 0))
      )
    })
    expect(frames).toBeGreaterThan(7)
    expect(frames).toBeLessThan(14)
  })
})

describe('audio chain (real ffmpeg)', () => {
  function makeAudioSpec(
    chain: Partial<ChainSpec>,
    out: string,
    jobId: string,
    format: AudioExportSpec['format'] = 'wav'
  ): AudioExportSpec {
    return {
      jobId,
      sourcePath: voiceWav,
      outputPath: path.join(workDir, out),
      chain: { ...DEFAULT_CHAIN_SPEC, ...chain },
      format
    }
  }

  it('two-pass loudnorm lands within 1 LU of the -16 target', async () => {
    const spec = makeAudioSpec(
      { loudnorm: true, loudnormTargetLufs: -16, denoise: 'medium', compressor: 'voice', rumbleHighpass: true },
      'loudnorm.wav',
      'aud-loudnorm'
    )
    const res = await runAudioExport(spec, () => {})
    const lufs = await measureLufs(res.outputPath)
    expect(lufs).toBeGreaterThan(-17)
    expect(lufs).toBeLessThan(-15)
  })

  it('mp3 export with full cleanup chain succeeds', async () => {
    const spec = makeAudioSpec(
      { denoise: 'aggressive', hum60: true, deEss: true, compressor: 'mixed', gainDb: 2 },
      'clean.mp3',
      'aud-mp3',
      'mp3'
    )
    const res = await runAudioExport(spec, () => {})
    const info = await ffprobeJson(res.outputPath)
    const a = info.streams.find((s) => s.codec_type === 'audio')
    expect(a?.codec_name).toBe('mp3')
    expect(Number(a?.sample_rate)).toBe(48000)
  })

  it('cut regions shorten the output by the cut length', async () => {
    const spec = makeAudioSpec(
      { cutRegions: [{ startSec: 2, endSec: 4 }] },
      'cuts.wav',
      'aud-cuts'
    )
    const res = await runAudioExport(spec, () => {})
    const probe = await probeAudio(res.outputPath)
    expect(probe.duration).toBeGreaterThan(5.4)
    expect(probe.duration).toBeLessThan(6.6)
  })

  it('secondary track mixes without ducking', async () => {
    const spec = makeAudioSpec(
      {
        secondaryTrack: {
          filePath: musicWav,
          fileName: 'music.wav',
          role: 'music',
          gainDb: 0,
          duckUnderPrimary: false
        }
      },
      'mix.wav',
      'aud-mix'
    )
    const res = await runAudioExport(spec, () => {})
    const probe = await probeAudio(res.outputPath)
    expect(probe.duration).toBeGreaterThan(7.4)
    // The 3 kHz secondary must actually be present in the mix.
    const level = await bandMeanVolume(res.outputPath, 2.2, 1.5, 3000)
    expect(level).toBeGreaterThan(-40)
  })

  it('sidechain ducking actually ducks the secondary under the primary', async () => {
    const spec = makeAudioSpec(
      {
        secondaryTrack: {
          filePath: musicWav,
          fileName: 'music.wav',
          role: 'music',
          gainDb: 0,
          duckUnderPrimary: true
        }
      },
      'duck.wav',
      'aud-duck'
    )
    const res = await runAudioExport(spec, () => {})
    // Primary (300 Hz) is loud on 0-2s / 4-6s and silent on 2-4s / 6-8s.
    // Isolate the 3 kHz secondary in both windows: with working ducking it
    // must be meaningfully quieter while the primary is talking.
    const duckedLevel = await bandMeanVolume(res.outputPath, 0.4, 1.2, 3000)
    const openLevel = await bandMeanVolume(res.outputPath, 2.4, 1.2, 3000)
    expect(openLevel - duckedLevel).toBeGreaterThan(3)
  })

  it('match-loudness secondary mix lands near the loudness target', async () => {
    const spec = makeAudioSpec(
      {
        loudnorm: true,
        loudnormTargetLufs: -16,
        secondaryTrack: {
          filePath: musicWav,
          fileName: 'music.wav',
          role: 'music',
          gainDb: 0,
          duckUnderPrimary: false,
          matchLoudness: true
        }
      },
      'match.wav',
      'aud-match'
    )
    const res = await runAudioExport(spec, () => {})
    expect(existsSync(res.outputPath)).toBe(true)
    // Round 18: amix's default normalize halved each input, so a mix of
    // two on-target tracks used to land ~3 LU quiet. The post-mix loudnorm
    // now restores the requested target (single-pass tolerance: ±2 LU).
    const lufs = await measureLufs(res.outputPath)
    expect(lufs).toBeGreaterThan(-18)
    expect(lufs).toBeLessThan(-14)
  })

  it('a cut applies to the mix, music included (T-82)', async () => {
    // voiceWav is loud 0-2 s and 4-6 s, silent 2-4 s and 6-8 s; musicWav is a
    // constant 3 kHz tone for all 8 s. Cutting 2 -> 4 s used to cut only the
    // voice: the 8 s of music then set the length of the mix (amix keeps the
    // longest input), so the "6 s" export came out 8 s long.
    const spec = makeAudioSpec(
      {
        cutRegions: [{ startSec: 2, endSec: 4 }],
        secondaryTrack: {
          filePath: musicWav,
          fileName: 'music.wav',
          role: 'music',
          gainDb: 0,
          duckUnderPrimary: false
        }
      },
      'cut-mix.wav',
      'aud-cut-mix'
    )
    const res = await runAudioExport(spec, () => {})
    const probe = await probeAudio(res.outputPath)
    expect(probe.duration).toBeGreaterThan(5.75)
    expect(probe.duration).toBeLessThan(6.25)
    // The music is in what is left, right up to the new end.
    const level = await bandMeanVolume(res.outputPath, 4.4, 1.2, 3000)
    expect(level).toBeGreaterThan(-40)
  })

  it('a cut mix still ducks the music under the voice (T-82)', async () => {
    // Ducking keys off the primary, which now reaches the sidechain UNCUT and
    // is cut together with the music afterwards: the voice's loud 0-4 s of
    // output duck the music, its silent 4-6 s (source 6-8 s) do not. (A
    // sidechain ends with its shorter input, so this graph came out 6 s long
    // even before the fix — the length case above is the discriminating one.)
    const spec = makeAudioSpec(
      {
        cutRegions: [{ startSec: 2, endSec: 4 }],
        secondaryTrack: {
          filePath: musicWav,
          fileName: 'music.wav',
          role: 'music',
          gainDb: 0,
          duckUnderPrimary: true
        }
      },
      'cut-duck.wav',
      'aud-cut-duck'
    )
    const res = await runAudioExport(spec, () => {})
    const probe = await probeAudio(res.outputPath)
    expect(probe.duration).toBeGreaterThan(5.75)
    expect(probe.duration).toBeLessThan(6.25)
    const duckedLevel = await bandMeanVolume(res.outputPath, 0.4, 1.2, 3000)
    const openLevel = await bandMeanVolume(res.outputPath, 4.4, 1.2, 3000)
    expect(openLevel - duckedLevel).toBeGreaterThan(3)
  })

  it('the mix cut and the mix-bus loudnorm share one graph (T-82)', async () => {
    // matchLoudness + loudnorm puts a loudnorm on the mix bus; the cut sits
    // ahead of it in the same `[premix]...[mix]` segment, so a composition
    // slip shows up as ffmpeg rejecting the graph.
    const spec = makeAudioSpec(
      {
        loudnorm: true,
        loudnormTargetLufs: -16,
        cutRegions: [{ startSec: 2, endSec: 4 }],
        secondaryTrack: {
          filePath: musicWav,
          fileName: 'music.wav',
          role: 'music',
          gainDb: 0,
          duckUnderPrimary: true,
          matchLoudness: true
        }
      },
      'cut-match.wav',
      'aud-cut-match'
    )
    const res = await runAudioExport(spec, () => {})
    const probe = await probeAudio(res.outputPath)
    expect(probe.duration).toBeGreaterThan(5.75)
    expect(probe.duration).toBeLessThan(6.25)
    const lufs = await measureLufs(res.outputPath)
    expect(lufs).toBeGreaterThan(-18)
    expect(lufs).toBeLessThan(-14)
  })

  it('parametric denoise export succeeds across the whole slider range', async () => {
    // Pre-round-18 this path emitted an `ns` option afftdn doesn't have
    // (always) and allowed noise floors above -20 dB (a third of the old
    // slider), so Custom denoise exports failed 100% of the time.
    const spec = makeAudioSpec(
      { denoise: 'parametric', denoiseParams: { noiseFloorDb: -20, reductionDb: 1, sensitivity: 2 } },
      'parametric.wav',
      'aud-parametric'
    )
    const res = await runAudioExport(spec, () => {})
    expect(existsSync(res.outputPath)).toBe(true)
    const spec2 = makeAudioSpec(
      { denoise: 'parametric', denoiseParams: { noiseFloorDb: -80, reductionDb: 50, sensitivity: -2 } },
      'parametric2.wav',
      'aud-parametric2'
    )
    const res2 = await runAudioExport(spec2, () => {})
    expect(existsSync(res2.outputPath)).toBe(true)
  })

  it('dynamic de-esser filter parses and renders', async () => {
    const spec = makeAudioSpec({ deEss: true }, 'deess.wav', 'aud-deess')
    const res = await runAudioExport(spec, () => {})
    expect(existsSync(res.outputPath)).toBe(true)
  })

  it('hum removal notches the mains the user chose: 50 Hz clears 50/100, 60 Hz clears 60/120 (T-90)', async () => {
    // The notch is 2 Hz wide, so a tone one grid away from it is untouched: this
    // measures the graph ffmpeg actually built, which a string-shape test of
    // `bandreject=f=50` cannot (a filter that parses is not a filter that
    // lands on the right frequency). One pure tone per frequency, so a drop in
    // its own band can only be the notch.
    const TONES = [50, 60, 100, 120, 1000]
    const tone: Record<number, string> = {}
    for (const hz of TONES) {
      tone[hz] = path.join(workDir, `hum-tone-${hz}.wav`)
      await ff([
        '-y', '-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=3:sample_rate=44100`,
        '-ac', '1', tone[hz] as string
      ])
    }
    async function levelOf(hz: number, hum: 'off' | 'default' | 50 | 60): Promise<number> {
      const chain: Partial<ChainSpec> =
        hum === 'off'
          ? {}
          : hum === 'default'
            ? { hum60: true } // no humHz — every project saved before 50 Hz existed
            : { hum60: true, humHz: hum }
      const res = await runAudioExport(
        {
          jobId: `hum-${hz}-${hum}`,
          sourcePath: tone[hz] as string,
          outputPath: path.join(workDir, `hum-${hz}-${hum}.wav`),
          chain: { ...DEFAULT_CHAIN_SPEC, ...chain },
          format: 'wav'
        },
        () => {}
      )
      // Past the filter's settling time (a 2 Hz notch rings for ~0.2 s).
      return bandMeanVolume(res.outputPath, 1, 1.5, hz)
    }
    const NOTCHED: Record<string, number[]> = { '50': [50, 100], '60': [60, 120], default: [60, 120] }
    for (const hum of [50, 60, 'default'] as const) {
      for (const hz of TONES) {
        const drop = (await levelOf(hz, 'off')) - (await levelOf(hz, hum))
        if ((NOTCHED[String(hum)] as number[]).includes(hz)) {
          expect(drop, `${hum} Hz setting should remove the ${hz} Hz tone (dropped ${drop.toFixed(1)} dB)`).toBeGreaterThan(20)
        } else {
          expect(drop, `${hum} Hz setting must leave the ${hz} Hz tone alone (dropped ${drop.toFixed(1)} dB)`).toBeLessThan(1.5)
        }
      }
    }
  })

  it('AAC exports as a real .m4a container, where a bare .aac is a raw ADTS stream (T-90)', async () => {
    const ext = audioFileExtension('aac')
    expect(ext).toBe('m4a')
    const chain = { denoise: 'light' as const, loudnorm: true }
    const m4a = await runAudioExport(
      { ...makeAudioSpec(chain, `clean.${ext}`, 'aud-m4a', 'aac'), bitrate: '192k' },
      () => {}
    )
    const info = await ffprobeJson(m4a.outputPath)
    const a = info.streams.find((s) => s.codec_type === 'audio')
    // The codec did not change — only the container around it.
    expect(a?.codec_name).toBe('aac')
    expect(Number(a?.sample_rate)).toBe(48000)
    expect(info.format.format_name).toContain('m4a')
    // The bytes say so too: an MP4-family file opens with an `ftyp` box whose
    // major brand is M4A, which is what makes players call it audio.
    const head = (await readFile(m4a.outputPath)).subarray(4, 12).toString('latin1')
    expect(head).toBe('ftypM4A ')
    // The contrast that explains the change: the SAME encode named .aac is
    // headerless ADTS, with no container at all.
    const bare = await runAudioExport(
      { ...makeAudioSpec(chain, 'clean-bare.aac', 'aud-bare-aac', 'aac'), bitrate: '192k' },
      () => {}
    )
    expect((await ffprobeJson(bare.outputPath)).format.format_name).toBe('aac')
    // And it is audio you can decode end to end, with the length of the source.
    expect((await probeAudio(m4a.outputPath)).duration).toBeGreaterThan(7)
  })

  it('mux replaces video audio track with processed audio (faststart)', async () => {
    const out = path.join(workDir, 'muxed.mp4')
    await runAudioMux('mux1', landscapeSrc, voiceWav, out, () => {})
    const info = await ffprobeJson(out)
    expect(info.streams.some((s) => s.codec_type === 'video')).toBe(true)
    const a = info.streams.find((s) => s.codec_type === 'audio')
    expect(a?.codec_name).toBe('aac')
    await assertFaststart(out)
  })
})

describe('audio cuts re-attached to video (real ffmpeg, T-82)', () => {
  // "Re-attach to video" used to render the cleaned audio (cut regions
  // CLOSED — `aselect` + `asetpts`, so the audio gets shorter) and mux it
  // onto the video with `-c:v copy -shortest`: a picture that was never cut.
  // From the first cut on, sound ran ahead of picture by the total cut length
  // and `-shortest` quietly threw away the video's last N seconds. Nothing
  // errored; every file looked fine in isolation.
  //
  // The fixture is the ramp: every video frame is a flat gray whose luma is
  // 12 * its own source second, and the audio is a quiet bed with one loud
  // burst at 10.0-11.5 s. Cutting 4 s -> 7 s (3 s) therefore has exactly one
  // right answer: the frame at output t shows source t (t < 4) or t + 3
  // (t >= 4), the burst lands at output 7.0-8.5, and the file is 17 s of
  // picture AND 17 s of sound. The audio goes through the real flow:
  // extractAudioFromVideo (the 48 kHz stereo track the Audio Studio loads),
  // then runAudioReattach (what the Export button's mux-back branch calls).
  const CUT = { startSec: 4, endSec: 7 }
  const CUT_LEN = CUT.endSec - CUT.startSec
  const SOURCE_LEN = 20
  const RAMP_FPS = 24
  const LUMA_PER_SEC = 12
  let outDir = ''
  const progress: Array<{ pass: string; percent: number }> = []

  async function reattach(
    name: string,
    cutRegions: Array<{ startSec: number; endSec: number }>,
    videoPath = rampSrc,
    chainExtra: Partial<ChainSpec> = {}
  ): Promise<{ outputPath: string; dir: string }> {
    const dir = path.join(outDir, name)
    await mkdir(dir, { recursive: true })
    const extracted = await extractAudioFromVideo(rampSrc)
    try {
      const outputPath = path.join(dir, 'ramp-cleaned.mp4')
      progress.length = 0
      await runAudioReattach(
        {
          jobId: `reattach-${name}`,
          videoPath,
          sourcePath: extracted.wavPath,
          outputPath,
          chain: { ...DEFAULT_CHAIN_SPEC, ...chainExtra, cutRegions }
        },
        (p) => progress.push({ pass: p.pass, percent: p.percent })
      )
      return { outputPath, dir }
    } finally {
      await extracted.cleanup()
    }
  }

  /** The frame at output second `outT` must be the source's second `srcT` (the ramp's luma is 12 x source second). */
  async function expectLumaAt(file: string, outT: number, srcT: number): Promise<void> {
    const luma = await meanLuma(file, outT)
    expect(
      Math.abs(luma - srcT * LUMA_PER_SEC),
      `frame at output ${outT} s reads luma ${luma}; source ${srcT} s is ${srcT * LUMA_PER_SEC}`
    ).toBeLessThan(8)
  }

  /** md5 of the video packets alone: equal iff the stream was copied, not re-encoded. */
  async function videoPacketMd5(file: string): Promise<string> {
    const { stdout } = await ff(['-hide_banner', '-i', file, '-map', '0:v:0', '-c', 'copy', '-f', 'md5', '-'])
    const m = stdout.match(/MD5=([0-9a-f]{32})/)
    if (!m) throw new Error(`no md5 for ${path.basename(file)}`)
    return m[1]
  }

  beforeAll(async () => {
    outDir = path.join(workDir, 'reattach')
    await mkdir(outDir, { recursive: true })
  })

  it('a cut removes the same span from the picture and the sound, and they end together', async () => {
    const { outputPath, dir } = await reattach('cut', [CUT])
    const info = await ffprobeJson(outputPath)
    const v = info.streams.find((s) => s.codec_type === 'video')
    const a = info.streams.find((s) => s.codec_type === 'audio')
    expect(v?.codec_name).toBe('h264')
    expect(a?.codec_name).toBe('aac')

    const expected = SOURCE_LEN - CUT_LEN
    const vDur = Number(v?.duration)
    const aDur = Number(a?.duration)
    // Source minus cut — for BOTH streams (the picture used to stay at 20 s,
    // the sound at 17) — and equal to each other.
    expect(vDur, `video duration ${vDur}`).toBeGreaterThan(expected - 0.25)
    expect(vDur, `video duration ${vDur}`).toBeLessThan(expected + 0.25)
    expect(aDur, `audio duration ${aDur}`).toBeGreaterThan(expected - 0.25)
    expect(aDur, `audio duration ${aDur}`).toBeLessThan(expected + 0.25)
    expect(Math.abs(vDur - aDur), `video ${vDur} s vs audio ${aDur} s`).toBeLessThan(0.15)
    await assertFaststart(outputPath)

    // The re-encode keeps the source's cadence: setpts leaves the graph's
    // frame rate unknown, and ffmpeg's fallback is a forced 25 fps CFR (so a
    // 24 fps recording came out at 25, with duplicated frames).
    const [num, den] = (v?.avg_frame_rate ?? '0/1').split('/').map(Number)
    const fps = num / den
    expect(Math.abs(fps - RAMP_FPS), `output frame rate ${v?.avg_frame_rate}`).toBeLessThan(0.5)

    // The picture is cut where the audio is: before the cut it is the source,
    // after it the frame at output t is source second t + 3 — including the
    // very end, the part the old -shortest dropped.
    const expectLuma = (outT: number, srcT: number): Promise<void> =>
      expectLumaAt(outputPath, outT, srcT)
    await expectLuma(3.5, 3.5)
    await expectLuma(5.0, 5.0 + CUT_LEN)
    await expectLuma(16.0, 16.0 + CUT_LEN)

    // The sound: the burst (source 10.0-11.5 s) is at output 7.0-8.5 s, and the
    // picture under its first instant is source second 10. Together with the
    // luma reads above, that is "in step".
    const quietBefore = await bandMeanVolume(outputPath, 6.0, 0.8, 440)
    const burst = await bandMeanVolume(outputPath, 7.2, 1.1, 440)
    const quietAfter = await bandMeanVolume(outputPath, 8.7, 1.0, 440)
    expect(burst - quietBefore, `burst ${burst} dB vs before ${quietBefore} dB`).toBeGreaterThan(15)
    expect(burst - quietAfter, `burst ${burst} dB vs after ${quietAfter} dB`).toBeGreaterThan(15)
    await expectLuma(7.2, 10.2)

    // The picture is re-encoded, which takes real time, so the mux pass has
    // to report progress against a real duration (it used to be a stream copy
    // measured against 0, and would sit at 0% for the whole encode). Every
    // job ends with one synthetic 100% event, so "moved" means a SECOND
    // non-zero mux event — ffmpeg's own.
    const muxMoved = progress.filter((p) => p.pass === 'mux' && p.percent > 0)
    expect(muxMoved.length, `mux progress: ${JSON.stringify(muxMoved)}`).toBeGreaterThanOrEqual(2)

    // The intermediate .cleaned.wav is gone; the output is all that is left.
    expect(await readdir(dir)).toEqual(['ramp-cleaned.mp4'])
  }, 120_000)

  it('with no cuts the picture is stream-copied untouched, and still no litter', async () => {
    const { outputPath, dir } = await reattach('nocut', [])
    // Byte-cheap path: the video packets are the source's own.
    expect(await videoPacketMd5(outputPath)).toBe(await videoPacketMd5(rampSrc))
    const info = await ffprobeJson(outputPath)
    const v = info.streams.find((s) => s.codec_type === 'video')
    const a = info.streams.find((s) => s.codec_type === 'audio')
    expect(Math.abs(Number(v?.duration) - SOURCE_LEN)).toBeLessThan(0.25)
    expect(Math.abs(Number(a?.duration) - SOURCE_LEN)).toBeLessThan(0.25)
    expect(await readdir(dir)).toEqual(['ramp-cleaned.mp4'])
  }, 120_000)

  /**
   * Re-attach a cut of the ramp with a secondary track that is silent except a
   * 3 kHz burst at source 12.0-13.5 s (AFTER the cut, so correctly cut it sits
   * at output 9.0-10.5 s, under the picture of source seconds 12-13.5), and
   * check that picture, voice, music and every duration agree.
   */
  async function expectSecondaryTrackCut(name: string, musicSeconds: number): Promise<void> {
    const music = path.join(outDir, `music-burst-${musicSeconds}s.wav`)
    await ff([
      '-y',
      '-f', 'lavfi',
      '-i', `sine=frequency=3000:sample_rate=48000:duration=${musicSeconds},volume='if(between(t,12,13.5),1,0.001)':eval=frame`,
      '-ac', '2',
      music
    ])
    const { outputPath, dir } = await reattach(name, [CUT], rampSrc, {
      secondaryTrack: {
        filePath: music,
        fileName: path.basename(music),
        role: 'music',
        gainDb: 0,
        duckUnderPrimary: false
      }
    })
    const info = await ffprobeJson(outputPath)
    const v = info.streams.find((s) => s.codec_type === 'video')
    const a = info.streams.find((s) => s.codec_type === 'audio')
    const expected = SOURCE_LEN - CUT_LEN
    const vDur = Number(v?.duration)
    const aDur = Number(a?.duration)
    const cDur = Number(info.format.duration)
    for (const [label, dur] of [['video', vDur], ['audio', aDur], ['container', cDur]] as const) {
      expect(dur, `${label} duration ${dur}`).toBeGreaterThan(expected - 0.25)
      expect(dur, `${label} duration ${dur}`).toBeLessThan(expected + 0.25)
    }
    expect(Math.abs(vDur - aDur), `video ${vDur} s vs audio ${aDur} s`).toBeLessThan(0.15)

    // The music's burst moved with everything else: loud at output 9.2-10.3,
    // quiet where the uncut file would have put it (12.2-13.3) and before it.
    const musicBurst = await bandMeanVolume(outputPath, 9.2, 1.1, 3000)
    const musicUncutSpot = await bandMeanVolume(outputPath, 12.2, 1.1, 3000)
    const musicBefore = await bandMeanVolume(outputPath, 7.6, 1.0, 3000)
    expect(musicBurst - musicUncutSpot, `music burst ${musicBurst} dB vs where uncut ${musicUncutSpot} dB`).toBeGreaterThan(15)
    expect(musicBurst - musicBefore, `music burst ${musicBurst} dB vs before ${musicBefore} dB`).toBeGreaterThan(15)
    // The voice is still cut too (its burst: source 10.0-11.5 -> output 7.0-8.5),
    // and the picture under the music's first instant is source second 12.
    const voiceBurst = await bandMeanVolume(outputPath, 7.2, 1.1, 440)
    const voiceBefore = await bandMeanVolume(outputPath, 6.0, 0.8, 440)
    expect(voiceBurst - voiceBefore, `voice burst ${voiceBurst} dB vs ${voiceBefore} dB`).toBeGreaterThan(15)
    await expectLumaAt(outputPath, 9.2, 12.2)
    expect(await readdir(dir)).toEqual(['ramp-cleaned.mp4'])
  }

  it('a secondary track is cut with the voice, so music, voice and picture stay in step', async () => {
    // The cut belongs to the FINAL audio. With a secondary track the chain
    // used to cut only the primary input: the music ran uncut beside a cut
    // voice, the mix came out as long as the music (20 s against a 17 s
    // picture), and the music's own moments sat 3 s late. Here the music is
    // exactly as long as the source.
    await expectSecondaryTrackCut('cut-secondary', SOURCE_LEN)
  }, 120_000)

  it('a music bed longer than the picture is trimmed to it, not shifted', async () => {
    // The mix is as long as the voice (T-111), so the 26 s bed ends with the
    // 20 s source; it must not move anything, so the burst that lands at its
    // shifted time in the equal-length case above lands there again.
    await expectSecondaryTrackCut('cut-secondary-long', SOURCE_LEN + 6)
  }, 120_000)

  it('a mux that fails still removes the intermediate WAV', async () => {
    // The video does not exist, so the export pass finishes (the WAV is a
    // real, complete file by then) and the mux pass dies on its input.
    const dir = path.join(outDir, 'failing')
    await mkdir(dir, { recursive: true })
    await expect(
      reattach('failing', [CUT], path.join(dir, 'no-such-video.mp4'))
    ).rejects.toThrow(/^FFmpeg exit \d+: /)
    expect(await readdir(dir)).toEqual([])
  }, 120_000)

  it('refuses to clobber a file that sits where the intermediate WAV would go', async () => {
    // An output named X.mp4 stages its audio at X.cleaned.wav and deletes it
    // afterwards. If that path is the very file the job reads from, writing
    // and then deleting it would destroy the user's source: the job has to
    // stop before touching anything.
    const dir = path.join(outDir, 'collide')
    await mkdir(dir, { recursive: true })
    const extracted = await extractAudioFromVideo(rampSrc)
    const source = path.join(dir, 'collide.cleaned.wav')
    try {
      await copyFile(extracted.wavPath, source)
      const before = await readFile(source)
      await expect(
        runAudioReattach(
          {
            jobId: 'reattach-collide',
            videoPath: rampSrc,
            sourcePath: source,
            outputPath: path.join(dir, 'collide.mp4'),
            chain: { ...DEFAULT_CHAIN_SPEC, cutRegions: [CUT] }
          },
          () => {}
        )
      ).rejects.toThrow(/^Assertion failed: .*intermediate/)
      expect(existsSync(source)).toBe(true)
      expect((await readFile(source)).equals(before)).toBe(true)
      expect(existsSync(path.join(dir, 'collide.mp4'))).toBe(false)
    } finally {
      await extracted.cleanup()
    }
  }, 120_000)
})

describe('audio mix bus, levels and re-attach (real ffmpeg, T-111)', () => {
  let dir = ''
  let tone4 = '' // 4 s mono tone, the "voice"
  let tone12 = ''
  let loudTone = '' // 4 s tone at -3 dBFS
  let silent4 = ''
  let silentBed12 = ''
  let music12 = ''
  let music4 = ''

  const wav = async (name: string, lavfi: string, extra: string[] = []): Promise<string> => {
    const file = path.join(dir, name)
    await ff(['-y', '-f', 'lavfi', '-i', lavfi, ...extra, file])
    return file
  }

  beforeAll(async () => {
    dir = path.join(workDir, 't111')
    await mkdir(dir, { recursive: true })
    tone4 = await wav('tone4.wav', 'sine=frequency=300:sample_rate=48000:duration=4')
    tone12 = await wav('tone12.wav', 'sine=frequency=300:sample_rate=48000:duration=12')
    loudTone = await wav('loud.wav', 'aevalsrc=0.7*sin(2*PI*300*t):s=48000:d=4')
    silent4 = await wav('silent4.wav', 'anullsrc=r=48000:cl=mono', ['-t', '4'])
    silentBed12 = await wav('silentbed.wav', 'anullsrc=r=48000:cl=stereo', ['-t', '12'])
    music12 = await wav('music12.wav', 'sine=frequency=3000:sample_rate=48000:duration=12', ['-ac', '2'])
    music4 = await wav('music4.wav', 'sine=frequency=3000:sample_rate=48000:duration=4', ['-ac', '2'])
  })

  const bed = (filePath: string, duck: boolean): ChainSpec['secondaryTrack'] => ({
    filePath,
    fileName: path.basename(filePath),
    role: 'music',
    gainDb: 0,
    duckUnderPrimary: duck
  })

  let seq = 0
  async function render(
    sourcePath: string,
    chain: Partial<ChainSpec>
  ): Promise<{ outputPath: string; loudnessSkipped?: boolean }> {
    const n = seq++
    return runAudioExport(
      {
        jobId: `t111-${n}`,
        sourcePath,
        outputPath: path.join(dir, `out-${n}.wav`),
        chain: { ...DEFAULT_CHAIN_SPEC, ...chain },
        format: 'wav'
      },
      () => {}
    )
  }

  async function volume(file: string, stat: 'mean_volume' | 'max_volume'): Promise<number> {
    const { stderr } = await ff(['-hide_banner', '-i', file, '-af', 'volumedetect', '-f', 'null', '-'])
    const m = stderr.match(new RegExp(`${stat}:\\s*(-?[\\d.]+)\\s*dB`))
    if (!m) throw new Error('no volumedetect output')
    return Number(m[1])
  }

  const seconds = async (file: string): Promise<number> => (await probeAudio(file)).duration

  it.each([false, true])(
    'a silent second track leaves the voice at its own level (duck: %s)',
    async (duck) => {
      const alone = await render(tone4, {})
      const mixed = await render(tone4, { secondaryTrack: bed(silentBed12, duck) })
      const a = await volume(alone.outputPath, 'mean_volume')
      const m = await volume(mixed.outputPath, 'mean_volume')
      expect(Math.abs(a - m), `voice alone ${a} dB, with a silent bed ${m} dB`).toBeLessThan(0.5)
    }
  )

  it.each([false, true])('a 4 s voice over a 12 s bed exports 4 s (duck: %s)', async (duck) => {
    const res = await render(tone4, { secondaryTrack: bed(music12, duck) })
    const d = await seconds(res.outputPath)
    expect(Math.abs(d - 4), `duration ${d}`).toBeLessThan(0.1)
  })

  it.each([false, true])(
    'a 12 s voice over a 4 s bed keeps all 12 s of voice (duck: %s)',
    async (duck) => {
      const res = await render(tone12, { secondaryTrack: bed(music4, duck) })
      const d = await seconds(res.outputPath)
      expect(Math.abs(d - 12), `duration ${d}`).toBeLessThan(0.1)
      const early = await bandMeanVolume(res.outputPath, 1, 2, 300)
      const late = await bandMeanVolume(res.outputPath, 8, 2, 300)
      expect(Math.abs(early - late), `voice ${early} dB then ${late} dB`).toBeLessThan(0.5)
    }
  )

  it('a mix that would clip is held at the -1.5 dB ceiling', async () => {
    const res = await render(loudTone, { secondaryTrack: bed(loudTone, false) })
    expect(await volume(res.outputPath, 'max_volume')).toBeLessThanOrEqual(-1.3)
  })

  it('gain on a loud source is limited, not clipped', async () => {
    const res = await render(loudTone, { gainDb: 12, compressor: 'voice' })
    expect(await volume(res.outputPath, 'max_volume')).toBeLessThanOrEqual(-1.3)
  })

  it('a silent take with Even volume on still exports, and says levelling was skipped', async () => {
    const res = await render(silent4, { loudnorm: true })
    expect(res.loudnessSkipped).toBe(true)
    expect(Math.abs((await seconds(res.outputPath)) - 4)).toBeLessThan(0.1)
  })

  it('a silent voice over music with Even volume on levels the music instead', async () => {
    const res = await render(silent4, { loudnorm: true, secondaryTrack: bed(music12, false) })
    expect(res.loudnessSkipped).toBeFalsy()
    const lufs = await measureLufs(res.outputPath)
    expect(Math.abs(lufs - -16), `LUFS ${lufs}`).toBeLessThan(2)
  })

  it.each([
    ['voice alone', false],
    ['with a second track', true]
  ])('the Gain slider is audible with Even volume on (%s)', async (_name, withBed) => {
    const chain = { loudnorm: true, secondaryTrack: withBed ? bed(silentBed12, false) : null }
    const flat = await measureLufs((await render(tone4, chain)).outputPath)
    const down = await measureLufs((await render(tone4, { ...chain, gainDb: -6 })).outputPath)
    expect(flat - down, `gain 0 → ${flat} LUFS, gain -6 → ${down} LUFS`).toBeGreaterThan(5)
    expect(flat - down).toBeLessThan(7)
  })

  it('a stronger noise setting removes more noise', async () => {
    // Steady hiss with a tone over its second half: the first half is noise only.
    const noisy = path.join(dir, 'noisy.wav')
    await ff([
      '-y',
      '-f', 'lavfi', '-i', 'anoisesrc=color=white:sample_rate=48000:amplitude=0.02:duration=8:seed=7',
      '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000:duration=8,volume=0:enable=lt(t\\,4)',
      '-filter_complex', 'amix=inputs=2:normalize=0', noisy
    ])
    const floor: number[] = []
    for (const denoise of ['off', 'light', 'medium', 'aggressive'] as const) {
      const res = await render(noisy, { denoise })
      floor.push(await bandMeanVolume(res.outputPath, 1, 2.5, 3000))
    }
    const [off, light, medium, aggressive] = floor as [number, number, number, number]
    const label = `off ${off}, light ${light}, medium ${medium}, aggressive ${aggressive}`
    expect(off - light, label).toBeGreaterThan(3)
    expect(light - medium, label).toBeGreaterThan(2)
    expect(medium - aggressive, label).toBeGreaterThan(2)
  })

  async function reattachCut(video: string, name: string): Promise<string> {
    const extracted = await extractAudioFromVideo(video)
    try {
      const outputPath = path.join(dir, `${name}.mp4`)
      await runAudioReattach(
        {
          jobId: `t111-${name}`,
          videoPath: video,
          sourcePath: extracted.wavPath,
          outputPath,
          chain: { ...DEFAULT_CHAIN_SPEC, cutRegions: [{ startSec: 2, endSec: 3 }] }
        },
        () => {}
      )
      return outputPath
    } finally {
      await extracted.cleanup()
    }
  }

  it('re-attach with a cut keeps a variable-frame-rate recording at source minus cut', async () => {
    // 30 fps for 5 s, then 10 fps for 5 s: what a screen recorder writes.
    const vfr = path.join(dir, 'vfr.mp4')
    await ff([
      '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=10',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=10',
      '-vf', "select='lt(t\\,5)+not(mod(n\\,3))'",
      '-fps_mode', 'vfr',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', vfr
    ])
    const info = await probeVideo(vfr)
    expect(Math.abs(info.fps - 20), `fixture must be VFR, avg ${info.fps}`).toBeLessThan(1)

    // The picture's own length: its last frame ends a little short of 10 s.
    const stream = (j: Awaited<ReturnType<typeof ffprobeJson>>, type: string): number =>
      Number(j.streams.find((s) => s.codec_type === type)?.duration)
    const source = stream(await ffprobeJson(vfr), 'video')
    expect(source).toBeGreaterThan(9.8)

    const out = await ffprobeJson(await reattachCut(vfr, 'vfr-cut'))
    const v = stream(out, 'video')
    const a = stream(out, 'audio')
    expect(Math.abs(v - (source - 1)), `video ${v} s from a ${source} s source`).toBeLessThanOrEqual(0.1)
    expect(Math.abs(a - (source - 1)), `audio ${a} s`).toBeLessThanOrEqual(0.1)
  }, 120_000)

  it('re-attach with a cut accepts an odd-sized recording', async () => {
    const odd = path.join(dir, 'odd.mp4')
    await ff([
      '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=642x360:rate=30:duration=5',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=5',
      // testsrc2 rounds an odd size down on its own, so crop to it instead.
      '-vf', 'format=yuv444p,crop=641:359',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv444p',
      '-c:a', 'aac', '-shortest', odd
    ])
    expect((await probeVideo(odd)).width, 'fixture must be odd').toBe(641)
    const out = await ffprobeJson(await reattachCut(odd, 'odd-cut'))
    const v = out.streams.find((s) => s.codec_type === 'video')
    expect([v?.width, v?.height]).toEqual([640, 358])
  }, 120_000)
})

describe('Hear it cleaned matches the export (real ffmpeg, T-145)', () => {
  let dir = ''
  let halves = '' // 40 s: 20 s quiet then 20 s loud (close enough for one gain)
  let peaky = '' // quiet halves and one loud click: no single gain fits
  let marked = '' // 100 s of 300 Hz, 1 kHz at 74-76 s, 3 kHz at 80-81 s
  let voice = '' // 100 s, on and off every 2 s
  let music = '' // a different pitch every 5 s
  const PITCHES = [500, 800, 1200, 1800, 2700, 4000, 6000, 9000]

  const wav = async (name: string, expr: string, secs = 40): Promise<string> => {
    const file = path.join(dir, name)
    await ff(['-y', '-f', 'lavfi', '-i', `aevalsrc='${expr}':s=48000:d=${secs}`, file])
    return file
  }

  beforeAll(async () => {
    dir = path.join(workDir, 't145')
    await mkdir(dir, { recursive: true })
    halves = await wav('halves.wav', 'if(lt(t,20),0.06,0.18)*sin(2*PI*300*t)')
    peaky = await wav(
      'peaky.wav',
      'if(lt(t,20),0.02,0.06)*sin(2*PI*300*t)+between(t,35,35.05)*0.8*sin(2*PI*900*t)'
    )
    marked = await wav(
      'marked.wav',
      '0.2*sin(2*PI*if(between(t,74,76),1000,if(between(t,80,81),3000,300))*t)',
      100
    )
    voice = await wav('voice.wav', 'if(lt(mod(t,4),2),0.2,0.002)*sin(2*PI*300*t)', 100)
    const steps = PITCHES.map((hz, i) => `eq(mod(floor(t/5),8),${i})*${hz}`).join('+')
    music = await wav('music.wav', `0.2*sin(2*PI*(${steps})*t)`, 100)
  })

  afterAll(async () => {
    await discardAudioPreview()
  })

  let seq = 0
  /** The preview at `playhead` and the whole export of the same chain. */
  async function both(
    sourcePath: string,
    playhead: number,
    patch: Partial<ChainSpec>
  ): Promise<{ preview: string; exported: string; startSec: number }> {
    const n = seq++
    const chain = { ...DEFAULT_CHAIN_SPEC, ...patch }
    const exported = path.join(dir, `export-${n}.wav`)
    await runAudioExport(
      { jobId: `t145-e${n}`, sourcePath, outputPath: exported, chain, format: 'wav' },
      () => {}
    )
    const res = await runAudioPreview(
      { jobId: `t145-p${n}`, sourcePath, chain, startSec: playhead },
      () => {}
    )
    const preview = path.join(dir, `preview-${n}.wav`)
    await copyFile(res.outputPath, preview)
    return { preview, exported, startSec: res.startSec }
  }

  async function level(file: string, start: number, len: number, hz?: number): Promise<number> {
    const band = hz ? `bandpass=f=${hz}:width_type=q:w=5,` : ''
    const { stderr } = await ff([
      '-hide_banner', '-ss', String(start), '-t', String(len), '-i', file,
      '-af', `${band}volumedetect`, '-f', 'null', '-'
    ])
    const m = stderr.match(/mean_volume:\s*(-?[\d.]+)\s*dB/)
    if (!m) throw new Error('no volumedetect output')
    return Number(m[1])
  }

  /** Largest level gap, second by second, between preview and export. */
  async function worstGap(
    r: { preview: string; exported: string },
    exportStart: number
  ): Promise<{ gap: number; detail: string }> {
    let gap = 0
    const rows: string[] = []
    for (let t = 0; t < 15; t++) {
      const p = await level(r.preview, t + 0.1, 0.8)
      const e = await level(r.exported, exportStart + t + 0.1, 0.8)
      rows.push(`${t}s ${p}/${e}`)
      gap = Math.max(gap, Math.abs(p - e))
    }
    return { gap, detail: `preview/export dB: ${rows.join(', ')}` }
  }

  const seconds = async (file: string): Promise<number> => (await probeAudio(file)).duration

  it.each([
    ['the quiet half', 2],
    ['a span over the change', 14]
  ])('Even volume uses the gain of the whole file (%s)', async (_name, playhead) => {
    const r = await both(halves, playhead, { loudnorm: true })
    expect(Math.abs((await seconds(r.preview)) - 15)).toBeLessThan(0.1)
    const { gap, detail } = await worstGap(r, playhead)
    console.info(`[T-145] linear, from ${playhead} s: worst ${gap.toFixed(2)} dB`)
    expect(gap, detail).toBeLessThan(0.5)
  })

  it.each([2, 14, 22])(
    'Even volume that has to adapt still sounds like the export (from %i s)',
    async (playhead) => {
      const r = await both(peaky, playhead, { loudnorm: true })
      // Proof this fixture is the adapting case: the export's halves are no
      // longer 9.5 dB apart, so no single gain was used.
      const apart = (await level(r.exported, 28, 4)) - (await level(r.exported, 5, 4))
      expect(apart, `halves ${apart} dB apart`).toBeLessThan(7)
      const { gap, detail } = await worstGap(r, playhead)
      console.info(`[T-145] adapting, from ${playhead} s: worst ${gap.toFixed(2)} dB`)
      expect(gap, detail).toBeLessThan(1.5)
    }
  )

  it('adapting Even volume stays close when reading cannot start at 0:00', async () => {
    const long = await wav(
      'long.wav',
      'if(lt(mod(t,40),20),0.02,0.06)*sin(2*PI*300*t)+between(mod(t,40),35,35.05)*0.8*sin(2*PI*900*t)',
      150
    )
    const r = await both(long, 100, { loudnorm: true })
    const { gap, detail } = await worstGap(r, 100)
    console.info(`[T-145] adapting, long file: worst ${gap.toFixed(2)} dB`)
    expect(gap, detail).toBeLessThan(1.5)
  })

  it.each(['wav', 'mp3'])(
    'a removed part inside the span is removed at the same moment (%s source)',
    async (kind) => {
      let source = marked
      if (kind === 'mp3') {
        source = path.join(dir, 'marked.mp3')
        await ff(['-y', '-i', marked, '-b:a', '192k', source])
      }
      const r = await both(source, 70, { cutRegions: [{ startSec: 74, endSec: 76 }] })
      expect(r.startSec).toBeCloseTo(70, 2)
      expect(Math.abs((await seconds(r.preview)) - 15)).toBeLessThan(0.1)
      // The 1 kHz part is gone...
      for (let t = 0; t < 15; t++) {
        const at1k = await level(r.preview, t + 0.2, 0.6, 1000)
        expect(at1k, `1 kHz at ${t} s of the preview`).toBeLessThan(-35)
      }
      // ...and the 3 kHz mark (source 80 s, 78 s of the export) has moved up.
      for (const [hz, t] of [[3000, 8.2], [300, 6], [300, 10]] as const) {
        const p = await level(r.preview, t, 0.6, hz)
        const e = await level(r.exported, 70 + t, 0.6, hz)
        expect(Math.abs(p - e), `${hz} Hz at ${t} s: preview ${p}, export ${e}`).toBeLessThan(1)
        expect(p).toBeGreaterThan(-30)
      }
    }
  )

  const bed = (patch: Partial<NonNullable<ChainSpec['secondaryTrack']>> = {}) => ({
    filePath: music,
    fileName: 'music.wav',
    role: 'music' as const,
    gainDb: 0,
    duckUnderPrimary: false,
    ...patch
  })

  it.each([false, true])('a second track is at the same moment of the music (duck: %s)', async (duck) => {
    const r = await both(voice, 82, { secondaryTrack: bed({ duckUnderPrimary: duck }) })
    // Music at 82 s is the 500 Hz step (80-85 s), then 800, then 1200.
    for (const [t, hz] of [[0.2, 500], [5.2, 800], [10.2, 1200]] as const) {
      const p = await level(r.preview, t, 1.5, hz)
      const e = await level(r.exported, 82 + t, 1.5, hz)
      expect(Math.abs(p - e), `${hz} Hz at ${t} s: preview ${p}, export ${e}`).toBeLessThan(1)
    }
  })

  it.each([
    ['levelled mix', { loudnorm: true }, {}],
    ['matched loudness', {}, { matchLoudness: true }],
    ['levelled, matched and ducked', { loudnorm: true }, { matchLoudness: true, duckUnderPrimary: true }]
  ])('a second track that adapts stays close to the export (%s)', async (name, chain, track) => {
    const r = await both(voice, 82, { ...chain, secondaryTrack: bed(track) })
    const { gap, detail } = await worstGap(r, 82)
    console.info(`[T-145] ${name}: worst ${gap.toFixed(2)} dB`)
    expect(gap, detail).toBeLessThan(1.5)
  })

  it('music that ends before the span leaves the voice, at its own level', async () => {
    const short = path.join(dir, 'short.wav')
    await ff(['-y', '-i', music, '-t', '4', short])
    const r = await both(voice, 70, { secondaryTrack: bed({ filePath: short, duckUnderPrimary: true }) })
    expect(Math.abs((await seconds(r.preview)) - 15)).toBeLessThan(0.1)
    const { gap, detail } = await worstGap(r, 70)
    expect(gap, detail).toBeLessThan(0.5)
  })

  it('a silent take previews unlevelled, and says so', async () => {
    const silent = path.join(dir, 'silent.wav')
    await ff(['-y', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '4', silent])
    const res = await runAudioPreview(
      { jobId: 't145-silent', sourcePath: silent, chain: { ...DEFAULT_CHAIN_SPEC, loudnorm: true }, startSec: 4 },
      () => {}
    )
    expect(res.loudnessSkipped).toBe(true)
    expect(Math.abs((await seconds(res.outputPath)) - 4)).toBeLessThan(0.1)
  })

  it('measures once, keeps one preview file, and discards it', async () => {
    const chain = { ...DEFAULT_CHAIN_SPEC, loudnorm: true, gainDb: -1 }
    const run = async (jobId: string, startSec: number, patch: Partial<ChainSpec> = {}) => {
      const passes = new Set<string>()
      const res = await runAudioPreview(
        { jobId, sourcePath: halves, chain: { ...chain, ...patch }, startSec },
        (p) => passes.add(p.pass)
      )
      return { passes, file: res.outputPath }
    }
    const first = await run('t145-c1', 0)
    expect(first.passes).toContain('measure')
    const second = await run('t145-c2', 5, { gainDb: -3 })
    // Gain is applied after the measure, so it does not spoil it.
    expect(second.passes).not.toContain('measure')
    expect(existsSync(first.file)).toBe(false)
    const third = await run('t145-c3', 5, { rumbleHighpass: true })
    expect(third.passes).toContain('measure')
    expect(await readdir(path.dirname(third.file))).toEqual([path.basename(third.file)])
    await discardAudioPreview()
    expect(existsSync(third.file)).toBe(false)
  })

  it('a cancelled preview rejects as canceled and leaves no file', async () => {
    await discardAudioPreview()
    const chain = { ...DEFAULT_CHAIN_SPEC, loudnorm: true, denoise: 'medium' as const }
    const job = runAudioPreview(
      { jobId: 't145-cancel', sourcePath: peaky, chain, startSec: 0 },
      () => cancelAudioJob('t145-cancel')
    )
    await expect(job).rejects.toThrow(/cancel/i)
    const dirOfPreviews = path.join(os.tmpdir(), 'imagii-preview')
    expect(existsSync(dirOfPreviews) ? await readdir(dirOfPreviews) : []).toEqual([])
  })

  it('says plainly when everything is marked to be removed', async () => {
    const chain = { ...DEFAULT_CHAIN_SPEC, cutRegions: [{ startSec: 0, endSec: 40 }] }
    await expect(
      runAudioPreview({ jobId: 't145-none', sourcePath: halves, chain, startSec: 0 }, () => {})
    ).rejects.toThrow(/nothing to hear/)
  })
})

describe('subtitles path escaping (real ffmpeg)', () => {
  // Burn-in derives the SRT name from the untouched source filename, so
  // apostrophes/spaces/commas all reach the subtitles= filter argument.
  // escapeSubtitlesPath is the round-18 two-level escaper; this pins it
  // against ffmpeg's actual filtergraph parser, not just a string shape.
  it.each([
    "Sam's Highlight-123.srt",
    'plain.srt',
    'with space.srt',
    'weird,name;[x].srt'
  ])('burns subtitles from %s', async (name) => {
    const srtPath = path.join(workDir, name)
    await writeFile(srtPath, '1\n00:00:00,000 --> 00:00:02,000\nHELLO\n', 'utf8')
    const out = path.join(workDir, `sub-${Math.abs(hashCode(name))}.mp4`)
    await ff([
      '-y',
      '-i', noAudioSrc,
      '-vf', `subtitles=${escapeSubtitlesPath(srtPath)}:force_style='FontSize=24'`,
      '-frames:v', '5',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      out
    ])
    expect(existsSync(out)).toBe(true)
  })
})

function hashCode(s: string): number {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return h
}

describe('probe error contract (real ffprobe)', () => {
  it('probeVideo rejects a file with no video stream', async () => {
    await expect(probeVideo(voiceWav)).rejects.toThrow(/no video stream/i)
  })

  it('probeAudio rejects a file with no audio stream', async () => {
    await expect(probeAudio(noAudioSrc)).rejects.toThrow(/no audio stream/i)
  })

  it('probeVideo reports source dimensions and duration accurately', async () => {
    const p = await probeVideo(landscapeSrc)
    expect(p.width).toBe(1920)
    expect(p.height).toBe(1080)
    expect(p.duration).toBeGreaterThan(5.5)
    expect(p.duration).toBeLessThan(6.5)
    expect(p.audioCodec).toBe('aac')
  })

  it('probeVideo refuses a text file that the ansi demuxer claims as video', async () => {
    // T-08. ffprobe itself is perfectly happy here: its `tty` demuxer
    // registers the `.txt` extension and synthesizes a 640x400 pal8 "video"
    // stream in the `ansi` (ASCII/ANSI art) decoder out of ANY text, exit 0
    // and a non-zero duration. So every check probeVideo had — a video
    // stream exists, duration > 0 — passed, and a streamer's notes file
    // imported with a full export panel behind it. Only a codec floor can
    // refuse this, and only a real ffprobe run can prove the floor fires:
    // the first two assertions are here to show that ffprobe still hands
    // back the bogus stream, so the third is testing the guard and not a
    // change of heart in the binary.
    const notes = path.join(workDir, 'stream-notes.txt')
    await writeFile(notes, 'this is not a video, it is a text file\n', 'utf8')

    const raw = await ffprobeJson(notes)
    expect(raw.format.format_name).toBe('tty')
    expect(raw.streams.find((s) => s.codec_type === 'video')?.codec_name).toBe('ansi')

    await expect(probeVideo(notes)).rejects.toThrow(
      /^This file is text, not a video — pick a video file such as MP4, MOV, or MKV\.$/
    )
  })
})

describe('import conversion for non-native containers (real ffmpeg)', () => {
  // Round 20: the import lists now include containers Chromium's <video>
  // element can't play (shared/mediaFormats CONVERT_VIDEO_EXTENSIONS).
  // These convert to an mp4 working copy on import via convertForImport.
  // Per IMG-PREC this claim needs real-binary proof per container: the
  // fixture is generated by real ffmpeg IN that container, converted by
  // the real production function, and the output probed for h264+aac,
  // duration, and faststart.
  // Per-platform reality for the mpegts family (ts/m2ts): ffmpeg-static
  // ships different builders per platform. The linux binary
  // (johnvansickle 7.0.2) SIGSEGVs on any muxed output from mpegts
  // input, so those entries only run where the SHIPPED builder does
  // (win32, gyan.dev 6.1.1 — proven clean under wine 2026-08-14, both
  // codec shapes + m2ts + wav extraction). The linux segfault itself is
  // pinned by its own test below so an ffmpeg-static upgrade that fixes
  // it surfaces as a failing test instead of silent dead weight.
  const CONTAINERS: Array<{ ext: string; extraArgs: string[]; win32Only?: boolean }> = [
    { ext: 'flv', extraArgs: [] },
    { ext: 'ts', extraArgs: [], win32Only: true },
    {
      ext: 'm2ts',
      extraArgs: ['-c:v', 'libx264', '-c:a', 'aac'],
      win32Only: true
    },
    { ext: 'wmv', extraArgs: [] },
    { ext: 'mpg', extraArgs: [] },
    // 3gp's default codec (h263) only accepts a few legacy frame sizes;
    // real-world 3gp is h264+aac, so generate that.
    { ext: '3gp', extraArgs: ['-c:v', 'libx264', '-profile:v', 'baseline', '-c:a', 'aac'] }
  ]

  for (const { ext, extraArgs, win32Only } of CONTAINERS) {
    it.skipIf(win32Only && process.platform !== 'win32')(
      `${ext}: converts to a playable faststart h264/aac mp4`,
      async () => {
      const src = path.join(workDir, `import-fixture.${ext}`)
      await ff([
        '-y',
        '-f',
        'lavfi',
        '-i',
        // rate=25: MPEG-1/2 encoders only accept the legacy broadcast
        // rates (24/25/30/...). 15 fps made the .mpg fixture fail to encode
        // and produced a malformed mpegts whose decode died on a signal.
        'testsrc2=duration=1:size=320x240:rate=25',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=1',
        '-shortest',
        ...extraArgs,
        src
      ])
      const mp4 = await convertForImport(src)
      try {
        const probe = await ffprobeJson(mp4)
        const video = probe.streams.find((s) => s.codec_type === 'video')
        const audio = probe.streams.find((s) => s.codec_type === 'audio')
        expect(video?.codec_name, ext).toBe('h264')
        expect(audio?.codec_name, ext).toBe('aac')
        const duration = Number(probe.format.duration ?? 0)
        expect(duration, ext).toBeGreaterThan(0.5)
        expect(duration, ext).toBeLessThan(2.5)
        await assertFaststart(mp4)
      } finally {
        await rm(mp4, { force: true })
      }
      },
      60_000
    )
  }

  it.skipIf(process.platform === 'win32')(
    'KNOWN linux-binary bug: mpegts input crashes the convert child (if this FAILS, ffmpeg-static got fixed — unskip the ts matrix entries and delete this pin)',
    async () => {
      const src = path.join(workDir, 'segfault-pin.ts')
      await ff([
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=duration=1:size=320x240:rate=25',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=1',
        '-shortest',
        src
      ])
      await expect(convertForImport(src)).rejects.toThrow(/signal|exit/)
    },
    60_000
  )
})

describe('job-scoped convert cancellation (real ffmpeg, T-60)', () => {
  /**
   * The convert registry was a single slot: the last convert to start owned
   * it, so `cancelActiveConvert()` — "Discard recording" — SIGKILLed whatever
   * happened to be in there. A user who dropped an flv on the importer and
   * then discarded a take killed the import instead, and the take's own
   * convert kept running. This is that scenario with both children real: two
   * concurrent encodes, one cancel, and ffprobe on what survived.
   *
   * Unit-level coverage of the registry is in
   * src/main/ffmpeg/convertCancel.test.ts against a fake child; this is the
   * layer that proves the SIGKILL lands on the process the user meant.
   */

  /** The webm a screen recording leaves behind. Looped rather than encoded
   *  30 s of vp8 (0.06 s instead of 15 s) — the convert under test is the
   *  slow part, and it needs a source long enough to still be encoding when
   *  the cancel arrives. */
  async function longWebm(): Promise<string> {
    const seed = path.join(workDir, 'cancel-seed.webm')
    await ff([
      '-y',
      '-f', 'lavfi', '-i', 'testsrc2=duration=2:size=1280x720:rate=30',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
      '-shortest',
      '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '2M',
      '-c:a', 'libvorbis',
      seed
    ])
    const long = path.join(workDir, 'cancel-recording.webm')
    await ff(['-y', '-stream_loop', '14', '-i', seed, '-c', 'copy', long])
    return long
  }

  /** A 30 s flv stream dump — the import path's real input. */
  async function longFlv(): Promise<string> {
    const src = path.join(workDir, 'cancel-import.flv')
    await ff([
      '-y',
      '-f', 'lavfi', '-i', 'testsrc2=duration=30:size=1280x720:rate=30',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=30',
      '-shortest',
      src
    ])
    return src
  }

  it(
    'discarding a recording leaves a concurrent import transcode running to completion',
    async () => {
      const recSrc = await longWebm()
      const impSrc = await longFlv()
      const recOut = path.join(workDir, 'cancel-recording.mp4')

      let recPercent = 0
      let impPercent = 0
      const recording = convertToMp4('recording', recSrc, recOut, (p) => {
        recPercent = p.percent
      })
      const importing = convertForImport(impSrc, (p) => {
        impPercent = p.percent
      })
      // Park both rejections now: an unhandled one would take the run down
      // before the assertions read them.
      const recordingSettled = recording.then(
        () => ({ err: null as unknown }),
        (err: unknown) => ({ err })
      )
      const importSettled = importing.then(
        (out: string) => ({ out, err: null as unknown }),
        (err: unknown) => ({ out: '', err })
      )

      // Both children are alive and encoding — ffmpeg only emits `out_time`
      // while it is actually working, so this is what makes the cancel
      // deterministic instead of a race with two spawns.
      const deadline = Date.now() + 60_000
      while ((recPercent === 0 || impPercent === 0) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 100))
      }
      expect(recPercent, 'the recording convert is running').toBeGreaterThan(0)
      expect(impPercent, 'the import convert is running').toBeGreaterThan(0)

      // The user clicks "Discard recording".
      cancelConverts('recording')

      const imp = await importSettled
      const rec = await recordingSettled

      // The money shot: the import was not this button's business. Before
      // T-60 it rejected here with ConvertCancelledError — the SIGKILL meant
      // for the recording, delivered to the wrong child.
      expect(imp.err, 'the import convert was not touched').toBeNull()
      const probe = await ffprobeJson(imp.out)
      expect(probe.streams.find((s) => s.codec_type === 'video')?.codec_name).toBe('h264')
      expect(probe.streams.find((s) => s.codec_type === 'audio')?.codec_name).toBe('aac')
      expect(Number(probe.format.duration ?? 0)).toBeGreaterThan(25)
      await assertFaststart(imp.out)
      await rm(imp.out, { force: true })

      // And the recording's own convert is the one that died — as a
      // deliberate cancel, not a crash (T-44's sentinel, unchanged).
      expect(rec.err, 'the recording convert was cancelled').toBeInstanceOf(ConvertCancelledError)
    },
    240_000
  )
})

describe('cancelled work leaves nothing half-written (real ffmpeg, T-100/T-112)', () => {
  /** 120 s of 720p: long enough to still be encoding when the Cancel lands. */
  async function longSource(name: string): Promise<string> {
    const seed = path.join(workDir, `${name}-seed.mp4`)
    await ff([
      '-y',
      '-f', 'lavfi', '-i', 'testsrc2=duration=10:size=1280x720:rate=30',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=10',
      '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac',
      seed
    ])
    const long = path.join(workDir, `${name}.flv`)
    await ff(['-y', '-stream_loop', '11', '-i', seed, '-c', 'copy', long])
    return long
  }

  it(
    'an import reports a percentage of the real length, and its Cancel removes the working copy',
    async () => {
      const src = await longSource('t112-import')
      const importDir = path.join(os.tmpdir(), 'imagii-import')
      const mine = async (): Promise<string[]> =>
        (await readdir(importDir).catch(() => [])).filter((f) => f.startsWith('t112-import-'))
      const seen: number[] = []
      const run = convertForImport(
        src,
        ({ percent }) => {
          if (percent === undefined) return
          seen.push(percent)
          if (percent > 5) cancelImport('t112')
        },
        't112'
      )
      await expect(run).rejects.toBeInstanceOf(ConvertCancelledError)
      // Measured against 120 s: the first reading past 5% is nowhere near the
      // old "two percent per second encoded" guess, which hit 99 at 50 s in.
      expect(seen.length).toBeGreaterThan(0)
      expect(Math.max(...seen)).toBeLessThan(90)
      expect(await mine()).toEqual([])
    },
    120_000
  )

  it(
    'a cancelled export removes its own file and keeps the finished one beside it',
    async () => {
      const src = await longSource('t100-export')
      const outDir = await mkdtemp(path.join(workDir, 't100-'))
      const finished = path.join(outDir, 'finished.mp4')
      await writeFile(finished, 'an earlier job of the same batch')
      const clip: Clip = {
        id: 'c',
        name: 'c',
        startSec: 0,
        endSec: 120,
        cropRect: null,
        textOverlays: [],
        selectedPresets: ['youtube']
      }
      const out = path.join(outDir, 'cut.mp4')
      let existedMidway = false
      const run = runExportJob(
        { jobId: 't100', sourcePath: src, outDir, clip, preset: 'youtube', outputFilename: 'cut.mp4' },
        ({ percent }) => {
          if (percent > 1 && percent < 100) {
            existedMidway = existsSync(out)
            cancelExportJob('t100')
          }
        }
      )
      await expect(run).rejects.toThrow('imagii:cancelled')
      expect(existedMidway).toBe(true)
      expect(await readdir(outDir)).toEqual(['finished.mp4'])
    },
    120_000
  )

  /** Run `cancel` once ffmpeg has started writing `file`. */
  async function cancelOnceWriting(file: string, cancel: () => void): Promise<() => boolean> {
    let seen = false
    const timer = setInterval(() => {
      if (seen || !existsSync(file) || statSync(file).size === 0) return
      seen = true
      clearInterval(timer)
      cancel()
    }, 5)
    timer.unref()
    return () => seen
  }

  it(
    'a cancelled audio export removes its own file',
    async () => {
      const outDir = await mkdtemp(path.join(workDir, 't100-audio-'))
      const src = path.join(workDir, 't100-long.wav')
      await ff(['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1800', src])
      const out = path.join(outDir, 'clean.mp3')
      const wasWriting = await cancelOnceWriting(out, () => cancelAudioJob('t100a'))
      const run = runAudioExport(
        {
          jobId: 't100a',
          sourcePath: src,
          outputPath: out,
          chain: { ...DEFAULT_CHAIN_SPEC, loudnorm: false },
          format: 'mp3'
        },
        () => {}
      )
      await expect(run).rejects.toThrow('imagii:cancelled')
      expect(wasWriting()).toBe(true)
      expect(await readdir(outDir)).toEqual([])
    },
    120_000
  )

  it(
    'a re-attach cancelled while the picture re-encodes leaves neither the video nor the WAV',
    async () => {
      const video = await longSource('t100-reattach')
      const outDir = await mkdtemp(path.join(workDir, 't100-mux-'))
      const out = path.join(outDir, 'cleaned.mp4')
      const wasWriting = await cancelOnceWriting(out, () => cancelAudioJob('t100m'))
      const run = runAudioReattach(
        {
          jobId: 't100m',
          videoPath: video,
          sourcePath: video,
          outputPath: out,
          chain: { ...DEFAULT_CHAIN_SPEC, loudnorm: false, cutRegions: [{ startSec: 1, endSec: 2 }] }
        },
        () => {}
      )
      await expect(run).rejects.toThrow('imagii:cancelled')
      expect(wasWriting()).toBe(true)
      expect(await readdir(outDir)).toEqual([])
    },
    120_000
  )

  it(
    'a cancelled caption burn-in removes its own file',
    async () => {
      const video = await longSource('t100-burn')
      const outDir = await mkdtemp(path.join(workDir, 't100-burn-'))
      const srtPath = path.join(workDir, 't100.srt')
      await writeFile(srtPath, '1\n00:00:00,000 --> 00:00:03,000\nhello\n', 'utf8')
      const out = path.join(outDir, 'captioned.mp4')
      const wasWriting = await cancelOnceWriting(out, () => cancelBurnIn())
      const run = runBurnIn(
        { jobId: 't100b', videoPath: video, srtPath, outputPath: out, fontSizePct: 3.2 },
        () => {}
      )
      await expect(run).rejects.toThrow('imagii:cancelled')
      expect(wasWriting()).toBe(true)
      expect(await readdir(outDir)).toEqual([])
    },
    120_000
  )
})

describe('audio extraction for non-WebAudio formats (real ffmpeg)', () => {
  // aiff/wma import routes through the same extract-to-wav path video
  // files already use. Prove ffmpeg actually reads each format.
  for (const ext of ['aiff', 'wma']) {
    it(`${ext}: extracts to a 48k stereo wav`, async () => {
      const src = path.join(workDir, `audio-fixture.${ext}`)
      await ff(['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', src])
      const { wavPath, cleanup } = await extractAudioFromVideo(src)
      try {
        const probe = await probeAudio(wavPath)
        expect(probe.duration, ext).toBeGreaterThan(0.8)
        expect(probe.duration, ext).toBeLessThan(1.5)
        expect(probe.sampleRate, ext).toBe(48000)
      } finally {
        await cleanup()
      }
    }, 60_000)
  }
})

// ---------------------------------------------------------------------------
// T-01 — vertical reframe + PiP composite
// ---------------------------------------------------------------------------

describe('vertical reframe (real ffmpeg)', () => {
  // reframe.ts had zero real-binary coverage: every crop coordinate is
  // computed by even()-snapping arithmetic that a string-shape unit test
  // cannot falsify, and the whole graph is one filter string libx264 either
  // accepts or rejects. These drive runReframe exactly as ipc/video.ts does.

  it('crops a landscape source to a 1080x1920 vertical clip', async () => {
    const res = await runReframe(
      {
        jobId: 'reframe-center',
        sourcePath: landscapeSrc,
        outDir: workDir,
        position: 'center',
        clip: makeClip({ name: 'vertical', startSec: 1, endSec: 3 }),
        outputWidth: 1080,
        outputHeight: 1920
      },
      () => {}
    )
    expect(res.outputPath).toBe(path.join(workDir, 'land_vertical_vertical_center.mp4'))
    const info = await ffprobeJson(res.outputPath)
    const v = info.streams.find((s) => s.codec_type === 'video')
    const a = info.streams.find((s) => s.codec_type === 'audio')
    expect(v?.codec_name).toBe('h264')
    expect(v?.pix_fmt).toBe('yuv420p')
    expect(v?.width).toBe(1080)
    expect(v?.height).toBe(1920)
    expect(v?.avg_frame_rate).toBe('30/1')
    // T-12: square pixels. `scale` alone preserves the SOURCE display
    // aspect, so the crop-then-scale graph used to emit SAR 404:405 —
    // a 1080x1920 file that every player stretches to DAR 101:180
    // instead of 9:16. Only a real probe of a real encode can see it.
    expect(v?.sample_aspect_ratio).toBe('1:1')
    expect(v?.display_aspect_ratio).toBe('9:16')
    expect(a?.codec_name).toBe('aac')
    const dur = Number(info.format.duration)
    expect(dur).toBeGreaterThan(1.7)
    expect(dur).toBeLessThan(2.3)
    await assertFaststart(res.outputPath)
  })

  it('snaps an odd requested output size down to even (1081x1921 -> 1080x1920)', async () => {
    // Round 18 forced the scale target even. The UI only ever sends
    // 1080x1920 today, so a regression here is invisible until some future
    // caller passes an odd size and libx264 refuses the whole encode.
    const { outputPath } = await runReframe(
      {
        jobId: 'reframe-odd',
        sourcePath: landscapeSrc,
        outDir: workDir,
        position: 'center',
        clip: makeClip({ name: 'odd', startSec: 1, endSec: 2 }),
        outputWidth: 1081,
        outputHeight: 1921
      },
      () => {}
    )
    const info = await ffprobeJson(outputPath)
    const v = info.streams.find((s) => s.codec_type === 'video')
    expect(v?.width).toBe(1080)
    expect(v?.height).toBe(1920)
    // T-12: the even-snap path carries square pixels too — snapping 1081
    // down to 1080 changes the scale target, which is exactly where a
    // source-derived SAR would leak back in.
    expect(v?.sample_aspect_ratio).toBe('1:1')
  })

  it('left and right positions keep different parts of the frame', async () => {
    // Dimensions alone cannot tell a working computeCropOffset from one that
    // always returns 0 — both produce a 1080x1920 file. Compare the pixels:
    // on a 1920-wide source the two crops are ~920 px apart, so the same
    // output coordinate must land on visibly different source content.
    const made: string[] = []
    for (const position of ['left', 'right'] as const) {
      const res = await runReframe(
        {
          jobId: `reframe-${position}`,
          sourcePath: landscapeSrc,
          outDir: workDir,
          position,
          clip: makeClip({ name: 'sides', startSec: 1, endSec: 1.6 }),
          outputWidth: 1080,
          outputHeight: 1920
        },
        () => {}
      )
      made.push(res.outputPath)
    }
    const [leftPath, rightPath] = made as [string, string]
    const left = await meanRgb(leftPath, 0.2, 540, 960)
    const right = await meanRgb(rightPath, 0.2, 540, 960)
    expect(
      rgbDelta(left, right),
      `left ${left.join(',')} vs right ${right.join(',')} must differ`
    ).toBeGreaterThan(40)
  })

  it('rejects a missing source with the probe stage error, before spawning an encode', async () => {
    await expect(
      runReframe(
        {
          jobId: 'reframe-ghost',
          sourcePath: path.join(workDir, 'does-not-exist.mp4'),
          outDir: workDir,
          position: 'center',
          clip: makeClip({ name: 'ghost', startSec: 0, endSec: 1 }),
          outputWidth: 1080,
          outputHeight: 1920
        },
        () => {}
      )
    ).rejects.toThrow(/^ffprobe exit 1: .*No such file or directory/s)
    expect(existsSync(path.join(workDir, 'does-not-exist_ghost_vertical_center.mp4'))).toBe(false)
  })
})

describe('PiP composite (real ffmpeg)', () => {
  // PiP is the feature whose IPC validator rejected every call until round
  // 18 (overlayWidth was range-checked as a fraction while concat.ts scales
  // it as pixels), so the composite itself had never been proven to run.
  // The overlay fixture is flat green: "did the overlay land at the right
  // place and size" becomes a pixel readback, and the base source doubles
  // as the no-overlay control at identical coordinates.
  const OVERLAY_TIME = 1

  it('composites a 480px overlay into the top-left corner', async () => {
    const outputPath = path.join(workDir, 'pip-topleft.mp4')
    const res = await runPipComposite(
      'pip-topleft',
      landscapeSrc,
      pipOverlaySrc,
      outputPath,
      { overlayWidth: 480, position: 'top-left', margin: 20 }
    )
    expect(res.outputPath).toBe(outputPath)

    const info = await ffprobeJson(outputPath)
    const v = info.streams.find((s) => s.codec_type === 'video')
    expect(v?.width).toBe(1920)
    expect(v?.height).toBe(1080)
    expect(v?.pix_fmt).toBe('yuv420p')
    // -map 0:a? must carry the base track through; the overlay has none.
    expect(info.streams.filter((s) => s.codec_type === 'audio')).toHaveLength(1)
    const sizes = await decodeSizes(outputPath)
    expect(sizes.videoKiB).toBeGreaterThan(0)
    expect(sizes.audioKiB).toBeGreaterThan(0)
    await assertFaststart(outputPath)

    // scale=480:-1 on a 640x360 overlay is 480x270, placed at (20, 20):
    // it covers x 20..500, y 20..290.
    const inside = await meanRgb(outputPath, OVERLAY_TIME, 250, 150)
    expect(
      rgbDelta(inside, PIP_OVERLAY_RGB),
      `overlay centre ${inside.join(',')} must be the overlay colour`
    ).toBeLessThan(25)

    // Same coordinate in the base source is not the overlay colour, so the
    // reading above cannot be the base leaking through.
    const baseUnder = await meanRgb(landscapeSrc, OVERLAY_TIME, 250, 150)
    expect(
      rgbDelta(baseUnder, PIP_OVERLAY_RGB),
      `base ${baseUnder.join(',')} must differ from the overlay colour`
    ).toBeGreaterThan(80)

    // The requested 480px width is real: x=420 is inside a 480-wide overlay
    // and outside a 240-wide one.
    const nearRightEdge = await meanRgb(outputPath, OVERLAY_TIME, 420, 150)
    expect(rgbDelta(nearRightEdge, PIP_OVERLAY_RGB)).toBeLessThan(25)

    // Far from the overlay the base must survive untouched.
    const untouched = await meanRgb(outputPath, OVERLAY_TIME, 960, 700)
    const baseThere = await meanRgb(landscapeSrc, OVERLAY_TIME, 960, 700)
    expect(
      rgbDelta(untouched, baseThere),
      `outside the overlay box the base must pass through unchanged`
    ).toBeLessThan(30)
  })

  it('composites a 240px overlay into the bottom-right corner', async () => {
    const outputPath = path.join(workDir, 'pip-bottomright.mp4')
    await runPipComposite('pip-bottomright', landscapeSrc, pipOverlaySrc, outputPath, {
      overlayWidth: 240,
      position: 'bottom-right',
      margin: 40
    })
    const info = await ffprobeJson(outputPath)
    const v = info.streams.find((s) => s.codec_type === 'video')
    expect(v?.width).toBe(1920)
    expect(v?.height).toBe(1080)

    // scale=240:-1 is 240x135; main_w-overlay_w-40 = 1640, main_h-overlay_h-40
    // = 905, so the box is x 1640..1880, y 905..1040.
    const inside = await meanRgb(outputPath, OVERLAY_TIME, 1760, 970)
    expect(
      rgbDelta(inside, PIP_OVERLAY_RGB),
      `overlay centre ${inside.join(',')} must be the overlay colour`
    ).toBeLessThan(25)

    // Just left of the box the base shows through — proves the smaller
    // overlayWidth was honoured rather than reused from the 480px case.
    const outsideLeft = await meanRgb(outputPath, OVERLAY_TIME, 1560, 970)
    expect(
      rgbDelta(outsideLeft, PIP_OVERLAY_RGB),
      `x=1560 is outside a 240-wide overlay and must not be green`
    ).toBeGreaterThan(80)

    // Top-left corner is where the previous case put its overlay; here it
    // must still be untouched base.
    const topLeft = await meanRgb(outputPath, OVERLAY_TIME, 250, 150)
    const baseTopLeft = await meanRgb(landscapeSrc, OVERLAY_TIME, 250, 150)
    expect(rgbDelta(topLeft, baseTopLeft)).toBeLessThan(30)
  })

  it('rejects a missing overlay file with the pip runner error', async () => {
    const outputPath = path.join(workDir, 'pip-missing.mp4')
    await expect(
      runPipComposite('pip-missing', landscapeSrc, path.join(workDir, 'no-overlay.mp4'), outputPath, {
        overlayWidth: 240,
        position: 'top-left',
        margin: 10
      })
    ).rejects.toThrow(/^pip exit \d+: .*No such file or directory/s)
    expect(existsSync(outputPath)).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// T-02 — multi-clip concat
// ---------------------------------------------------------------------------

describe('multi-clip concat (real ffmpeg)', () => {
  // runConcat is a two-stage job: re-encode each segment to a normalized
  // shape, then stream-copy them together through the concat demuxer. The
  // classic failure is silent — mismatched timebase/SAR between segments
  // makes the demuxer drop or desync one of them while still exiting 0, so
  // duration alone is not enough. The ramp fixture lets us read back which
  // second of the source each part of the output actually came from.
  //
  // Note on shape: runConcat takes ONE sourcePath plus N ranges, so "two
  // clips with different properties" means two ranges of a source whose
  // resolution (640x480), frame rate (24) and audio layout (mono 44.1k) all
  // differ from the 1280x720 @ 30fps target it normalizes to.

  it('joins two ranges of a mismatched-property source into one compilation', async () => {
    const { outputPath } = await runConcat({
      jobId: 'concat-ramp',
      sourcePath: rampSrc,
      outDir: workDir,
      segments: [
        { startSec: 2, endSec: 4, name: 'first' },
        { startSec: 12, endSec: 14, name: 'second' }
      ],
      fadeMs: 0,
      width: 1280,
      height: 720
    })
    expect(existsSync(outputPath)).toBe(true)

    const info = await ffprobeJson(outputPath)
    const v = info.streams.find((s) => s.codec_type === 'video')
    const a = info.streams.find((s) => s.codec_type === 'audio')
    expect(v?.codec_name).toBe('h264')
    expect(v?.width).toBe(1280)
    expect(v?.height).toBe(720)
    // T-120: the source's rate, as a platform export keeps it (T-119).
    expect(v?.avg_frame_rate).toBe('24/1')
    expect(a?.codec_name).toBe('aac')

    // Duration is the sum of the two ranges (2s + 2s), within half a second.
    const dur = Number(info.format.duration)
    expect(dur).toBeGreaterThan(3.5)
    expect(dur).toBeLessThan(4.5)

    // Both streams decode end-to-end, not merely appear in ffprobe.
    const sizes = await decodeSizes(outputPath)
    expect(sizes.videoKiB).toBeGreaterThan(0)
    expect(sizes.audioKiB).toBeGreaterThan(0)

    // Content order: output t=0.5 is 0.5s into the first range (source
    // t=2.5, luma 30); output t=2.5 is 0.5s into the second (source t=12.5,
    // luma 150). A dropped or reordered segment fails here while duration
    // and stream counts stay perfectly plausible.
    const firstPart = await meanLuma(outputPath, 0.5)
    const secondPart = await meanLuma(outputPath, 2.5)
    expect(Math.abs(firstPart - 30), `first segment luma ${firstPart}`).toBeLessThan(12)
    expect(Math.abs(secondPart - 150), `second segment luma ${secondPart}`).toBeLessThan(12)
    expect(secondPart - firstPart).toBeGreaterThan(100)

    await assertFaststart(outputPath)
  })

  it('joins portrait ranges with cross-fades applied to both video and audio', async () => {
    // The fade/afade branch only fires with fadeMs > 0 and more than one
    // segment, and its `st=` value is computed from the segment duration —
    // exactly the sort of expression a unit test pins as a string and
    // ffmpeg rejects at runtime.
    const { outputPath } = await runConcat({
      jobId: 'concat-fade',
      sourcePath: portraitSrc,
      outDir: workDir,
      segments: [
        { startSec: 0, endSec: 1.5, name: 'a' },
        { startSec: 2, endSec: 3.5, name: 'b' }
      ],
      fadeMs: 250,
      width: 720,
      height: 1280
    })
    const info = await ffprobeJson(outputPath)
    const v = info.streams.find((s) => s.codec_type === 'video')
    expect(v?.width).toBe(720)
    expect(v?.height).toBe(1280)
    const dur = Number(info.format.duration)
    expect(dur).toBeGreaterThan(2.5)
    expect(dur).toBeLessThan(3.5)
    const sizes = await decodeSizes(outputPath)
    expect(sizes.videoKiB).toBeGreaterThan(0)
    expect(sizes.audioKiB).toBeGreaterThan(0)
  })

  it('PINNED: a source with no audio stream yields a video-only compilation, not an error', async () => {
    // concat.ts has no audio guard: it always passes -c:a aac (and -af
    // afade when fading), and ffmpeg's stream selection simply finds no
    // audio to map. The defined outcome is success with a single video
    // stream — pinned here so a future change to defaults (an explicit
    // -map, an anullsrc pad, or a hard rejection) has to be deliberate.
    const { outputPath } = await runConcat({
      jobId: 'concat-noaudio',
      sourcePath: noAudioSrc,
      outDir: workDir,
      segments: [
        { startSec: 0, endSec: 1, name: 'a' },
        { startSec: 2, endSec: 3.5, name: 'b' }
      ],
      fadeMs: 300,
      width: 1280,
      height: 720
    })
    const info = await ffprobeJson(outputPath)
    expect(info.streams).toHaveLength(1)
    expect(info.streams.filter((s) => s.codec_type === 'audio')).toHaveLength(0)
    const v = info.streams.find((s) => s.codec_type === 'video')
    expect(v?.width).toBe(1280)
    expect(v?.height).toBe(720)
    const dur = Number(info.format.duration)
    expect(dur).toBeGreaterThan(2)
    expect(dur).toBeLessThan(3)
    const sizes = await decodeSizes(outputPath)
    expect(sizes.videoKiB).toBeGreaterThan(0)
    expect(sizes.audioKiB).toBe(0)
  })

  it('rejects a reversed segment range with its own named guard', async () => {
    // Defense in depth: the IPC validator checks this too, but runConcat
    // repeats the check so non-IPC callers cannot produce a -ss > -to
    // invocation. The message names the offending index.
    await expect(
      runConcat({
        jobId: 'concat-reversed',
        sourcePath: rampSrc,
        outDir: workDir,
        segments: [
          { startSec: 0, endSec: 1, name: 'ok' },
          { startSec: 3, endSec: 2, name: 'reversed' }
        ],
        fadeMs: 0,
        width: 1280,
        height: 720
      })
    ).rejects.toThrow(/^segments\[1\] range invalid \(endSec must exceed startSec\)$/)
  })
})

// ---------------------------------------------------------------------------
// T-04 — highlight discovery and clip cutting
// ---------------------------------------------------------------------------

describe('highlight clip cutting (real ffmpeg)', () => {
  // The seek/cut boundary had never run against ffmpeg. "Exit 0 with the
  // right duration" is satisfied by a cut that silently starts at t=0, so
  // every case here also reads the ramp fixture's per-frame clock back out
  // of the output.

  it('cuts at a known timestamp with the right duration AND the right start frame', async () => {
    const clip = makeClip({ name: 'cut-at-8', startSec: 8, endSec: 11 })
    const res = await runExportJob(
      makeJob(rampSrc, 'youtube', clip, 'cut-at-8'),
      () => {}
    )
    const info = await ffprobeJson(res.outputPath)
    const dur = Number(info.format.duration)
    expect(dur).toBeGreaterThan(2.6)
    expect(dur).toBeLessThan(3.4)

    const cutStart = await meanLuma(res.outputPath, 0)
    const sourceAtCut = await meanLuma(rampSrc, 8)
    const sourceAtZero = await meanLuma(rampSrc, 0)
    // The first output frame is the source frame at 8s...
    expect(
      Math.abs(cutStart - sourceAtCut),
      `cut starts at ${cutStart}, source@8s is ${sourceAtCut}`
    ).toBeLessThan(8)
    // ...and emphatically not the source's own first frame.
    expect(cutStart - sourceAtZero).toBeGreaterThan(50)

    // Two seconds in, the output tracks source t=10 — the cut is a window,
    // not a single seek followed by arbitrary content.
    const cutMid = await meanLuma(res.outputPath, 2)
    const sourceAtTen = await meanLuma(rampSrc, 10)
    expect(Math.abs(cutMid - sourceAtTen)).toBeLessThan(8)
  })

  it('a cut at a different timestamp starts on different content', async () => {
    // Guards the degenerate pass where every cut starts at 0: this output
    // must differ from the 8s cut by the ramp's own arithmetic.
    const clip = makeClip({ name: 'cut-at-2', startSec: 2, endSec: 4 })
    const res = await runExportJob(
      makeJob(rampSrc, 'youtube', clip, 'cut-at-2'),
      () => {}
    )
    const cutStart = await meanLuma(res.outputPath, 0)
    const sourceAtTwo = await meanLuma(rampSrc, 2)
    const sourceAtEight = await meanLuma(rampSrc, 8)
    expect(Math.abs(cutStart - sourceAtTwo)).toBeLessThan(8)
    expect(sourceAtEight - cutStart).toBeGreaterThan(50)
  })

  it('findHighlights finds the burst the fixture actually contains', async () => {
    // T-09, the flip of the round-21 KNOWN BUG pin. Until framelog=info,
    // the scan asked ebur128 for `framelog=quiet` and then parsed the
    // per-frame "t: … M: …" lines that setting suppresses: parseEbur128 saw
    // zero samples, the `samples.length < 5` early-out fired, and every VOD
    // ever scanned returned []. The old pin asserted exactly that empty
    // array, so this test IS the regression test — it cannot pass on the
    // pre-fix command.
    //
    // The fixture's audio is a quiet 440 Hz bed with one 1.5 s full-scale
    // burst at 10.0-11.5 s, so a working scan has to (a) return something,
    // (b) put it over the burst, and (c) not simply flag the whole file.
    const candidates = await findHighlights('highlights-scan', rampSrc, () => {})
    expect(candidates.length, 'a scan of a file with an obvious burst is not empty')
      .toBeGreaterThan(0)

    // Candidates are padded ±5 s around the detected peak, so the burst
    // window must sit inside one of them.
    const hit = candidates.find((c) => c.startSec <= 10 && c.endSec >= 11.5)
    expect(
      hit,
      `no candidate covers the 10.0-11.5s burst: ${JSON.stringify(candidates)}`
    ).toBeTruthy()
    // Its measured peak is the burst's real loudness, not the -70 floor or
    // the ~-55 LUFS bed either side of it.
    expect(hit?.peakDb).toBeGreaterThan(-35)
    expect(hit?.peakDb).toBeLessThan(0)
    // And it is a detection, not a shrug that returns the whole 20 s source:
    // the padding alone cannot reach past 16.9 s.
    expect(hit?.startSec).toBeGreaterThan(1)
    expect(hit?.endSec).toBeLessThan(19)

    const loud = await momentaryLoudness(rampSrc, 10, 1.5)
    const quiet = await momentaryLoudness(rampSrc, 2, 1.5)
    expect(loud.length, 'framelog=info yields parseable frames').toBeGreaterThan(4)
    expect(quiet.length).toBeGreaterThan(4)
    const loudPeak = Math.max(...loud)
    const quietPeak = Math.max(...quiet)
    expect(
      loudPeak - quietPeak,
      `burst ${loudPeak} LUFS vs bed ${quietPeak} LUFS is a detectable highlight`
    ).toBeGreaterThan(20)
  }, 120_000)

  it('analyzeClipHook tells a loud window from a quiet one', async () => {
    // T-10, the flip of the second round-21 pin. Same root cause as T-09 in
    // the per-clip pass: `ebur128=metadata=1:peak=true` left framelog at a
    // default ffmpeg demotes below stderr once metadata is on, no "M:" line
    // ever arrived, and the parser's -70 LUFS floor became the score for
    // every clip in the app. The old pin asserted both windows read exactly
    // -70, so nothing below can pass on the pre-fix command.
    const loudWindow = await analyzeClipHook(rampSrc, 10, 1.5)
    const quietWindow = await analyzeClipHook(rampSrc, 2, 1.5)

    // Neither window is the parser's give-up value...
    expect(loudWindow.audioEnergyDb).not.toBe(-70)
    expect(quietWindow.audioEnergyDb).not.toBe(-70)
    // ...both are plausible momentary-loudness readings...
    expect(loudWindow.audioEnergyDb).toBeGreaterThan(-30)
    expect(loudWindow.audioEnergyDb).toBeLessThan(0)
    expect(quietWindow.audioEnergyDb).toBeGreaterThan(-70)
    expect(quietWindow.audioEnergyDb).toBeLessThan(-40)
    // ...and the hook indicator can actually tell them apart. The fixture's
    // burst-to-bed gap is ~34 LU; 20 leaves room for encoder variance while
    // still being far more than any parser artefact could produce.
    expect(
      loudWindow.audioEnergyDb - quietWindow.audioEnergyDb,
      `loud ${loudWindow.audioEnergyDb} vs quiet ${quietWindow.audioEnergyDb} LUFS`
    ).toBeGreaterThan(20)
  })

  it('analyzeClipHook rejects a window longer than its 30s cap', async () => {
    await expect(analyzeClipHook(rampSrc, 0, 31)).rejects.toThrow(
      /^Assertion failed: durationSec must be in \(0, 30\]$/
    )
  })

  it('analyzeClipHook rejects a zero-length window', async () => {
    await expect(analyzeClipHook(rampSrc, 0, 0)).rejects.toThrow(
      /^Assertion failed: durationSec must be in \(0, 30\]$/
    )
  })

  it('analyzeClipHook rejects a negative start time', async () => {
    await expect(analyzeClipHook(rampSrc, -1, 3)).rejects.toThrow(
      /^Assertion failed: startSec must be finite >= 0$/
    )
  })

  it('analyzeClipHook rejects an empty source path', async () => {
    await expect(analyzeClipHook('', 0, 3)).rejects.toThrow(
      /^Assertion failed: sourcePath required$/
    )
  })
})

// ---------------------------------------------------------------------------
// T-05 — caption burn-in
// ---------------------------------------------------------------------------

describe('caption burn-in (real ffmpeg)', () => {
  // Burn-in is ffmpeg-only — no whisper.exe, no model — so it runs
  // everywhere the rest of this suite runs. Subtitle *path* escaping is
  // already covered above; what was never proven is that runBurnIn's
  // filter (escaped path + force_style from buildForceStyle) actually
  // paints pixels.
  //
  // The control is another runBurnIn through the identical pipeline whose
  // only cue sits a minute past the end of the render. Comparing against
  // that instead of a hand-built no-filter encode isolates the rendered
  // text: both files went through runBurnIn's own command and encoder
  // settings, so any difference is the caption itself rather than drift
  // from a different command. (Since T-81 a window with no cue in it burns
  // with no subtitle stage at all — ffmpeg cannot open a cue-less SRT — so
  // the control no longer passes through libass; the tests below pass
  // against it with their thresholds unchanged.)
  const CAPTION_BAND = 'crop=1920:200:0:860'
  const TOP_BAND = 'crop=1920:200:0:0'
  let captionedSrt = ''
  let controlSrt = ''
  let controlOut = ''

  beforeAll(async () => {
    captionedSrt = path.join(workDir, 'two-line.srt')
    await writeFile(
      captionedSrt,
      '1\n00:00:00,200 --> 00:00:01,500\nFIRST LINE OF CAPTION\n\n' +
        '2\n00:00:01,600 --> 00:00:02,900\nSECOND LINE OF CAPTION\n',
      'utf8'
    )
    controlSrt = path.join(workDir, 'control.srt')
    await writeFile(
      controlSrt,
      '1\n00:01:00,000 --> 00:01:02,000\nNEVER VISIBLE IN THIS RANGE\n',
      'utf8'
    )
    controlOut = path.join(workDir, 'burnin-control.mp4')
    await runBurnIn(
      {
        jobId: 'burnin-control',
        videoPath: landscapeSrc,
        srtPath: controlSrt,
        outputPath: controlOut,
        fontSizePct: 4,
        startSec: 0,
        endSec: 3
      },
      () => {}
    )
  }, 120_000)

  it('burns a 2-line SRT into the caption band and leaves the rest of the frame alone', async () => {
    const outputPath = path.join(workDir, 'burnin-bottom.mp4')
    const phases: string[] = []
    const res = await runBurnIn(
      {
        jobId: 'burnin-bottom',
        videoPath: landscapeSrc,
        srtPath: captionedSrt,
        outputPath,
        fontSizePct: 4,
        startSec: 0,
        endSec: 3
      },
      (p) => phases.push(p.phase)
    )
    expect(res.outputPath).toBe(outputPath)
    // T-89: cues in range, so the file is captioned (the band-diff below is
    // the bytes this flag has to agree with).
    expect(res.captioned).toBe(true)
    expect(phases[0]).toBe('burning-in')
    expect(phases[phases.length - 1]).toBe('done')

    const info = await ffprobeJson(outputPath)
    const v = info.streams.find((s) => s.codec_type === 'video')
    const a = info.streams.find((s) => s.codec_type === 'audio')
    expect(v?.codec_name).toBe('h264')
    expect(v?.width).toBe(1920)
    expect(v?.height).toBe(1080)
    // -c:a copy: the source's aac track rides along untouched.
    expect(a?.codec_name).toBe('aac')
    const dur = Number(info.format.duration)
    expect(dur).toBeGreaterThan(2.7)
    expect(dur).toBeLessThan(3.3)
    await assertFaststart(outputPath)

    // The caption band genuinely differs from the control...
    const bandPsnr = await regionPsnr(outputPath, controlOut, CAPTION_BAND)
    expect(bandPsnr, `caption band PSNR ${bandPsnr} dB vs control`).toBeLessThan(30)
    // ...and the difference is the text, not global re-encode drift: the
    // top of the frame stays effectively identical.
    const topPsnr = await regionPsnr(outputPath, controlOut, TOP_BAND)
    expect(topPsnr, `untouched top band PSNR ${topPsnr} dB`).toBeGreaterThan(40)
    expect(topPsnr - bandPsnr).toBeGreaterThan(15)
  }, 120_000)

  it('renders every caption position centred in the third it names', async () => {
    // T-11, the flip of the round-21 KNOWN BUG pin. buildForceStyle used to
    // emit ASS numpad alignments (top=8, middle=5, bottom=2), but libass's
    // force_style path writes the number straight into its INTERNAL
    // representation — HALIGN_LEFT/CENTRE/RIGHT = 1/2/3 OR-ed with
    // VALIGN_SUB/TOP/CENTER = 0/4/8 — skipping the numpad conversion its
    // v4+ style parser applies. So 8 became left+middle and 5 became
    // left+top: both non-default positions landed on the wrong third AND
    // lost their centring, while bottom (2 -> centre+bottom) was right by
    // coincidence. The pin asserted those wrong bands; the bands below are
    // the mirror image, so this test cannot pass on the old values.
    //
    // Technique unchanged from the pin: PSNR of a region against the control
    // render (identical pipeline, cue pushed a minute past the range), so a
    // low number means "text is painted here" and a high one means
    // "untouched".
    //
    // Geometry: the size is pixels on the output (T-118), so 90 is ~90 px
    // tall on this 1080p source and the caption occupies ~70 rows. Each
    // position therefore lands wholly inside a 360-row third — top at rows
    // 160-230, middle at 505-575, bottom at 849-920 — which is what makes
    // "in the right third" a clean assertion. The clean-band floor is 35 dB,
    // not 40: an untouched third measures ~40-56 dB against the control
    // because re-encoding a frame with different text elsewhere shifts
    // x264's rate decisions slightly. The painted third sits at ~18 dB, so
    // the two populations are 20+ dB apart; the separation is asserted too.
    const bands = {
      top: 'crop=1920:360:0:0',
      middle: 'crop=1920:360:0:360',
      bottom: 'crop=1920:360:0:720'
    }
    const bandY = { top: 0, middle: 360, bottom: 720 }
    const POSITIONS = ['top', 'middle', 'bottom'] as const

    for (const position of POSITIONS) {
      const outputPath = path.join(workDir, `burnin-position-${position}.mp4`)
      await runBurnIn(
        {
          jobId: `burnin-position-${position}`,
          videoPath: landscapeSrc,
          srtPath: captionedSrt,
          outputPath,
          fontSizePct: 4,
          style: { fontSize: 90, position, primaryColor: '#ffffff', outlineColor: '#000000' },
          startSec: 0,
          endSec: 3
        },
        () => {}
      )

      // The third it names carries the text...
      const own = await regionPsnr(outputPath, controlOut, bands[position])
      expect(own, `position "${position}" paints its own third (${own} dB)`).toBeLessThan(30)
      // ...and the other two are untouched.
      for (const other of POSITIONS.filter((p) => p !== position)) {
        const psnr = await regionPsnr(outputPath, controlOut, bands[other])
        expect(
          psnr,
          `position "${position}" leaves the ${other} third clean (${psnr} dB)`
        ).toBeGreaterThan(35)
        expect(
          psnr - own,
          `position "${position}": ${other} third is clearly cleaner than its own`
        ).toBeGreaterThan(15)
      }

      // Horizontal centring, read inside the third it does paint. The
      // caption is wider than a third of the frame, so "centred" is proven
      // by symmetry rather than by empty margins — and symmetry does not
      // depend on the substituted font's metrics. The old left-aligned
      // values put ~20 dB between these two.
      const y = bandY[position]
      const centre = await regionPsnr(outputPath, controlOut, `crop=640:360:640:${y}`)
      const left = await regionPsnr(outputPath, controlOut, `crop=640:360:0:${y}`)
      const right = await regionPsnr(outputPath, controlOut, `crop=640:360:1280:${y}`)
      expect(centre, `position "${position}" paints the centre column (${centre} dB)`).toBeLessThan(30)
      expect(
        Math.abs(left - right),
        `position "${position}" is centred: left ${left} dB vs right ${right} dB`
      ).toBeLessThan(8)
    }
  }, 240_000)

  // -------------------------------------------------------------------------
  // T-81 — a ranged burn has to caption the span it burns
  // -------------------------------------------------------------------------
  //
  // Every test above burns from startSec 0, where a source-absolute cue time
  // and a clip-relative one are the same number — the exact blind spot that
  // hid T-74's overlay window. runBurnIn seeks with `-ss` BEFORE `-i`, so the
  // clip's first frame reaches `subtitles=` at t=0; Whisper's cues are
  // source-absolute. Handed the whole-source SRT, a clip cut at 2 -> 5 showed
  // the words from the first seconds of the source and none of its own.
  //
  // Fixture: the flat-gray source, because an untouched region re-encodes
  // bit-identically there (min == max), which makes "is a caption painted at
  // this instant" an exact read of the luma spread in the caption band
  // instead of a PSNR guess. Cue times below are SOURCE time; the output
  // times they should land at are in the comments.
  const CLIP_START = 2
  const CLIP_END = 5
  const PAINTED_SPREAD = 100

  async function captionSpread(file: string, atSec: number): Promise<number> {
    const { min, max } = await regionLuma(file, atSec, CAPTION_BAND)
    return max - min
  }

  /** Files that sit beside `srt` and start with its name: a leaked temp SRT. */
  async function srtSiblings(srt: string): Promise<string[]> {
    const own = path.basename(srt)
    return (await readdir(path.dirname(srt))).filter((f) => f.startsWith(own) && f !== own)
  }

  it('a ranged burn shows the cues of the burned span, on the clip clock (T-81)', async () => {
    const srt = path.join(workDir, 'range-two-cues.srt')
    await writeFile(
      srt,
      // B: before the clip. Unshifted, its window covers OUTPUT 0.2 -> 1.0.
      '1\n00:00:00,200 --> 00:00:01,000\nCUE BEFORE THE CLIP\n\n' +
        // A: inside the clip. Correct output window 1.2 -> 2.4; unshifted it
        // opens at 3.2, after the 3 s clip is over, so it never shows at all.
        '2\n00:00:03,200 --> 00:00:04,400\nCUE INSIDE THE CLIP\n',
      'utf8'
    )
    const outputPath = path.join(workDir, 'burnin-range.mp4')
    const burned = await runBurnIn(
      {
        jobId: 'burnin-range',
        videoPath: flatGraySrc,
        srtPath: srt,
        outputPath,
        fontSizePct: 4,
        startSec: CLIP_START,
        endSec: CLIP_END
      },
      () => {}
    )

    // T-89: cue A lands in the range, so the result says captioned — and the
    // luma reads below are what that claim has to be true of.
    expect(burned.captioned).toBe(true)

    const info = await ffprobeJson(outputPath)
    expect(Number(info.format.duration)).toBeGreaterThan(2.7)
    expect(Number(info.format.duration)).toBeLessThan(3.3)

    // Cue A's own window: painted.
    const inside = await captionSpread(outputPath, 1.8)
    expect(inside, `caption spread at output 1.8 s (cue A, source 3.8 s): ${inside}`).toBeGreaterThan(
      PAINTED_SPREAD
    )
    // Where only the unshifted cue B is active: nothing. This is the frame
    // the bug paints a caption onto.
    const early = await captionSpread(outputPath, 0.6)
    expect(early, `caption spread at output 0.6 s (no cue in range): ${early}`).toBe(0)
    // After A has ended: nothing.
    const late = await captionSpread(outputPath, 2.7)
    expect(late, `caption spread at output 2.7 s (past cue A): ${late}`).toBe(0)

    // The shifted copy was a means, not an output.
    expect(await srtSiblings(srt)).toEqual([])
  }, 120_000)

  it('cues straddling either edge of the range keep their visible half (T-81)', async () => {
    const srt = path.join(workDir, 'range-edge-cues.srt')
    await writeFile(
      srt,
      // C opens before the clip: visible OUTPUT 0 -> 0.6 (an SRT cannot say
      // "starts at -0.5 s", so the shifter has to clamp to 0, and libass has
      // to accept the 00:00:00,000 it writes).
      '1\n00:00:01,500 --> 00:00:02,600\nCUE OPENING BEFORE\n\n' +
        // D runs past the clip's end: visible OUTPUT 2.6 -> 3.0.
        '2\n00:00:04,600 --> 00:00:05,800\nCUE RUNNING PAST\n',
      'utf8'
    )
    const outputPath = path.join(workDir, 'burnin-range-edges.mp4')
    await runBurnIn(
      {
        jobId: 'burnin-range-edges',
        videoPath: flatGraySrc,
        srtPath: srt,
        outputPath,
        fontSizePct: 4,
        startSec: CLIP_START,
        endSec: CLIP_END
      },
      () => {}
    )
    expect(await captionSpread(outputPath, 0.3), 'C at the clip open').toBeGreaterThan(PAINTED_SPREAD)
    // Unshifted, C's window (output 1.5 -> 2.6) is what covers this frame.
    expect(await captionSpread(outputPath, 2.0), 'between C and D').toBe(0)
    expect(await captionSpread(outputPath, 2.8), 'D at the clip close').toBeGreaterThan(PAINTED_SPREAD)
    expect(await srtSiblings(srt)).toEqual([])
  }, 120_000)

  it('a range with no cue inside it still yields the clip, uncaptioned (T-81)', async () => {
    // ffmpeg cannot open a cue-less SRT ("Unable to open"), and after the
    // shift a window nobody speaks in IS cue-less. It must burn as the clip
    // with nothing painted rather than fail, or the control render the tests
    // above lean on (a cue a minute past the end) would be unmakeable.
    const srt = path.join(workDir, 'range-no-cues.srt')
    await writeFile(srt, '1\n00:00:00,200 --> 00:00:01,000\nONLY BEFORE THE CLIP\n', 'utf8')
    const outputPath = path.join(workDir, 'burnin-range-none.mp4')
    const burned = await runBurnIn(
      {
        jobId: 'burnin-range-none',
        videoPath: flatGraySrc,
        srtPath: srt,
        outputPath,
        fontSizePct: 4,
        startSec: CLIP_START,
        endSec: CLIP_END
      },
      () => {}
    )
    const info = await ffprobeJson(outputPath)
    expect(Number(info.format.duration)).toBeGreaterThan(2.7)
    expect(Number(info.format.duration)).toBeLessThan(3.3)
    // Unshifted, cue B's window (output 0.2 -> 1.0) is what would paint here.
    for (const t of [0.6, 1.5, 2.5]) {
      expect(await captionSpread(outputPath, t), `no caption at output ${t} s`).toBe(0)
    }
    // T-89: and the result SAYS so — the renderer's "No captions in this range"
    // toast is this flag, and it is only honest because the pixels above agree
    // with it (nothing painted at any of the three instants).
    expect(burned.captioned).toBe(false)
    expect(await srtSiblings(srt)).toEqual([])
  })

  it('a burn that fails inside ffmpeg still removes its shifted SRT (T-81)', async () => {
    const srt = path.join(workDir, 'range-failing-burn.srt')
    await writeFile(srt, '1\n00:00:03,200 --> 00:00:04,400\nCUE INSIDE THE CLIP\n', 'utf8')
    const outputPath = path.join(workDir, 'burnin-range-fail.mp4')
    await expect(
      runBurnIn(
        {
          jobId: 'burnin-range-fail',
          videoPath: path.join(workDir, 'no-such-video.mp4'),
          srtPath: srt,
          outputPath,
          fontSizePct: 4,
          startSec: CLIP_START,
          endSec: CLIP_END
        },
        () => {}
      )
    ).rejects.toThrow(/^burn-in exit \d+: /)
    expect(await srtSiblings(srt)).toEqual([])
  })

  it('rejects a missing SRT with the burn-in runner error', async () => {
    // Unranged on purpose: this is the path where ffmpeg itself opens the
    // SRT, so it is the one that pins the runner's own error shape. A ranged
    // burn has to READ the SRT first (T-81) — the test after this one.
    const outputPath = path.join(workDir, 'burnin-missing.mp4')
    await expect(
      runBurnIn(
        {
          jobId: 'burnin-missing',
          videoPath: landscapeSrc,
          srtPath: path.join(workDir, 'no-such-file.srt'),
          outputPath,
          fontSizePct: 4
        },
        () => {}
      )
    ).rejects.toThrow(/^burn-in exit \d+: .*Unable to open .*no-such-file\.srt/s)
    expect(existsSync(outputPath)).toBe(false)
  })

  it('a ranged burn with a missing SRT fails on the read, before any ffmpeg (T-81)', async () => {
    const outputPath = path.join(workDir, 'burnin-missing-ranged.mp4')
    await expect(
      runBurnIn(
        {
          jobId: 'burnin-missing-ranged',
          videoPath: landscapeSrc,
          srtPath: path.join(workDir, 'no-such-file.srt'),
          outputPath,
          fontSizePct: 4,
          startSec: 0,
          endSec: 1
        },
        () => {}
      )
    ).rejects.toThrow(/^ENOENT: no such file or directory, open .*no-such-file\.srt/)
    expect(existsSync(outputPath)).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// T-118 — captions sized in output pixels, and burned into platform exports
// ---------------------------------------------------------------------------

describe('captions on exports (real ffmpeg, T-118)', () => {
  const TOP_FIFTH = 'crop=1080:384:0:0'
  const LOWER_FIFTH = 'crop=1080:384:0:1536'
  const STYLE = {
    fontSize: 64,
    position: 'bottom' as const,
    primaryColor: '#ffffff',
    outlineColor: '#000000'
  }
  let barsSrc = ''
  let blackSrc = ''
  let srtPath = ''

  beforeAll(async () => {
    barsSrc = path.join(workDir, 't118-bars.mp4')
    await ff(['-y', '-f', 'lavfi', '-i', 'smptebars=s=1920x1080:r=30:d=4', '-pix_fmt', 'yuv420p', barsSrc])
    blackSrc = path.join(workDir, 't118-black.mp4')
    await ff(['-y', '-f', 'lavfi', '-i', 'color=black:s=1080x1920:r=30:d=2', '-pix_fmt', 'yuv420p', blackSrc])
    // An apostrophe in the name: the path reaches the filter graph.
    srtPath = path.join(workDir, "t118 sam's.srt")
    await writeFile(
      srtPath,
      '1\n00:00:00,200 --> 00:00:01,800\nFIRST CAPTION\n\n' +
        '2\n00:00:02,000 --> 00:00:03,500\nSECOND CAPTION\n',
      'utf8'
    )
  }, 120_000)

  const clip = (over: Partial<Clip> = {}): Clip =>
    makeClip({ startSec: 0, endSec: 3, selectedPresets: ['tiktok'], ...over })

  function job(src: string, c: Clip, jobId: string, captions: boolean): ExportJobSpec {
    return {
      ...makeJob(src, 'tiktok', c, jobId),
      outputFilename: `${jobId}.mp4`,
      ...(captions && { captions: { srtPath, style: STYLE } })
    }
  }

  it('burns into a 1080x1920 export: the lower fifth changes, the top fifth does not', async () => {
    const control = await runExportJob(job(barsSrc, clip(), 't118-control', false), () => {})
    const out = await runExportJob(job(barsSrc, clip(), 't118-captioned', true), () => {})
    expect(out.captionsSkipped).toBeUndefined()
    const lower = await regionPsnr(out.outputPath, control.outputPath, LOWER_FIFTH)
    expect(lower, `lower fifth PSNR ${lower} dB`).toBeLessThan(30)
    const top = await regionPsnr(out.outputPath, control.outputPath, TOP_FIFTH)
    expect(top, `top fifth PSNR ${top} dB`).toBeGreaterThan(40)
  }, 120_000)

  it('draws 64 px text about 64 px tall on 1080x1920, clear of the bottom 10%', async () => {
    const out = await runExportJob(
      job(blackSrc, clip({ endSec: 1.5 }), 't118-size', true),
      () => {}
    )
    const box = await brightBox(out.outputPath, 1, 1080, 1920)
    // Capitals are about 70% of the line height. The old raw number drew
    // these letters well over 150 px tall.
    expect(box.h).toBeGreaterThan(30)
    expect(box.h).toBeLessThan(70)
    const bottomEdge = box.cy + box.h / 2
    expect(bottomEdge).toBeLessThan(1920 * 0.9)
    expect(bottomEdge).toBeGreaterThan(1920 * 0.8)
  }, 120_000)

  it('keeps the same pixel size in a burn into a vertical original', async () => {
    const outputPath = path.join(workDir, 't118-burnin-size.mp4')
    await runBurnIn(
      { jobId: 't118-burn', videoPath: blackSrc, srtPath, outputPath, fontSizePct: 6.4, style: STYLE },
      () => {}
    )
    const box = await brightBox(outputPath, 1, 1080, 1920)
    expect(box.h).toBeGreaterThan(30)
    expect(box.h).toBeLessThan(70)
  }, 120_000)

  it('times cues on the clip clock, at the clip speed', async () => {
    // Source 1.5 -> 3.5 at 2x: cue 2 (source 2.0 -> 3.5) is output 0.25 -> 1.0,
    // and cue 1 (source up to 1.8) is output 0 -> 0.15.
    const c = clip({ startSec: 1.5, endSec: 3.5, speedMultiplier: 2 })
    const control = await runExportJob(job(barsSrc, c, 't118-fast-control', false), () => {})
    const out = await runExportJob(job(barsSrc, c, 't118-fast', true), () => {})
    const painted = async (t: number): Promise<number> => {
      const a = await samplePixels(out.outputPath, t, LOWER_FIFTH, 'gray')
      const b = await samplePixels(control.outputPath, t, LOWER_FIFTH, 'gray')
      let n = 0
      for (let i = 0; i < a.length; i++) if (Math.abs((a[i] ?? 0) - (b[i] ?? 0)) > 60) n++
      return n
    }
    expect(await painted(0.6), 'cue 2 is on screen at output 0.6 s').toBeGreaterThan(1000)
    expect(await painted(0.2), 'between the two cues').toBeLessThan(100)
  }, 180_000)

  it('says so when nobody speaks in the range, and still writes the file', async () => {
    const out = await runExportJob(
      job(barsSrc, clip({ startSec: 3.6, endSec: 4 }), 't118-silent', true),
      () => {}
    )
    expect(out.captionsSkipped).toBe(true)
    expect(existsSync(out.outputPath)).toBe(true)
  }, 120_000)

  it('fails a job whose captions file is gone, in plain words, writing nothing', async () => {
    const spec = job(barsSrc, clip(), 't118-gone', true)
    spec.captions = { srtPath: path.join(workDir, 't118-gone.srt'), style: STYLE }
    await expect(runExportJob(spec, () => {})).rejects.toThrow(
      'The captions file has been moved or deleted. Transcribe again, then export again.'
    )
    expect(existsSync(path.join(workDir, 't118-gone.mp4'))).toBe(false)
  })
})

describe('kept-WebM save (T-108)', () => {
  /**
   * MediaRecorder streams its WebM: nobody seeks back to write the duration.
   * ffmpeg muxing webm into a pipe is in the same position, so its stdout is
   * the same kind of file.
   */
  async function writeHeaderlessWebm(file: string): Promise<void> {
    const chunks: Buffer[] = []
    await new Promise<void>((resolve, reject) => {
      const child = spawn(ffmpegPath, [
        '-f',
        'lavfi',
        '-i',
        'testsrc=size=320x240:rate=30:duration=2',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=2',
        '-c:v',
        'libvpx',
        '-c:a',
        'libopus',
        '-f',
        'webm',
        'pipe:1'
      ])
      child.stdout.on('data', (b: Buffer) => chunks.push(b))
      child.stderr.resume()
      child.on('error', reject)
      child.on('close', (code) =>
        code === 0 ? resolve() : reject(new Error(`fixture ffmpeg exit ${code}`))
      )
    })
    await writeFile(file, Buffer.concat(chunks))
  }

  it('the remux gives a headerless recording a duration Video Studio accepts', async () => {
    const raw = path.join(workDir, 'headerless.webm')
    const saved = path.join(workDir, 'headerless-saved.webm')
    await writeHeaderlessWebm(raw)
    // The fixture really is the broken shape.
    await expect(probeVideo(raw)).rejects.toThrow(/duration/i)

    await remuxWebm(raw, saved)

    const probed = await probeVideo(saved)
    expect(probed.duration).toBeGreaterThan(1.8)
    expect(probed.duration).toBeLessThan(2.3)
    // Copied, not re-encoded.
    expect(probed.videoCodec).toBe('vp8')
    expect(probed.audioCodec).toBe('opus')
  })
})

// ---------------------------------------------------------------------------
// T-107 — filter graphs that change the clip's length, drop its text, or
// refuse its frame
// ---------------------------------------------------------------------------

describe('T-107: length, text, frame size, rotation, audio codec (real ffmpeg)', () => {
  let odd641Src = '' // 641x361 VP8 + Opus webm, 3 s: an odd window capture
  let sixtyFpsSrc = '' // 640x360 @ 60fps, black with a centred white square
  let thirtyFpsSrc = '' // the same at 30fps

  beforeAll(async () => {
    odd641Src = path.join(workDir, 't107-odd.webm')
    await ff([
      '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=642x362:rate=30:duration=3',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3',
      // Cropped in 4:4:4 so the odd size survives; a 4:2:0 source rounds it.
      '-vf', 'format=yuv444p,crop=641:361:exact=1,format=yuv420p',
      '-c:v', 'libvpx', '-c:a', 'libopus', '-shortest', odd641Src
    ])
    const marker = async (rate: number): Promise<string> => {
      const out = path.join(workDir, `t107-marker-${rate}.mp4`)
      await ff([
        '-y',
        '-f', 'lavfi', '-i', `color=c=black:size=1920x1080:rate=${rate}:duration=5`,
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=5',
        '-vf', 'drawbox=x=910:y=490:w=100:h=100:color=white:t=fill',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-shortest', out
      ])
      return out
    }
    thirtyFpsSrc = await marker(30)
    sixtyFpsSrc = await marker(60)
    const fixture = (await ffprobeJson(odd641Src)).streams.find((s) => s.codec_type === 'video')
    expect([fixture?.width, fixture?.height], 'the fixture really is odd').toEqual([641, 361])
  }, 120_000)

  async function videoSeconds(file: string): Promise<number> {
    const info = await ffprobeJson(file)
    return Number(info.streams.find((s) => s.codec_type === 'video')?.duration)
  }

  it.each([30, 60])(
    'Auto Zoom on a %i fps source keeps the clip length and zooms on the centre',
    async (rate) => {
      const src = rate === 30 ? thirtyFpsSrc : sixtyFpsSrc
      const clip = makeClip({ startSec: 0, endSec: 3, autoZoom: true })
      const res = await runExportJob(makeJob(src, 'youtube', clip, `t107-zoom-${rate}`), () => {})
      const seconds = await videoSeconds(res.outputPath)
      expect(Math.abs(seconds - 3), `video stream is ${seconds} s for a 3 s clip`).toBeLessThan(0.1)
      // 1.05x toward the top-left would push a centred square ~48px off centre.
      const box = await brightBox(res.outputPath, 2.6, 1920, 1080)
      expect(Math.abs(box.cx - 959.5), `marker centre x ${box.cx}`).toBeLessThan(6)
      expect(Math.abs(box.cy - 539.5), `marker centre y ${box.cy}`).toBeLessThan(6)
    }
  )

  /**
   * The bundled linux build has no drawtext, so `textfile=<path>` is handed to
   * `subtitles=filename=<path>`, byte for byte as production escaped it. The
   * overlay text is itself a one-cue SRT holding an apostrophe, `%`, `:` and a
   * backslash: ffmpeg must parse the graph, open the file main wrote, and paint
   * it. The temp folder has a space and an apostrophe in its name.
   */
  it('T-113: an overlay in a non-default font builds its font file and the graph still runs', async () => {
    const clip: Clip = {
      id: 'c-font',
      name: 'font',
      startSec: 0,
      endSec: 2,
      cropRect: null,
      selectedPresets: ['youtube'],
      textOverlays: [
        {
          id: 'o1',
          text: 'GG',
          font: 'Impact',
          sizePx: 96,
          colorHex: '#ffffff',
          x: 0.1,
          y: 0.1,
          startSec: 0,
          endSec: 2
        }
      ]
    }
    const { buildVideoFilter } = await import('../../src/main/ffmpeg/filters')
    const chain = buildVideoFilter(
      clip,
      PLATFORM_PRESETS.youtube,
      { width: 1920, height: 1080 },
      null,
      () => 't.txt'
    )
    expect(chain).toContain("fontfile='C\\:/Windows/Fonts/impact.ttf'")
    const out = await exportWithDrawboxStandIn(makeJob(thirtyFpsSrc, 'youtube', clip, 'job-font'))
    expect(await videoSeconds(out)).toBeCloseTo(2, 0)
  }, 120_000)

  it('text with an apostrophe parses the graph, is read from its file, and the file is removed', async () => {
    const tmp = path.join(workDir, "O'Brien temp")
    await mkdir(tmp, { recursive: true })
    const before = { TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, TMP: process.env.TMP }
    Object.assign(process.env, { TMPDIR: tmp, TEMP: tmp, TMP: tmp })
    const text = "1\n00:00:00,000 --> 00:00:03,000\nDon't miss: 50% \\ off\n"
    let chain = ''
    vi.resetModules()
    vi.doMock('../../src/main/ffmpeg/filters', async () => {
      const real = await vi.importActual<typeof import('../../src/main/ffmpeg/filters')>(
        '../../src/main/ffmpeg/filters'
      )
      return {
        ...real,
        buildVideoFilter: (...args: Parameters<typeof real.buildVideoFilter>): string => {
          chain = real.buildVideoFilter(...args)
          return chain.replace(/drawtext=.*?:textfile=(.*?):expansion=none:.*$/, 'subtitles=filename=$1')
        }
      }
    })
    try {
      const { runExportJob: run } = await import('../../src/main/ffmpeg/export')
      const overlay: TextOverlay = {
        id: 'o', text, font: 'Arial', sizePx: 48, colorHex: '#ffffff', x: 0, y: 0, startSec: 0, endSec: 3
      }
      const clip = makeClip({ startSec: 0, endSec: 3, textOverlays: [overlay] })
      const res = await run(
        { ...makeJob(flatGraySrc, 'youtube', clip, 't107-apostrophe'), outputFilename: 't107-text.mp4' },
        () => {}
      )
      expect(chain).toContain('drawtext=')
      expect(chain).not.toContain('miss')
      const painted = await regionLuma(res.outputPath, 1, 'crop=1920:200:0:860')
      expect(painted.max - painted.min, 'the file was read and rendered').toBeGreaterThan(100)
      expect(await readdir(path.join(tmp, 'imagii-export'))).toEqual([])
    } finally {
      vi.doUnmock('../../src/main/ffmpeg/filters')
      vi.resetModules()
      for (const [k, v] of Object.entries(before)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
    }
  })

  it.skipIf(process.platform !== 'win32')(
    'drawtext accepts an overlay and watermark holding quotes, %, colon, backslash and a newline',
    async () => {
      const text = "Don't miss: 50% \\ off\nnow"
      const overlay: TextOverlay = {
        id: 'o', text, font: 'Arial', sizePx: 48, colorHex: '#ffffff', x: 0.1, y: 0.1, startSec: 0, endSec: 3
      }
      const clip = makeClip({ startSec: 0, endSec: 3, textOverlays: [overlay] })
      const res = await runExportJob(
        {
          ...makeJob(flatGraySrc, 'youtube', clip, 't107-drawtext'),
          watermark: { text, position: 'bottom-right', opacity: 0.85, fontSizePct: 3.5 },
          outputFilename: 't107-drawtext.mp4'
        },
        () => {}
      )
      const painted = await regionLuma(res.outputPath, 1, 'crop=960:540:0:0')
      expect(painted.max - painted.min).toBeGreaterThan(100)
    }
  )

  it('converts a 641x361 source', async () => {
    const out = path.join(workDir, 't107-converted.mp4')
    await convertToMp4('import', odd641Src, out, () => {})
    const v = (await ffprobeJson(out)).streams.find((s) => s.codec_type === 'video')
    expect([v?.width, v?.height]).toEqual([640, 360])
  })

  it('burns captions into an odd-sized WebM/Opus source and writes AAC', async () => {
    const srt = path.join(workDir, 't107.srt')
    await writeFile(srt, '1\n00:00:00,200 --> 00:00:02,000\nhello\n', 'utf8')
    const out = path.join(workDir, 't107-burned.mp4')
    await runBurnIn(
      { jobId: 't107-burn', videoPath: odd641Src, srtPath: srt, outputPath: out, fontSizePct: 4 },
      () => {}
    )
    const streams = (await ffprobeJson(out)).streams
    expect(streams.find((s) => s.codec_type === 'audio')?.codec_name).toBe('aac')
    const v = streams.find((s) => s.codec_type === 'video')
    expect([v?.width, v?.height]).toEqual([640, 360])
  })

  it('picture-in-picture onto an odd-sized base', async () => {
    const out = path.join(workDir, 't107-pip-odd.mp4')
    await runPipComposite('t107-pip-odd', odd641Src, pipOverlaySrc, out, {
      overlayWidth: 201,
      position: 'top-left',
      margin: 10
    })
    const v = (await ffprobeJson(out)).streams.find((s) => s.codec_type === 'video')
    expect([v?.width, v?.height]).toEqual([640, 360])
  })

  it.each([
    ['longer', 7],
    ['shorter', 1]
  ])('picture-in-picture with a %s overlay is as long as the silent base', async (name, seconds) => {
    const base = path.join(workDir, `t107-base-${name}.mp4`)
    await ff([
      '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=3',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', base
    ])
    const overlay = path.join(workDir, `t107-overlay-${name}.mp4`)
    await ff([
      '-y', '-f', 'lavfi', '-i', `testsrc2=size=320x180:rate=30:duration=${seconds}`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', overlay
    ])
    const out = path.join(workDir, `t107-pip-${name}.mp4`)
    await runPipComposite(`t107-pip-${name}`, base, overlay, out, {
      overlayWidth: 160,
      position: 'top-left',
      margin: 10
    })
    const length = await videoSeconds(out)
    expect(Math.abs(length - 3), `output is ${length} s for a 3 s base`).toBeLessThan(0.1)
  })

  it('probeVideo reports a rotated phone video as portrait', async () => {
    const rotated = path.join(workDir, 't107-rotated.mp4')
    await ff(['-y', '-display_rotation', '90', '-i', landscapeSrc, '-c', 'copy', rotated])
    const p = await probeVideo(rotated)
    expect([p.width, p.height]).toEqual([1080, 1920])
  })
})

// T-117: every output name was fixed by the job's settings, so running a job
// twice (or two clips that shared a name) replaced the first file.
describe('a second job never overwrites the first (real ffmpeg, T-117)', () => {
  const freshDir = (): Promise<string> => mkdtemp(path.join(workDir, 't117-'))
  const videoCodec = async (file: string): Promise<string | undefined> =>
    (await ffprobeJson(file)).streams.find((s) => s.codec_type === 'video')?.codec_name

  /** Run the job twice: two files, the second ending " (2)", both playable,
   *  and the first still the bytes it was. */
  async function twice(run: (n: number) => Promise<string>, codec: string): Promise<void> {
    const first = await run(1)
    const before = await readFile(first)
    const second = await run(2)
    const ext = path.extname(first)
    expect(second).toBe(`${first.slice(0, -ext.length)} (2)${ext}`)
    expect((await readFile(first)).equals(before)).toBe(true)
    expect(await videoCodec(first)).toBe(codec)
    expect(await videoCodec(second)).toBe(codec)
    expect((await readdir(path.dirname(first))).length).toBe(2)
  }

  it('export: the same clip twice into one folder', async () => {
    const outDir = await freshDir()
    const clip = makeClip({ startSec: 0, endSec: 1 })
    await twice(async (n) => {
      const job = { ...makeJob(landscapeSrc, 'youtube', clip, `t117-x${n}`), outDir }
      return (await runExportJob(job, () => {})).outputPath
    }, 'h264')
  })

  it('GIF: the same settings twice', async () => {
    const outDir = await freshDir()
    await twice(async (n) => {
      const spec = { jobId: `t117-g${n}`, sourcePath: landscapeSrc, outDir }
      return (
        await runGifExport({
          ...spec,
          clip: makeClip({ startSec: 0, endSec: 1 }),
          width: 160,
          fps: 8,
          speed: 1
        })
      ).outputPath
    }, 'gif')
  })

  it('compilation: the same source twice', async () => {
    const outDir = await freshDir()
    await twice(async (n) => {
      const res = await runConcat({
        jobId: `t117-c${n}`,
        sourcePath: landscapeSrc,
        outDir,
        segments: [{ startSec: 0, endSec: 1, name: 'a' }],
        fadeMs: 0,
        width: 640,
        height: 360
      })
      return res.outputPath
    }, 'h264')
  })

  it('reframe: the same settings twice', async () => {
    const outDir = await freshDir()
    await twice(async (n) => {
      const res = await runReframe(
        {
          jobId: `t117-r${n}`,
          sourcePath: landscapeSrc,
          outDir,
          position: 'center',
          clip: makeClip({ name: 'twice', startSec: 0, endSec: 1 }),
          outputWidth: 360,
          outputHeight: 640
        },
        () => {}
      )
      return res.outputPath
    }, 'h264')
  })

  it('picture-in-picture: the same base twice', async () => {
    const outDir = await freshDir()
    await twice(async (n) => {
      const res = await runPipComposite(
        `t117-p${n}`,
        rampSrc,
        pipOverlaySrc,
        path.join(outDir, 'base_pip.mp4'),
        { overlayWidth: 160, position: 'top-left', margin: 10 }
      )
      return res.outputPath
    }, 'h264')
  })
})

// T-120 (with T-105): Compile and Reframe built their own graphs, so a clip's
// speed, grade, crop, text and watermark reached a platform export and nothing
// else, and two reframes of one source shared a name.
describe('Compile and Reframe run the clip the user built (real ffmpeg, T-120)', () => {
  const freshDir = (): Promise<string> => mkdtemp(path.join(workDir, 't120-'))
  const streamDurations = async (file: string): Promise<[number, number]> => {
    const info = await ffprobeJson(file)
    const of = (type: string): number =>
      Number(info.streams.find((s) => s.codec_type === type)?.duration)
    return [of('video'), of('audio')]
  }
  const compile = (sourcePath: string, outDir: string, clip: Clip) =>
    runConcat({
      jobId: `t120-compile-${clip.id}`,
      sourcePath,
      outDir,
      segments: [clip],
      fadeMs: 0,
      width: 640,
      height: 360
    })
  const reframe = (sourcePath: string, outDir: string, clip: Clip, jobId: string) => {
    const spec = {
      jobId,
      sourcePath,
      outDir,
      clip,
      position: 'center' as const,
      outputWidth: 360,
      outputHeight: 640
    }
    return runReframe(spec, () => {})
  }

  it('compile: a 2x clip of 4 s is a 2 s file, picture and sound', async () => {
    const clip = makeClip({ id: 'fast', startSec: 0, endSec: 4, speedMultiplier: 2 })
    const { outputPath } = await compile(landscapeSrc, await freshDir(), clip)
    const [video, audio] = await streamDurations(outputPath)
    expect(Math.abs(video - 2), `video ran ${video} s`).toBeLessThan(0.3)
    expect(Math.abs(audio - 2), `audio ran ${audio} s`).toBeLessThan(0.3)
  })

  it('reframe: a 2x clip of 4 s is a 2 s file, picture and sound', async () => {
    const clip = makeClip({ id: 'fast', startSec: 0, endSec: 4, speedMultiplier: 2 })
    const { outputPath } = await reframe(landscapeSrc, await freshDir(), clip, 't120-rf')
    const [video, audio] = await streamDurations(outputPath)
    expect(Math.abs(video - 2), `video ran ${video} s`).toBeLessThan(0.3)
    expect(Math.abs(audio - 2), `audio ran ${audio} s`).toBeLessThan(0.3)
  })

  /**
   * T-148 — sped up, the picture ran one or two frames behind the sound: `-r`
   * drops frames only once it is that far behind, and ffmpeg 6.1.1 (Windows)
   * lets it slip further than 7.0.2 (linux). The extra frames are the lag.
   */
  it.each(['export', 'compile', 'reframe'] as const)(
    '%s: a 2x clip has exactly the frames its length needs, so the picture is not late (T-148)',
    async (kind) => {
      const clip = makeClip({ id: 'fast', startSec: 0, endSec: 4, speedMultiplier: 2 })
      const dir = await freshDir()
      const { outputPath } =
        kind === 'compile'
          ? await compile(landscapeSrc, dir, clip)
          : kind === 'reframe'
            ? await reframe(landscapeSrc, dir, clip, 't148-rf')
            : await runExportJob(makeJob(landscapeSrc, 'youtube', clip, 't148-export'), () => {})
      const info = await ffprobeJson(outputPath)
      const video = info.streams.find((st) => st.codec_type === 'video')
      expect(video?.avg_frame_rate).toBe('30/1')
      expect(Number(video?.nb_frames)).toBe(60)
    }
  )

  it('compile: a clip graded to no saturation comes out grey; the control stays green', async () => {
    const spread = async (file: string): Promise<number> => {
      const rgb = await meanRgb(file, 0.5, 320, 180)
      return Math.max(...rgb) - Math.min(...rgb)
    }
    const plain = makeClip({ id: 'plain', startSec: 0, endSec: 1 })
    const grey = makeClip({
      id: 'grey',
      startSec: 0,
      endSec: 1,
      colorGrade: { brightness: 0, contrast: 1, saturation: 0, temperature: 0 }
    })
    const control = await compile(pipOverlaySrc, await freshDir(), plain)
    const graded = await compile(pipOverlaySrc, await freshDir(), grey)
    expect(await spread(control.outputPath)).toBeGreaterThan(100)
    expect(await spread(graded.outputPath)).toBeLessThan(12)
  })

  it('compile: a sped-up, zoomed, shaken, cross-faded segment joins a plain one at the right length', async () => {
    const busy = makeClip({
      id: 'busy',
      startSec: 0,
      endSec: 4,
      speedMultiplier: 2,
      autoZoom: true,
      hypeShake: true
    })
    const plain = makeClip({ id: 'calm', startSec: 4, endSec: 6 })
    const { outputPath } = await runConcat({
      jobId: 't120-mixed',
      sourcePath: landscapeSrc,
      outDir: await freshDir(),
      segments: [busy, plain],
      fadeMs: 300,
      width: 640,
      height: 360
    })
    const [video, audio] = await streamDurations(outputPath)
    expect(Math.abs(video - 4), `video ran ${video} s`).toBeLessThan(0.3)
    expect(Math.abs(audio - 4), `audio ran ${audio} s`).toBeLessThan(0.3)
    // The fade-out sits at the end of the 2 s the fast segment really lasts.
    expect(await meanLuma(outputPath, 1.97)).toBeLessThan((await meanLuma(outputPath, 1)) / 2)
  })

  it('reframe: two clips into one folder are two files named after their clips', async () => {
    const outDir = await freshDir()
    const one = makeClip({ id: 'a', name: 'Clip 1', startSec: 0, endSec: 1 })
    const two = makeClip({ id: 'b', name: 'Clip 2', startSec: 1, endSec: 2 })
    const first = await reframe(landscapeSrc, outDir, one, 't120-n1')
    const second = await reframe(landscapeSrc, outDir, two, 't120-n2')
    expect((await readdir(outDir)).sort()).toEqual([
      'land_Clip 1_vertical_center.mp4',
      'land_Clip 2_vertical_center.mp4'
    ])
    expect(path.basename(first.outputPath)).toBe('land_Clip 1_vertical_center.mp4')
    expect(path.basename(second.outputPath)).toBe('land_Clip 2_vertical_center.mp4')
  })

  it('reframe: the strip is cut from the crop the user drew, not the whole picture', async () => {
    // Left half red, right half blue; the crop keeps only the blue half.
    const src = path.join(await freshDir(), 'halves.mp4')
    await ff([
      '-y',
      '-f', 'lavfi',
      '-i', 'color=c=blue:s=1280x720:r=30:d=1,drawbox=x=0:y=0:w=640:h=720:color=red:t=fill',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', src
    ])
    const clip = makeClip({
      id: 'crop',
      startSec: 0,
      endSec: 1,
      cropRect: { x: 0.5, y: 0, w: 0.5, h: 1 }
    })
    const { outputPath } = await reframe(src, await freshDir(), clip, 't120-crop')
    for (const x of [10, 180, 348]) {
      const [r, , b] = await meanRgb(outputPath, 0.5, x, 320)
      expect(b, `blue at x=${x}`).toBeGreaterThan(200)
      expect(r, `no red at x=${x}`).toBeLessThan(60)
    }
  })
})

// T-129: every 9:16 strip cuts a corner webcam in half or loses it.
describe('Reframe stacks the facecam over the gameplay (real ffmpeg, T-129)', () => {
  // Blue game picture with a red "webcam" in the top-left corner.
  const stack = async (jobId: string, extra: Partial<Clip> = {}) => {
    const dir = await mkdtemp(path.join(workDir, 't129-'))
    const src = path.join(dir, 'cam.mp4')
    await ff([
      '-y',
      '-f', 'lavfi',
      '-i', 'color=c=blue:s=1280x720:r=30:d=1,drawbox=x=0:y=0:w=320:h=200:color=red:t=fill',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', src
    ])
    const spec = {
      jobId,
      sourcePath: src,
      outDir: dir,
      clip: makeClip({ id: jobId, name: 'Clip 1', startSec: 0, endSec: 1, ...extra }),
      position: 'center' as const,
      layout: 'stacked' as const,
      facecam: { x: 0, y: 0, w: 0.25, h: 200 / 720 },
      gameplay: { x: 0.2625, y: 0, w: 0.475, h: 1 },
      outputWidth: 1080,
      outputHeight: 1920
    }
    return (await runReframe(spec, () => {})).outputPath
  }

  it('the webcam box fills the top third and the game box the rest, square pixels', async () => {
    const out = await stack('t129-stack')
    const v = (await ffprobeJson(out)).streams.find((s) => s.codec_type === 'video')!
    expect([v.width, v.height, v.sample_aspect_ratio]).toEqual([1080, 1920, '1:1'])
    // Corners of each slot, a few pixels in: no letterbox, no bleed between them.
    for (const [x, y] of [[8, 8], [540, 320], [1070, 630]]) {
      const [r, , b] = await meanRgb(out, 0.5, x!, y!)
      expect(r, `red at ${x},${y}`).toBeGreaterThan(200)
      expect(b, `no blue at ${x},${y}`).toBeLessThan(60)
    }
    for (const [x, y] of [[8, 650], [540, 1280], [1070, 1910]]) {
      const [r, , b] = await meanRgb(out, 0.5, x!, y!)
      expect(b, `blue at ${x},${y}`).toBeGreaterThan(200)
      expect(r, `no red at ${x},${y}`).toBeLessThan(60)
    }
    expect(path.basename(out)).toBe('cam_Clip 1_vertical_stacked.mp4')
  })

  it('keeps the clip recipe: a 2x, no-saturation clip is half as long and grey in both halves', async () => {
    const out = await stack('t129-recipe', {
      speedMultiplier: 2,
      autoZoom: true,
      hypeShake: true,
      colorGrade: { brightness: 0, contrast: 1, saturation: 0, temperature: 0 }
    })
    const v = (await ffprobeJson(out)).streams.find((s) => s.codec_type === 'video')!
    expect(Math.abs(Number(v.duration) - 0.5)).toBeLessThan(0.2)
    for (const y of [320, 1280]) {
      const rgb = await meanRgb(out, 0.2, 540, y)
      expect(Math.max(...rgb) - Math.min(...rgb), `grey at y=${y}`).toBeLessThan(12)
    }
  })
})

// T-138: the layout held only in Reframe; the TikTok button cut a strip.
describe('Platform exports keep the stacked layout (real ffmpeg, T-138)', () => {
  // The T-129 source: blue game, red "webcam" in the top-left corner.
  const stackedJob = async (
    name: string,
    preset: PlatformId
  ): Promise<ExportJobSpec> => {
    const dir = await mkdtemp(path.join(workDir, 't138-'))
    const src = path.join(dir, 'cam.mp4')
    await ff([
      '-y',
      '-f', 'lavfi',
      '-i', 'color=c=blue:s=1280x720:r=30:d=1,drawbox=x=0:y=0:w=320:h=200:color=red:t=fill',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', src
    ])
    const clip = makeClip({
      id: name,
      startSec: 0,
      endSec: 1,
      reframeLayout: {
        stacked: true,
        facecam: { x: 0, y: 0, w: 0.25, h: 200 / 720 },
        gameplay: { x: 0.2625, y: 0, w: 0.475, h: 1 }
      }
    })
    return { ...makeJob(src, preset, clip, name), outDir: dir }
  }

  it('a TikTok export has the webcam on top and the game below', async () => {
    const { outputPath } = await runExportJob(await stackedJob('t138-tiktok', 'tiktok'), () => {})
    const v = (await ffprobeJson(outputPath)).streams.find((s) => s.codec_type === 'video')!
    expect([v.width, v.height, v.sample_aspect_ratio]).toEqual([1080, 1920, '1:1'])
    for (const [x, y] of [[8, 8], [1070, 630]]) {
      const [r, , b] = await meanRgb(outputPath, 0.5, x!, y!)
      expect(r, `red at ${x},${y}`).toBeGreaterThan(200)
      expect(b, `no blue at ${x},${y}`).toBeLessThan(60)
    }
    for (const [x, y] of [[8, 650], [1070, 1910]]) {
      const [r, , b] = await meanRgb(outputPath, 0.5, x!, y!)
      expect(b, `blue at ${x},${y}`).toBeGreaterThan(200)
      expect(r, `no red at ${x},${y}`).toBeLessThan(60)
    }
  }, 120_000)

  it('the Clip Kit stacks its three vertical files and leaves the three wide ones', async () => {
    const base = await stackedJob('t138-kit', 'tiktok')
    let n = 0
    const jobs = buildKitQueue({
      source: { filePath: base.sourcePath, width: 1280, height: 720 },
      clip: base.clip,
      kitDir: base.outDir,
      safeName: 'Kit',
      watermark: null,
      newJobId: () => `job-t138-kit-${n++}`
    })
    const seen: Record<string, string> = {}
    for (const job of jobs) {
      const { outputPath } = await runExportJob(job, () => {})
      const v = (await ffprobeJson(outputPath)).streams.find((s) => s.codec_type === 'video')!
      // The top edge right of centre: game in the whole picture, webcam in the stack.
      const [r] = await meanRgb(outputPath, 0.5, v.width! - 20, 8)
      seen[job.preset] = r > 200 ? 'stacked' : 'whole'
    }
    expect(seen).toEqual({
      youtube: 'whole',
      'youtube-shorts': 'stacked',
      reels: 'stacked',
      tiktok: 'stacked',
      twitter: 'whole',
      facebook: 'whole'
    })
  }, 300_000)

  it('a YouTube export of the same clip is the whole picture, not the stack', async () => {
    const { outputPath } = await runExportJob(await stackedJob('t138-youtube', 'youtube'), () => {})
    const [r] = await meanRgb(outputPath, 0.5, 8, 8)
    const [, , b] = await meanRgb(outputPath, 0.5, 1900, 8)
    expect(r, 'webcam still in its corner').toBeGreaterThan(200)
    expect(b, 'game to the right of it').toBeGreaterThan(200)
  }, 120_000)
})

// T-124: the GIF built its own chain (crop, speed, scale), so a graded or
// captioned clip came out as a plain GIF.
describe('a GIF runs the clip the user built (real ffmpeg, T-124)', () => {
  const gif = (jobId: string, clip: Clip, speed = 1) =>
    runGifExport({
      jobId,
      sourcePath: pipOverlaySrc,
      outDir: workDir,
      clip,
      width: 320,
      fps: 10,
      speed
    })
  const spread = async (file: string): Promise<number> => {
    const rgb = await meanRgb(file, 0.3, 160, 90)
    return Math.max(...rgb) - Math.min(...rgb)
  }

  it('a clip graded to no saturation makes a grey GIF; the control stays green', async () => {
    const plain = makeClip({ id: 'plain', startSec: 0, endSec: 1 })
    const grey = makeClip({
      id: 'grey',
      startSec: 0,
      endSec: 1,
      colorGrade: { brightness: 0, contrast: 1, saturation: 0, temperature: 0 }
    })
    const control = await gif('t124-plain', plain)
    const graded = await gif('t124-grey', grey)
    expect(await spread(control.outputPath)).toBeGreaterThan(100)
    expect(await spread(graded.outputPath), 'the graded GIF is still coloured').toBeLessThan(12)
  })

  it('zoom, shake, grade and the panel\'s speed together are a graph ffmpeg accepts, at the chosen size', async () => {
    const clip = makeClip({
      id: 'busy',
      startSec: 0,
      endSec: 4,
      // The panel's speed wins over the clip's own.
      speedMultiplier: 3,
      autoZoom: true,
      hypeShake: true,
      colorGrade: { brightness: 0.1, contrast: 1.2, saturation: 0.5, temperature: 0.5 }
    })
    const { outputPath } = await gif('t124-busy', clip, 2)
    const v = (await ffprobeJson(outputPath)).streams.find((s) => s.codec_type === 'video')
    expect([v?.width, v?.height]).toEqual([320, 180])
    expect(v?.avg_frame_rate).toBe('10/1')
    // 4 s at 2x is 2 s: there is a frame at 1.8 s and none at 2.3 s.
    expect((await samplePixels(outputPath, 1.8, 'crop=2:2:0:0', 'gray')).length).toBe(4)
    expect((await samplePixels(outputPath, 2.3, 'crop=2:2:0:0', 'gray')).length).toBe(0)
  })

  it.skipIf(process.platform !== 'win32')(
    'the clip\'s text and the watermark are painted on the GIF',
    async () => {
      const clip = makeClip({
        id: 'words',
        startSec: 0,
        endSec: 1,
        textOverlays: [
          {
            id: 't',
            text: 'WWWW',
            x: 0.1,
            y: 0.1,
            sizePx: 200,
            colorHex: '#ffffff',
            startSec: 0,
            endSec: 1
          }
        ]
      })
      const { outputPath } = await runGifExport({
        jobId: 't124-words',
        sourcePath: flatGraySrc,
        outDir: workDir,
        clip,
        watermark: buildWatermark('@imagii', 'bottom-right'),
        width: 480,
        fps: 10,
        speed: 1
      })
      for (const [name, region] of [
        ['text', 'crop=200:60:48:27'],
        ['watermark', 'crop=200:40:280:230']
      ] as const) {
        const { min, max } = await regionLuma(outputPath, 0.3, region)
        expect(max - min, `nothing painted where the ${name} goes`).toBeGreaterThan(40)
      }
    }
  )
})

describe('Even volume on video export (real ffmpeg, T-131)', () => {
  // A 440 Hz tone at -30 LUFS under flat colour: a quiet stream take.
  let quietSrc = ''
  beforeAll(async () => {
    quietSrc = path.join(workDir, 'quiet-tone.mp4')
    await ff([
      '-y',
      '-f', 'lavfi', '-i', 'color=c=blue:size=640x360:rate=30:duration=8',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=8',
      '-af', 'volume=-8.95dB',
      '-ac', '2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest',
      quietSrc
    ])
  }, 120_000)

  const clip = (): Clip => makeClip({ startSec: 0, endSec: 6 })

  async function sampleRate(file: string): Promise<string | undefined> {
    return (await ffprobeJson(file)).streams.find((s) => s.codec_type === 'audio')?.sample_rate
  }

  it('the fixture is a -30 LUFS tone', async () => {
    const lufs = await measureLufs(quietSrc)
    expect(lufs).toBeGreaterThan(-31)
    expect(lufs).toBeLessThan(-29)
  }, 60_000)

  it('an export with Even volume lands within 2 LU of -14, at 48 kHz', async () => {
    const res = await runExportJob(
      { ...makeJob(quietSrc, 'tiktok', clip(), 'job-even-on'), evenVolume: true },
      () => {}
    )
    const lufs = await measureLufs(res.outputPath)
    expect(lufs, `integrated loudness ${lufs}`).toBeGreaterThan(-16)
    expect(lufs, `integrated loudness ${lufs}`).toBeLessThan(-12)
    // loudnorm works at 192 kHz; the file must not come out that way.
    expect(await sampleRate(res.outputPath)).toBe('48000')
  }, 120_000)

  it('an export without it keeps the source level', async () => {
    const res = await runExportJob(makeJob(quietSrc, 'tiktok', clip(), 'job-even-off'), () => {})
    expect(await measureLufs(res.outputPath)).toBeLessThan(-25)
  }, 120_000)

  it('a 2x clip takes the speed change and the levelling in one chain', async () => {
    const fast = { ...clip(), speedMultiplier: 2 }
    const res = await runExportJob(
      { ...makeJob(quietSrc, 'tiktok', fast, 'job-even-2x'), evenVolume: true },
      () => {}
    )
    const lufs = await measureLufs(res.outputPath)
    expect(lufs, `integrated loudness ${lufs}`).toBeGreaterThan(-16)
    expect(lufs, `integrated loudness ${lufs}`).toBeLessThan(-12)
    const dur = Number((await ffprobeJson(res.outputPath)).format.duration)
    expect(dur).toBeLessThan(3.5)
  }, 120_000)

  it('a Clip Kit job carries the flag through to the file', async () => {
    const jobs = buildKitQueue({
      source: { filePath: quietSrc, width: 640, height: 360 },
      clip: clip(),
      kitDir: workDir,
      safeName: 'EvenKit',
      watermark: null,
      evenVolume: true,
      newJobId: () => `job-even-kit-${Math.random().toString(36).slice(2, 8)}`
    })
    expect(jobs.every((j) => j.evenVolume === true)).toBe(true)
    const job = jobs.find((j) => j.preset === 'reels')
    if (!job) throw new Error('the kit queued no Reels slot')
    const res = await runExportJob(job, () => {})
    const lufs = await measureLufs(res.outputPath)
    expect(lufs, `integrated loudness ${lufs}`).toBeGreaterThan(-16)
    expect(lufs, `integrated loudness ${lufs}`).toBeLessThan(-12)
  }, 180_000)

  it('Reframe with Even volume lands within 2 LU of -14, at 48 kHz, and keeps the level without it', async () => {
    const reframe = async (jobId: string, evenVolume: boolean): Promise<string> => {
      const { outputPath } = await runReframe(
        {
          jobId,
          sourcePath: quietSrc,
          outDir: workDir,
          position: 'center',
          clip: { ...clip(), name: jobId },
          outputWidth: 1080,
          outputHeight: 1920,
          evenVolume
        },
        () => {}
      )
      return outputPath
    }
    const on = await reframe('even-reframe-on', true)
    const lufs = await measureLufs(on)
    expect(lufs, `integrated loudness ${lufs}`).toBeGreaterThan(-16)
    expect(lufs, `integrated loudness ${lufs}`).toBeLessThan(-12)
    expect(await sampleRate(on)).toBe('48000')
    expect(await measureLufs(await reframe('even-reframe-off', false))).toBeLessThan(-25)
  }, 180_000)

  it('Compile levels every segment with the flag on, and leaves them with it off', async () => {
    const compile = async (jobId: string, evenVolume: boolean): Promise<string> => {
      const outDir = path.join(workDir, jobId)
      await mkdir(outDir, { recursive: true })
      const { outputPath } = await runConcat({
        jobId,
        sourcePath: quietSrc,
        outDir,
        segments: [
          { name: 'a', startSec: 0, endSec: 4 },
          { name: 'b', startSec: 4, endSec: 8 }
        ],
        fadeMs: 300,
        width: 640,
        height: 360,
        evenVolume
      })
      return outputPath
    }
    const on = await compile('even-concat-on', true)
    const lufs = await measureLufs(on)
    expect(lufs, `integrated loudness ${lufs}`).toBeGreaterThan(-16)
    expect(lufs, `integrated loudness ${lufs}`).toBeLessThan(-12)
    expect(await sampleRate(on)).toBe('48000')
    expect(await measureLufs(await compile('even-concat-off', false))).toBeLessThan(-25)
  }, 180_000)
})
