import { ipcMain, desktopCapturer, dialog, BrowserWindow, app, globalShortcut } from 'electron'
import { mkdir, stat, unlink } from 'node:fs/promises'
import { createWriteStream, unlinkSync, writeFileSync, type WriteStream } from 'node:fs'
import path from 'node:path'
import { nanoid } from 'nanoid'
import {
  convertToMp4,
  cancelConverts,
  ConvertCancelledError,
  ConvertFailedError
} from '../ffmpeg/convert'
import { remuxWebm, cancelRemuxes } from '../ffmpeg/remux'
import { uniqueOutputPath } from '../ffmpeg/paths'
import {
  isRecordingName,
  moveRecording,
  newestRecording,
  readMarkers,
  recordingFile,
  renameRecording,
  writeMarkers
} from '../recordings'
import { getSetting } from '../store'
import type { SettingsKey } from '../../shared/api'
import type {
  RecordingFile,
  RecordingFinalizeSpec,
  RecordingHotkey,
  RecordingHotkeys,
  RecordingResult,
  RecordingSaveCancelled,
  RecordingSource
} from '../../shared/workspace'
import {
  assertNonEmptyString,
  assertFiniteNonNeg,
  assertPlainObject
} from '../../shared/validators'
import { assertSafeAbsolutePath, isSafeAbsolutePath } from '../../shared/pathSafety'
import { assert } from '../../shared/assert'
import { DEFAULT_HOTKEYS, markersPath, serializeMarkers } from '../../shared/markers'

function recordingsDir(): string {
  return path.join(app.getPath('userData'), 'recordings')
}

/** T-130: where Stop saves to. Not the temp spool above. */
function outputDir(): string {
  const chosen = getSetting<string>('recordings.outputDir')
  return chosen && isSafeAbsolutePath(chosen)
    ? path.resolve(chosen)
    : path.join(app.getPath('videos'), 'imagii')
}

/** Recordings this run wrote or moved, wherever they are now. */
const writtenPaths = new Set<string>()

/** Rename and move take a path from the renderer: only a recording of ours. */
function assertOurRecording(p: unknown, channel: string): asserts p is string {
  assertSafeAbsolutePath(p, `${channel} path`)
  assert(
    isRecordingName(p) &&
      (writtenPaths.has(path.resolve(p)) || path.dirname(path.resolve(p)) === outputDir()),
    `${channel} path is not a recording`
  )
}

function mainWindow(): BrowserWindow {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  if (!win) throw new Error('no window to show the save dialog in')
  return win
}

// Round 18 H1: streaming save path. The renderer used to buffer every
// MediaRecorder chunk in memory, then ship ONE giant ArrayBuffer across
// `ipcRenderer.invoke` (structured clone = full copy) which main copied
// AGAIN into a Buffer before writing. A 45-minute stream recording is
// hundreds of MB to GBs — three simultaneous full copies risked OOM and a
// multi-second UI freeze. The streaming protocol appends each ~1 s chunk
// to a temp .webm as it arrives, so peak memory is one chunk, not the
// whole recording.
//
// Protocol: begin → { id } opens a write stream on a temp file under the
// same recordings dir the buffered path uses; appendChunk(id, bytes)
// appends in call order (the renderer serializes its sends, and a single
// WriteStream preserves write ordering anyway); finalize(id, spec) closes
// the stream then converts/remuxes into the recordings folder (T-130), or
// into the path from the save dialog ("Save as…").
//
// T-108: a session outlives its stream. The temp file is the only copy of the
// take, so it (and the session that names it) stays until a save succeeds or
// the user explicitly discards — a failed or cancelled save leaves finalize
// callable again, and abandon(id) is the Discard.
interface RecordingStreamSession {
  tempPath: string
  stream: WriteStream
  bytesWritten: number
  /** First async stream error, surfaced on the next append/finalize. */
  error: Error | null
  /** Set when finalize/abandon starts — later appends must reject. */
  closed: boolean
  /** The write stream has been flushed (or had already failed). */
  ended: boolean
  /** A save (dialog or ffmpeg) is running right now. */
  saving: boolean
  /** The new file an auto-save is writing, so a quit leaves no half of it. */
  writing?: string
  /** T-132: when the take began, and the marker times in seconds from it. */
  startedAt: number
  markers: number[]
}

const streamSessions = new Map<string, RecordingStreamSession>()

// Same alphabet gate as video.ts SAFE_JOB_ID_RE (round 17 B2): session ids
// are minted here with nanoid and echoed back by the renderer, so anything
// outside the nanoid alphabet is a forged/corrupt id.
const SAFE_SESSION_ID_RE = /^[A-Za-z0-9_-]+$/

// One live recording per window is the app's model; a small cap keeps a
// buggy/compromised renderer from opening unbounded write streams.
const MAX_STREAM_SESSIONS = 4

// Sanity ceiling per append. MediaRecorder timeslice chunks are a few MB
// at most; anything near this is a renderer bug, not a recording.
const MAX_CHUNK_BYTES = 64 * 1024 * 1024

function toBuffer(chunk: ArrayBuffer | ArrayBufferView): Buffer {
  return chunk instanceof ArrayBuffer
    ? Buffer.from(chunk)
    : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)
}

/** T-132: the global keys, held only while a recording runs. */
let armed: { id: string; keys: string[] } | null = null

/** A held key repeats; presses closer together than this are one marker. */
const MARKER_REPEAT_SEC = 1

/** Give the keys back to the rest of the computer. `id` limits it to one take. */
export function releaseRecordingHotkeys(id?: string): void {
  if (!armed || (id !== undefined && armed.id !== id)) return
  for (const key of armed.keys) globalShortcut.unregister(key)
  armed = null
}

function bindHotkeys(id: string, session: RecordingStreamSession): RecordingHotkeys {
  releaseRecordingHotkeys()
  const keys: string[] = []
  const bind = (setting: SettingsKey, fallback: string, action: () => void): RecordingHotkey => {
    const key = getSetting<string>(setting) || fallback
    let ok = false
    try {
      ok = globalShortcut.register(key, action)
    } catch (err) {
      console.warn(`[recording] hotkey ${key} not registered:`, err)
    }
    if (ok) keys.push(key)
    return { key, ok }
  }
  const hotkeys = {
    // The renderer owns the MediaRecorder, so it does the stopping.
    stop: bind('hotkeys.stopRecording', DEFAULT_HOTKEYS.stop, () => {
      mainWindow().webContents.send('recording:hotkeyStop')
    }),
    marker: bind('hotkeys.marker', DEFAULT_HOTKEYS.marker, () => {
      const at = Math.round((Date.now() - session.startedAt) / 100) / 10
      const last = session.markers[session.markers.length - 1]
      if (session.closed || (last !== undefined && at - last < MARKER_REPEAT_SEC)) return
      session.markers.push(at)
      mainWindow().webContents.send('recording:markerAdded', session.markers.length)
    })
  }
  armed = { id, keys }
  return hotkeys
}

/**
 * T-108: is there a take that quitting would destroy? A session exists from
 * begin until the take is saved or discarded, so this covers recording,
 * converting, the save dialog, and a take still waiting after any of those.
 */
export function hasLiveRecording(): boolean {
  return streamSessions.size > 0
}

/**
 * Throw every live take away: kill its ffmpeg child, destroy its write stream
 * and unlink its temp file. Only reached once the user has agreed to quit
 * (or there is nothing to reap).
 */
export function abandonAllRecordingStreams(): void {
  releaseRecordingHotkeys()
  cancelRecordingConvert()
  cancelRemuxes()
  for (const [, session] of streamSessions) {
    try {
      session.closed = true
      session.stream.destroy()
    } catch {
      /* ignore */
    }
    try {
      unlinkSync(session.tempPath)
    } catch {
      /* ignore */
    }
    try {
      if (session.writing) unlinkSync(session.writing)
    } catch {
      /* not created yet */
    }
  }
  streamSessions.clear()
}

/**
 * T-109: the renderer that owned these takes has crashed. The reloaded one does
 * not know their ids, so let go of them without deleting: each file is flushed
 * and stays on disk, and quitting no longer offers to discard it. A save already
 * running is left to finish. Returns the paths that hold footage.
 */
export function releaseRecordingStreams(): string[] {
  releaseRecordingHotkeys()
  const kept: string[] = []
  for (const [id, session] of streamSessions) {
    if (session.saving) continue
    session.closed = true
    streamSessions.delete(id)
    if (session.bytesWritten > 0) {
      kept.push(session.tempPath)
      if (session.markers.length) {
        try {
          writeFileSync(markersPath(session.tempPath), serializeMarkers(session.markers))
        } catch (err) {
          console.warn('[recording] could not keep the markers:', err)
        }
      }
      if (!session.ended) session.stream.end()
      continue
    }
    const drop = (): void => void unlink(session.tempPath).catch(() => undefined)
    if (session.ended) drop()
    else session.stream.end(drop)
  }
  return kept
}

/**
 * T-108: the native confirm in front of the window's X and app quit. True
 * means go ahead (nothing to lose, or the user chose Quit, in which case the
 * take is discarded here so no later hook asks again). "Keep recording" is
 * the default and what Esc picks.
 */
export function confirmDiscardForQuit(win: BrowserWindow | null): boolean {
  if (!hasLiveRecording()) return true
  const options = {
    type: 'warning' as const,
    title: 'imagii',
    message: 'A recording is in progress. Quit and discard it?',
    buttons: ['Quit', 'Keep recording'],
    defaultId: 1,
    cancelId: 1
  }
  const choice =
    win && !win.isDestroyed()
      ? dialog.showMessageBoxSync(win, options)
      : dialog.showMessageBoxSync(options)
  if (choice !== 0) return false
  abandonAllRecordingStreams()
  return true
}

/**
 * T-59/T-108: what the user is told when a save fails. ffmpeg's argv and
 * stderr stay in the main-process log; what crosses the IPC is what happened,
 * where the take is, and what to do next. The exit code rides along because
 * it is the one piece of ffmpeg vocabulary worth a bug report.
 */
export function recordingSaveFailureMessage(err: unknown, keptPath: string): string {
  const raw = err instanceof ConvertFailedError ? err.stderrTail : String(err)
  let reason = 'the file could not be written'
  let next = ' Retry, or use "Save as…" to pick another folder.'
  if (/ENOSPC|no space left on device/i.test(raw)) {
    reason = 'your disk is full'
    next = ' Free up some space, then Retry, or use "Save as…" to pick another drive.'
  } else if (/no such file or directory|ENOTDIR|not a directory/i.test(raw)) {
    reason = "that folder isn't there"
  } else if (/EACCES|EPERM|EBUSY|permission denied/i.test(raw)) {
    reason = 'Windows blocked access to that folder'
  } else if (err instanceof ConvertFailedError) {
    reason =
      'converting to MP4 failed' +
      (err.code !== null
        ? `, ffmpeg exit code ${err.code}`
        : err.signal !== null
          ? `, ffmpeg stopped on ${err.signal}`
          : '')
    next = ' Retry, or untick "Convert to MP4" to keep it as WebM.'
  }
  return `Couldn't save the recording (${reason}). The take is safe at ${keptPath}.${next}`
}

/**
 * The save itself: pick the path (the recordings folder, or the dialog for
 * "Save as…"), then convert or remux into it. Never
 * touches the temp file — the caller reaps it only on a result (saved) or a
 * null (the user discarded mid-convert). `{ canceled: true }` is a closed
 * dialog: nothing saved, nothing thrown away.
 */
async function promoteTempWebm(
  win: BrowserWindow,
  session: RecordingStreamSession,
  spec: RecordingFinalizeSpec
): Promise<RecordingResult | RecordingSaveCancelled | null> {
  const { tempPath } = session
  const baseName = spec.filename.replace(/\.(webm|mp4)$/i, '')
  const targetExt = spec.convertToMp4 ? 'mp4' : 'webm'

  let outputPath: string
  if (spec.mode === 'auto') {
    const dir = outputDir()
    await mkdir(dir, { recursive: true })
    outputPath = await uniqueOutputPath(dir, `${baseName}.${targetExt}`)
    // Only ever a name that was free: never a file the user already had.
    session.writing = outputPath
  } else {
    const result = await dialog.showSaveDialog(win, {
      title: 'Save recording',
      defaultPath: path.join(outputDir(), `${baseName}.${targetExt}`),
      filters: [
        spec.convertToMp4
          ? { name: 'MP4 video', extensions: ['mp4'] }
          : { name: 'WebM video', extensions: ['webm'] }
      ]
    })
    if (result.canceled || !result.filePath) return { canceled: true }
    outputPath = result.filePath
  }
  // ffmpeg cannot read and write one file, and the cleanup below would then
  // delete the take.
  if (path.resolve(outputPath) === path.resolve(tempPath)) {
    throw new Error('recording output path is the kept temp file')
  }
  try {
    if (spec.convertToMp4) {
      await convertToMp4('recording', tempPath, outputPath, (info) => {
        win.webContents.send('recording:progress', info)
      })
    } else {
      await remuxWebm(tempPath, outputPath)
    }
  } catch (err) {
    // T-44/T-59: a killed or crashed ffmpeg leaves an unplayable file at the
    // name the user picked. Reap it either way; only a real failure throws.
    try {
      await unlink(outputPath)
    } catch {
      /* never created, or already gone */
    }
    if (err instanceof ConvertCancelledError) return null
    throw err
  } finally {
    session.writing = undefined
  }

  writtenPaths.add(path.resolve(outputPath))
  return {
    outputPath,
    sizeBytes: (await stat(outputPath)).size,
    format: targetExt,
    durationMs: spec.durationMs ?? 0
  }
}

// M6 fix (round 15) / round 20: the conversion child lives in
// ffmpeg/convert.ts now (generalized so imported flv/ts/wmv containers
// use the same transcode). T-60: cancellation is keyed on the owner that
// started the convert, so "Discard recording" reaches the recording's own
// child and never an import transcode. before-quit still takes them all
// (cancelAllConverts, wired in main/index.ts).

export type RecordingProgressListener = (info: {
  percent: number
  message?: string
}) => void

/**
 * Abort the recording's in-flight conversion child if any. Returns true
 * when there was something to cancel. Scoped to the recording (T-60): an
 * import transcode running at the same time is not this button's business.
 */
export function cancelRecordingConvert(): boolean {
  return cancelConverts('recording')
}

/** Forget a session and remove its temp file: saved, or thrown away. */
async function discardSession(id: string, session: RecordingStreamSession): Promise<void> {
  releaseRecordingHotkeys(id)
  session.closed = true
  streamSessions.delete(id)
  // destroy() discards buffered writes, and the file must be closed before
  // unlink can succeed on Windows.
  if (!session.stream.closed) {
    await new Promise<void>((resolve) => {
      session.stream.once('close', () => resolve())
      session.stream.destroy()
    })
  }
  try {
    await unlink(session.tempPath)
  } catch {
    /* already gone */
  }
}

export function registerRecordingIpc(): void {
  ipcMain.handle('recording:listSources', async (): Promise<RecordingSource[]> => {
    const sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: 320, height: 180 },
      fetchWindowIcons: false
    })
    return sources.map((s) => ({
      id: s.id,
      name: s.name,
      thumbnailDataUrl: s.thumbnail.toDataURL(),
      type: s.id.startsWith('screen') ? 'screen' : 'window'
    }))
  })

  // -------------------------------------------------------------------
  // Round 18 H1: streaming save protocol — see the comment block above
  // RecordingStreamSession for the why.
  // -------------------------------------------------------------------
  ipcMain.handle('recording:begin', async () => {
    assert(
      streamSessions.size < MAX_STREAM_SESSIONS,
      'recording:begin too many open sessions'
    )
    await mkdir(recordingsDir(), { recursive: true })
    const id = nanoid(10)
    const tempPath = path.join(recordingsDir(), `${id}.webm`)
    const stream = createWriteStream(tempPath, { flags: 'w' })
    // Resolve only once the fd is actually open: begin succeeding means
    // the temp file exists and is writable, so open-time errors (EACCES,
    // full disk) surface here instead of at the first append.
    await new Promise<void>((resolve, reject) => {
      stream.once('open', () => resolve())
      stream.once('error', (err) => {
        stream.destroy()
        reject(err)
      })
    })
    const session: RecordingStreamSession = {
      tempPath,
      stream,
      bytesWritten: 0,
      error: null,
      closed: false,
      ended: false,
      saving: false,
      startedAt: Date.now(),
      markers: []
    }
    // Without a listener, an async fs error ('error' event) would crash
    // the main process. Park it; the next append/finalize surfaces it.
    stream.on('error', (err) => {
      if (!session.error) session.error = err
    })
    streamSessions.set(id, session)
    // The path is what the post-Stop card offers "Show in folder" on.
    return { id, path: tempPath, hotkeys: bindHotkeys(id, session) }
  })

  ipcMain.handle(
    'recording:appendChunk',
    async (_e, id: string, chunk: ArrayBuffer): Promise<void> => {
      assertNonEmptyString(id, 'recording:appendChunk id')
      assert(SAFE_SESSION_ID_RE.test(id), 'recording:appendChunk id malformed')
      assert(
        chunk instanceof ArrayBuffer || ArrayBuffer.isView(chunk),
        'recording:appendChunk chunk must be an ArrayBuffer or typed array'
      )
      const session = streamSessions.get(id)
      if (!session) {
        throw new Error(
          'recording:appendChunk unknown session (already finalized or abandoned?)'
        )
      }
      if (session.closed) {
        throw new Error('recording:appendChunk after finalize/abandon')
      }
      if (session.error) throw session.error
      const buf = toBuffer(chunk)
      assert(buf.byteLength > 0, 'recording:appendChunk chunk must not be empty')
      assert(buf.byteLength <= MAX_CHUNK_BYTES, 'recording:appendChunk chunk too large')
      await new Promise<void>((resolve, reject) => {
        session.stream.write(buf, (err) => (err ? reject(err) : resolve()))
      })
      session.bytesWritten += buf.byteLength
    }
  )

  ipcMain.handle(
    'recording:finalize',
    async (
      _e,
      id: string,
      spec: RecordingFinalizeSpec
    ): Promise<RecordingResult | RecordingSaveCancelled | null> => {
      assertNonEmptyString(id, 'recording:finalize id')
      assert(SAFE_SESSION_ID_RE.test(id), 'recording:finalize id malformed')
      assertPlainObject(spec, 'recording:finalize spec')
      assertNonEmptyString(spec.filename, 'spec.filename')
      assert(path.basename(spec.filename) === spec.filename, 'spec.filename must be a bare name')
      assert(spec.mode === 'auto' || spec.mode === 'saveAs', 'spec.mode must be auto or saveAs')
      assert(typeof spec.convertToMp4 === 'boolean', 'spec.convertToMp4 must be a boolean')
      if (spec.durationMs !== undefined) {
        assertFiniteNonNeg(spec.durationMs, 'spec.durationMs')
      }
      const session = streamSessions.get(id)
      if (!session) {
        throw new Error('recording:finalize unknown session')
      }
      if (session.saving) {
        throw new Error('recording:finalize already saving')
      }
      releaseRecordingHotkeys(id)
      // Gate further appends immediately — a straggler arriving while the
      // save dialog is up must reject, not corrupt the file.
      session.closed = true
      session.saving = true
      try {
        // A stream that already failed (disk full mid-take) still holds
        // everything written before it did; save that.
        if (!session.ended && !session.error) {
          await new Promise<void>((resolve, reject) => {
            session.stream.end((err?: Error | null) => (err ? reject(err) : resolve()))
          })
        }
        session.ended = true
        if (session.bytesWritten === 0) {
          await discardSession(id, session)
          throw new Error('recording:finalize recording is empty')
        }
        const result = await promoteTempWebm(mainWindow(), session, spec)
        if (result && !('canceled' in result)) {
          // The take is saved either way; say so if the markers were not.
          await writeMarkers(result.outputPath, session.markers).catch((err) => {
            console.warn('[recording] could not save the markers:', err)
            if (session.markers.length) result.lostMarkers = session.markers
          })
        }
        if (result === null || !('canceled' in result)) await discardSession(id, session)
        return result
      } catch (err) {
        if (!streamSessions.has(id)) throw err
        console.error('[recording] save failed:', err)
        throw new Error(recordingSaveFailureMessage(err, session.tempPath))
      } finally {
        session.saving = false
      }
    }
  )

  // T-132: the recorder has stopped, however it was stopped.
  ipcMain.handle('recording:ended', (_e, id: string): void => {
    assertNonEmptyString(id, 'recording:ended id')
    releaseRecordingHotkeys(id)
  })

  ipcMain.handle('recording:markers', async (_e, filePath: string): Promise<number[]> => {
    assertSafeAbsolutePath(filePath, 'recording:markers path')
    return isRecordingName(filePath) ? readMarkers(filePath) : []
  })

  ipcMain.handle('recording:abandon', async (_e, id: string): Promise<boolean> => {
    assertNonEmptyString(id, 'recording:abandon id')
    assert(SAFE_SESSION_ID_RE.test(id), 'recording:abandon id malformed')
    const session = streamSessions.get(id)
    // Idempotent. A running save is stopped with cancelSave, not pulled out
    // from under ffmpeg.
    if (!session || session.saving) return false
    await discardSession(id, session)
    return true
  })

  // -------------------------------------------------------------------
  // T-130: the recordings folder and the files in it.
  // -------------------------------------------------------------------
  ipcMain.handle('recording:outputDir', (): string => outputDir())

  // `preferred` is the file just saved or moved; otherwise the folder's newest.
  ipcMain.handle(
    'recording:latest',
    async (_e, preferred?: string): Promise<RecordingFile | null> => {
      if (preferred !== undefined) {
        assertSafeAbsolutePath(preferred, 'recording:latest preferred')
        const file = await recordingFile(preferred)
        if (file) return file
      }
      return newestRecording(outputDir())
    }
  )

  ipcMain.handle('recording:rename', async (_e, filePath: string, name: string) => {
    assertOurRecording(filePath, 'recording:rename')
    assertNonEmptyString(name, 'recording:rename name')
    const renamed = await renameRecording(path.resolve(filePath), name)
    writtenPaths.add(renamed)
    return renamed
  })

  /** "Save as…" on a saved file. Null when the dialog was closed. */
  ipcMain.handle('recording:saveAs', async (_e, filePath: string): Promise<string | null> => {
    assertOurRecording(filePath, 'recording:saveAs')
    const ext = path.extname(filePath).slice(1).toLowerCase()
    const result = await dialog.showSaveDialog(mainWindow(), {
      title: 'Save recording as',
      defaultPath: filePath,
      filters: [{ name: ext === 'mp4' ? 'MP4 video' : 'WebM video', extensions: [ext] }]
    })
    if (result.canceled || !result.filePath) return null
    const moved = await moveRecording(path.resolve(filePath), result.filePath)
    writtenPaths.add(path.resolve(moved))
    return moved
  })

  // M6 fix (round 15): renderer-callable cancel for the save phase.
  ipcMain.handle('recording:cancelSave', async (): Promise<boolean> => {
    return cancelRecordingConvert()
  })
}
