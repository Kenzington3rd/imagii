import { describe, it, expect } from 'vitest'
import { jsxElements, where } from './jsxElements'

/**
 * T-116: a text box on a card had no border (1.06:1 against it). Every field
 * takes the shared `.input` class, which carries the `ink-dim` border.
 * Checkboxes, radios, sliders, colour wells and file pickers are native
 * controls tinted by `accent-color` instead.
 */
const NATIVE = /^"(checkbox|radio|range|color|file)"$/
const HAS_INPUT_CLASS = /(^|[\s"'`{])input($|[\s"'`}])/

const fields = jsxElements().filter(
  (e) => ['input', 'select', 'textarea'].includes(e.tag) && !NATIVE.test(e.attrs.type ?? '')
)

describe('every text field and select takes the shared .input class', () => {
  it('the scanner sees the fields', () => {
    expect(fields.length).toBeGreaterThan(30)
  })

  it('no bare <input>, <select> or <textarea>', () => {
    expect(fields.filter((e) => !HAS_INPUT_CLASS.test(e.attrs.className ?? '')).map(where)).toEqual([])
  })
})
