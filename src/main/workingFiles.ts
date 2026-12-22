import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { IMAGII_FILE_SCHEME, imagiiFileUrlToPath } from '../shared/fileUrl'

/**
 * T-115 (and T-99) — working copies a project can point at.
 *
 * A converted import and the audio extracted from a video are referenced by
 * PATH from autosaves and project files, so they are user data: they live in
 * `userData/working/`, not in a temp family, and are only ever removed by
 * reference (the T-79 rule, see search/moodboard.ts sweepOrphanThumbs).
 */

export const UNREFERENCED_GRACE_MS = 7 * 24 * 60 * 60 * 1000

export function workingDir(): string {
  // Outside Electron (the media suite runs these helpers under plain node)
  // `require('electron')` is a path string with no `app`.
  const electron = createRequire(import.meta.url)('electron') as Partial<typeof import('electron')>
  const userData = electron.app?.getPath('userData')
  return userData ? path.join(userData, 'working') : path.join(tmpdir(), 'imagii-working-nodeonly')
}

/** Where every project this install has saved or opened is remembered, with
 *  the working copies each one pointed at. */
function indexPath(userData: string): string {
  return path.join(userData, 'projects', 'index.json')
}

const pathKey = (p: string): string =>
  process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p)

/** Every string anywhere in `value` that names a file inside `dir` — by
 *  walking the whole document, a field added later cannot be forgotten. */
export function collectWorkingPaths(value: unknown, dir: string, out: Set<string>): Set<string> {
  if (typeof value === 'string') {
    const p = value.startsWith(`${IMAGII_FILE_SCHEME}:`) ? imagiiFileUrlToPath(value) : value
    if (p !== null && path.isAbsolute(p) && pathKey(p).startsWith(pathKey(dir) + path.sep)) {
      out.add(pathKey(p))
    }
  } else if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) collectWorkingPaths(child, dir, out)
  }
  return out
}

/** The index, `{}` when there is none, or null when it cannot be trusted. */
async function readIndex(userData: string): Promise<Record<string, string[]> | null> {
  if (!existsSync(indexPath(userData))) return {}
  try {
    const parsed: unknown = JSON.parse(await readFile(indexPath(userData), 'utf8'))
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
    return parsed as Record<string, string[]>
  } catch {
    return null
  }
}

/**
 * Remember a saved or opened project. The working paths are recorded here as
 * well as read from the file at sweep time, so a project that has since been
 * moved, renamed or sits on an unplugged drive still keeps its files.
 */
export async function recordProject(
  userData: string,
  projectPath: string,
  project: unknown
): Promise<void> {
  const index = await readIndex(userData)
  // An unreadable index stays as it is: overwriting it would forget projects,
  // and while it is unreadable the sweep removes nothing.
  if (index === null) return
  const refs = collectWorkingPaths(project, path.join(userData, 'working'), new Set())
  index[projectPath] = [...new Set([...(index[projectPath] ?? []), ...refs])]
  await mkdir(path.dirname(indexPath(userData)), { recursive: true })
  const tmp = `${indexPath(userData)}.tmp`
  await writeFile(tmp, JSON.stringify(index), 'utf8')
  await rename(tmp, indexPath(userData))
}

async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await readFile(file, 'utf8'))
}

/**
 * Launch-time cleanup of `userData/working/`: removes only files that no
 * autosave, no known project and no recent-files entry points at, and that
 * are older than a week. If the autosave or the project index exists but
 * cannot be read, nothing is removed. Returns the number of files removed.
 */
export async function sweepUnreferencedWorkingFiles(opts: {
  userData: string
  recentPaths: ReadonlyArray<string>
  now?: number
}): Promise<number> {
  const { userData, recentPaths, now = Date.now() } = opts
  const dir = path.join(userData, 'working')
  if (!existsSync(dir)) return 0

  const referenced = collectWorkingPaths(recentPaths, dir, new Set())
  for (const name of ['autosave.json', 'autosave.prev.json']) {
    const file = path.join(userData, 'autosave', name)
    if (!existsSync(file)) continue
    try {
      collectWorkingPaths(await readJson(file), dir, referenced)
    } catch {
      return 0
    }
  }
  const index = await readIndex(userData)
  if (index === null) return 0
  for (const [projectPath, recorded] of Object.entries(index)) {
    collectWorkingPaths(recorded, dir, referenced)
    try {
      collectWorkingPaths(await readJson(projectPath), dir, referenced)
    } catch {
      /* moved or unplugged: the recorded list above covers it */
    }
  }

  let removed = 0
  for (const name of await readdir(dir)) {
    const file = path.join(dir, name)
    if (referenced.has(pathKey(file))) continue
    try {
      const s = await stat(file)
      if (!s.isFile() || now - s.mtimeMs < UNREFERENCED_GRACE_MS) continue
      await unlink(file)
      removed++
    } catch {
      /* gone, or in use */
    }
  }
  return removed
}
