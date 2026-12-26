import { describe, it, expect } from 'vitest'
import { OVERLAY_FONTS, fontFileFor, overlayFontFor } from './fonts'

describe('overlay font table (T-113)', () => {
  it('pins every family to its Windows font file', () => {
    expect(OVERLAY_FONTS.map((f) => [f.id, f.file])).toEqual([
      ['Arial', 'arial.ttf'],
      ['Arial Black', 'ariblk.ttf'],
      ['Impact', 'impact.ttf'],
      ['Verdana', 'verdana.ttf'],
      ['Georgia', 'georgia.ttf'],
      ['Trebuchet MS', 'trebuc.ttf'],
      ['Comic Sans MS', 'comic.ttf']
    ])
    expect(fontFileFor('Georgia')).toBe('C\\:/Windows/Fonts/georgia.ttf')
  })

  it('falls back to Arial for anything it does not know', () => {
    for (const unknown of ['Courier New', '', "x':enable=0", '__proto__']) {
      expect(overlayFontFor(unknown).id).toBe('Arial')
      expect(fontFileFor(unknown)).toBe('C\\:/Windows/Fonts/arial.ttf')
    }
  })
})
