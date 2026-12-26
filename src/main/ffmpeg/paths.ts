import { access } from 'node:fs/promises'
import path from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import ffprobeStatic from 'ffprobe-static'

function unpackedPath(p: string | null | undefined): string {
  if (!p) throw new Error('FFmpeg binary path missing')
  return p.replace('app.asar', 'app.asar.unpacked')
}

export const ffmpegPath = unpackedPath(ffmpegStatic as unknown as string)
export const ffprobePath = unpackedPath(ffprobeStatic.path)

/**
 * T-117 — where a new output goes: `dir/name`, or `name (2).ext`,
 * `name (3).ext` and so on while that is taken. A job never writes over a file
 * that is already there.
 */
export async function uniqueOutputPath(dir: string, name: string): Promise<string> {
  const { name: base, ext } = path.parse(name)
  // simplification: check-then-write. Two jobs that pick the same name in the
  // same instant could still collide; the panels run one such job at a time.
  for (let n = 1; n < 1000; n++) {
    const candidate = path.join(dir, n === 1 ? name : `${base} (${n})${ext}`)
    const taken = await access(candidate).then(
      () => true,
      () => false
    )
    if (!taken) return candidate
  }
  throw new Error(`There are too many copies of "${name}" in that folder. Choose another folder.`)
}
