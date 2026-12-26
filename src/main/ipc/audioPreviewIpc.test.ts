import { describe, it, expect, vi } from 'vitest'

/** T-145: `audio:preview` is a trust boundary; main alone names files. */

const handlers = new Map<string, (event: unknown, arg?: unknown) => unknown>()
const runAudioPreview = vi.fn(async (spec: unknown) => spec)
const discardAudioPreview = vi.fn()

vi.mock('electron', () => ({
  ipcMain: { handle: (c: string, f: (e: unknown, a?: unknown) => unknown) => handlers.set(c, f) },
  dialog: {},
  BrowserWindow: {},
  shell: {}
}))
vi.mock('../audio/process', () => ({
  runAudioExport: vi.fn(),
  runAudioReattach: vi.fn(),
  runAudioPreview,
  discardAudioPreview,
  cancelAudioJob: vi.fn()
}))
vi.mock('../audio/probe', () => ({ probeAudio: vi.fn() }))
vi.mock('../audio/extract', () => ({ extractAudioFromVideo: vi.fn() }))
vi.mock('../audio/presets', () => ({ listPresets: vi.fn(), savePreset: vi.fn(), deletePreset: vi.fn() }))

const { registerAudioIpc } = await import('./audio')
const { DEFAULT_CHAIN_SPEC } = await import('../../shared/audio')
registerAudioIpc()

const good = { jobId: 'j', sourcePath: '/tmp/a.wav', startSec: 3, chain: DEFAULT_CHAIN_SPEC }
const call = (spec: unknown): Promise<unknown> =>
  Promise.resolve(handlers.get('audio:preview')!({ sender: { send: vi.fn() } }, spec))

describe('audio:preview', () => {
  it('passes a good request on', async () => {
    await call(good)
    expect(runAudioPreview).toHaveBeenCalledOnce()
  })

  it.each([
    ['a relative source', { sourcePath: 'a.wav' }],
    ['a traversal source', { sourcePath: '/tmp/../etc/a.wav' }],
    ['a negative playhead', { startSec: -1 }],
    ['a playhead that is not a number', { startSec: Number.NaN }],
    ['no job id', { jobId: '' }],
    ['a traversal second track', { chain: { ...DEFAULT_CHAIN_SPEC, secondaryTrack: { filePath: '../x' } } }]
  ])('refuses %s', async (_name, patch) => {
    runAudioPreview.mockClear()
    await expect(call({ ...good, ...patch })).rejects.toThrow()
    expect(runAudioPreview).not.toHaveBeenCalled()
  })

  it('discardPreview hands main nothing from the renderer', async () => {
    await handlers.get('audio:discardPreview')!({}, '/home/me/precious.wav')
    expect(discardAudioPreview).toHaveBeenCalledWith()
  })
})
