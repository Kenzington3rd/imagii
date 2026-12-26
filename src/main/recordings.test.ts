import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'

vi.mock('./ffmpeg/probe', () => ({
  probeVideo: async (p: string) => {
    if (p.includes('broken')) throw new Error('moov atom not found')
    return { duration: 12.5 }
  }
}))

const { moveRecording, newestRecording, readMarkers, recordingFile, renameRecording } =
  await import('./recordings')

let dir = ''
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'imagii-lib-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function put(name: string, ageSec: number, body = name): string {
  const p = path.join(dir, name)
  writeFileSync(p, body)
  const when = new Date(Date.now() - ageSec * 1000)
  utimesSync(p, when, when)
  return p
}

describe('newestRecording (T-130)', () => {
  it('is null for a folder that does not exist, or holds no recording', async () => {
    expect(await newestRecording(path.join(dir, 'nope'))).toBeNull()
    put('notes.txt', 0)
    put('empty.mp4', 0, '')
    expect(await newestRecording(dir)).toBeNull()
  })

  it('picks the newest mp4 or webm, with its length', async () => {
    put('old.mp4', 100)
    put('new.webm', 10)
    put('newer.txt', 1)
    expect(await newestRecording(dir)).toMatchObject({ name: 'new.webm', durationMs: 12500 })
  })

  it('gives no length for a file it cannot read, and null for one that is gone', async () => {
    const p = put('broken.mp4', 1)
    expect((await recordingFile(p))?.durationMs).toBeNull()
    rmSync(p)
    expect(await recordingFile(p)).toBeNull()
  })
})

describe('renameRecording', () => {
  it('keeps the extension, typed or not', async () => {
    const a = put('a.mp4', 0)
    const b = await renameRecording(a, 'clutch')
    expect(b).toBe(path.join(dir, 'clutch.mp4'))
    expect(await renameRecording(b, 'ace.MP4')).toBe(path.join(dir, 'ace.mp4'))
  })

  it('never replaces another file', async () => {
    const a = put('a.mp4', 0)
    put('b.mp4', 0)
    await expect(renameRecording(a, 'b')).rejects.toThrow(/already a recording called b\.mp4/)
    expect(readFileSync(path.join(dir, 'b.mp4'), 'utf8')).toBe('b.mp4')
    expect(existsSync(a)).toBe(true)
  })

  it.each(['', '  ', '../up', 'a/b', 'a\\b', 'why?', 'dot.', 'CON'])('refuses %j', async (name) => {
    const a = put('a.mp4', 0)
    await expect(renameRecording(a, name)).rejects.toThrow(/name/)
    expect(existsSync(a)).toBe(true)
  })
})

describe('moveRecording', () => {
  it('moves the file to the chosen path', async () => {
    const a = put('a.mp4', 0)
    const to = path.join(dir, 'b.mp4')
    expect(await moveRecording(a, to)).toBe(to)
    expect(readFileSync(to, 'utf8')).toBe('a.mp4')
    expect(existsSync(a)).toBe(false)
  })

  it('adds a missing extension without replacing what it did not ask about', async () => {
    const a = put('a.mp4', 0)
    put('b.mp4', 0)
    expect(await moveRecording(a, path.join(dir, 'b'))).toBe(path.join(dir, 'b (2).mp4'))
    expect(readFileSync(path.join(dir, 'b.mp4'), 'utf8')).toBe('b.mp4')
  })

  it('a failed move says where the file still is', async () => {
    const a = put('a.mp4', 0)
    await expect(moveRecording(a, path.join(dir, 'nope', 'b.mp4'))).rejects.toThrow(
      `It is still at ${a}.`
    )
    expect(existsSync(a)).toBe(true)
  })
})

describe('the markers sidecar follows its recording (T-132)', () => {
  const sidecar = '{"version":1,"markers":[4]}'

  it('moves with a rename and with "Save as…"', async () => {
    const a = put('a.mp4', 0)
    put('a.mp4.markers.json', 0, sidecar)
    const renamed = await renameRecording(a, 'b')
    expect(await readMarkers(renamed)).toEqual([4])
    const moved = await moveRecording(renamed, path.join(dir, 'c.mp4'))
    expect(await readMarkers(moved)).toEqual([4])
    expect(existsSync(`${renamed}.markers.json`)).toBe(false)
  })

  it('a recording without markers does not pick up a leftover one', async () => {
    const a = put('a.mp4', 0)
    put('b.mp4.markers.json', 0, sidecar)
    expect(await readMarkers(await renameRecording(a, 'b'))).toEqual([])
  })
})
