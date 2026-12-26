import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Clip } from '@shared/clip'
import { readEvenVolume } from './readEvenVolume'

function stubSaved(saved: boolean | undefined): void {
  vi.stubGlobal('window', {
    api: {
      settings: { get: async () => saved },
      video: { listCustomPresets: async () => [] }
    }
  })
}

/** A new clip: YouTube ticked, so the platforms alone say "leave it". */
const newClip = [{ selectedPresets: ['youtube'] }] as unknown as Clip[]

describe('readEvenVolume (T-141)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('is on for a short-form file when nobody has chosen', async () => {
    stubSaved(undefined)
    expect(await readEvenVolume(newClip, { shortForm: true })).toBe(true)
    expect(await readEvenVolume(newClip)).toBe(false)
  })

  it('keeps a saved off, even for a short-form file', async () => {
    stubSaved(false)
    expect(await readEvenVolume(newClip, { shortForm: true })).toBe(false)
  })

  it('keeps a saved on', async () => {
    stubSaved(true)
    expect(await readEvenVolume(newClip, { shortForm: true })).toBe(true)
    expect(await readEvenVolume(newClip)).toBe(true)
  })
})
