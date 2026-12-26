import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, existsSync, writeFileSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'

// Round 17 phase-6: cover the recording cancel single-slot exported from
// ipc/recording.ts (round 15 M6).
//
// T-44 extends it to the branch the single slot exists FOR: what the save
// path does once the convert child has been killed. A deliberate discard and
// a crashed ffmpeg both arrive here as a rejected convert, and the two have
// to end differently — the discard reaps the half-written .mp4 at the user's
// chosen path and reports "nothing was saved" (null, which the renderer
// renders as the calm "Recording discarded."), while a real failure keeps its
// error text and travels up. Harness is recordingStream.test.ts's: mock the
// electron surface at import time, capture the handlers off the ipcMain.handle
// mock, and drive them directly.

let TMP = ''
const handlers = new Map<string, (...args: unknown[]) => unknown>()

const fakeWin = { webContents: { send: vi.fn() } }
let saveDialogResult: { canceled: boolean; filePath?: string } = { canceled: true }
// T-88: every options object the save dialog was opened with, so the title the
// user reads can be asserted without an OS dialog.
let saveDialogOptions: Array<{ title?: string; defaultPath?: string }> = []

/** T-130: the recordings folder setting, unset unless a test picks one. */
let outputDirSetting: string | undefined
vi.mock('../store', () => ({ getSetting: () => outputDirSetting }))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => {
      handlers.set(channel, fn)
    }
  },
  desktopCapturer: { getSources: vi.fn() },
  dialog: {
    showSaveDialog: async (_win: unknown, options: { title?: string; defaultPath?: string }) => {
      saveDialogOptions.push(options)
      return saveDialogResult
    }
  },
  BrowserWindow: {
    getFocusedWindow: () => fakeWin,
    getAllWindows: () => [fakeWin]
  },
  app: { getPath: () => TMP }
}))

// Only the ffmpeg child is faked. `cancelConverts`, `ConvertCancelledError`
// and `ConvertFailedError` stay REAL, so the `instanceof` discrimination
// under test is the shipped one rather than a test double's shape.
type ConvertOutcome = 'ok' | 'cancelled' | 'crash'
let convertOutcome: ConvertOutcome = 'ok'

type RemuxOutcome = 'ok' | 'crash'
let remuxOutcome: RemuxOutcome = 'ok'

vi.mock('../ffmpeg/remux', () => ({
  cancelRemuxes: () => false,
  remuxWebm: async (input: string, output: string): Promise<void> => {
    writeFileSync(output, remuxOutcome === 'ok' ? readFileSync(input) : 'partial')
    if (remuxOutcome === 'crash') throw new Error('remux exit 1: No space left on device')
  }
}))

vi.mock('../ffmpeg/convert', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../ffmpeg/convert')>()
  return {
    ...actual,
    convertToMp4: async (
      _owner: string,
      _input: string,
      mp4Path: string
    ): Promise<void> => {
      // Every branch writes SOMETHING first: real ffmpeg has already put
      // bytes at the user's chosen path by the time it is killed, and that
      // stranded file is the point of the test.
      writeFileSync(mp4Path, convertOutcome === 'ok' ? 'full-mp4-bytes' : 'partial')
      if (convertOutcome === 'cancelled') throw new actual.ConvertCancelledError()
      if (convertOutcome === 'crash') {
        // The real rejection shape, so the friendly copy under test is built
        // from the same fields ffmpeg's close handler fills in.
        throw new actual.ConvertFailedError(1, null, 'Invalid data found when processing input')
      }
    }
  }
})

const {
  abandonAllRecordingStreams,
  cancelRecordingConvert,
  hasLiveRecording,
  registerRecordingIpc,
  recordingSaveFailureMessage
} = await import('./recording')
const { ConvertFailedError } = await import('../ffmpeg/convert')
registerRecordingIpc()

function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  const handler = handlers.get(channel)
  if (!handler) throw new Error(`no handler registered for ${channel}`)
  return Promise.resolve(handler({}, ...args)) as Promise<T>
}

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

function tempPathFor(id: string): string {
  return path.join(TMP, 'recordings', `${id}.webm`)
}

/** Record a take and finalize it as MP4 into `outPath`. */
async function recordAndFinalize(
  outPath: string
): Promise<{ id: string; result: unknown; error: Error | null }> {
  const { id } = await invoke<{ id: string }>('recording:begin')
  await invoke('recording:appendChunk', id, bytes('webm chunk'))
  saveDialogResult = { canceled: false, filePath: outPath }
  try {
    const result = await invoke('recording:finalize', id, {
      filename: 'take.mp4',
      durationMs: 8000,
      convertToMp4: true,
      mode: 'saveAs'
    })
    return { id, result, error: null }
  } catch (err) {
    return { id, result: undefined, error: err as Error }
  }
}

// The crash branch logs ffmpeg's real message for the bug report that will
// need it; captured rather than printed so the suite output stays readable,
// and asserted below so "log it in main" is a covered promise and not a
// comment.
const mainLog = vi.spyOn(console, 'error').mockImplementation(() => {})

beforeEach(() => {
  TMP = mkdtempSync(path.join(tmpdir(), 'imagii-rec-cancel-'))
  convertOutcome = 'ok'
  remuxOutcome = 'ok'
  saveDialogResult = { canceled: true }
  saveDialogOptions = []
  fakeWin.webContents.send.mockClear()
  mainLog.mockClear()
})
afterEach(() => {
  abandonAllRecordingStreams()
  if (TMP) rmSync(TMP, { recursive: true, force: true })
})

describe('cancelRecordingConvert', () => {
  it('returns false when there is no in-flight conversion', () => {
    expect(cancelRecordingConvert()).toBe(false)
  })

  it('is idempotent', () => {
    expect(cancelRecordingConvert()).toBe(false)
    expect(cancelRecordingConvert()).toBe(false)
  })
})

describe('recording:finalize — a discard is not a crash (T-44)', () => {
  it('converts and returns the saved file when nothing interrupts it', async () => {
    const outPath = path.join(TMP, 'kept.mp4')
    convertOutcome = 'ok'
    const { id, result, error } = await recordAndFinalize(outPath)

    expect(error).toBeNull()
    expect(result).toMatchObject({ outputPath: outPath, format: 'mp4', durationMs: 8000 })
    expect(existsSync(outPath)).toBe(true)
    expect(readFileSync(outPath, 'utf8')).toBe('full-mp4-bytes')
    expect(existsSync(tempPathFor(id))).toBe(false)
  })

  it('a cancelled convert resolves as a discard and reaps the half-written mp4', async () => {
    const outPath = path.join(TMP, 'discarded.mp4')
    convertOutcome = 'cancelled'
    const { id, result, error } = await recordAndFinalize(outPath)

    // No rejection: the renderer's error toast is never reached, and the
    // null is the same "nothing was saved" answer the cancelled save dialog
    // gives — the one that already prints "Recording discarded."
    expect(error).toBeNull()
    expect(result).toBeNull()
    // The partial output ffmpeg left at the user's chosen path is GONE. It
    // was killed before the moov atom, so no player could ever open it.
    expect(existsSync(outPath)).toBe(false)
    // And the streaming temp file is reaped as always.
    expect(existsSync(tempPathFor(id))).toBe(false)
  })

  it('a genuine convert failure still rejects — and now reaps its partial output too (T-59)', async () => {
    const outPath = path.join(TMP, 'broken.mp4')
    convertOutcome = 'crash'
    const { id, result, error } = await recordAndFinalize(outPath)

    // The discrimination proof: same rejected convert, opposite outcome.
    expect(result).toBeUndefined()
    expect(error).toBeInstanceOf(Error)
    // T-108: a failed save is not a discard. The take is the only copy.
    expect(existsSync(tempPathFor(id))).toBe(true)

    // WAS PINNED, NOW FIXED (T-59). This assertion used to read
    // `toBe(true)`: a crashed convert stranded the half-written .mp4 at the
    // name the user picked in the save dialog. ffmpeg died before the moov
    // atom either way, so the crash left exactly the same unplayable file
    // the deliberate discard did — the only difference being that nobody
    // had written the ticket yet.
    expect(existsSync(outPath)).toBe(false)

    // And the failure crosses the IPC in the studio's own words. The old
    // message was ffmpeg's ("convert-to-mp4 exit 1: Invalid data found when
    // processing input"), which the renderer toasted verbatim behind
    // Electron's "Error invoking remote method 'recording:finalize'"
    // preamble — the T-30 disease.
    expect(error?.message).toContain("Couldn't save the recording (converting to MP4 failed")
    expect(error?.message).toContain('ffmpeg exit code 1')
    expect(error?.message).toContain(`The take is safe at ${tempPathFor(id)}`)
    expect(error?.message).not.toContain('convert-to-mp4 exit')
    expect(error?.message).not.toContain('Invalid data found when processing input')

    // The detail is not lost, it is filed: main logs what ffmpeg said so a
    // bug report has something to quote.
    expect(mainLog).toHaveBeenCalledTimes(1)
    const [prefix, logged] = mainLog.mock.calls[0] as [string, Error]
    expect(prefix).toContain('save failed')
    expect(logged.message).toContain('Invalid data found when processing input')
  })

  it('the crash message is discriminated from the discard: one fails, one does not', async () => {
    // Round-21 discrimination, run as one test so the two outcomes are read
    // side by side: the SAME rejected convert, told apart only by the
    // sentinel class, ends in a friendly error or in a calm null.
    convertOutcome = 'crash'
    const crashed = await recordAndFinalize(path.join(TMP, 'crash-side.mp4'))
    convertOutcome = 'cancelled'
    const discarded = await recordAndFinalize(path.join(TMP, 'discard-side.mp4'))

    expect(crashed.error?.message).toMatch(/^Couldn't save the recording/)
    expect(discarded.error).toBeNull()
    expect(discarded.result).toBeNull()
    // Neither outcome leaves a file behind at the user's chosen path.
    expect(existsSync(path.join(TMP, 'crash-side.mp4'))).toBe(false)
    expect(existsSync(path.join(TMP, 'discard-side.mp4'))).toBe(false)
  })

  it('a failed save can be retried, and the retry that works reaps the temp (T-108)', async () => {
    convertOutcome = 'crash'
    const outPath = path.join(TMP, 'retry.mp4')
    const first = await recordAndFinalize(outPath)
    expect(first.error).not.toBeNull()

    convertOutcome = 'ok'
    const result = await invoke('recording:finalize', first.id, {
      filename: 'take.mp4',
      convertToMp4: true,
      mode: 'saveAs'
    })
    expect(result).toMatchObject({ outputPath: outPath })
    expect(existsSync(tempPathFor(first.id))).toBe(false)
    expect(hasLiveRecording()).toBe(false)
  })

  it('cancelling the save dialog keeps the take for Save or Discard (T-108)', async () => {
    const { id } = await invoke<{ id: string }>('recording:begin')
    await invoke('recording:appendChunk', id, bytes('webm chunk'))
    saveDialogResult = { canceled: true }
    const result = await invoke('recording:finalize', id, {
      filename: 'take.mp4',
      convertToMp4: true,
      mode: 'saveAs'
    })
    expect(result).toEqual({ canceled: true })
    expect(existsSync(tempPathFor(id))).toBe(true)
    expect(hasLiveRecording()).toBe(true)

    // The explicit Discard is what removes it.
    expect(await invoke('recording:abandon', id)).toBe(true)
    expect(existsSync(tempPathFor(id))).toBe(false)
    expect(hasLiveRecording()).toBe(false)
  })

  it('a WebM save goes through the remux, and a failed remux keeps the take (T-108)', async () => {
    const { id } = await invoke<{ id: string }>('recording:begin')
    await invoke('recording:appendChunk', id, bytes('webm chunk'))
    const outPath = path.join(TMP, 'kept.webm')
    saveDialogResult = { canceled: false, filePath: outPath }
    remuxOutcome = 'crash'
    await expect(
      invoke('recording:finalize', id, { filename: 'take.webm', convertToMp4: false, mode: 'saveAs' })
    ).rejects.toThrow(/your disk is full\)\. The take is safe at /)
    expect(existsSync(outPath)).toBe(false)
    expect(existsSync(tempPathFor(id))).toBe(true)

    remuxOutcome = 'ok'
    await invoke('recording:finalize', id, { filename: 'take.webm', convertToMp4: false, mode: 'saveAs' })
    expect(readFileSync(outPath, 'utf8')).toBe('webm chunk')
    expect(existsSync(tempPathFor(id))).toBe(false)
  })

  it('refuses to save the take over its own kept copy', async () => {
    const { id } = await invoke<{ id: string }>('recording:begin')
    await invoke('recording:appendChunk', id, bytes('webm chunk'))
    saveDialogResult = { canceled: false, filePath: tempPathFor(id) }
    await expect(
      invoke('recording:finalize', id, { filename: 'take.webm', convertToMp4: false, mode: 'saveAs' })
    ).rejects.toThrow(/The take is safe at/)
    expect(readFileSync(tempPathFor(id), 'utf8')).toBe('webm chunk')
  })
})

describe('recordingSaveFailureMessage — what the user is told (T-59, T-108)', () => {
  const KEPT = '/data/recordings/abc.webm'

  it('names the exit code, where the take is, and the way out', () => {
    const msg = recordingSaveFailureMessage(
      new ConvertFailedError(1, null, "x264 [error]: baseline profile doesn't support 4:4:4"),
      KEPT
    )
    expect(msg).toContain('converting to MP4 failed, ffmpeg exit code 1')
    expect(msg).toContain(`The take is safe at ${KEPT}.`)
    expect(msg).toContain('Convert to MP4')
    expect(msg).not.toContain('x264')
  })

  it('names the signal when the child died without an exit code', () => {
    const msg = recordingSaveFailureMessage(new ConvertFailedError(null, 'SIGSEGV', 'boom'), KEPT)
    expect(msg).toContain('ffmpeg stopped on SIGSEGV')
    expect(msg).not.toContain('exit code')
  })

  it('says a full disk is a full disk, whichever step hit it', () => {
    for (const err of [
      new ConvertFailedError(1, null, 'out.mp4: No space left on device'),
      new Error('ENOSPC: no space left on device, write')
    ]) {
      expect(recordingSaveFailureMessage(err, KEPT)).toContain('(your disk is full)')
    }
  })

  it('a problem with the folder is named as one, with what to do about it', () => {
    const gone = recordingSaveFailureMessage(
      new ConvertFailedError(254, null, '/x/nope/a.mp4: No such file or directory'),
      KEPT
    )
    expect(gone).toContain("(that folder isn't there)")
    expect(gone).toContain('Retry, or use "Save as…" to pick another folder.')
    const locked = recordingSaveFailureMessage(
      new ConvertFailedError(243, null, '/x/a.mp4: Permission denied'),
      KEPT
    )
    expect(locked).toContain('(Windows blocked access to that folder)')
    expect(locked).not.toContain('exit code')
  })

  it('never leaks ffmpeg vocabulary into the sentence', () => {
    for (const err of [
      new ConvertFailedError(1, null, 'Invalid data found when processing input'),
      new ConvertFailedError(null, 'SIGKILL', 'frame= 120 fps= 30 q=28.0 size= 256kB'),
      new Error('convert-to-mp4 exit 69: /tmp/imagii-import/x.mp4: Permission denied'),
      new Error('spawn ENOENT')
    ]) {
      const msg = recordingSaveFailureMessage(err, KEPT)
      expect(msg).not.toMatch(/convert-to-mp4|frame=|Invalid data|libx264|imagii-import|ENOENT/)
      expect(msg).not.toMatch(/undefined|null/)
      expect(msg).toContain(KEPT)
    }
  })
})

describe('the save dialog no longer doubles as Discard (T-108)', () => {
  it('is titled "Save recording" for both formats', async () => {
    for (const convertToMp4 of [true, false]) {
      const { id } = await invoke<{ id: string }>('recording:begin')
      await invoke('recording:appendChunk', id, bytes('webm chunk'))
      await invoke('recording:finalize', id, { filename: 'take.mp4', convertToMp4, mode: 'saveAs' })
      await invoke('recording:abandon', id)
    }
    expect(saveDialogOptions.map((o) => o.title)).toEqual(['Save recording', 'Save recording'])
  })
})
