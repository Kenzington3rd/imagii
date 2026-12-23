import { describe, it, expect } from 'vitest'
import {
  HINT_NODE_NAME,
  asHint,
  asSample,
  hintTag,
  sampleNotice,
  unchangedSamples,
  type CanvasLayer,
  inkForBackground,
  surfaceColorAt
} from './canvas'

const base = {
  id: 'a',
  name: 'x',
  visible: true,
  locked: false,
  x: 0,
  y: 0,
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
  opacity: 1
}
const rect: CanvasLayer = { ...base, type: 'rect', width: 1, height: 1, fill: '#fff', stroke: '#000', strokeWidth: 0, cornerRadius: 0 }
const text: CanvasLayer = { ...base, type: 'text', text: 'hi', fontSize: 10, fontFamily: 'Inter', fill: '#fff' }
const image: CanvasLayer = { ...base, type: 'image', src: 'data:', width: 1, height: 1 }

describe('asHint', () => {
  it('flags a copy and leaves the original alone', () => {
    const flagged = asHint(rect)
    expect(flagged.hint).toBe(true)
    expect(rect.hint).toBeUndefined()
    expect(flagged).toMatchObject({ ...rect, hint: true })
  })
})

describe('hintTag', () => {
  it('is null for a layer that exports — including one explicitly un-flagged', () => {
    expect(hintTag(rect)).toBeNull()
    expect(hintTag({ ...rect, hint: false })).toBeNull()
  })

  it('says which kind of thing will not export', () => {
    expect(hintTag(asHint(rect))).toBe("hint — won't export")
    expect(hintTag(asHint(text))).toBe("hint — won't export")
    expect(hintTag(asHint(image))).toBe("reference — won't export")
  })

  it("says only won't export for a layer the person excluded themselves (T-103)", () => {
    expect(hintTag({ ...rect, hint: true, hintChosen: true })).toBe("won't export")
    expect(hintTag({ ...image, hint: true, hintChosen: true })).toBe("won't export")
  })
})

describe('sample text (T-103)', () => {
  const sample = (name: string): CanvasLayer => asSample({ ...text, id: name, name })

  it('asSample flags a copy and leaves the original alone', () => {
    expect(asSample(text)).toMatchObject({ ...text, sample: true })
    expect(text.sample).toBeUndefined()
  })

  it('lists only the sample layers that would reach the file', () => {
    const layers = [
      sample('Title'),
      asHint(sample('Excluded')),
      { ...sample('Hidden'), visible: false },
      { ...sample('Clear'), opacity: 0 },
      { ...text, name: 'Own words' },
      sample('Subtitle')
    ]
    expect(unchangedSamples(layers).map((l) => l.name)).toEqual(['Title', 'Subtitle'])
  })

  it('names them in one plain sentence, or says nothing', () => {
    expect(sampleNotice([])).toBeNull()
    expect(sampleNotice([sample('Title')])).toBe("Title still has the template's sample text.")
    expect(sampleNotice([sample('Title'), sample('Eyebrow')])).toBe(
      "Title and Eyebrow still have the template's sample text."
    )
    expect(sampleNotice([sample('Eyebrow'), sample('Title'), sample('Subtitle')])).toBe(
      "Eyebrow, Title and Subtitle still have the template's sample text."
    )
  })

  it('does not print an empty name for a layer whose name was cleared', () => {
    expect(sampleNotice([sample('  ')])).toBe("A text layer still has the template's sample text.")
  })
})

describe('HINT_NODE_NAME', () => {
  it('is a single Konva name token (hasName matches whole tokens)', () => {
    expect(HINT_NODE_NAME).toMatch(/^[a-z]+$/)
  })
})

describe('inkForBackground', () => {
  it('picks the dark ink on a light background and the light ink on a dark one', () => {
    expect(inkForBackground('#ffffff', 'dark', 'light')).toBe('dark')
    expect(inkForBackground('#fbbf24', 'dark', 'light')).toBe('dark')
    expect(inkForBackground('#FFF', 'dark', 'light')).toBe('dark')
    expect(inkForBackground('#120c0c', 'dark', 'light')).toBe('light')
    expect(inkForBackground('#241614', 'dark', 'light')).toBe('light')
  })

  it('uses the light ink when there is no colour to read (transparent, over gameplay)', () => {
    expect(inkForBackground('transparent', 'dark', 'light')).toBe('light')
  })
})

describe('surfaceColorAt', () => {
  const rect = (fill: string, x: number) =>
    ({ type: 'rect', visible: true, x, y: 0, width: 100, height: 100, scaleX: 1, scaleY: 1, opacity: 1, rotation: 0, fill }) as never

  it('is the topmost solid box under the point, else the background', () => {
    const doc = { width: 500, height: 500, background: '#000000', layers: [rect('#ffffff', 0), rect('rgba(0,0,0,0.2)', 0)] }
    expect(surfaceColorAt(doc, 50, 50)).toBe('#ffffff')
    expect(surfaceColorAt(doc, 300, 50)).toBe('#000000')
  })
})
