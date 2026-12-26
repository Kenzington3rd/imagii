import { describe, it, expect } from 'vitest'
import { hookStartSec } from './HookIndicator'

/** T-119 — the badge graded the scanner's 5 s of lead-in, not the moment. */
describe('hookStartSec', () => {
  const clip = { startSec: 100, endSec: 120 }

  it('starts at the scanner\'s peak when the clip carries one', () => {
    expect(hookStartSec({ ...clip, peakSec: 105 })).toBe(105)
  })

  it('is the clip start for a hand-made clip', () => {
    expect(hookStartSec(clip)).toBe(100)
  })

  it('ignores a peak the user has trimmed out of the clip, or a junk value', () => {
    for (const peakSec of [99, 120, 500, Number.NaN, '105' as unknown as number]) {
      expect(hookStartSec({ ...clip, peakSec }), String(peakSec)).toBe(100)
    }
  })
})
