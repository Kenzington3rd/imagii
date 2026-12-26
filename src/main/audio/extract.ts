import { spawn } from 'node:child_process'
import path from 'node:path'
import { mkdir, unlink } from 'node:fs/promises'
import { nanoid } from 'nanoid'
import { ffmpegPath } from '../ffmpeg/paths'
import { cancelledOr } from '../ffmpeg/cancelMark'
import { trackAudioChild } from './process'
import { workingDir } from '../workingFiles'

export interface ExtractedAudio {
  wavPath: string
  cleanup: () => Promise<void>
}

export async function extractAudioFromVideo(
  videoPath: string,
  jobId?: string
): Promise<ExtractedAudio> {
  // T-115: a project points at this file, so it is not a temp file.
  const dir = workingDir()
  await mkdir(dir, { recursive: true })
  const wavPath = path.join(dir, `${nanoid(10)}.wav`)

  await new Promise<void>((resolve, reject) => {
    const p = spawn(
      ffmpegPath,
      [
        '-y',
        '-i',
        videoPath,
        '-vn',
        '-acodec',
        'pcm_s16le',
        '-ar',
        '48000',
        '-ac',
        '2',
        wavPath
      ],
      { windowsHide: true }
    )
    // Registered so quitting reaps it (T-112), and a transcription's Cancel
    // can stop it by `extract:<jobId>`.
    const untrack = trackAudioChild(`extract:${jobId ?? path.basename(wavPath)}`, p)
    let stderr = ''
    p.stderr.on('data', (b) => (stderr += String(b)))
    const fail = async (failure: Error): Promise<void> => {
      // The half-written WAV is this job's own (unique name): take it along.
      await unlink(wavPath).catch(() => {})
      reject(cancelledOr(p, failure))
    }
    p.on('error', (err) => {
      untrack()
      void fail(err)
    })
    p.on('close', (code) => {
      untrack()
      if (code === 0) resolve()
      else void fail(new Error(`audio extract exit ${code}: ${stderr.slice(-500)}`))
    })
  })

  return {
    wavPath,
    cleanup: async () => {
      try {
        await unlink(wavPath)
      } catch {
        /* noop */
      }
    }
  }
}
