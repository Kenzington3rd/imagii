import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'

// Round 18 H1 — streaming save protocol coverage:
//   recording:begin / appendChunk / finalize / abandon.
// Follows the recordingCancel.test.ts pattern: mock the electron surface the
// module touches at import time, capture the registered handlers from the
// ipcMain.handle mock, and drive them directly. The convertToMp4:false path
// is used throughout so no ffmpeg child is ever spawned.

let TMP = ''
const handlers = new Map<string, (...args: unknown[]) => unknown>()

// Mutable dialog/window state so each test controls the finalize branch.
const fakeWin = { webContents: { send: vi.fn() } }
let saveDialogResult: { canceled: boolean; filePath?: string } = { canceled: true }
/** T-108: which button the quit confirm "clicks" (0 Quit, 1 Keep recording). */
let messageBoxChoice = 1
const messageBox = vi.fn((..._args: unknown[]) => messageBoxChoice)

let remuxHold = false
vi.mock('../ffmpeg/remux', async () => {
  const fs = await import('node:fs/promises')
  return {
    cancelRemuxes: () => false,
    remuxWebm: async (input: string, output: string) => {
      await fs.copyFile(input, output)
      // Stands in for a copy still running.
      if (remuxHold) await new Promise(() => undefined)
    }
  }
})

/** T-130: the recordings folder setting, unset unless a test picks one. */
let outputDirSetting: string | undefined
vi.mock('../store', () => ({ getSetting: () => outputDirSetting }))

/** T-132: the global shortcuts this process holds. */
const shortcuts = new Map<string, () => void>()
let takenKey: string | null = null

vi.mock('electron', () => ({
  globalShortcut: {
    register: (key: string, action: () => void) => {
      if (key === takenKey) return false
      shortcuts.set(key, action)
      return true
    },
    unregister: (key: string) => void shortcuts.delete(key)
  },
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => {
      handlers.set(channel, fn)
    }
  },
  desktopCapturer: { getSources: vi.fn() },
  dialog: {
    showSaveDialog: async () => saveDialogResult,
    showMessageBoxSync: (...args: unknown[]) => messageBox(...args)
  },
  BrowserWindow: {
    getFocusedWindow: () => fakeWin,
    getAllWindows: () => [fakeWin]
  },
  app: { getPath: () => TMP }
}))

const {
  abandonAllRecordingStreams,
  confirmDiscardForQuit,
  hasLiveRecording,
  releaseRecordingStreams,
  registerRecordingIpc
} = await import('./recording')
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

beforeEach(() => {
  TMP = mkdtempSync(path.join(tmpdir(), 'imagii-rec-stream-'))
  saveDialogResult = { canceled: true }
  messageBoxChoice = 1
  messageBox.mockClear()
  outputDirSetting = undefined
  fakeWin.webContents.send.mockClear()
  takenKey = null
})
afterEach(async () => {
  abandonAllRecordingStreams()
  // Async with retries: a released take closes on a later tick, and Windows
  // will not remove a folder while a file in it is still open.
  if (TMP) await rm(TMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

describe('recording streaming protocol', () => {
  it('begin returns a nanoid-alphabet session id and creates the temp file', async () => {
    const { id } = await invoke<{ id: string }>('recording:begin')
    expect(id).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(existsSync(tempPathFor(id))).toBe(true)
    await invoke('recording:abandon', id)
  })

  it('begin/append/finalize happy path writes the chunks in append order', async () => {
    const { id } = await invoke<{ id: string }>('recording:begin')
    await invoke('recording:appendChunk', id, bytes('hello '))
    await invoke('recording:appendChunk', id, bytes('world'))

    const outPath = path.join(TMP, 'saved-take.webm')
    saveDialogResult = { canceled: false, filePath: outPath }
    const result = await invoke<{
      outputPath: string
      sizeBytes: number
      format: string
      durationMs: number
    } | null>('recording:finalize', id, {
      filename: 'take.webm',
      durationMs: 1234,
      convertToMp4: false,
      mode: 'saveAs'
    })

    expect(result).not.toBeNull()
    expect(result?.outputPath).toBe(outPath)
    expect(result?.sizeBytes).toBe('hello world'.length)
    expect(result?.format).toBe('webm')
    expect(result?.durationMs).toBe(1234)
    expect(readFileSync(outPath, 'utf8')).toBe('hello world')
    // Temp file is reaped after promotion.
    expect(existsSync(tempPathFor(id))).toBe(false)
  })

  it('preserves byte order across many sequential appends', async () => {
    const { id } = await invoke<{ id: string }>('recording:begin')
    let expected = ''
    for (let i = 0; i < 25; i++) {
      const piece = `chunk-${i};`
      expected += piece
      await invoke('recording:appendChunk', id, bytes(piece))
    }
    const outPath = path.join(TMP, 'ordered.webm')
    saveDialogResult = { canceled: false, filePath: outPath }
    await invoke('recording:finalize', id, { filename: 'x.webm', convertToMp4: false, mode: 'saveAs' })
    expect(readFileSync(outPath, 'utf8')).toBe(expected)
  })

  it('append with a malformed id rejects', async () => {
    await expect(
      invoke('recording:appendChunk', '../escape', bytes('x'))
    ).rejects.toThrow(/malformed/)
  })

  it('append with an unknown (well-formed) id rejects', async () => {
    await expect(
      invoke('recording:appendChunk', 'zzzzzzzzzz', bytes('x'))
    ).rejects.toThrow(/unknown session/)
  })

  it('append with an empty chunk rejects', async () => {
    const { id } = await invoke<{ id: string }>('recording:begin')
    await expect(
      invoke('recording:appendChunk', id, new ArrayBuffer(0))
    ).rejects.toThrow(/must not be empty/)
    await invoke('recording:abandon', id)
  })

  it('append with a non-buffer chunk rejects', async () => {
    const { id } = await invoke<{ id: string }>('recording:begin')
    await expect(
      invoke('recording:appendChunk', id, 'not bytes')
    ).rejects.toThrow(/ArrayBuffer/)
    await invoke('recording:abandon', id)
  })

  it('append after finalize rejects, and a cancelled dialog keeps the take (T-108)', async () => {
    const { id } = await invoke<{ id: string }>('recording:begin')
    await invoke('recording:appendChunk', id, bytes('data'))
    // Canceled dialog: finalize resolves null but the session is closed.
    saveDialogResult = { canceled: true }
    const result = await invoke('recording:finalize', id, {
      filename: 'take.webm',
      convertToMp4: false,
      mode: 'saveAs'
    })
    expect(result).toEqual({ canceled: true })
    expect(existsSync(tempPathFor(id))).toBe(true)
    await expect(
      invoke('recording:appendChunk', id, bytes('straggler'))
    ).rejects.toThrow(/after finalize/)
  })

  it('finalize after a successful save rejects: the session is gone', async () => {
    const { id } = await invoke<{ id: string }>('recording:begin')
    await invoke('recording:appendChunk', id, bytes('data'))
    saveDialogResult = { canceled: false, filePath: path.join(TMP, 'once.webm') }
    await invoke('recording:finalize', id, { filename: 'a.webm', convertToMp4: false, mode: 'saveAs' })
    await expect(
      invoke('recording:finalize', id, { filename: 'a.webm', convertToMp4: false, mode: 'saveAs' })
    ).rejects.toThrow(/unknown session/)
  })

  it('finalize with zero appended bytes rejects and reaps the temp file', async () => {
    const { id } = await invoke<{ id: string }>('recording:begin')
    await expect(
      invoke('recording:finalize', id, { filename: 'a.webm', convertToMp4: false, mode: 'saveAs' })
    ).rejects.toThrow(/empty/)
    expect(existsSync(tempPathFor(id))).toBe(false)
  })

  it('finalize validates its spec', async () => {
    const { id } = await invoke<{ id: string }>('recording:begin')
    await expect(
      invoke('recording:finalize', id, { filename: '', convertToMp4: false, mode: 'saveAs' })
    ).rejects.toThrow(/filename/)
    await expect(
      invoke('recording:finalize', id, { filename: 'a.webm', convertToMp4: 'yes', mode: 'saveAs' })
    ).rejects.toThrow(/convertToMp4/)
    await expect(
      invoke('recording:finalize', '../nope', { filename: 'a.webm', convertToMp4: false, mode: 'saveAs' })
    ).rejects.toThrow(/malformed/)
    await invoke('recording:abandon', id)
  })

  it('abandon removes the partial temp file and returns true, then false', async () => {
    const { id } = await invoke<{ id: string }>('recording:begin')
    await invoke('recording:appendChunk', id, bytes('partial data'))
    expect(existsSync(tempPathFor(id))).toBe(true)
    expect(await invoke('recording:abandon', id)).toBe(true)
    expect(existsSync(tempPathFor(id))).toBe(false)
    // Idempotent: the renderer calls abandon on already-reaped sessions.
    expect(await invoke('recording:abandon', id)).toBe(false)
  })

  it('append after abandon rejects', async () => {
    const { id } = await invoke<{ id: string }>('recording:begin')
    await invoke('recording:appendChunk', id, bytes('partial'))
    await invoke('recording:abandon', id)
    await expect(
      invoke('recording:appendChunk', id, bytes('more'))
    ).rejects.toThrow(/unknown session/)
  })

  it('abandon with a malformed id rejects', async () => {
    await expect(invoke('recording:abandon', '../etc/passwd')).rejects.toThrow(
      /malformed/
    )
  })
})

describe('hasLiveRecording and the quit confirm (T-108)', () => {
  it('is true from begin until the take is saved or discarded', async () => {
    expect(hasLiveRecording()).toBe(false)
    const { id } = await invoke<{ id: string }>('recording:begin')
    expect(hasLiveRecording()).toBe(true)
    await invoke('recording:appendChunk', id, bytes('data'))
    await invoke('recording:finalize', id, { filename: 'a.webm', convertToMp4: false, mode: 'saveAs' })
    // Dialog cancelled: recorded, not saved. Still at risk.
    expect(hasLiveRecording()).toBe(true)
    saveDialogResult = { canceled: false, filePath: path.join(TMP, 'out.webm') }
    await invoke('recording:finalize', id, { filename: 'a.webm', convertToMp4: false, mode: 'saveAs' })
    expect(hasLiveRecording()).toBe(false)
  })

  it('quits without asking when there is nothing to lose', () => {
    expect(confirmDiscardForQuit(null)).toBe(true)
    expect(messageBox).not.toHaveBeenCalled()
  })

  it('Keep recording (the default) refuses the quit and keeps the file', async () => {
    const { id } = await invoke<{ id: string }>('recording:begin')
    expect(confirmDiscardForQuit(null)).toBe(false)
    expect(messageBox).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'A recording is in progress. Quit and discard it?',
        buttons: ['Quit', 'Keep recording'],
        defaultId: 1,
        cancelId: 1
      })
    )
    expect(hasLiveRecording()).toBe(true)
    expect(existsSync(tempPathFor(id))).toBe(true)
  })

  it('Quit discards the take and does not ask a second time', async () => {
    await invoke<{ id: string }>('recording:begin')
    messageBoxChoice = 0
    expect(confirmDiscardForQuit(null)).toBe(true)
    expect(hasLiveRecording()).toBe(false)
    expect(confirmDiscardForQuit(null)).toBe(true)
    expect(messageBox).toHaveBeenCalledTimes(1)
  })

  // T-109: a crashed renderer forgets its session id. The take must neither be
  // deleted by the reaper nor be offered for "discard" at quit.
  it('a renderer crash releases the take and keeps it on disk', async () => {
    const { id } = await invoke<{ id: string }>('recording:begin')
    await invoke('recording:appendChunk', id, bytes('data'))
    const empty = await invoke<{ id: string }>('recording:begin')
    expect(releaseRecordingStreams()).toEqual([tempPathFor(id)])
    expect(hasLiveRecording()).toBe(false)
    abandonAllRecordingStreams()
    await vi.waitFor(() => expect(readFileSync(tempPathFor(id), 'utf8')).toBe('data'))
    await vi.waitFor(() => expect(existsSync(tempPathFor(empty.id))).toBe(false))
  })
})

describe('saving into the recordings folder (T-130)', () => {
  const auto = { filename: 'take.webm', convertToMp4: false, mode: 'auto' }

  async function take(text = 'footage'): Promise<string> {
    const { id } = await invoke<{ id: string }>('recording:begin')
    await invoke('recording:appendChunk', id, bytes(text))
    return id
  }

  it('Stop writes there without a dialog, creating Videos/imagii on first use', async () => {
    // The dialog answers "canceled": a save that asked would write nothing.
    const result = await invoke<{ outputPath: string }>('recording:finalize', await take(), auto)
    expect(result.outputPath).toBe(path.join(TMP, 'imagii', 'take.webm'))
    expect(readFileSync(result.outputPath, 'utf8')).toBe('footage')
    await expect(invoke('recording:outputDir')).resolves.toBe(path.join(TMP, 'imagii'))
  })

  it('uses the chosen folder and never writes over a file already in it', async () => {
    outputDirSetting = path.join(TMP, 'clips')
    const first = await invoke<{ outputPath: string }>('recording:finalize', await take('one'), auto)
    const second = await invoke<{ outputPath: string }>('recording:finalize', await take('two'), auto)
    expect(second.outputPath).toBe(path.join(TMP, 'clips', 'take (2).webm'))
    expect(readFileSync(first.outputPath, 'utf8')).toBe('one')
  })

  it('a folder that cannot be written keeps the take, with both ways out', async () => {
    writeFileSync(path.join(TMP, 'blocked'), 'a file, not a folder')
    outputDirSetting = path.join(TMP, 'blocked', 'clips')
    const id = await take()
    await expect(invoke('recording:finalize', id, auto)).rejects.toThrow(/The take is safe at/)
    expect(existsSync(tempPathFor(id))).toBe(true)
    outputDirSetting = undefined
    await invoke('recording:finalize', id, auto)
    expect(existsSync(tempPathFor(id))).toBe(false)
  })

  it('refuses a filename that carries a folder', async () => {
    await expect(
      invoke('recording:finalize', await take(), { ...auto, filename: '../take.webm' })
    ).rejects.toThrow(/bare name/)
  })

  it('rename and "Save as…" only touch recordings', async () => {
    const stray = path.join(TMP, 'holiday.mp4')
    writeFileSync(stray, 'x')
    await expect(invoke('recording:rename', stray, 'y')).rejects.toThrow(/not a recording/)
    await expect(invoke('recording:saveAs', stray)).rejects.toThrow(/not a recording/)
    const saved = await invoke<{ outputPath: string }>('recording:finalize', await take(), auto)
    const renamed = await invoke<string>('recording:rename', saved.outputPath, 'ace')
    saveDialogResult = { canceled: true }
    await expect(invoke('recording:saveAs', renamed)).resolves.toBeNull()
    saveDialogResult = { canceled: false, filePath: path.join(TMP, 'away.webm') }
    await expect(invoke('recording:saveAs', renamed)).resolves.toBe(path.join(TMP, 'away.webm'))
    // Moved out of the folder, it is still ours to rename.
    await expect(invoke('recording:rename', path.join(TMP, 'away.webm'), 'back')).resolves.toBe(
      path.join(TMP, 'back.webm')
    )
  })

  it('quitting mid-save leaves no half file in the recordings folder', async () => {
    const id = await take()
    remuxHold = true
    void invoke('recording:finalize', id, auto).catch(() => undefined)
    const half = path.join(TMP, 'imagii', 'take.webm')
    await vi.waitFor(() => expect(existsSync(half)).toBe(true))
    abandonAllRecordingStreams()
    expect(existsSync(half)).toBe(false)
    remuxHold = false
  })
})

describe('recording hotkeys and markers (T-132)', () => {
  const F9 = 'Ctrl+Shift+F9'
  const F8 = 'Ctrl+Shift+F8'
  const start = async (): Promise<{ id: string; hotkeys: unknown }> => {
    const begun = await invoke<{ id: string; hotkeys: unknown }>('recording:begin')
    await invoke('recording:appendChunk', begun.id, bytes('data'))
    return begun
  }
  const save = (id: string): Promise<{ outputPath: string }> =>
    invoke('recording:finalize', id, { filename: 'a.webm', convertToMp4: false, mode: 'auto' })

  afterEach(() => vi.useRealTimers())

  it('holds the two keys only while the recording runs', async () => {
    expect(shortcuts.size).toBe(0)
    const { id, hotkeys } = await start()
    expect([...shortcuts.keys()]).toEqual([F9, F8])
    expect(hotkeys).toEqual({ stop: { key: F9, ok: true }, marker: { key: F8, ok: true } })
    await invoke('recording:ended', id)
    expect(shortcuts.size).toBe(0)
  })

  it('lets go of them on discard, save, and quit', async () => {
    const a = await start()
    await invoke('recording:abandon', a.id)
    expect(shortcuts.size).toBe(0)
    const b = await start()
    await save(b.id)
    expect(shortcuts.size).toBe(0)
    await start()
    abandonAllRecordingStreams()
    expect(shortcuts.size).toBe(0)
  })

  it('says which key another app holds', async () => {
    takenKey = F9
    const { hotkeys } = await start()
    expect(hotkeys).toEqual({ stop: { key: F9, ok: false }, marker: { key: F8, ok: true } })
  })

  it('the stop key asks the renderer to stop', async () => {
    await start()
    shortcuts.get(F9)?.()
    expect(fakeWin.webContents.send).toHaveBeenCalledWith('recording:hotkeyStop')
  })

  it('writes the marker times beside the saved file', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(1_000_000)
    const { id } = await start()
    vi.setSystemTime(1_012_000)
    shortcuts.get(F8)?.()
    // A held key repeats: still one marker.
    vi.setSystemTime(1_012_300)
    shortcuts.get(F8)?.()
    vi.setSystemTime(1_040_500)
    shortcuts.get(F8)?.()
    expect(fakeWin.webContents.send).toHaveBeenLastCalledWith('recording:markerAdded', 2)
    const { outputPath } = await save(id)
    expect(JSON.parse(readFileSync(`${outputPath}.markers.json`, 'utf8'))).toEqual({
      version: 1,
      markers: [12, 40.5]
    })
    expect(await invoke('recording:markers', outputPath)).toEqual([12, 40.5])
  })

  it('a take without markers leaves no sidecar, not even an old one', async () => {
    outputDirSetting = path.join(TMP, 'out')
    mkdirSync(outputDirSetting)
    const stale = path.join(outputDirSetting, 'a.webm.markers.json')
    writeFileSync(stale, '{"version":1,"markers":[9]}')
    const { id } = await start()
    await save(id)
    expect(existsSync(stale)).toBe(false)
  })

  it('a renderer crash leaves the markers beside the kept take', async () => {
    await start()
    shortcuts.get(F8)?.()
    const [kept] = releaseRecordingStreams()
    expect(existsSync(`${kept}.markers.json`)).toBe(true)
    expect(shortcuts.size).toBe(0)
  })
})
