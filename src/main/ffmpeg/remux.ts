import { spawn, type ChildProcess } from 'node:child_process'
import { ffmpegPath } from './paths'

/**
 * T-108: stream-copy a MediaRecorder WebM into a finished one. MediaRecorder
 * streams its output, so the file carries no duration and no cues; probeVideo
 * refuses it and Video Studio cannot open it. Nothing is re-encoded.
 */

// Same discipline as every other spawn site: quitting must be able to kill it.
const active = new Set<ChildProcess>()

export function remuxWebm(inputPath: string, outputPath: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(
      ffmpegPath,
      ['-y', '-i', inputPath, '-c', 'copy', '-f', 'webm', outputPath],
      { windowsHide: true }
    )
    active.add(child)
    let stderr = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (c: string) => {
      stderr = (stderr + c).slice(-500)
    })
    child.on('error', (err) => {
      active.delete(child)
      reject(err)
    })
    child.on('close', (code, signal) => {
      active.delete(child)
      if (code === 0) resolve()
      else reject(new Error(`remux exit ${code ?? signal}: ${stderr}`))
    })
  })
}

export function cancelRemuxes(): boolean {
  const killed = active.size > 0
  for (const child of active) child.kill('SIGKILL')
  active.clear()
  return killed
}
