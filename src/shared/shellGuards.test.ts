import { describe, it, expect } from 'vitest'
import { isSamePage, zoomLevelForKey } from './shellGuards'

const app = 'file:///C:/Users/A%20B/Temp/app.asar/out/renderer/index.html'

describe('isSamePage', () => {
  it('allows the app to reload itself on any studio', () => {
    expect(isSamePage(`${app}#/video`, `${app}#/audio`)).toBe(true)
    expect(isSamePage('http://localhost:5173/', 'http://localhost:5173/#/record')).toBe(true)
  })

  it('refuses every other document', () => {
    expect(isSamePage('file:///C:/Users/A%20B/Videos/clip.mp4', app)).toBe(false)
    expect(isSamePage('https://example.com/index.html', app)).toBe(false)
    expect(isSamePage('http://localhost:5174/', 'http://localhost:5173/')).toBe(false)
    expect(isSamePage('not a url', app)).toBe(false)
  })
})

const key = (
  k: string,
  over: Partial<{ type: string; control: boolean; meta: boolean; alt: boolean }> = {}
) => ({ type: 'keyDown', key: k, control: true, meta: false, alt: false, ...over })

describe('zoomLevelForKey', () => {
  it('zooms in, out and back to normal', () => {
    expect(zoomLevelForKey(key('='), 0)).toBe(0.5)
    expect(zoomLevelForKey(key('+'), 1)).toBe(1.5)
    expect(zoomLevelForKey(key('-'), 0)).toBe(-0.5)
    expect(zoomLevelForKey(key('0'), 2)).toBe(0)
    expect(zoomLevelForKey(key('=', { control: false, meta: true }), 0)).toBe(0.5)
  })

  it('stops at the limits', () => {
    expect(zoomLevelForKey(key('='), 3)).toBe(3)
    expect(zoomLevelForKey(key('-'), -2)).toBe(-2)
  })

  it('leaves every other key alone', () => {
    expect(zoomLevelForKey(key('z'), 0)).toBeNull()
    expect(zoomLevelForKey(key('=', { control: false }), 0)).toBeNull()
    expect(zoomLevelForKey(key('=', { type: 'keyUp' }), 0)).toBeNull()
    // AltGr arrives as Ctrl+Alt and types characters on many layouts.
    expect(zoomLevelForKey(key('0', { alt: true }), 0)).toBeNull()
  })
})
