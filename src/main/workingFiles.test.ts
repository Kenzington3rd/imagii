import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdir, writeFile, utimes, rm, mkdtemp } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { pathToImagiiFileUrl } from '../shared/fileUrl'
import {
  UNREFERENCED_GRACE_MS,
  collectWorkingPaths,
  recordProject,
  sweepUnreferencedWorkingFiles
} from './workingFiles'

/** T-99 / T-115 — working copies are removed by reference, never by age alone. */

let userData = ''

async function working(name: string, ageMs = UNREFERENCED_GRACE_MS + 60_000): Promise<string> {
  const file = path.join(userData, 'working', name)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, 'x')
  const t = (Date.now() - ageMs) / 1000
  await utimes(file, t, t)
  return file
}

async function json(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, typeof value === 'string' ? value : JSON.stringify(value))
}

const sweep = (recentPaths: string[] = []): Promise<number> =>
  sweepUnreferencedWorkingFiles({ userData, recentPaths })

beforeEach(async () => {
  userData = await mkdtemp(path.join(tmpdir(), 'imagii-working-'))
})
afterEach(async () => {
  await rm(userData, { recursive: true, force: true })
})

describe('collectWorkingPaths', () => {
  it('finds plain paths and imagii-file URLs at any depth, only inside the folder', () => {
    const dir = path.join(userData, 'working')
    const a = path.join(dir, 'a.wav')
    const b = path.join(dir, 'b.mp4')
    const found = collectWorkingPaths(
      { x: [{ y: a }], z: pathToImagiiFileUrl(b), other: '/elsewhere/c.wav', n: 4 },
      dir,
      new Set()
    )
    // Windows paths ignore case, so there the keys are lower case.
    const key = (p: string): string =>
      process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p)
    expect([...found].sort()).toEqual([a, b].map(key).sort())
  })
})

describe('sweepUnreferencedWorkingFiles', () => {
  it('keeps what autosaves, projects and recent files point at, removes old orphans', async () => {
    const autosaved = await working('autosaved.wav')
    const previous = await working('previous.wav')
    const saved = await working('saved.mp4')
    const recent = await working('recent.mp4')
    const orphan = await working('orphan.wav')
    const fresh = await working('fresh.wav', 60_000)
    await json(path.join(userData, 'autosave', 'autosave.json'), { s: autosaved })
    await json(path.join(userData, 'autosave', 'autosave.prev.json'), { s: previous })
    const project = path.join(userData, 'p.imagii.json')
    await json(project, { videoStudio: { sourcePath: saved } })
    await recordProject(userData, project, {})

    expect(await sweep([recent])).toBe(1)
    expect(existsSync(orphan)).toBe(false)
    for (const kept of [autosaved, previous, saved, recent, fresh]) {
      expect(existsSync(kept), kept).toBe(true)
    }
  })

  it('keeps the files of a project that has been moved since it was saved', async () => {
    const wav = await working('kept.wav')
    await recordProject(userData, path.join(userData, 'gone.imagii.json'), { a: { s: wav } })
    expect(await sweep()).toBe(0)
    expect(existsSync(wav)).toBe(true)
  })

  it.each([
    ['autosave', ['autosave', 'autosave.json']],
    ['project index', ['projects', 'index.json']]
  ])('removes nothing when the %s cannot be read', async (_label, parts) => {
    const orphan = await working('orphan.wav')
    await json(path.join(userData, ...parts), '{ not json')
    expect(await sweep()).toBe(0)
    expect(existsSync(orphan)).toBe(true)
  })
})
