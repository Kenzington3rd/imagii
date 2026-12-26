import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { uniqueOutputPath } from './paths'

describe('uniqueOutputPath', () => {
  let dir = ''
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'imagii-unique-'))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })
  const take = (name: string): Promise<void> => writeFile(path.join(dir, name), 'x')

  it('returns the plain name while it is free', async () => {
    expect(await uniqueOutputPath(dir, 'a.mp4')).toBe(path.join(dir, 'a.mp4'))
  })

  it('numbers before the extension, skipping what is taken', async () => {
    await take('a.mp4')
    expect(await uniqueOutputPath(dir, 'a.mp4')).toBe(path.join(dir, 'a (2).mp4'))
    await take('a (2).mp4')
    expect(await uniqueOutputPath(dir, 'a.mp4')).toBe(path.join(dir, 'a (3).mp4'))
  })

  it('handles dots inside the name and a name with no extension', async () => {
    await take('v1.2 final.gif')
    await take('folder')
    expect(await uniqueOutputPath(dir, 'v1.2 final.gif')).toBe(path.join(dir, 'v1.2 final (2).gif'))
    expect(await uniqueOutputPath(dir, 'folder')).toBe(path.join(dir, 'folder (2)'))
  })
})
