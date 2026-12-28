import { fontFileFor } from '../../shared/fonts'
import {
  clipSpeed,
  type Clip,
  type ClipRecipe,
  type CropRect,
  type TextOverlay,
  type WatermarkSpec,
  type ColorGrade
} from '../../shared/clip'
import type { PlatformPreset } from './presets'
import { escapeSubtitlesPath } from '../../shared/captions'
import { shortFormPlatforms, watermarkOffset } from '../../shared/safeZone'

export interface SourceDimensions {
  width: number
  height: number
}

/**
 * M4 fix (round 15): force an integer to the nearest even value, rounding
 * down. yuv420p chroma subsampling requires even W/H/X/Y in crop filters,
 * and libx264 in strict mode refuses odd dimensions outright. Math.round
 * + raw value let an odd result through before — e.g. a 1081-px crop
 * height failed at runtime far from the source-of-truth here.
 *
 * Implementation: `n & ~1` clears the low bit. For negatives this rounds
 * toward -∞ (-1 → -2), which is fine for the only consumer that sees a
 * negative (the Math.max(0, …) clamp below) — and exported for tests.
 */
export function even(n: number): number {
  if (!Number.isFinite(n)) return 0
  return Math.trunc(n) & ~1
}

/**
 * T-107: libx264 with yuv420p refuses an odd-sized frame ("width not divisible
 * by 2"), and window captures are often odd. Every graph that would otherwise
 * hand libx264 the source's own size starts with this stage. It crops the one
 * spare row or column instead of scaling: resampling 641 px to 640 would
 * soften every letter of a screen capture to save one edge line.
 */
export const EVEN_DIMENSIONS_FILTER = 'crop=trunc(iw/2)*2:trunc(ih/2)*2'

/**
 * T-107: user text never enters a filter graph. drawtext reads it from a file
 * (`textfile=`), and `expansion=none` prints `%` and `\` as typed, so no
 * character can end a quoted value or be expanded. The builder stays pure: the
 * caller owns the file and returns its path.
 */
export type TextFileFor = (text: string) => string

const noTextFile: TextFileFor = () => {
  throw new Error('buildVideoFilter: this clip has text but no textFile writer was given')
}

/** The `textfile=` options for `text`; only the PATH needs filter escaping. */
function textSource(text: string, textFile: TextFileFor): string {
  // A stray carriage return would be drawn as a glyph, so lines end in \n.
  const file = textFile(text.replace(/\r\n?/g, '\n'))
  return `textfile=${escapeSubtitlesPath(file)}:expansion=none`
}

export const __testing__ = { safeOverlaySize, safeOverlayColor }

/** The user's manual crop as an even-pixel rectangle of the source. */
export function manualCropRegion(
  crop: CropRect,
  source: SourceDimensions
): { w: number; h: number; x: number; y: number } {
  // M4 fix (round 15): force every crop dimension to an even integer so
  // yuv420p subsampling and libx264 strict-mode both accept the output.
  return {
    w: Math.max(2, even(crop.w * source.width)),
    h: Math.max(2, even(crop.h * source.height)),
    x: Math.max(0, even(crop.x * source.width)),
    y: Math.max(0, even(crop.y * source.height))
  }
}

/** Where a side-to-side cut sits (Reframe's three positions). */
export type CropStrip = 'left' | 'center' | 'right'
const STRIP_OFFSET: Record<CropStrip, number> = { left: 0.15, center: 0.5, right: 0.85 }

/**
 * The crop (centered unless `strip` says otherwise) that brings `source` (the frame in front of this stage:
 * the whole video, or the user's manual crop of it — T-83) to `targetAspect`,
 * or '' when it is already there.
 */
function autoCropForAspect(
  source: SourceDimensions,
  targetAspect: number,
  strip: CropStrip
): string {
  const sourceAspect = source.width / source.height
  if (Math.abs(sourceAspect - targetAspect) < 0.01) return ''
  // M4 fix (round 15): even() at every assignment site. Source dims are
  // also forced even since libx264 won't accept odd input either.
  const evenSourceW = even(source.width)
  const evenSourceH = even(source.height)
  if (sourceAspect > targetAspect) {
    const cropW = even(source.height * targetAspect)
    const cropX = Math.max(0, even((source.width - cropW) * STRIP_OFFSET[strip]))
    return `crop=${cropW}:${evenSourceH}:${cropX}:0`
  }
  const cropH = even(source.width / targetAspect)
  const cropY = Math.max(0, even((source.height - cropH) / 2))
  return `crop=${evenSourceW}:${cropH}:0:${cropY}`
}

/**
 * The crop-is-the-new-frame stages (T-83, T-96): the filters that take
 * `source` to the frame an output is made from. ONE implementation, reached
 * through `buildVideoFilter` below (platform export, Compile, Reframe, GIF)
 * and by the thumbnail grab (frame.ts), so "what a manual crop means" cannot
 * be decided three ways, which is how Compile and GIF came to ignore it (the
 * same family as T-82's `keepExpression`).
 *
 * Chain: the user's crop (when `cropRect` is set), then — when `targetAspect`
 * is given — a centered cut of THAT frame to the output's shape. The crop says
 * what the content is; the output then takes a cut of it to reach its own
 * shape, so the `scale` that follows only ever resizes and never changes the
 * aspect. With no crop the whole source is the frame (the same call, one
 * fewer stage), so the no-crop path and the cropped one are one code path.
 * `targetAspect: null` is "keep the crop's own shape".
 *
 * Every crop dimension and offset is an even integer (yuv420p, libx264), and a
 * frame that is already the target's shape adds no second stage.
 */
export function cropToFrame(
  cropRect: CropRect | null | undefined,
  source: SourceDimensions,
  targetAspect: number | null,
  strip: CropStrip = 'center'
): string[] {
  const stages: string[] = []
  let frame = source
  if (cropRect) {
    const region = manualCropRegion(cropRect, source)
    stages.push(`crop=${region.w}:${region.h}:${region.x}:${region.y}`)
    frame = { width: region.w, height: region.h }
  }
  if (targetAspect !== null) {
    const cut = autoCropForAspect(frame, targetAspect, strip)
    if (cut) stages.push(cut)
  }
  return stages
}

function scaleFilter(preset: PlatformPreset): string {
  // T-65: `setsar=1` is load-bearing, not decoration — same rule T-12 fixed
  // in runReframe and concat.ts already carried. `scale` preserves the
  // SOURCE display aspect, and `autoCropForAspect` above can only snap to
  // even pixels (1080x606 for a 16:9 target off a 1080x1920 source is
  // 1.782:1, not 1.778:1). Without this, ffmpeg banks that ~0.25% as
  // SAR 405:404, and every player stretches the "1920x1080" upload back to
  // 1.782:1. Every crop-then-scale graph in this app ends in setsar=1.
  return `scale=${preset.width}:${preset.height}:flags=lanczos,setsar=1`
}

/** Allowed hex-color form for an overlay (`#RRGGBB` or `RRGGBB`). */
const OVERLAY_COLOR_RE = /^#?[0-9A-Fa-f]{6}$/
const OVERLAY_SIZE_MIN = 8
const OVERLAY_SIZE_MAX = 512
const OVERLAY_SIZE_FALLBACK = 48

/**
 * Coerce an overlay font size to a clamped finite integer. A malicious
 * project file can carry `sizePx: NaN` or an injection string — never
 * interpolate it raw into the filter graph.
 */
function safeOverlaySize(sizePx: unknown): number {
  if (typeof sizePx !== 'number' || !Number.isFinite(sizePx)) {
    return OVERLAY_SIZE_FALLBACK
  }
  const clamped = Math.min(OVERLAY_SIZE_MAX, Math.max(OVERLAY_SIZE_MIN, sizePx))
  return Math.round(clamped)
}

/**
 * Validate an overlay color. Returns the original value when it is a
 * well-formed hex color (preserving FFmpeg's existing accepted behavior),
 * otherwise falls back to a safe default. Defends against a `colorHex`
 * crafted to inject FFmpeg filter directives (e.g. `white,movie=...`).
 */
function safeOverlayColor(colorHex: unknown): string {
  if (typeof colorHex === 'string' && OVERLAY_COLOR_RE.test(colorHex)) {
    return colorHex
  }
  return 'white'
}

/**
 * TWO TIMEBASES, ONE FIELD (T-74) — the seam where a stored overlay time
 * becomes a filter-graph time.
 *
 * `overlay.startSec` / `overlay.endSec` are SOURCE-absolute seconds. That is
 * what `TextOverlayEditor` shows in its Time fields, what it defaults a new
 * overlay to (`clip.startSec` -> `clip.endSec`), and what every saved
 * project on disk already holds — so the storage stays absolute and the
 * conversion happens here instead.
 *
 * `drawtext`'s `enable` expression is evaluated against the frame's own PTS
 * as it arrives at this filter, and two things ahead of it move that clock:
 *
 *   - `runExportJob` passes `-ss` BEFORE `-i` (input seeking), so the first
 *     frame of the clip reaches the graph at t=0, not at `clip.startSec`;
 *   - `setpts=PTS/speed`, which `buildVideoFilter` puts at the head of the
 *     chain whenever the clip is sped up or slowed down.
 *
 * Hence `t_graph = (t_source - clip.startSec) / speed`. Emitting the raw
 * source-absolute numbers — what this did before T-74 — showed the overlay
 * `clip.startSec` seconds late, and not at all once the clip started later
 * than it was long. Only a clip starting at 0.00 ever behaved as promised.
 *
 * Deliberately unclamped: an overlay window that opens before the clip maps
 * to a negative start, and `between()` simply matches from t=0 — the visible
 * half of the window, which is the right answer. One that closes before the
 * clip maps to two negatives and never matches, which is also right.
 */
function graphSeconds(sourceSec: number, clipStartSec: number, speed: number): number {
  return (sourceSec - clipStartSec) / speed
}

/**
 * PER-PLATFORM CAVEAT (drawtext — this filter and `watermarkFilter` below,
 * the app's only two users of it): ffmpeg-static ships binaries from
 * DIFFERENT upstream builders per platform, exactly as the mpegts note in
 * shared/mediaFormats.ts describes. The linux x64 binary (johnvansickle
 * 7.0.2-static) is compiled without libfreetype and therefore has NO
 * `drawtext` filter — any export carrying a text overlay or a watermark
 * dies at graph init with "No such filter: 'drawtext'". The win32 x64
 * binary (gyan.dev 6.1.1), the one that ships in the product, has it.
 *
 * Consequence: these two features work in the shipped Windows app and
 * cannot run at all in linux dev runs, so their PIXELS are only assertable
 * on win32. Layer 5 gates that coverage by platform (the T-51 block in
 * tests/integration/media.spec.ts) and the release workflow — windows-
 * latest — runs `npm run test:media` so it actually executes; a linux pin
 * in the same block fails if ffmpeg-static ever gains the filter, which is
 * what forces the gate to be lifted instead of left to rot.
 *
 * The hardcoded C:/Windows font paths below are the second half of the same
 * Windows-only assumption (known-and-accepted in LESSONS_LEARNED): bundle a
 * font before any cross-platform build.
 */
function drawTextFilter(
  overlay: TextOverlay,
  preset: PlatformPreset,
  clipStartSec: number,
  speed: number,
  textFile: TextFileFor
): string {
  const fontPath = fontFileFor(overlay.font)
  const x = Math.round(overlay.x * preset.width)
  const y = Math.round(overlay.y * preset.height)
  const text = textSource(overlay.text, textFile)
  const fontSize = safeOverlaySize(overlay.sizePx)
  const fontColor = safeOverlayColor(overlay.colorHex)
  const from = graphSeconds(overlay.startSec, clipStartSec, speed).toFixed(3)
  const to = graphSeconds(overlay.endSec, clipStartSec, speed).toFixed(3)
  return `drawtext=fontfile='${fontPath}':${text}:fontsize=${fontSize}:fontcolor=${fontColor}:x=${x}:y=${y}:enable='between(t,${from},${to})'`
}

function colorGradeFilter(g: ColorGrade): string | null {
  const parts: string[] = []
  const eqParts: string[] = []
  if (g.brightness !== 0) eqParts.push(`brightness=${g.brightness.toFixed(3)}`)
  if (g.contrast !== 1) eqParts.push(`contrast=${g.contrast.toFixed(3)}`)
  if (g.saturation !== 1) eqParts.push(`saturation=${g.saturation.toFixed(3)}`)
  if (eqParts.length) parts.push(`eq=${eqParts.join(':')}`)
  if (g.temperature !== 0) {
    const t = g.temperature
    if (t > 0) {
      parts.push(`colorbalance=rs=${(t * 0.4).toFixed(3)}:bs=${(-t * 0.3).toFixed(3)}`)
    } else {
      parts.push(`colorbalance=rs=${(t * 0.3).toFixed(3)}:bs=${(-t * 0.4).toFixed(3)}`)
    }
  }
  return parts.length > 0 ? parts.join(',') : null
}

function autoZoomFilter(preset: PlatformPreset): string {
  // Subtle 1.05× zoom that pulses gently — purely a streamer aesthetic.
  //
  // Round 18: two bugs fixed here, both caught by the real-ffmpeg
  // integration layer. (1) zoompan's expression evaluator has no `t`
  // variable — the correct name is `time` — so every autoZoom export
  // failed with an encoder error. (2) `s` was hardcoded to hd1080,
  // which would have resized portrait (TikTok/Reels) output back to
  // 1920x1080 landscape. zoompan defaults its output size to hd720
  // when `s` is omitted, so it must always be set to the preset dims.
  //
  // T-107: zoompan restamps its output at 25 fps unless told otherwise, so a
  // 30 fps clip ran 20% long against its own audio. `fps=` in front makes the
  // input regular (VFR captures) and zoompan is told the same rate; x/y keep
  // the zoom on the centre rather than the top-left corner.
  const zoom = `z='1.0+0.05*abs(sin(time*0.6))':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`
  return `fps=${preset.fps},zoompan=${zoom}:d=1:s=${preset.width}x${preset.height}:fps=${preset.fps}`
}

function hypeShakeFilter(): string {
  // Mild jitter (~3 px) that activates briefly. Cheap approximation of a hype-shake.
  return `crop=iw-6:ih-6:'3+3*sin(2*PI*t*8)':'3+3*cos(2*PI*t*9)'`
}

/**
 * The watermark graph. Subject to the PER-PLATFORM CAVEAT on
 * `drawTextFilter` above: this string only renders on win32, and its pixels
 * are pinned by the win32-gated T-51 tests in the Layer 5 suite (all four
 * corners, against a control render of the same source).
 */
function watermarkFilter(
  spec: WatermarkSpec,
  preset: PlatformPreset,
  textFile: TextFileFor
): string {
  const fontPath = 'C\\:/Windows/Fonts/arialbd.ttf'
  const fontSize = Math.max(12, Math.round((spec.fontSizePct / 100) * preset.height))
  const text = textSource(spec.text, textFile)
  // T-139: clear of the buttons and caption the short-form apps draw on top.
  const offset = watermarkOffset(
    spec.position,
    preset.coveredBy ?? shortFormPlatforms([preset]),
    preset.width,
    preset.height
  )
  const x = spec.position.endsWith('left') ? `${offset.x}` : `w-tw-${offset.x}`
  const y = spec.position.startsWith('top') ? `${offset.y}` : `h-th-${offset.y}`
  const alpha = Math.max(0, Math.min(1, spec.opacity)).toFixed(2)
  return `drawtext=fontfile='${fontPath}':${text}:fontsize=${fontSize}:fontcolor=white@${alpha}:x=${x}:y=${y}:box=1:boxcolor=black@${(Number(alpha) * 0.4).toFixed(2)}:boxborderw=8`
}

export function buildVideoFilter(
  clip: ClipRecipe & Partial<Clip>,
  preset: PlatformPreset,
  source: SourceDimensions,
  watermark?: WatermarkSpec | null,
  textFile: TextFileFor = noTextFile,
  strip: CropStrip = 'center',
  captions?: { srtPath: string; forceStyle: string }
): string {
  const parts: string[] = []
  const speed = clipSpeed(clip)
  if (speed !== 1) parts.push(`setpts=PTS/${speed.toFixed(4)}`)
  // T-148: sped up, frames arrive faster than the file keeps them. Left to
  // `-r`, the picture runs up to two frames behind the sound; `fps` drops the
  // extra ones here, before the costly steps. `preset.fps` must be the file's.
  if (speed > 1) parts.push(`fps=${preset.fps}`)
  // T-83 — the manual crop is the new SOURCE FRAME, not the final picture
  // (see `cropToFrame` for the chain and why). Before this, a manual crop
  // skipped the aspect step and `scale` forced the preset's exact WxH on
  // whatever shape the user had drawn: a 4:3 crop exported to Reels came out
  // 2.4x too tall, on every ticked platform at once.
  parts.push(...cropToFrame(clip.cropRect, source, preset.aspectRatio, strip))
  if (clip.hypeShake) parts.push(hypeShakeFilter())
  parts.push(scaleFilter(preset))
  if (clip.colorGrade) {
    const cg = colorGradeFilter(clip.colorGrade)
    if (cg) parts.push(cg)
  }
  if (clip.autoZoom) parts.push(autoZoomFilter(preset))
  for (const overlay of clip.textOverlays) {
    // `speed` is passed because `setpts` above already divided the graph's
    // clock by it — see the timebase note on drawTextFilter.
    parts.push(drawTextFilter(overlay, preset, clip.startSec, speed, textFile))
  }
  if (watermark && watermark.text.trim()) {
    parts.push(watermarkFilter(watermark, preset, textFile))
  }
  // T-118: last, so the text is sized for the output and nothing crops it.
  // The SRT must already be on the clip's clock (see runExportJob).
  if (captions) {
    parts.push(
      `subtitles=${escapeSubtitlesPath(captions.srtPath)}:force_style='${captions.forceStyle}'`
    )
  }
  return parts.join(',')
}

/**
 * T-129 — the facecam in the top third, the game below it, both cut from the
 * same frame. Reframe and, for 9:16 files, platform export (T-138) use it. Each box is cut to its slot's shape before it is scaled, so
 * nothing is stretched or letterboxed. The clip's recipe then runs on the
 * stacked frame through `buildVideoFilter`: text and the watermark keep their
 * place on the 9:16 output, and colour, speed and effects cover both halves.
 * The clip's manual crop is not used; the two boxes are the framing.
 */
export function buildStackedFilter(
  clip: ClipRecipe & Pick<Clip, 'name'>,
  preset: PlatformPreset,
  source: SourceDimensions,
  boxes: { facecam: CropRect; gameplay: CropRect },
  watermark?: WatermarkSpec | null,
  textFile?: TextFileFor,
  captions?: { srtPath: string; forceStyle: string }
): string {
  const { width, height } = preset
  const topHeight = even(height / 3)
  const slot = (rect: CropRect, h: number): string =>
    [...cropToFrame(rect, source, width / h), `scale=${width}:${h}:flags=lanczos`, 'setsar=1'].join(
      ','
    )
  const recipe = buildVideoFilter(
    { ...clip, cropRect: null },
    preset,
    { width, height },
    watermark,
    textFile,
    'center',
    captions
  )
  return [
    'split=2[cam][game]',
    `[cam]${slot(boxes.facecam, topHeight)}[top]`,
    `[game]${slot(boxes.gameplay, height - topHeight)}[bottom]`,
    `[top][bottom]vstack,${recipe}`
  ].join(';')
}

export function buildAudioSpeedFilter(speed: number): string {
  if (!Number.isFinite(speed) || speed <= 0 || speed === 1) return ''
  // atempo accepts 0.5-2.0; chain for larger ratios
  const chain: string[] = []
  let remaining = speed
  while (remaining > 2) {
    chain.push('atempo=2')
    remaining /= 2
  }
  while (remaining < 0.5) {
    chain.push('atempo=0.5')
    remaining /= 0.5
  }
  if (Math.abs(remaining - 1) > 0.001) {
    chain.push(`atempo=${remaining.toFixed(4)}`)
  }
  return chain.join(',')
}

/**
 * The one `-af` of a video export (T-131): the speed change first, then the
 * levelling, so loudness is measured on the audio that is written. '' = no
 * `-af`. loudnorm works at 192 kHz, so a caller that levels also sets `-ar`.
 */
export function buildExportAudioFilter(speed: number, evenVolume?: boolean): string {
  return [buildAudioSpeedFilter(speed), evenVolume ? EVEN_VOLUME_FILTER : '']
    .filter(Boolean)
    .join(',')
}

/** -14 LUFS is what TikTok, Reels and Shorts play at. Single pass. */
export const EVEN_VOLUME_FILTER = 'loudnorm=I=-14:TP=-1.5:LRA=11'
