import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { storeImageAsset } from './assetStore'
import { pathToImagiiFileUrl } from '../shared/fileUrl'
import { validateProjectJsonString } from '../shared/projectValidation'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const dataUrl = (b: Buffer): string => `data:image/png;base64,${b.toString('base64')}`

let userData = ''
beforeEach(async () => {
  userData = await mkdtemp(path.join(tmpdir(), 'imagii-asset-'))
})
afterEach(async () => {
  await rm(userData, { recursive: true, force: true })
})

describe('storeImageAsset (T-115)', () => {
  it('stores the bytes once under userData/projects/assets', async () => {
    const first = await storeImageAsset(userData, dataUrl(PNG))
    expect(await storeImageAsset(userData, dataUrl(PNG))).toBe(first)
    expect(path.dirname(first)).toBe(path.join(userData, 'projects', 'assets'))
    expect(first).toMatch(/[0-9a-f]{32}\.png$/)
    expect((await readFile(first)).equals(PNG)).toBe(true)
    expect(await readdir(path.dirname(first))).toHaveLength(1)
  })

  it('survives save -> load with the same src', async () => {
    const src = pathToImagiiFileUrl(await storeImageAsset(userData, dataUrl(PNG)))
    const raw = JSON.stringify({
      schemaVersion: 3,
      savedAt: 1,
      appVersion: '1.0.0',
      imageCanvas: { doc: { layers: [{ type: 'image', src }] } }
    })
    const loaded = validateProjectJsonString(raw)
    expect(loaded.ok && loaded.project.imageCanvas?.doc.layers[0]).toMatchObject({ src })
  })

  it.each([
    ['a non-string', 7],
    ['a web address', 'https://example.com/a.png'],
    ['bytes that are not a picture', dataUrl(Buffer.from('MZ not a picture'))]
  ])('refuses %s', async (_label, bad) => {
    await expect(storeImageAsset(userData, bad)).rejects.toThrow()
  })
})
