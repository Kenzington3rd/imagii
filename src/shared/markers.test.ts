import { describe, it, expect } from 'vitest'
import {
  markerRanges,
  markersPath,
  parseMarkers,
  serializeMarkers,
  uncoveredMarkers
} from './markers'

describe('markerRanges (T-132)', () => {
  it('is 15 s before to 5 s after each marker', () => {
    expect(markerRanges([30, 100], 200)).toEqual([
      { startSec: 15, endSec: 35 },
      { startSec: 85, endSec: 105 }
    ])
  })
  it('clamps to the start and the end of the file', () => {
    expect(markerRanges([4, 58], 60)).toEqual([
      { startSec: 0, endSec: 9 },
      { startSec: 43, endSec: 60 }
    ])
  })
  it('merges markers whose clips overlap, in time order', () => {
    expect(markerRanges([50, 40, 100], 200)).toEqual([
      { startSec: 25, endSec: 55 },
      { startSec: 85, endSec: 105 }
    ])
  })
  it('gives nothing for no markers, no duration, or a marker far past the end', () => {
    expect(markerRanges([], 60)).toEqual([])
    expect(markerRanges([5], 0)).toEqual([])
    expect(markerRanges([500, Number.NaN, -1], 60)).toEqual([])
  })
})

describe('uncoveredMarkers (T-132)', () => {
  const whole = { name: 'Clip 1', startSec: 0, endSec: 60 }
  it('counts a marker inside the whole-video clip as not clipped yet', () => {
    expect(uncoveredMarkers([10, 40], [whole], 60)).toEqual([10, 40])
  })
  it('drops markers that already sit in a clip', () => {
    const clips = [whole, { name: 'Marker 1', startSec: 0, endSec: 15 }]
    expect(uncoveredMarkers([10, 40], clips, 60)).toEqual([40])
  })
  it('counts a marker clip that spans a short recording', () => {
    expect(uncoveredMarkers([3], [{ name: 'Marker 1', startSec: 0, endSec: 8 }], 8)).toEqual([])
  })
})

describe('markers sidecar text (T-132)', () => {
  it('round-trips', () => {
    expect(parseMarkers(serializeMarkers([1.5, 90]))).toEqual([1.5, 90])
    expect(JSON.parse(serializeMarkers([2]))).toEqual({ version: 1, markers: [2] })
  })
  it('reads anything else as no markers', () => {
    for (const text of ['', 'nope', 'null', '[1]', '{"version":2,"markers":[1]}', '{"version":1}']) {
      expect(parseMarkers(text)).toEqual([])
    }
    expect(parseMarkers('{"version":1,"markers":[3,"4",-1,null]}')).toEqual([3])
  })
  it('sits beside the recording', () => {
    expect(markersPath('/v/take.mp4')).toBe('/v/take.mp4.markers.json')
  })
})
