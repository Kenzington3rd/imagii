import { describe, it, expect } from 'vitest'
import { parseChatLog, parseTimestampToSec , findChatSpikes } from './chatLog'

describe('parseTimestampToSec', () => {
  it('parses [hh:mm:ss] form', () => {
    expect(parseTimestampToSec('00:01:30')).toBe(90)
    expect(parseTimestampToSec('01:00:00')).toBe(3600)
  })
  it('parses [mm:ss] form', () => {
    expect(parseTimestampToSec('05:30')).toBe(330)
    expect(parseTimestampToSec('00:42')).toBe(42)
  })
  it('parses fractional seconds (dot or comma)', () => {
    expect(parseTimestampToSec('00:01.500')).toBeCloseTo(1.5, 6)
    expect(parseTimestampToSec('00:01,500')).toBeCloseTo(1.5, 6)
    expect(parseTimestampToSec('00:01.5')).toBeCloseTo(1.5, 6)
  })
  it('returns 0 on empty or unparseable input', () => {
    expect(parseTimestampToSec('')).toBe(0)
    expect(parseTimestampToSec('not a timestamp')).toBe(0)
  })
})

describe('parseChatLog', () => {
  it('parses [mm:ss] username: message format', () => {
    const log = '[0:30] viewer1: hello\n[0:31] viewer2: world'
    const messages = parseChatLog(log)
    expect(messages).toHaveLength(2)
    expect(messages[0]).toEqual({ tSec: 30, text: 'hello' })
    expect(messages[1]).toEqual({ tSec: 31, text: 'world' })
  })

  it('parses <username> bracket format', () => {
    const log = '[1:15] <user> POG'
    const messages = parseChatLog(log)
    expect(messages).toEqual([{ tSec: 75, text: 'POG' }])
  })

  it('skips malformed lines silently', () => {
    const log = [
      '[0:30] viewer1: keep this',
      '<no timestamp here>',
      'just a line of text',
      '[0:31] viewer2: keep this too'
    ].join('\n')
    const messages = parseChatLog(log)
    expect(messages).toHaveLength(2)
  })

  it('skips empty messages', () => {
    const log = '[0:30] viewer1:   \n[0:31] viewer2: real'
    const messages = parseChatLog(log)
    expect(messages).toHaveLength(1)
    expect(messages[0]?.text).toBe('real')
  })
})

/** Ten-second buckets: one quiet message each, then a burst in the buckets named. */
function burstsAt(...starts: number[]): { tSec: number; text: string }[] {
  const msgs = Array.from({ length: 30 }, (_, i) => ({ tSec: i * 10 + 1, text: 'quiet' }))
  for (const start of starts) {
    for (let i = 0; i < 12; i++) msgs.push({ tSec: start + 2, text: 'POG' })
  }
  return msgs
}

describe('findChatSpikes merging (T-113)', () => {
  it('merges neighbouring spikes at the default padding and runs to the later one', () => {
    const found = findChatSpikes(burstsAt(100, 110), 10, 15)
    expect(found.map((s) => [s.bucketStart, s.endSec])).toEqual([[85, 135]])
    expect(found[0]?.count).toBe(26)
  })

  it('merges a gap no wider than the padding, and keeps a wider one apart', () => {
    expect(findChatSpikes(burstsAt(100, 120), 10, 15)).toHaveLength(1)
    expect(findChatSpikes(burstsAt(100, 130), 10, 15)).toHaveLength(2)
  })

  it('keeps a 2 s minimum gap when the padding is zero', () => {
    const found = findChatSpikes(burstsAt(100, 110), 10, 0)
    expect(found.map((s) => [s.bucketStart, s.endSec])).toEqual([[100, 120]])
  })

  it('a lone spike spans its window plus the padding on both sides', () => {
    expect(findChatSpikes(burstsAt(100), 10, 15).map((s) => [s.bucketStart, s.endSec])).toEqual([
      [85, 125]
    ])
  })
})
