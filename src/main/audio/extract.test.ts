import { describe, it, expect, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { CANCELLED_MESSAGE } from '../../shared/cancel'

/** T-112 — the audio extraction's child is one quitting (and Cancel) can reach. */

const kill = vi.fn(() => true)
const children: EventEmitter[] = []
vi.mock('node:child_process', () => ({
  spawn: () => {
    const child = Object.assign(new EventEmitter(), {
      stdout: Object.assign(new EventEmitter(), { setEncoding: () => undefined }),
      stderr: new EventEmitter(),
      kill
    })
    children.push(child)
    return child
  }
}))

const { extractAudioFromVideo } = await import('./extract')
const { cancelAllAudioJobs } = await import('./process')

describe('extractAudioFromVideo', () => {
  it('is reaped by the before-quit sweep', async () => {
    const run = extractAudioFromVideo('/in.mp4')
    await vi.waitFor(() => expect(children).toHaveLength(1))
    cancelAllAudioJobs()
    expect(kill).toHaveBeenCalledWith('SIGKILL')
    children[0]!.emit('close', null)
    await expect(run).rejects.toThrow(CANCELLED_MESSAGE)
  })
})
