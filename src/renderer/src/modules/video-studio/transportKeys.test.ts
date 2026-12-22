import { describe, it, expect } from 'vitest'
import { transportIntent } from './VideoStudio'

const press = (key: string, over: Partial<Parameters<typeof transportIntent>[0]> = {}) =>
  transportIntent({
    key,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    repeat: false,
    tagName: 'BODY',
    inputType: null,
    isContentEditable: false,
    blocked: false,
    ...over
  })

describe('transportIntent (T-113)', () => {
  it('maps the five keys from anywhere that does not own them', () => {
    expect([' ', 'i', 'O', ',', '.'].map((k) => press(k))).toEqual([
      'toggle',
      'in',
      'out',
      'back',
      'forward'
    ])
    expect(press(' ', { tagName: 'DIV' })).toBe('toggle')
    expect(press('a')).toBeNull()
  })

  it('leaves text fields, menus, dialogs and browser shortcuts alone', () => {
    expect(press('i', { tagName: 'INPUT', inputType: 'text' })).toBeNull()
    expect(press('i', { tagName: 'INPUT', inputType: 'number' })).toBeNull()
    expect(press('.', { tagName: 'TEXTAREA' })).toBeNull()
    expect(press('o', { tagName: 'SELECT' })).toBeNull()
    expect(press('o', { isContentEditable: true })).toBeNull()
    expect(press('o', { blocked: true })).toBeNull()
    expect(press('o', { ctrlKey: true })).toBeNull()
  })

  it('gives Space to the control it presses, and keeps the letters working there (T-63)', () => {
    expect(press(' ', { tagName: 'BUTTON' })).toBeNull()
    expect(press(' ', { tagName: 'INPUT', inputType: 'checkbox' })).toBeNull()
    expect(press('i', { tagName: 'BUTTON' })).toBe('in')
    expect(press('i', { tagName: 'INPUT', inputType: 'checkbox' })).toBe('in')
    expect(press(' ', { repeat: true })).toBeNull()
  })
})
