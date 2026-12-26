import { describe, it, expect } from 'vitest'
import { clipSpeed, nextClipName } from './clip'

describe('nextClipName', () => {
  it('starts at Clip 1', () => {
    expect(nextClipName([])).toBe('Clip 1')
  })

  it('takes the lowest number not in use, not the list length plus one', () => {
    expect(nextClipName(['Clip 2'])).toBe('Clip 1')
    expect(nextClipName(['Clip 1', 'Clip 3'])).toBe('Clip 2')
    expect(nextClipName(['Clip 1', 'Clip 2'])).toBe('Clip 3')
  })

  it('ignores names the user chose', () => {
    expect(nextClipName(['Big win', 'Chat spike 1', 'Clip one'])).toBe('Clip 1')
  })
})

describe('clipSpeed (T-120)', () => {
  it('is the multiplier when it is a positive number', () => {
    expect(clipSpeed({ speedMultiplier: 2 })).toBe(2)
    expect(clipSpeed({ speedMultiplier: 0.25 })).toBe(0.25)
  })

  it.each([undefined, 0, -2, Number.NaN, Number.POSITIVE_INFINITY, '2' as unknown as number])(
    'is 1x for %s',
    (speedMultiplier) => {
      expect(clipSpeed({ speedMultiplier })).toBe(1)
    }
  )
})
