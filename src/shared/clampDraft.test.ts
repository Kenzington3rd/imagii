import { describe, it, expect } from 'vitest'
import { clampDraft } from './clampDraft'

describe('clampDraft (T-113)', () => {
  it('keeps a value in range and clamps one outside it', () => {
    expect(clampDraft('64', 8, 400, 48)).toBe(64)
    expect(clampDraft('3', 8, 400, 48)).toBe(8)
    expect(clampDraft('9000', 8, 400, 48)).toBe(400)
    expect(clampDraft(' 0.5 ', 0, Infinity, 2)).toBe(0.5)
  })

  it('keeps the previous value for an empty or unreadable draft', () => {
    for (const text of ['', '  ', '-', 'abc', 'Infinity']) {
      expect(clampDraft(text, 8, 400, 48)).toBe(48)
    }
  })
})
