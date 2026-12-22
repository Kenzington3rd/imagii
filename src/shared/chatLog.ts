import { assert } from './assert'

/**
 * Phase 4B: shared chat-log parser. Used by both ChatHighlightPanel
 * (chat-density-only highlight panel) and the unified highlight scorer.
 *
 * Accepts the common Twitch chat log line format:
 *   [hh:mm:ss] username: message
 *   [mm:ss] username: message
 *   [mm:ss.fff] username: message
 *   [mm:ss,fff] <username> message
 */

export interface ChatMessage {
  tSec: number
  text: string
}

const CHAT_LINE_RE =
  /^\[(\d{1,3}:\d{2}(?::\d{2})?(?:[.,]\d+)?)\]\s*(?:<[^>]+>|[\w-]+:?)\s*(.*)$/

/** Parse a "[hh:mm:ss[.fff]]" or "[mm:ss[.fff]]" timestamp to seconds. */
export function parseTimestampToSec(ts: string): number {
  assert(typeof ts === 'string', 'parseTimestampToSec expects a string')
  if (ts.length === 0) return 0
  let h = 0
  let m = 0
  let s = 0
  let frac = 0
  if (ts.includes(':')) {
    const main = ts.split(/[.,]/)[0] ?? ts
    const segs = main.split(':').map((p) => Number(p) || 0)
    if (segs.length === 3) {
      h = segs[0] ?? 0
      m = segs[1] ?? 0
      s = segs[2] ?? 0
    } else if (segs.length === 2) {
      m = segs[0] ?? 0
      s = segs[1] ?? 0
    }
    if (ts.includes('.') || ts.includes(',')) {
      const fracPart = ts.split(/[.,]/)[1]
      if (fracPart) frac = Number(`0.${fracPart}`)
    }
  } else {
    s = Number(ts) || 0
  }
  return h * 3600 + m * 60 + s + frac
}

/**
 * Parse a chat log into timestamped messages. Power-of-Ten rule 2:
 * the iteration is bounded by the number of input lines.
 */
export function parseChatLog(input: string): ChatMessage[] {
  assert(typeof input === 'string', 'parseChatLog expects a string')
  const lines = input.split(/\r?\n/)
  // Defensive cap so a pathological 100M-line paste can't run unbounded.
  assert(lines.length < 1_000_000, 'chat log too large to parse safely')
  const msgs: ChatMessage[] = []
  for (const line of lines) {
    const match = line.match(CHAT_LINE_RE)
    if (!match) continue
    const ts = match[1]
    if (!ts) continue
    const tSec = parseTimestampToSec(ts)
    const text = match[2]?.trim() ?? ''
    if (text.length === 0) continue
    msgs.push({ tSec, text })
  }
  return msgs
}

export interface ChatSpike {
  /** Where the clip would start: the first burst minus the padding. */
  bucketStart: number
  /** Where it would end: the last burst's window plus the padding. */
  endSec: number
  count: number
  topMessages: string[]
}

/** Bursts this close are one moment even with no padding (T-113). */
const MIN_MERGE_GAP_SEC = 2

/**
 * The bursts of message density in a log: every `bucketSec` window holding at
 * least twice the median (and at least 5) messages. Windows no further apart
 * than `max(padSec, 2)` become one range that runs to the later one's end —
 * measured between the windows themselves, not the padded start (T-113: that
 * comparison could never pass at the default padding).
 */
export function findChatSpikes(
  msgs: ChatMessage[],
  bucketSec: number,
  padSec: number
): ChatSpike[] {
  assert(bucketSec > 0 && padSec >= 0, 'findChatSpikes needs a window and a padding')
  if (msgs.length === 0) return []
  const buckets = new Map<number, ChatMessage[]>()
  for (const m of msgs) {
    const key = Math.floor(m.tSec / bucketSec) * bucketSec
    const arr = buckets.get(key) ?? []
    arr.push(m)
    buckets.set(key, arr)
  }
  if (buckets.size < 3) return []
  const sizes = [...buckets.values()].map((arr) => arr.length).sort((a, b) => a - b)
  const threshold = Math.max((sizes[Math.floor(sizes.length / 2)] ?? 0) * 2, 5)
  const loud = [...buckets.entries()]
    .filter(([, arr]) => arr.length >= threshold)
    .sort((a, b) => a[0] - b[0])

  const maxGap = Math.max(padSec, MIN_MERGE_GAP_SEC)
  const merged: ChatSpike[] = []
  for (const [k, arr] of loud) {
    const last = merged[merged.length - 1]
    const endSec = k + bucketSec + padSec
    if (last && k - (last.endSec - padSec) <= maxGap) {
      last.endSec = endSec
      last.count += arr.length
      last.topMessages.push(...arr.slice(0, 2).map((m) => m.text))
    } else {
      merged.push({
        bucketStart: Math.max(0, k - padSec),
        endSec,
        count: arr.length,
        topMessages: arr.slice(0, 3).map((m) => m.text)
      })
    }
  }
  return merged
    .sort((a, b) => b.count - a.count)
    .slice(0, 12)
    .sort((a, b) => a.bucketStart - b.bucketStart)
}
