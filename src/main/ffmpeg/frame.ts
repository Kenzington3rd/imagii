import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { ffmpegPath, uniqueOutputPath } from './paths'
import { cancelledOr, killAsCancelled } from './cancelMark'
import { guardOutput } from './partialOutput'
import { cropToFrame } from './filters'
import { probeVideo } from './probe'
import { CancelledError } from '../../shared/cancel'
import type { CropRect } from '../../shared/clip'
import { assert } from '../../shared/assert'
import { sanitizeFilename } from '../../shared/filename'

// Every in-flight extract, with the Clip Kit that asked for it (T-98): a
// kit's Cancel stops its own extracts and no one else's; before-quit takes all.
const activeFrames = new Map<ChildProcess, string | undefined>()

export function cancelFrameJobs(batchId: string): void {
  for (const [child, owner] of activeFrames) {
    if (owner !== batchId) continue
    killAsCancelled(child)
    activeFrames.delete(child)
  }
}

export function cancelAllFrameJobs(): void {
  for (const [child] of activeFrames) killAsCancelled(child)
  activeFrames.clear()
}

export interface FrameShape {
  cropRect?: CropRect | null
  width?: number
  height?: number
}

/**
 * Phase 4D: extract a single JPEG frame at a given time. Used by the
 * Clip Kit orchestration to produce thumbnail candidates from the source
 * video at clip-relative timestamps.
 *
 * Single fast pass: -ss {time} -frames:v 1 -q:v 2 → high quality JPG,
 * typically completes in <500ms.
 */
export async function extractFrame(
  sourcePath: string,
  timeSec: number,
  outputPath: string,
  shape: FrameShape = {},
  batchId?: string,
  isCancelled: () => boolean = () => false
): Promise<{ outputPath: string }> {
  assert(typeof sourcePath === 'string' && sourcePath.length > 0, 'sourcePath required')
  assert(Number.isFinite(timeSec) && timeSec >= 0, 'timeSec must be finite >= 0')
  assert(typeof outputPath === 'string' && outputPath.length > 0, 'outputPath required')

  const dir = path.dirname(outputPath)
  await mkdir(dir, { recursive: true })

  // T-119: the clip's crop, then fit inside the asked-for size with bars, so
  // the thumbnail shows the whole of what the clip shows.
  const stages: string[] = []
  if (shape.cropRect) {
    stages.push(...cropToFrame(shape.cropRect, await probeVideo(sourcePath), null))
  }
  const { width, height } = shape
  if (width && height) {
    stages.push(
      `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
      `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`,
      'setsar=1'
    )
  }

  const args = [
    '-y',
    '-ss',
    timeSec.toFixed(3),
    '-i',
    sourcePath,
    ...(stages.length ? ['-vf', stages.join(',')] : []),
    '-frames:v',
    '1',
    '-q:v',
    '2',
    '-update',
    '1',
    outputPath
  ]

  const discardPartial = await guardOutput(outputPath)
  if (isCancelled()) throw new CancelledError()

  await new Promise<void>((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { windowsHide: true })
    activeFrames.set(child, batchId)
    let stderr = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (c: string) => {
      stderr += c
      if (stderr.length > 16384) stderr = stderr.slice(-16384)
    })
    child.on('error', (err) => {
      activeFrames.delete(child)
      void discardPartial().then(() => reject(cancelledOr(child, err)))
    })
    child.on('close', (code, signal) => {
      activeFrames.delete(child)
      if (code === 0) resolve()
      else {
        const failure = new Error(`extractFrame exit ${code ?? signal}: ${stderr.slice(-500)}`)
        void discardPartial().then(() => reject(cancelledOr(child, failure)))
      }
    })
  })

  return { outputPath }
}

/**
 * Phase 4D: create the named subfolder a Clip Kit will be written into.
 * Sanitizes the clip name to filesystem-safe characters and stamps the
 * folder with a date suffix so re-running the kit on the same clip
 * doesn't clobber prior exports.
 */
export async function makeKitDir(parentDir: string, clipName: string): Promise<string> {
  assert(typeof parentDir === 'string' && parentDir.length > 0, 'parentDir required')
  assert(typeof clipName === 'string' && clipName.length > 0, 'clipName required')
  const safe = sanitizeFilename(clipName)
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '')
  const subDir = `${safe}-kit-${stamp}`
  // T-117: a second kit today gets its own folder; the first one's files stay.
  const fullPath = await uniqueOutputPath(parentDir, subDir)
  await mkdir(fullPath, { recursive: true })
  return fullPath
}
