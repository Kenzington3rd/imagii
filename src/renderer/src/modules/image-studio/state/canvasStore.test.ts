import { describe, it, expect, beforeEach } from 'vitest'
import { asHint, asSample, type CanvasDocument, type TextLayer } from '@shared/canvas'
import {
  applyLayerPatch,
  makeImageLayer,
  makeReferenceLayer,
  makeTextLayer,
  useCanvasStore
} from './canvasStore'
import { BG_BASE, INK_BASE } from '../../../styles/tokens'

/**
 * T-91 — a hint layer is guidance that never exports, and the one thing that
 * must NOT happen is a user's own words being treated as guidance. "@yourhandle"
 * is a placeholder until somebody types their handle over it; after that an
 * export that dropped it would ship a graphic missing the one thing they filled
 * in. So retyping a hint text layer clears the flag.
 */

const hintText = (): TextLayer => asHint({ ...makeTextLayer(10, 10, '@yourhandle'), name: 'Handle' })

describe('applyLayerPatch', () => {
  it('merges a patch the way the store always did', () => {
    const next = applyLayerPatch(hintText(), { x: 99 })
    expect(next).toMatchObject({ x: 99, text: '@yourhandle' })
  })

  it('moving, resizing or restyling a hint keeps it a hint — only its words matter', () => {
    const t = hintText()
    for (const patch of [{ x: 5 }, { y: 6 }, { fontSize: 99 }, { fill: '#fff' }, { rotation: 10 }, { opacity: 0.5 }]) {
      expect(applyLayerPatch(t, patch).hint, JSON.stringify(patch)).toBe(true)
    }
  })

  it('typing different words over a hint text clears the flag, so the export keeps what the user wrote', () => {
    const next = applyLayerPatch(hintText(), { text: '@makenah' } as Partial<TextLayer>)
    expect(next.hint).toBe(false)
    expect((next as TextLayer).text).toBe('@makenah')
  })

  it('"editing" a hint to the same words is not an edit', () => {
    expect(applyLayerPatch(hintText(), { text: '@yourhandle' } as Partial<TextLayer>).hint).toBe(true)
  })

  it('a layer that was never a hint is untouched by the rule', () => {
    const plain = makeTextLayer(0, 0, 'Title')
    const next = applyLayerPatch(plain, { text: 'New title' } as Partial<TextLayer>)
    expect('hint' in next).toBe(false)
  })
})

describe('sample text and the person\'s own include choice (T-103)', () => {
  const sampleTitle = (): TextLayer =>
    asSample({ ...makeTextLayer(10, 10, 'YOUR TITLE HERE'), name: 'Title' })

  it('typing different words clears the sample flag', () => {
    const next = applyLayerPatch(sampleTitle(), { text: 'Boss fight' } as Partial<TextLayer>)
    expect(next.sample).toBe(false)
  })

  it('moving, restyling or retyping the same words keeps it a sample', () => {
    const t = sampleTitle()
    for (const patch of [{ x: 5 }, { fontSize: 99 }, { text: 'YOUR TITLE HERE' }]) {
      expect(applyLayerPatch(t, patch as Partial<TextLayer>).sample, JSON.stringify(patch)).toBe(true)
    }
  })

  it('a layer the person left out stays left out when its words change', () => {
    const excluded = applyLayerPatch(makeTextLayer(0, 0, 'Notes to self'), { hint: true })
    const next = applyLayerPatch(excluded, { text: 'More notes' } as Partial<TextLayer>)
    expect(next.hint).toBe(true)
  })

  it('a placeholder ticked back in and out again is the person\'s choice too', () => {
    const t = hintText()
    const out = applyLayerPatch(applyLayerPatch(t, { hint: false }), { hint: true })
    expect(applyLayerPatch(out, { text: '@me' } as Partial<TextLayer>).hint).toBe(true)
  })

  it('Include in export is one undo step through the store', () => {
    const store = useCanvasStore.getState()
    store.resetDocument({ width: 400, height: 300, background: '#000000', layers: [] })
    const layer = makeTextLayer(0, 0, 'Notes')
    useCanvasStore.getState().addLayer(layer)
    useCanvasStore.getState().updateLayer(layer.id, { hint: true })
    expect(useCanvasStore.getState().doc.layers[0]?.hint).toBe(true)
    useCanvasStore.getState().undo()
    expect(useCanvasStore.getState().doc.layers[0]?.hint).toBeUndefined()
  })
})

describe('makeReferenceLayer', () => {
  it('is a 40%-opacity picture named for the board item, flagged as a hint', () => {
    const l = makeReferenceLayer('data:image/png;base64,AAAA', 300, 200, 'x'.repeat(80))
    expect(l).toMatchObject({ type: 'image', opacity: 0.4, hint: true, width: 300, height: 200 })
    expect(l.name).toHaveLength(40)
  })
})

describe('through the store', () => {
  beforeEach(() => {
    const doc: CanvasDocument = { width: 400, height: 300, background: '#000000', layers: [] }
    useCanvasStore.getState().resetDocument(doc)
  })

  it('addLayer then retyping clears the hint, and undo brings the placeholder (and its flag) back', () => {
    const s = useCanvasStore.getState()
    const t = hintText()
    s.addLayer(t)
    s.updateLayer(t.id, { text: '@makenah' } as Partial<TextLayer>)
    expect(useCanvasStore.getState().doc.layers[0]?.hint).toBe(false)
    useCanvasStore.getState().undo()
    expect(useCanvasStore.getState().doc.layers[0]?.hint).toBe(true)
  })

  it('a duplicate of a hint is still a hint until its words change', () => {
    const s = useCanvasStore.getState()
    const t = hintText()
    s.addLayer(t)
    s.duplicateLayer(t.id)
    const [, copy] = useCanvasStore.getState().doc.layers
    expect(copy?.hint).toBe(true)
    useCanvasStore.getState().updateLayer(copy?.id ?? '', { text: 'mine' } as Partial<TextLayer>)
    expect(useCanvasStore.getState().doc.layers[1]?.hint).toBe(false)
    expect(useCanvasStore.getState().doc.layers[0]?.hint).toBe(true)
  })

  it('a layer carries its hint flag through JSON — a saved project keeps it', () => {
    const t = hintText()
    const round = JSON.parse(JSON.stringify(t)) as TextLayer
    expect(round.hint).toBe(true)
  })
})

describe('T-114: what lands on the canvas can be seen and grabbed', () => {
  const doc = (width: number, height: number, background: string): CanvasDocument => ({
    width,
    height,
    background,
    layers: []
  })
  beforeEach(() => useCanvasStore.getState().resetDocument())

  it('new text on a dark document is light, and on a light one dark', () => {
    useCanvasStore.getState().resetDocument(doc(1280, 720, BG_BASE))
    expect(makeTextLayer(120, 120).fill).toBe(INK_BASE)
    useCanvasStore.getState().resetDocument(doc(1280, 720, '#ffffff'))
    expect(makeTextLayer(120, 120).fill).toBe(BG_BASE)
  })

  it('new text on a canvas smaller than its usual spot lands inside it', () => {
    useCanvasStore.getState().resetDocument(doc(72, 72, 'transparent'))
    const t = makeTextLayer(120, 120)
    expect(t.x).toBeLessThan(72)
    expect(t.y).toBeLessThan(72)
  })

  it('a picture bigger than the canvas is fitted inside it, shape kept', () => {
    useCanvasStore.getState().resetDocument(doc(112, 112, 'transparent'))
    const i = makeImageLayer('data:,', 800, 400)
    expect(i.x).toBeGreaterThanOrEqual(0)
    expect(i.y).toBeGreaterThanOrEqual(0)
    expect(i.x + i.width).toBeLessThanOrEqual(112)
    expect(i.y + i.height).toBeLessThanOrEqual(112)
    expect(i.width / i.height).toBeCloseTo(2, 5)
  })

  it('a canvas stays open once there is one, even with nothing on it', () => {
    const s = useCanvasStore.getState()
    expect(useCanvasStore.getState().hasDocument).toBe(false)
    s.addLayer(makeTextLayer(1, 1))
    s.removeLayer(useCanvasStore.getState().doc.layers[0]!.id)
    expect(useCanvasStore.getState().hasDocument).toBe(true)
  })
})

/** T-78 — one opacity drag is one undo step, and two drags are two. */
describe('slider drags on a layer', () => {
  const store = (): ReturnType<typeof useCanvasStore.getState> => useCanvasStore.getState()
  const opacity = (): number => store().doc.layers[0]!.opacity

  function start(): string {
    store().resetDocument()
    const layer = makeTextLayer(0, 0, 'Title')
    store().addLayer(layer)
    return layer.id
  }

  function drag(id: string, values: number[]): void {
    for (const value of values) store().updateLayer(id, { opacity: value }, `opacity:${id}`)
    store().endGesture()
  }

  it('one drag is one step, and one undo returns the value from before it', () => {
    const id = start()
    drag(id, [0.9, 0.7, 0.5])
    expect(store().history.past).toHaveLength(2) // the add, then the drag
    store().undo()
    expect(opacity()).toBe(1)
  })

  it('two consecutive drags are two steps', () => {
    const id = start()
    drag(id, [0.8, 0.6])
    drag(id, [0.4, 0.2])
    expect(store().history.past).toHaveLength(3)
    store().undo()
    expect(opacity()).toBe(0.6)
  })

  it('a different edit mid-window closes it', () => {
    const id = start()
    store().updateLayer(id, { opacity: 0.5 }, `opacity:${id}`)
    store().toggleVisible(id)
    store().updateLayer(id, { opacity: 0.4 }, `opacity:${id}`)
    expect(store().history.past).toHaveLength(4)
  })
})

/** T-126 — typing in one field is one undo step, not one per keystroke. */
describe('typed fields on a layer (T-126)', () => {
  const store = (): ReturnType<typeof useCanvasStore.getState> => useCanvasStore.getState()
  const name = (): string => store().doc.layers[0]!.name

  function start(): string {
    store().resetDocument()
    const layer = makeTextLayer(0, 0, 'Title')
    store().addLayer(layer)
    return layer.id
  }

  function type(id: string, values: string[]): void {
    for (const value of values) store().updateLayer(id, { name: value }, `${id}:name`)
  }

  it('five keystrokes are one step, and typing again after leaving the field is a second', () => {
    const id = start()
    type(id, ['I', 'In', 'Int', 'Intr', 'Intro'])
    expect(store().history.past).toHaveLength(2) // the add, then the name
    store().endGesture(`${id}:name`)
    type(id, ['Intro!'])
    expect(store().history.past).toHaveLength(3)
    store().undo()
    expect(name()).toBe('Intro')
    store().undo()
    expect(name()).toBe('Text')
  })

  it('a field losing focus late does not split the slider drag that already started', () => {
    const id = start()
    type(id, ['Intro'])
    store().updateLayer(id, { opacity: 0.8 }, `opacity:${id}`)
    store().endGesture(`${id}:name`) // the blur arrives after the first input
    store().updateLayer(id, { opacity: 0.4 }, `opacity:${id}`)
    expect(store().history.past).toHaveLength(3) // add, name, one drag
  })

  it('selecting another layer closes the edit, even if the field never blurred', () => {
    const id = start()
    type(id, ['Intro'])
    store().selectLayer(null) // the panel unmounts, taking the field with it
    store().selectLayer(id)
    type(id, ['Intro 2'])
    store().undo()
    expect(name()).toBe('Intro')
  })
})
