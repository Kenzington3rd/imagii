import { ipcMain, dialog, BrowserWindow, shell } from 'electron'
import path from 'node:path'
import { VIDEO_EXTENSIONS } from '../../shared/mediaFormats'
import { convertForImport, cancelImport } from '../ffmpeg/convert'
import { probeVideo } from '../ffmpeg/probe'
import { runExportJob, cancelExportJob, cancelAllExportJobs } from '../ffmpeg/export'
import { runReframe, cancelReframeJob, type ReframeJobSpec } from '../ffmpeg/reframe'
import {
  analyzeClipHook,
  findHighlights,
  cancelActiveHighlightScan
} from '../ffmpeg/highlights'
import { runGifExport, cancelGifJob } from '../ffmpeg/gif'
import { runConcat, runPipComposite, cancelConcatJob } from '../ffmpeg/concat'
import { extractFrame, makeKitDir, cancelFrameJobs } from '../ffmpeg/frame'
import { ALL_PRESET_IDS } from '../ffmpeg/presets'
import {
  listCustomPresets,
  saveCustomPreset,
  deleteCustomPreset
} from '../customPresets'
import { nanoid } from 'nanoid'
import type {
  Clip,
  CompileSegment,
  CropRect,
  ExportJobSpec,
  ExportResult,
  WatermarkSpec
} from '../../shared/clip'
import { buildWatermark } from '../../shared/watermark'
import type { CustomPreset } from '../../shared/customPresets'
import { isValidBitrate } from '../../shared/customPresets'
import {
  assertNonEmptyString,
  assertFiniteNonNeg,
  assertRange,
  assertEnum,
  assertArray,
  assertOptionalCropRect,
  assertPlainObject
} from '../../shared/validators'
import { assert } from '../../shared/assert'
import { CancelledError } from '../../shared/cancel'
import { assertSafeAbsolutePath } from '../../shared/pathSafety'
import { isValidTextOverlay } from '../../shared/projectValidation'
import { CAPTIONS_MISSING_MESSAGE, isValidCaptionStyle } from '../../shared/captions'

const REFRAME_POSITIONS = ['left', 'center', 'right'] as const
const REFRAME_LAYOUTS = ['strip', 'stacked'] as const
const PIP_POSITIONS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const

// Round 17 B2/B4/B5: validate a renderer-supplied job id (same alphabet as
// nanoid) and fall back to a freshly-minted id when the renderer didn't
// pass one. Keeps the IPC API safe for callers older than round 17.
const SAFE_JOB_ID_RE = /^[A-Za-z0-9_-]+$/
function pickJobId(provided: unknown): string {
  if (typeof provided === 'string' && provided.length > 0) {
    assert(SAFE_JOB_ID_RE.test(provided), 'jobId must match nanoid alphabet')
    assert(provided.length <= 64, 'jobId too long')
    return provided
  }
  return nanoid(10)
}

// T-98: Cancel is a latch, not only a kill. Ids here are batch ids (Export,
// Clip Kit) or single job ids (Reframe, GIF, Compile); all are one-use
// nanoids, so an entry never has to be taken back.
const cancelledIds = new Set<string>()
/** batchId -> the export job of that batch that is running now. */
const runningBatchJob = new Map<string, string>()

const isCancelledId = (id: string) => (): boolean => cancelledIds.has(id)

function validateExportJob(job: unknown, idx: number): asserts job is ExportJobSpec {
  assertPlainObject(job, `jobs[${idx}]`)
  assertNonEmptyString(job.jobId, `jobs[${idx}].jobId`)
  assertNonEmptyString(job.sourcePath, `jobs[${idx}].sourcePath`)
  assertNonEmptyString(job.outDir, `jobs[${idx}].outDir`)
  // INIT-C (round 15): every path field also needs the no-traversal gate, not
  // just the non-empty-string check — match the captions/audio IPC style.
  assertSafeAbsolutePath(job.sourcePath, `jobs[${idx}].sourcePath`)
  assertSafeAbsolutePath(job.outDir, `jobs[${idx}].outDir`)
  assertPlainObject(job.clip, `jobs[${idx}].clip`)
  const clip = job.clip
  assertExportFileName(job.outputFilename)
  assertExportCrop(clip, `jobs[${idx}].clip.cropRect`)
  assertFiniteNonNeg(clip.startSec, `jobs[${idx}].clip.startSec`)
  assertFiniteNonNeg(clip.endSec, `jobs[${idx}].clip.endSec`)
  assert((clip.endSec as number) > (clip.startSec as number), `jobs[${idx}].clip range invalid (endSec must exceed startSec)`)
  // textOverlays reach FFmpeg's drawtext filter string raw — a malformed
  // colorHex / sizePx is a filter-graph injection vector. Reject here so a
  // bad overlay cannot pass through the video:exportBatch IPC boundary.
  assertTextOverlays(clip.textOverlays, `jobs[${idx}].clip.textOverlays`)
  assertEnum(job.preset, ALL_PRESET_IDS, `jobs[${idx}].preset`)
  // T-50: a custom preset overrides the encoder's geometry and bitrates, so
  // every field of it reaches ffmpeg's argv. The preset comes off disk in a
  // directory the user can edit, and arrives here through the renderer —
  // validate it at the boundary exactly like the platform id above.
  if (job.customPreset !== undefined && job.customPreset !== null) {
    assertCustomPreset(job.customPreset, `jobs[${idx}].customPreset`)
  }
  assertOptionalFlag(job.evenVolume, `jobs[${idx}].evenVolume`)
  // T-118: the path is read by main and the style is written into the graph.
  if (job.captions !== undefined) {
    assertPlainObject(job.captions, `jobs[${idx}].captions`)
    const { srtPath, style } = job.captions
    assertSafeAbsolutePath(srtPath, `jobs[${idx}].captions.srtPath`)
    assert(/\.srt$/i.test(String(srtPath)), `jobs[${idx}].captions.srtPath must be an .srt file`)
    assert(isValidCaptionStyle(style), `jobs[${idx}].captions.style malformed`)
  }
}

function assertOptionalFlag(value: unknown, name: string): void {
  assert(value === undefined || typeof value === 'boolean', `${name} must be true or false`)
}

function assertTextOverlays(overlays: unknown, name: string): void {
  if (overlays === undefined) return
  assertArray(overlays, name, 1000)
  for (let i = 0; i < overlays.length; i++) {
    assert(isValidTextOverlay(overlays[i]), `${name}[${i}] malformed`)
  }
}

/** T-120: the parts of a clip that Compile, Reframe and GIF turn into filter args. */
function assertClipRecipe(clip: Record<string, unknown>, name: string): void {
  assertFiniteNonNeg(clip.startSec, `${name}.startSec`)
  assertFiniteNonNeg(clip.endSec, `${name}.endSec`)
  assert((clip.endSec as number) > (clip.startSec as number), `${name} range invalid (endSec must exceed startSec)`)
  assertOptionalCropRect(clip.cropRect, `${name}.cropRect`)
  assertTextOverlays(clip.textOverlays, `${name}.textOverlays`)
  const grade = clip.colorGrade
  if (grade !== undefined) {
    assertPlainObject(grade, `${name}.colorGrade`)
    for (const key of ['brightness', 'contrast', 'saturation', 'temperature']) {
      assert(Number.isFinite(grade[key]), `${name}.colorGrade.${key} must be a number`)
    }
  }
}

/** Only the handle and the corner cross the boundary; the look is main's. */
function pickWatermark(spec: WatermarkSpec | null | undefined): WatermarkSpec | null {
  return buildWatermark(spec?.text, spec?.position)
}

// T-117: these two refusals are read by the user, so they are thrown as whole
// sentences rather than through assert() (T-84).

/** `outputFilename` is joined onto the chosen folder, so it must stay in it.
 *  Dots inside a name ("Wait..._youtube.mp4") are fine: without a separator
 *  only "." and ".." themselves lead anywhere. */
function assertExportFileName(name: unknown): void {
  if (name === undefined) return
  const plain =
    typeof name === 'string' &&
    name.trim() !== '' &&
    name !== '.' &&
    name !== '..' &&
    !name.includes('\\') &&
    path.basename(name) === name
  if (!plain) {
    throw new Error(
      "Couldn't start that export: the file name has to be a plain name, not a path. " +
        'Rename the clip and try again.'
    )
  }
}

/** A hand-edited project file can carry any crop; it becomes `crop=` args. */
function assertExportCrop(clip: Record<string, unknown>, field: string): void {
  try {
    assertOptionalCropRect(clip.cropRect, field)
  } catch (err) {
    console.error('[export] refused crop:', err)
    const name = String(clip.name ?? '').replace(/\s+/g, ' ').slice(0, 40)
    throw new Error(
      `Couldn't start that export: the crop on "${name}" is damaged. ` +
        'Tick Crop above the player, press Reset, then export again.'
    )
  }
}

function assertCustomPreset(preset: unknown, name: string): asserts preset is CustomPreset {
  assertPlainObject(preset, name)
  assertNonEmptyString(preset.name, `${name}.name`)
  assertRange(preset.width, 16, 16384, `${name}.width`)
  assertRange(preset.height, 16, 16384, `${name}.height`)
  assertRange(preset.fps, 1, 240, `${name}.fps`)
  assert(isValidBitrate(preset.videoBitrate), `${name}.videoBitrate malformed`)
  assert(isValidBitrate(preset.audioBitrate), `${name}.audioBitrate malformed`)
}

export function registerVideoIpc(): void {
  ipcMain.handle('video:probe', async (_e, filePath: string) => {
    assertNonEmptyString(filePath, 'video:probe filePath')
    // INIT-C (round 15): defend the file system against traversal payloads.
    assertSafeAbsolutePath(filePath, 'video:probe filePath')
    return probeVideo(filePath)
  })

  ipcMain.handle(
    'video:convertForImport',
    async (e, params: { filePath: string; jobId?: string }) => {
      assertPlainObject(params, 'video:convertForImport params')
      assertNonEmptyString(params.filePath, 'video:convertForImport filePath')
      assertSafeAbsolutePath(params.filePath, 'video:convertForImport filePath')
      const jobId = pickJobId(params.jobId)
      return convertForImport(
        params.filePath,
        (p) => e.sender.send('video:convertProgress', { jobId, ...p }),
        jobId
      )
    }
  )
  ipcMain.handle('video:cancelConvert', (_e, jobId: string) => {
    assertNonEmptyString(jobId, 'video:cancelConvert jobId')
    assert(SAFE_JOB_ID_RE.test(jobId), 'video:cancelConvert jobId malformed')
    return cancelImport(jobId)
  })

  ipcMain.handle('video:pickFile', async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    if (!win) return null
    const result = await dialog.showOpenDialog(win, {
      title: 'Choose a video',
      properties: ['openFile'],
      filters: [
        {
          name: 'Video',
          extensions: [...VIDEO_EXTENSIONS]
        },
        { name: 'All files', extensions: ['*'] }
      ]
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  ipcMain.handle('video:pickOutputDir', async (_e, title?: unknown) => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    if (!win) return null
    const result = await dialog.showOpenDialog(win, {
      title: typeof title === 'string' ? title : 'Choose where to save exports',
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  ipcMain.handle(
    'video:exportBatch',
    async (e, jobs: ExportJobSpec[], batch?: string): Promise<ExportResult[]> => {
      assertArray<ExportJobSpec>(jobs, 'jobs', 1000)
      assert(jobs.length > 0, 'jobs must not be empty')
      const len = jobs.length
      for (let i = 0; i < len; i++) {
        validateExportJob(jobs[i], i)
      }
      const batchId = batch === undefined ? jobs[0]!.jobId : pickJobId(batch)
      const results: ExportResult[] = []
      let captionsMissing = false
      try {
        for (const job of jobs) {
          // T-98: a Cancel between two jobs finds no child; the latch does.
          if (cancelledIds.has(batchId)) throw new CancelledError()
          runningBatchJob.set(batchId, job.jobId)
          let result: ExportResult
          try {
            result = await runExportJob(
              job,
              (progress) => e.sender.send('video:progress', progress),
              isCancelledId(batchId)
            )
          } catch (err) {
            // T-118: a missing transcript fails its own job, not the batch.
            if (!(err instanceof Error && err.message === CAPTIONS_MISSING_MESSAGE)) throw err
            captionsMissing = true
            continue
          }
          results.push(result)
          e.sender.send('video:jobComplete', { jobId: job.jobId, outputPath: result.outputPath })
        }
        if (captionsMissing) throw new Error(CAPTIONS_MISSING_MESSAGE)
      } finally {
        runningBatchJob.delete(batchId)
      }
      return results
    }
  )

  ipcMain.handle('video:cancel', (_e, jobId: string) => {
    assertNonEmptyString(jobId, 'video:cancel jobId')
    return cancelExportJob(jobId)
  })
  // T-112: one batch, never the others. `cancelAll` remains for shutdown.
  ipcMain.handle('video:cancelBatch', (_e, batchId: string) => {
    assertNonEmptyString(batchId, 'video:cancelBatch batchId')
    assert(SAFE_JOB_ID_RE.test(batchId), 'video:cancelBatch batchId malformed')
    cancelledIds.add(batchId)
    const running = runningBatchJob.get(batchId)
    if (running) cancelExportJob(running)
    cancelFrameJobs(batchId)
  })
  ipcMain.handle('video:cancelAll', () => cancelAllExportJobs())

  ipcMain.handle('video:revealInFolder', (_e, filePath: string) => {
    assertNonEmptyString(filePath, 'video:revealInFolder filePath')
    // INIT-C (round 15)
    assertSafeAbsolutePath(filePath, 'video:revealInFolder filePath')
    shell.showItemInFolder(filePath)
  })

  ipcMain.handle(
    'video:reframe',
    async (
      e,
      params: {
        jobId?: string
        sourcePath: string
        outDir: string
        position: 'left' | 'center' | 'right'
        layout?: 'strip' | 'stacked'
        facecam?: CropRect
        gameplay?: CropRect
        clip: Clip
        watermark?: WatermarkSpec | null
        targetWidth: number
        targetHeight: number
        evenVolume?: boolean
      }
    ): Promise<{ outputPath: string }> => {
      assertPlainObject(params, 'video:reframe params')
      assertNonEmptyString(params.sourcePath, 'sourcePath')
      assertNonEmptyString(params.outDir, 'outDir')
      // INIT-C (round 15)
      assertSafeAbsolutePath(params.sourcePath, 'sourcePath')
      assertSafeAbsolutePath(params.outDir, 'outDir')
      assertEnum(params.position, REFRAME_POSITIONS, 'position')
      if (params.layout !== undefined) assertEnum(params.layout, REFRAME_LAYOUTS, 'layout')
      if (params.layout === 'stacked') {
        // T-129: both boxes become `crop=` args, and both must be there.
        assertPlainObject(params.facecam, 'facecam')
        assertPlainObject(params.gameplay, 'gameplay')
        assertOptionalCropRect(params.facecam, 'facecam')
        assertOptionalCropRect(params.gameplay, 'gameplay')
      }
      assertPlainObject(params.clip, 'clip')
      assertClipRecipe(params.clip, 'clip')
      assert(typeof params.clip.name === 'string', 'clip.name must be a string')
      assertRange(params.targetWidth, 16, 16384, 'targetWidth')
      assertRange(params.targetHeight, 16, 16384, 'targetHeight')
      assertOptionalFlag(params.evenVolume, 'evenVolume')
      // Round 17 B1: accept a renderer-supplied jobId so the panel's Cancel
      // button has something to identify the in-flight job. Round 18: route
      // it through pickJobId like every sibling per-job endpoint, so this
      // handler gets the same charset/length gate.
      const jobId = pickJobId(params.jobId)
      const spec: ReframeJobSpec = {
        jobId,
        sourcePath: params.sourcePath,
        outDir: params.outDir,
        position: params.position,
        layout: params.layout,
        facecam: params.facecam,
        gameplay: params.gameplay,
        clip: { ...params.clip, textOverlays: params.clip.textOverlays ?? [] },
        watermark: pickWatermark(params.watermark),
        outputWidth: params.targetWidth,
        outputHeight: params.targetHeight,
        evenVolume: params.evenVolume
      }
      const result = await runReframe(
        spec,
        (progress) => e.sender.send('video:reframeProgress', progress),
        isCancelledId(jobId)
      )
      return { outputPath: result.outputPath }
    }
  )

  ipcMain.handle(
    'video:findHighlights',
    async (e, sourcePath: string) => {
      assertNonEmptyString(sourcePath, 'video:findHighlights sourcePath')
      // INIT-C (round 15)
      assertSafeAbsolutePath(sourcePath, 'video:findHighlights sourcePath')
      const jobId = `highlights-${Date.now()}`
      const candidates = await findHighlights(jobId, sourcePath, (p) =>
        e.sender.send('video:highlightProgress', p)
      )
      return candidates
    }
  )

  // Phase 4C: hook indicator. Fast single-pass ebur128 over first N seconds
  // of the clip range — UI calls this lazily on the selected clip.
  ipcMain.handle(
    'video:analyzeClipHook',
    async (
      _e,
      params: { sourcePath: string; startSec: number; durationSec?: number }
    ) => {
      assertPlainObject(params, 'video:analyzeClipHook params')
      assertNonEmptyString(params.sourcePath, 'sourcePath')
      // INIT-C (round 15)
      assertSafeAbsolutePath(params.sourcePath, 'sourcePath')
      assertFiniteNonNeg(params.startSec, 'startSec')
      const dur = params.durationSec ?? 3
      assertRange(dur, 0.5, 30, 'durationSec')
      return analyzeClipHook(params.sourcePath, params.startSec, dur)
    }
  )

  // Phase 4D: Clip Kit support — single-frame thumbnail extraction
  // and create-named-subfolder, both small fast ops.
  ipcMain.handle(
    'video:extractFrame',
    async (
      _e,
      params: {
        sourcePath: string
        timeSec: number
        outputPath: string
        batchId?: string
        cropRect?: CropRect | null
        width?: number
        height?: number
      }
    ) => {
      assertPlainObject(params, 'video:extractFrame params')
      assertNonEmptyString(params.sourcePath, 'sourcePath')
      assertFiniteNonNeg(params.timeSec, 'timeSec')
      assertNonEmptyString(params.outputPath, 'outputPath')
      // INIT-C (round 15)
      assertSafeAbsolutePath(params.sourcePath, 'sourcePath')
      assertSafeAbsolutePath(params.outputPath, 'outputPath')
      assertOptionalCropRect(params.cropRect, 'cropRect')
      if (params.width !== undefined || params.height !== undefined) {
        assertRange(params.width, 16, 16384, 'width')
        assertRange(params.height, 16, 16384, 'height')
      }
      const shape = { cropRect: params.cropRect, width: params.width, height: params.height }
      if (params.batchId === undefined) {
        return extractFrame(params.sourcePath, params.timeSec, params.outputPath, shape)
      }
      const batchId = pickJobId(params.batchId)
      if (cancelledIds.has(batchId)) throw new CancelledError()
      return extractFrame(
        params.sourcePath,
        params.timeSec,
        params.outputPath,
        shape,
        batchId,
        isCancelledId(batchId)
      )
    }
  )

  ipcMain.handle(
    'video:makeKitDir',
    async (_e, params: { parentDir: string; clipName: string }) => {
      assertPlainObject(params, 'video:makeKitDir params')
      assertNonEmptyString(params.parentDir, 'parentDir')
      assertNonEmptyString(params.clipName, 'clipName')
      // INIT-C (round 15)
      assertSafeAbsolutePath(params.parentDir, 'parentDir')
      return makeKitDir(params.parentDir, params.clipName)
    }
  )

  ipcMain.handle('video:listCustomPresets', () => listCustomPresets())
  ipcMain.handle(
    'video:saveCustomPreset',
    (_e, preset: Omit<CustomPreset, 'id'>) => {
      assertPlainObject(preset, 'preset')
      assertNonEmptyString(preset.name, 'preset.name')
      assertRange(preset.width, 16, 16384, 'preset.width')
      assertRange(preset.height, 16, 16384, 'preset.height')
      assertRange(preset.fps, 1, 240, 'preset.fps')
      // T-50: presets are export targets now, so a bitrate that ffmpeg
      // cannot parse must never reach disk — a saved preset promises it can
      // be used.
      assert(isValidBitrate(preset.videoBitrate), 'preset.videoBitrate malformed')
      assert(isValidBitrate(preset.audioBitrate), 'preset.audioBitrate malformed')
      return saveCustomPreset(preset)
    }
  )
  ipcMain.handle('video:deleteCustomPreset', (_e, id: string) => {
    assertNonEmptyString(id, 'preset id')
    return deleteCustomPreset(id)
  })

  ipcMain.handle(
    'video:concat',
    async (
      _e,
      params: {
        jobId?: string
        sourcePath: string
        outDir: string
        segments: CompileSegment[]
        watermark?: WatermarkSpec | null
        fadeMs: number
        width: number
        height: number
        evenVolume?: boolean
      }
    ) => {
      assertPlainObject(params, 'video:concat params')
      assertNonEmptyString(params.sourcePath, 'sourcePath')
      assertNonEmptyString(params.outDir, 'outDir')
      // INIT-C (round 15)
      assertSafeAbsolutePath(params.sourcePath, 'sourcePath')
      assertSafeAbsolutePath(params.outDir, 'outDir')
      assertArray(params.segments, 'segments', 500)
      assert(params.segments.length > 0, 'segments must not be empty')
      const segs = params.segments
      const segLen = segs.length
      for (let i = 0; i < segLen; i++) {
        const seg = segs[i]
        assertPlainObject(seg, `segments[${i}]`)
        // T-96 / T-120: the clip becomes `crop=`, `eq=`, `drawtext=` arguments.
        assertClipRecipe(seg, `segments[${i}]`)
      }
      assertFiniteNonNeg(params.fadeMs, 'fadeMs')
      assertRange(params.width, 16, 16384, 'width')
      assertRange(params.height, 16, 16384, 'height')
      assertOptionalFlag(params.evenVolume, 'evenVolume')
      // Round 17 B4: accept a renderer-supplied jobId so per-job cancel
      // from CompilationPanel can target this specific stitch.
      const jobId = pickJobId(params.jobId)
      return runConcat({
        jobId,
        sourcePath: params.sourcePath,
        outDir: params.outDir,
        segments: params.segments,
        watermark: pickWatermark(params.watermark),
        fadeMs: params.fadeMs,
        width: params.width,
        height: params.height,
        evenVolume: params.evenVolume
      }, isCancelledId(jobId))
    }
  )

  ipcMain.handle(
    'video:pipComposite',
    async (
      _e,
      params: {
        jobId?: string
        basePath: string
        overlayPath: string
        outDir: string
        overlayWidth: number
        position: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
        margin: number
      }
    ) => {
      assertPlainObject(params, 'video:pipComposite params')
      assertNonEmptyString(params.basePath, 'basePath')
      assertNonEmptyString(params.overlayPath, 'overlayPath')
      assertNonEmptyString(params.outDir, 'outDir')
      // INIT-C (round 15)
      assertSafeAbsolutePath(params.basePath, 'basePath')
      assertSafeAbsolutePath(params.overlayPath, 'overlayPath')
      assertSafeAbsolutePath(params.outDir, 'outDir')
      // Round 18: overlayWidth is PIXELS (the PIP panel sends 120-960 and
      // concat.ts scales the overlay to `${overlayWidth}:-1`). The prior
      // [0.05, 1] range — written as if this were a fraction — rejected
      // every real call, so PIP composite never produced output.
      assertRange(params.overlayWidth, 16, 3840, 'overlayWidth')
      assertEnum(params.position, PIP_POSITIONS, 'position')
      assertFiniteNonNeg(params.margin, 'margin')
      const base = path.parse(params.basePath).name
      const outputPath = path.join(params.outDir, `${base}_pip.mp4`)
      // Round 17 B5: PiP shares concat's activeJobs map, so a renderer-supplied
      // jobId lets cancelConcatJob target this pip job directly.
      const jobId = pickJobId(params.jobId)
      return runPipComposite(jobId, params.basePath, params.overlayPath, outputPath, {
        overlayWidth: params.overlayWidth,
        position: params.position,
        margin: params.margin
      }, isCancelledId(jobId))
    }
  )

  ipcMain.handle(
    'video:exportGif',
    async (
      _e,
      params: {
        jobId?: string
        sourcePath: string
        outDir: string
        clip: Clip
        watermark?: WatermarkSpec | null
        width: number
        fps: number
        speed: number
      }
    ) => {
      assertPlainObject(params, 'video:exportGif params')
      assertNonEmptyString(params.sourcePath, 'sourcePath')
      assertNonEmptyString(params.outDir, 'outDir')
      // INIT-C (round 15)
      assertSafeAbsolutePath(params.sourcePath, 'sourcePath')
      assertSafeAbsolutePath(params.outDir, 'outDir')
      // T-124: the clip becomes `crop=`, `eq=`, `drawtext=` arguments.
      assertPlainObject(params.clip, 'clip')
      assertClipRecipe(params.clip, 'clip')
      assertRange(params.width, 16, 4096, 'width')
      assertRange(params.fps, 1, 60, 'fps')
      assertRange(params.speed, 0.1, 10, 'speed')
      // Round 17 B2: per-job cancel from GifPanel needs a renderer-known id.
      const jobId = pickJobId(params.jobId)
      return runGifExport({
        jobId,
        sourcePath: params.sourcePath,
        outDir: params.outDir,
        clip: { ...params.clip, textOverlays: params.clip.textOverlays ?? [] },
        watermark: pickWatermark(params.watermark),
        width: params.width,
        fps: params.fps,
        speed: params.speed
      }, isCancelledId(jobId))
    }
  )

  // Round 17 B1/B2/B3/B4/B5: per-job cancel handlers. Each module already
  // tracks an activeJobs map (or a single slot for highlights). The panel-
  // level Cancel button calls the matching channel; the IPC promise rejects
  // when the ffmpeg child dies, and the panel's existing catch shows a toast.
  ipcMain.handle('video:cancelReframe', (_e, jobId: string) => {
    assertNonEmptyString(jobId, 'video:cancelReframe jobId')
    assert(SAFE_JOB_ID_RE.test(jobId), 'video:cancelReframe jobId malformed')
    cancelledIds.add(jobId)
    return cancelReframeJob(jobId)
  })
  ipcMain.handle('video:cancelGif', (_e, jobId: string) => {
    assertNonEmptyString(jobId, 'video:cancelGif jobId')
    assert(SAFE_JOB_ID_RE.test(jobId), 'video:cancelGif jobId malformed')
    cancelledIds.add(jobId)
    return cancelGifJob(jobId)
  })
  ipcMain.handle('video:cancelConcat', (_e, jobId: string) => {
    assertNonEmptyString(jobId, 'video:cancelConcat jobId')
    assert(SAFE_JOB_ID_RE.test(jobId), 'video:cancelConcat jobId malformed')
    cancelledIds.add(jobId)
    return cancelConcatJob(jobId)
  })
  // PiP shares concat's activeJobs map (M3 fix round 15).
  ipcMain.handle('video:cancelPip', (_e, jobId: string) => {
    assertNonEmptyString(jobId, 'video:cancelPip jobId')
    assert(SAFE_JOB_ID_RE.test(jobId), 'video:cancelPip jobId malformed')
    cancelledIds.add(jobId)
    return cancelConcatJob(jobId)
  })
  // Single-slot — no jobId required.
  ipcMain.handle('video:cancelHighlight', () => cancelActiveHighlightScan())
}
