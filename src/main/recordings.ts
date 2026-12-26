import {
  access,
  copyFile,
  readFile,
  readdir,
  rename,
  stat,
  unlink,
  writeFile
} from 'node:fs/promises'
import path from 'node:path'
import { uniqueOutputPath } from './ffmpeg/paths'
import { probeVideo } from './ffmpeg/probe'
import { markersPath, parseMarkers, serializeMarkers } from '../shared/markers'
import type { RecordingFile } from '../shared/workspace'

/**
 * T-130: the recordings folder, seen from disk. Newest file, rename, move.
 * Nothing here replaces a file the user did not agree to replace.
 */

const RECORDING_RE = /\.(mp4|webm)$/i

export function isRecordingName(name: string): boolean {
  return RECORDING_RE.test(name)
}

const exists = (p: string): Promise<boolean> =>
  access(p).then(
    () => true,
    () => false
  )

/** T-132: the marker times saved beside a recording. */
export async function readMarkers(videoPath: string): Promise<number[]> {
  return readFile(markersPath(videoPath), 'utf8').then(parseMarkers, () => [])
}

/** No markers removes the sidecar, so an old one never attaches to a new file. */
export async function writeMarkers(videoPath: string, markers: number[]): Promise<void> {
  if (markers.length) await writeFile(markersPath(videoPath), serializeMarkers(markers))
  else await unlink(markersPath(videoPath)).catch(() => undefined)
}

/** The sidecar goes where its recording went. The recording has already moved. */
async function moveMarkers(from: string, to: string): Promise<void> {
  const source = markersPath(from)
  const target = markersPath(to)
  try {
    await rename(source, target)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT') {
      await unlink(target).catch(() => undefined)
    } else if (code === 'EXDEV') {
      await copyFile(source, target)
      await unlink(source)
    } else {
      console.warn('[recording] markers stayed behind:', err)
    }
  }
}

/** A recording as the card shows it, or null if it is gone (or empty). */
export async function recordingFile(filePath: string): Promise<RecordingFile | null> {
  if (!isRecordingName(filePath)) return null
  const info = await stat(filePath).catch(() => null)
  if (!info?.isFile() || info.size === 0) return null
  // A file that cannot be probed has no known length, so none is shown.
  const durationMs = await probeVideo(filePath).then(
    (p) => Math.round(p.duration * 1000),
    () => null
  )
  return { path: filePath, name: path.basename(filePath), mtimeMs: info.mtimeMs, durationMs }
}

/** The newest recording in `dir`, or null. */
export async function newestRecording(dir: string): Promise<RecordingFile | null> {
  const names = await readdir(dir).catch(() => [] as string[])
  const found = await Promise.all(
    names.filter(isRecordingName).map(async (name) => {
      const filePath = path.join(dir, name)
      const info = await stat(filePath).catch(() => null)
      return info?.isFile() && info.size > 0 ? { filePath, mtimeMs: info.mtimeMs } : null
    })
  )
  const newest = found
    .filter((f) => f !== null)
    .sort((a, b) => b.mtimeMs - a.mtimeMs)[0]
  return newest ? recordingFile(newest.filePath) : null
}

/** Rename in place, keeping the extension. A taken name is refused. */
export async function renameRecording(filePath: string, newName: string): Promise<string> {
  const ext = path.extname(filePath)
  let base = newName.trim()
  if (base.toLowerCase().endsWith(ext.toLowerCase())) base = base.slice(0, -ext.length).trim()
  if (!base || /[\\/:*?"<>|\u0000-\u001f]/.test(base) || /[. ]$/.test(base)) {
    throw new Error('That name can\'t be used. Leave out \\ / : * ? " < > | and don\'t end with a dot.')
  }
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(base)) {
    throw new Error(`Windows keeps the name "${base}" for itself. Choose a different name.`)
  }
  const target = path.join(path.dirname(filePath), base + ext)
  if (target === filePath) return filePath
  // Changing only the capitals is the same file on Windows.
  if (target.toLowerCase() !== filePath.toLowerCase() && (await exists(target))) {
    throw new Error(
      `There is already a recording called ${base + ext} there. Choose a different name.`
    )
  }
  await rename(filePath, target).catch((err) => {
    throw new Error(`Couldn't rename it (${fileProblem(err)}). It is still at ${filePath}.`)
  })
  await moveMarkers(filePath, target)
  return target
}

/**
 * "Save as…" on a file already written: move it, no re-encode. `chosen` comes
 * from the OS dialog, which has already asked about replacing.
 */
export async function moveRecording(filePath: string, chosen: string): Promise<string> {
  const ext = path.extname(filePath)
  let target = chosen
  if (path.extname(chosen).toLowerCase() !== ext.toLowerCase()) {
    // The dialog never saw this name, so it never asked about it.
    target = await uniqueOutputPath(path.dirname(chosen), path.basename(chosen) + ext)
  }
  if (path.resolve(target) === path.resolve(filePath)) return filePath
  try {
    await rename(filePath, target)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw moveError(err, filePath)
    // Another drive. Copy beside the target first, so a full disk can't leave
    // half a file over whatever was there.
    const partial = `${target}.part`
    try {
      await copyFile(filePath, partial)
      await rename(partial, target)
    } catch (copyErr) {
      await unlink(partial).catch(() => undefined)
      throw moveError(copyErr, filePath)
    }
    await unlink(filePath).catch(() => undefined)
  }
  await moveMarkers(filePath, target).catch((err) =>
    console.warn('[recording] markers stayed behind:', err)
  )
  return target
}

function fileProblem(err: unknown): string {
  const raw = String(err)
  if (/ENOSPC/i.test(raw)) return 'that disk is full'
  if (/ENOENT/i.test(raw)) return "the file or folder isn't there"
  if (/EACCES|EPERM|EBUSY/i.test(raw)) return 'Windows blocked it, or another app has it open'
  return 'the file could not be written'
}

function moveError(err: unknown, stillAt: string): Error {
  return new Error(`Couldn't save it there (${fileProblem(err)}). It is still at ${stillAt}.`)
}
