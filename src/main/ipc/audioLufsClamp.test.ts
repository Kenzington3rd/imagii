import { describe, it, expect, vi } from 'vitest'

/**
 * T-111: the levelling filter accepts targets from -70 to -5 and nothing else,
 * but the channel let anything up to 0 through to ffmpeg, which refused it.
 */

const handlers = new Map<string, (event: unknown, arg: unknown) => unknown>()
const runAudioExport = vi.fn(async (spec: unknown) => spec)

vi.mock('electron', () => ({
  ipcMain: { handle: (c: string, f: (e: unknown, a: unknown) => unknown) => handlers.set(c, f) },
  dialog: {},
  BrowserWindow: {},
  shell: {}
}))
vi.mock('../audio/process', () => ({
  runAudioExport,
  runAudioReattach: vi.fn(),
  cancelAudioJob: vi.fn()
}))
vi.mock('../audio/probe', () => ({ probeAudio: vi.fn() }))
vi.mock('../audio/extract', () => ({ extractAudioFromVideo: vi.fn() }))
vi.mock('../audio/presets', () => ({ listPresets: vi.fn(), savePreset: vi.fn(), deletePreset: vi.fn() }))

const { registerAudioIpc } = await import('./audio')
const { DEFAULT_CHAIN_SPEC } = await import('../../shared/audio')

describe('audio:export loudness target (T-111)', () => {
  it.each([
    [0, -5],
    [-2, -5],
    [-90, -70],
    [-18, -18]
  ])('renders a target of %d as %d', async (sent, rendered) => {
    registerAudioIpc()
    runAudioExport.mockClear()
    await handlers.get('audio:export')!(
      { sender: { send: vi.fn() } },
      {
        jobId: 'j',
        sourcePath: '/tmp/a.wav',
        outputPath: '/tmp/b.wav',
        format: 'wav',
        chain: { ...DEFAULT_CHAIN_SPEC, loudnorm: true, loudnormTargetLufs: sent }
      }
    )
    expect(runAudioExport.mock.calls[0]?.[0]).toMatchObject({
      chain: { loudnormTargetLufs: rendered }
    })
  })
})
