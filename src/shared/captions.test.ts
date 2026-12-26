import { describe, it, expect } from 'vitest'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import {
  ASS_PLAY_RES_Y,
  CAPTION_STYLE_PRESETS,
  alignmentForPosition,
  buildForceStyle,
  captionsSkippedMessage,
  kitCaptionsOutcomeMessage,
  hexToAssColor,
  isValidCaptionStyle,
  rechunkSrt,
  burnInDoneMessage,
  captionPhaseLabel,
  captionsReadyMessage,
  captionSizeReadout,
  DEFAULT_CAPTION_STYLE,
  escapeSubtitlesPath,
  isShiftedSrtName,
  shiftedSrtPath,
  shiftSrtToRange,
  tsToSeconds,
  type CaptionsProgress
} from './captions'

describe('tsToSeconds — variable-length fractional seconds (Phase 2.13)', () => {
  it('handles standard 3-digit fractions', () => {
    expect(tsToSeconds('00:00:01,500')).toBeCloseTo(1.5, 6)
    expect(tsToSeconds('00:00:01.500')).toBeCloseTo(1.5, 6)
    expect(tsToSeconds('00:00:00,000')).toBeCloseTo(0, 6)
  })

  it('handles 1-digit fractions (Whisper edge case that was broken)', () => {
    // Old code did Number('5') / 1000 = 0.005 — silently 100x too small.
    // New code: parseFloat('0.5') = 0.5.
    expect(tsToSeconds('00:00:01,5')).toBeCloseTo(1.5, 6)
    expect(tsToSeconds('00:00:01.5')).toBeCloseTo(1.5, 6)
  })

  it('handles 2-digit fractions', () => {
    expect(tsToSeconds('00:00:01,50')).toBeCloseTo(1.5, 6)
  })

  it('handles 4+ digit fractions', () => {
    expect(tsToSeconds('00:00:01,1234')).toBeCloseTo(1.1234, 6)
    expect(tsToSeconds('00:00:01,500000')).toBeCloseTo(1.5, 6)
  })

  it('combines hours, minutes, seconds, and fractional', () => {
    expect(tsToSeconds('01:02:03,500')).toBeCloseTo(3723.5, 6)
    expect(tsToSeconds('10:00:00,000')).toBeCloseTo(36000, 6)
  })

  it('returns 0 on unparseable input', () => {
    expect(tsToSeconds('')).toBe(0)
    expect(tsToSeconds('not a timestamp')).toBe(0)
    expect(tsToSeconds('1:2:3')).toBe(0) // missing fractional separator
  })
})

describe('escapeSubtitlesPath — two parsers, two rounds of escaping (round 18)', () => {
  // The values here are what real ffmpeg accepted in the Layer 5 block
  // 'subtitles path escaping (real ffmpeg)'; this pins the string shape.
  it('leaves a plain posix path alone', () => {
    expect(escapeSubtitlesPath('/tmp/captions/clip.srt')).toBe('/tmp/captions/clip.srt')
  })

  it('escapes filtergraph and option separators twice, and spaces once', () => {
    expect(escapeSubtitlesPath("/a/Sam's, [x].srt")).toBe("/a/Sam\\\\\\'s\\\\\\,\\ \\\\\\[x\\\\\\].srt")
  })

  it('normalises backslashes and escapes a Windows drive colon', () => {
    expect(escapeSubtitlesPath('C:\\Users\\me\\a.srt')).toBe('C\\\\\\:/Users/me/a.srt')
  })
})

describe('shiftSrtToRange — the SRT on the clip clock (T-81)', () => {
  // A source-clock SRT around a clip cut from 10 s to 20 s.
  const cue = (n: number, from: string, to: string, text: string): string =>
    `${n}\n${from} --> ${to}\n${text}\n`

  it('moves a cue inside the range by -startSec', () => {
    const out = shiftSrtToRange(cue(1, '00:00:12,000', '00:00:14,500', 'hello there'), 10, 20)
    expect(out).toBe('1\n00:00:02,000 --> 00:00:04,500\nhello there\n')
  })

  it('drops a cue wholly before the range', () => {
    expect(shiftSrtToRange(cue(1, '00:00:01,000', '00:00:03,000', 'early'), 10, 20)).toBe('')
  })

  it('drops a cue wholly after the range', () => {
    expect(shiftSrtToRange(cue(1, '00:00:25,000', '00:00:27,000', 'late'), 10, 20)).toBe('')
  })

  it('drops a cue that only touches an edge (zero visible length)', () => {
    expect(shiftSrtToRange(cue(1, '00:00:08,000', '00:00:10,000', 'ends at open'), 10, 20)).toBe('')
    expect(shiftSrtToRange(cue(1, '00:00:20,000', '00:00:22,000', 'starts at close'), 10, 20)).toBe('')
  })

  it('clamps a cue straddling the start to 00:00:00,000', () => {
    const out = shiftSrtToRange(cue(1, '00:00:08,500', '00:00:11,250', 'opening'), 10, 20)
    expect(out).toBe('1\n00:00:00,000 --> 00:00:01,250\nopening\n')
  })

  it('clamps a cue straddling the end to the clip length', () => {
    const out = shiftSrtToRange(cue(1, '00:00:18,000', '00:00:23,000', 'closing'), 10, 20)
    expect(out).toBe('1\n00:00:08,000 --> 00:00:10,000\nclosing\n')
  })

  it('keeps a cue that spans the whole range, clamped on both sides', () => {
    const out = shiftSrtToRange(cue(1, '00:00:05,000', '00:00:30,000', 'long'), 10, 20)
    expect(out).toBe('1\n00:00:00,000 --> 00:00:10,000\nlong\n')
  })

  it('drops a zero-length cue even inside the range', () => {
    expect(shiftSrtToRange(cue(1, '00:00:12,000', '00:00:12,000', 'blink'), 10, 20)).toBe('')
  })

  it('returns an empty string when no cue survives, and for an empty file', () => {
    expect(shiftSrtToRange('', 10, 20)).toBe('')
    expect(shiftSrtToRange('\n\n', 10, 20)).toBe('')
  })

  it('renumbers the survivors from 1 and keeps their order', () => {
    const srt = [
      cue(7, '00:00:01,000', '00:00:02,000', 'dropped'),
      cue(8, '00:00:11,000', '00:00:12,000', 'first kept'),
      cue(9, '00:00:30,000', '00:00:31,000', 'dropped too'),
      cue(10, '00:00:15,000', '00:00:16,000', 'second kept')
    ].join('\n')
    expect(shiftSrtToRange(srt, 10, 20)).toBe(
      '1\n00:00:01,000 --> 00:00:02,000\nfirst kept\n\n' +
        '2\n00:00:05,000 --> 00:00:06,000\nsecond kept\n'
    )
  })

  it('re-serialises timestamps as hh:mm:ss,mmm across hour boundaries', () => {
    // Clip from 1:59:59.5 to 2:00:10: a cue at 2:00:01.007 lands at 1.507 s.
    const out = shiftSrtToRange(cue(1, '02:00:01,007', '02:00:03,070', 'across the hour'), 7199.5, 7210)
    expect(out).toBe('1\n00:00:01,507 --> 00:00:03,570\nacross the hour\n')
    // And a large source offset keeps hours (a clip 40 minutes in, an hour long).
    const late = shiftSrtToRange(cue(1, '01:05:00,000', '01:05:02,000', 'hour two'), 2400, 6000)
    expect(late).toBe('1\n00:25:00,000 --> 00:25:02,000\nhour two\n')
  })

  it('reads variable-length fractions and dot separators, writes three digits', () => {
    const out = shiftSrtToRange(cue(1, '00:00:12.5', '00:00:13,25', 'sloppy stamps'), 10, 20)
    expect(out).toBe('1\n00:00:02,500 --> 00:00:03,250\nsloppy stamps\n')
  })

  it('does not accumulate float error on fractional starts', () => {
    // 0.1 + 0.2 style drift would put this at 00:00:00,299 or ,301.
    const out = shiftSrtToRange(cue(1, '00:00:10,500', '00:00:11,500', 'x'), 10.2, 20)
    expect(out).toBe('1\n00:00:00,300 --> 00:00:01,300\nx\n')
  })

  it('keeps multi-line text verbatim, and handles CRLF and a BOM', () => {
    const crlf =
      '﻿1\r\n00:00:12,000 --> 00:00:13,000\r\nfirst line\r\nsecond line\r\n\r\n' +
      '2\r\n00:00:14,000 --> 00:00:15,000\r\n{\\an8}tagged\r\n'
    expect(shiftSrtToRange(crlf, 10, 20)).toBe(
      '1\n00:00:02,000 --> 00:00:03,000\nfirst line\nsecond line\n\n' +
        '2\n00:00:04,000 --> 00:00:05,000\n{\\an8}tagged\n'
    )
  })

  it('skips a block with no time line, or no text', () => {
    const srt =
      'garbage block with no stamps\n\n' +
      '2\n00:00:12,000 --> 00:00:13,000\n\n' +
      cue(3, '00:00:14,000', '00:00:15,000', 'real')
    expect(shiftSrtToRange(srt, 10, 20)).toBe('1\n00:00:04,000 --> 00:00:05,000\nreal\n')
  })

  it('is the identity (renumbered) for a range that starts at 0 and covers every cue', () => {
    const srt = cue(1, '00:00:00,200', '00:00:01,500', 'a') + '\n' + cue(2, '00:00:01,600', '00:00:02,900', 'b')
    expect(shiftSrtToRange(srt, 0, 3)).toBe(
      '1\n00:00:00,200 --> 00:00:01,500\na\n\n2\n00:00:01,600 --> 00:00:02,900\nb\n'
    )
  })

  it('rejects an invalid range', () => {
    expect(() => shiftSrtToRange('', -1, 5)).toThrow(/startSec/)
    expect(() => shiftSrtToRange('', 5, 5)).toThrow(/endSec/)
    expect(() => shiftSrtToRange('', 0, Number.NaN)).toThrow(/endSec/)
  })
})

describe('shiftedSrtPath / isShiftedSrtName — the temp copy and its sweep agree (T-81)', () => {
  it('names the copy beside the real SRT, and the sweep recognises exactly that name', () => {
    const real = path.join('captions', 'My Stream-1700000000000.srt')
    const copy = shiftedSrtPath(real, randomUUID())
    expect(path.dirname(copy)).toBe(path.dirname(real))
    expect(copy.startsWith(real)).toBe(true)
    expect(isShiftedSrtName(path.basename(copy))).toBe(true)
  })

  it('never mistakes a real transcript for a temp copy, however it is named', () => {
    expect(isShiftedSrtName('My Stream-1700000000000.srt')).toBe(false)
    expect(isShiftedSrtName('clip.srt')).toBe(false)
    expect(isShiftedSrtName('x.srt.clip-notauuid.srt')).toBe(false)
    expect(isShiftedSrtName('x.srt.clip-0a1b2c3d-0000-4000-8000-0123456789ab.txt')).toBe(false)
    // A video called "x.srt.clip-<uuid>.mp4" yields a transcript of its own
    // name plus a timestamp; the UUID must be the whole tail to match.
    expect(isShiftedSrtName('x.srt.clip-0a1b2c3d-0000-4000-8000-0123456789ab-1700000000000.srt')).toBe(false)
  })

  it('refuses an id that the sweep could not recognise', () => {
    expect(() => shiftedSrtPath('a.srt', 'not-a-uuid')).toThrow(/UUID/)
  })
})

/** `key=value,key=value` of a force_style string. */
function styleFields(forceStyle: string): Record<string, string> {
  return Object.fromEntries(forceStyle.split(',').map((kv) => kv.split('=') as [string, string]))
}

describe('buildForceStyle — the size is pixels on the output (T-118)', () => {
  // libass reads lengths against a 288-line script, so the figures below are
  // px * 288 / height, worked by hand.
  const landscape = { width: 1920, height: 1080 }
  const portrait = { width: 1080, height: 1920 }

  it('converts the size for a 1920x1080 and a 1080x1920 output', () => {
    // 64 * 288 / 1080 = 17.07, 64 * 288 / 1920 = 9.6
    expect(styleFields(buildForceStyle(DEFAULT_CAPTION_STYLE, landscape)).FontSize).toBe('17')
    expect(styleFields(buildForceStyle(DEFAULT_CAPTION_STYLE, portrait)).FontSize).toBe('10')
  })

  it('keeps the bottom margin at 10% of a portrait frame and 5% of a landscape one', () => {
    // 54 px * 288 / 1080 = 14.4; 192 px * 288 / 1920 = 28.8
    expect(styleFields(buildForceStyle(DEFAULT_CAPTION_STYLE, landscape)).MarginV).toBe('14')
    expect(styleFields(buildForceStyle(DEFAULT_CAPTION_STYLE, portrait)).MarginV).toBe('29')
  })

  it('uses no margin in the middle, and the outline follows the text size', () => {
    const fields = styleFields(
      buildForceStyle({ ...DEFAULT_CAPTION_STYLE, position: 'middle' }, landscape)
    )
    expect(fields.MarginV).toBe('0')
    expect(fields.Alignment).toBe('10')
    // 64 * 0.07 * 288 / 1080
    expect(fields.Outline).toBe('1.19')
    expect(fields.PrimaryColour).toBe('&H00ffffff&')
    expect(fields.OutlineColour).toBe('&H00000000&')
  })

  it('clamps the size to 24..160 px', () => {
    const size = (fontSize: number): string | undefined =>
      styleFields(buildForceStyle({ ...DEFAULT_CAPTION_STYLE, fontSize }, landscape)).FontSize
    expect(size(4)).toBe('6') // 24 px
    expect(size(900)).toBe('43') // 160 px
  })

  it('accepts every preset, none of them over 110 px', () => {
    for (const preset of CAPTION_STYLE_PRESETS) {
      expect(preset.style.fontSize).toBeLessThanOrEqual(110)
      expect(isValidCaptionStyle(preset.style)).toBe(true)
      expect(buildForceStyle(preset.style, portrait)).toMatch(/FontSize=\d+,/)
    }
  })

  it('pins the script height it converts against', () => {
    expect(ASS_PLAY_RES_Y).toBe(288)
  })

  it('the readout beside the slider names the number as pixels on the export', () => {
    expect(captionSizeReadout(DEFAULT_CAPTION_STYLE.fontSize)).toBe(
      '64 px tall on the exported video'
    )
  })
})

describe('hexToAssColor and alignmentForPosition', () => {
  it('translates RGB hex to ASS BGR with leading alpha 00', () => {
    expect(hexToAssColor('#ff0000')).toBe('&H000000ff&')
    expect(hexToAssColor('#0000ff')).toBe('&H00ff0000&')
    expect(hexToAssColor('123456')).toBe('&H00563412&')
  })

  it('rejects invalid input', () => {
    expect(() => hexToAssColor('not-a-color')).toThrow()
    expect(() => hexToAssColor('#abc')).toThrow()
    expect(() => hexToAssColor('#1234567')).toThrow()
  })

  it('maps to libass INTERNAL alignments, not the numpad values (T-11)', () => {
    expect(alignmentForPosition('bottom')).toBe(2)
    expect(alignmentForPosition('middle')).toBe(10)
    expect(alignmentForPosition('top')).toBe(6)
  })
})

describe('isValidCaptionStyle — the IPC shape check (T-118)', () => {
  it('refuses anything that could write into the filter graph', () => {
    expect(isValidCaptionStyle(DEFAULT_CAPTION_STYLE)).toBe(true)
    for (const bad of [
      null,
      { ...DEFAULT_CAPTION_STYLE, fontSize: '64' },
      { ...DEFAULT_CAPTION_STYLE, fontSize: Number.NaN },
      { ...DEFAULT_CAPTION_STYLE, position: "bottom',movie=x" },
      { ...DEFAULT_CAPTION_STYLE, primaryColor: 'white' },
      { ...DEFAULT_CAPTION_STYLE, outlineColor: undefined }
    ]) {
      expect(isValidCaptionStyle(bad)).toBe(false)
    }
  })
})

describe('rechunkSrt — short cues (T-118)', () => {
  const words = (n: number): string =>
    Array.from({ length: n }, (_, i) => `w${i + 1}`).join(' ')

  it('splits a 14-word cue into 3 cues whose spans tile the original', () => {
    const out = rechunkSrt(`1\n00:00:10,000 --> 00:00:17,000\n${words(14)}\n`)
    const times = [...out.matchAll(/(\S+) --> (\S+)/g)].map((m) => [
      tsToSeconds(m[1]!),
      tsToSeconds(m[2]!)
    ])
    expect(times).toHaveLength(3)
    expect(times[0]![0]).toBe(10)
    expect(times[2]![1]).toBe(17)
    expect(times[0]![1]).toBe(times[1]![0])
    expect(times[1]![1]).toBe(times[2]![0])
    const texts = out.split(/\n\n/).map((b) => b.trim().split('\n')[2]!)
    expect(texts.join(' ')).toBe(words(14))
    expect(Math.max(...texts.map((t) => t.split(' ').length))).toBeLessThanOrEqual(6)
  })

  it('leaves a 5-word cue alone', () => {
    const srt = `1\n00:00:01,000 --> 00:00:02,000\n${words(5)}\n`
    expect(rechunkSrt(srt)).toBe(srt)
  })

  it('keeps CRLF and survives extra blank lines', () => {
    const srt = `\r\n\r\n1\r\n00:00:01,000 --> 00:00:02,000\r\nhi\r\n\r\n\r\n2\r\n00:00:02,000 --> 00:00:04,000\r\n${words(8)}\r\n`
    const out = rechunkSrt(srt)
    expect(out.match(/-->/g)).toHaveLength(3)
    expect(out.replace(/\r\n/g, '')).not.toContain('\n')
    expect(out).toContain('1\r\n00:00:01,000 --> 00:00:02,000\r\nhi\r\n\r\n2\r\n')
  })

  it('rejoins a cue of more than 2 lines, and is stable run twice', () => {
    const once = rechunkSrt('1\n00:00:00,000 --> 00:00:01,000\na\nb\nc\n')
    expect(once).toContain('\na b c\n')
    expect(rechunkSrt(once)).toBe(once)
  })

  it('keeps an empty file empty', () => {
    expect(rechunkSrt('')).toBe('')
  })
})

describe('shiftSrtToRange at an export speed (T-118)', () => {
  it('divides the clip times by the speed', () => {
    const out = shiftSrtToRange('1\n00:00:12,000 --> 00:00:14,000\nhi\n', 10, 20, 2)
    expect(out).toContain('00:00:01,000 --> 00:00:02,000')
  })
})

describe('captionsSkippedMessage (T-118)', () => {
  it('counts the files in plain words', () => {
    expect(captionsSkippedMessage(1)).toBe(
      "No captions fall inside the clip's time range, so 1 file was saved without captions."
    )
    expect(captionsSkippedMessage(3)).toContain('3 files were saved without captions.')
  })
})

describe('kitCaptionsOutcomeMessage (T-123)', () => {
  it('says the captions are in the videos when they were burned in', () => {
    expect(kitCaptionsOutcomeMessage({ burn: true, skippedVideos: 0, noCueInRange: false })).toBe(
      'Captions are burned into the videos, so no separate captions file was added.'
    )
  })

  it('says once that nothing was said, when captions were to be burned in', () => {
    expect(kitCaptionsOutcomeMessage({ burn: true, skippedVideos: 6, noCueInRange: false })).toBe(
      'No captions fall inside this clip, so the videos were saved without them.'
    )
  })

  it('says nothing extra when the captions file was bundled', () => {
    expect(
      kitCaptionsOutcomeMessage({ burn: false, skippedVideos: 0, noCueInRange: false })
    ).toBeNull()
  })

  it('says why there is no captions file when nothing was said', () => {
    expect(kitCaptionsOutcomeMessage({ burn: false, skippedVideos: 0, noCueInRange: true })).toBe(
      'No captions fall inside this clip, so no captions file was added to your Clip Kit.'
    )
  })
})

describe('captionPhaseLabel — plain words for each phase (T-89)', () => {
  const PHASES: Array<[CaptionsProgress['phase'], string]> = [
    ['extracting', 'Extracting audio…'],
    ['transcribing', 'Transcribing…'],
    ['building-srt', 'Building captions…'],
    ['burning-in', 'Burning in…'],
    ['done', 'Done']
  ]

  it.each(PHASES)('%s reads %s', (phase, label) => {
    expect(captionPhaseLabel(phase)).toBe(label)
  })

  it('no label is the raw id', () => {
    for (const [phase] of PHASES) {
      expect(captionPhaseLabel(phase)).not.toBe(phase)
      expect(captionPhaseLabel(phase)).not.toMatch(/-/)
      // The panel used to upper-case the id ("BUILDING-SRT"); a label is
      // sentence case, not a shouted identifier.
      expect(captionPhaseLabel(phase)).toMatch(/^[A-Z][a-z]/)
    }
  })
})

describe('the captions toasts say what happened (T-89)', () => {
  it('a transcription reports lines of caption with the singular handled', () => {
    expect(captionsReadyMessage(0)).toBe('Captions ready (0 lines)')
    expect(captionsReadyMessage(1)).toBe('Captions ready (1 line)')
    expect(captionsReadyMessage(42)).toBe('Captions ready (42 lines)')
    expect(captionsReadyMessage(42)).not.toMatch(/segment/i)
  })

  it('a burn-in that put captions on the picture says so', () => {
    expect(burnInDoneMessage(true)).toBe('Captions burned in')
  })

  it('a burn-in over a range nobody speaks in does NOT claim captions', () => {
    const msg = burnInDoneMessage(false)
    expect(msg).toBe('No captions in this range — exported without captions.')
    expect(msg).not.toMatch(/burned in/i)
  })
})
