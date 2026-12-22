import { describe, it, expect } from 'vitest'
import { nextClipName } from './clip'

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
