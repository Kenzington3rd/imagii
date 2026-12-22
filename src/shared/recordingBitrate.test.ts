import { describe, it, expect } from 'vitest'
import { recordingBitrate } from './recordingBitrate'

describe('recordingBitrate (T-108)', () => {
  it('is 12 Mbps at 1080p30 and 20 Mbps at 1080p60', () => {
    expect(recordingBitrate(1920, 1080, 30)).toBe(12_000_000)
    expect(recordingBitrate(1920, 1080, 60)).toBe(20_000_000)
  })

  it('scales with capture area', () => {
    expect(recordingBitrate(2560, 1440, 30)).toBe(21_333_333)
    expect(recordingBitrate(1280, 720, 60)).toBe(8_888_889)
  })

  it('stays between 4 and 40 Mbps', () => {
    expect(recordingBitrate(640, 360, 30)).toBe(4_000_000)
    expect(recordingBitrate(7680, 4320, 60)).toBe(40_000_000)
  })

  it('assumes 1080p30 for anything the capture track does not report', () => {
    expect(recordingBitrate(undefined, undefined, undefined)).toBe(12_000_000)
    expect(recordingBitrate(0, Number.NaN, -1)).toBe(12_000_000)
  })
})
