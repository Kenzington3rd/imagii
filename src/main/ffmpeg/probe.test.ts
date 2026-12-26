import { describe, it, expect, vi } from 'vitest'
import { EventEmitter } from 'node:events'

/**
 * T-107 — a phone recording stored 320x180 with a 90 degree rotation is a
 * portrait video. The JSON below was captured from the bundled ffprobe on a
 * file written with `-display_rotation 90 -c copy` (fields probeVideo does not
 * read are trimmed). Only the child process is faked.
 */
const CAPTURED = {
  streams: [
    {
      index: 0,
      codec_name: 'h264',
      codec_type: 'video',
      width: 320,
      height: 180,
      r_frame_rate: '30/1',
      avg_frame_rate: '30/1',
      tags: { rotate: '270', handler_name: 'VideoHandler' },
      side_data_list: [{ side_data_type: 'Display Matrix', rotation: 90 }]
    }
  ],
  format: { duration: '1.000000', size: '32732', bit_rate: '261856' }
}

let stdoutJson = ''
vi.mock('node:child_process', () => ({
  spawn: () => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter()
    })
    queueMicrotask(() => {
      child.stdout.emit('data', stdoutJson)
      child.emit('close', 0)
    })
    return child
  }
}))
vi.mock('./paths', () => ({ ffprobePath: 'ffprobe', ffmpegPath: 'ffmpeg' }))

const { probeVideo } = await import('./probe')

async function dims(stream: Record<string, unknown>): Promise<[number, number]> {
  stdoutJson = JSON.stringify({ ...CAPTURED, streams: [stream] })
  const p = await probeVideo('/x.mp4')
  return [p.width, p.height]
}

describe('probeVideo reports the displayed frame, not the coded one (T-107)', () => {
  const stream = CAPTURED.streams[0]!
  const { tags: _tags, side_data_list: _side, ...plain } = stream

  it('swaps the sides of the captured rotated file', async () => {
    expect(await dims(stream)).toEqual([180, 320])
  })

  it.each([90, -90, 270, -270])('side data rotation %i swaps', async (rotation) => {
    expect(await dims({ ...plain, side_data_list: [{ rotation }] })).toEqual([180, 320])
  })

  it.each(['90', '270'])('the older tags.rotate=%s swaps', async (rotate) => {
    expect(await dims({ ...plain, tags: { rotate } })).toEqual([180, 320])
  })

  it.each([0, 180, -180])('rotation %i keeps the sides', async (rotation) => {
    expect(await dims({ ...plain, side_data_list: [{ rotation }] })).toEqual([320, 180])
  })

  it('a stream with no rotation keeps the sides', async () => {
    expect(await dims(plain)).toEqual([320, 180])
  })
})
