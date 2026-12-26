import { assert } from './assert'
import type { CropRect, PlatformId, WatermarkSpec } from './clip'
import { FACECAM_SLOT_ASPECT, type ReframeBoxes } from './reframeLayout'

/**
 * Phase 3.4: pure geometry helpers shared between SafeZoneOverlay (renderer
 * preview) and the export-time pre-flight modal. Keeping this in src/shared
 * means tests can import without pulling React.
 */

/** A rectangle inside a frame, in that frame's own pixel space — source
 *  pixels for a crop, CSS pixels for the on-screen picture rect (T-39). */
export interface CropBox {
  x: number
  y: number
  w: number
  h: number
}

/**
 * Compute the centered crop rectangle that produces the given target aspect
 * ratio inside a source frame. If source is wider than target, crops left/right;
 * if narrower, crops top/bottom.
 *
 * This is also the `object-fit: contain` fit, which is the same geometry read
 * the other way round: the centered rect of a given aspect inside a frame.
 * Player's `useVideoContentRect` uses it to find where a <video> element is
 * actually painting its picture inside its own box (T-39).
 */
export function computeCropBox(
  sourceW: number,
  sourceH: number,
  targetAspect: number
): CropBox {
  assert(sourceW > 0 && sourceH > 0, 'sourceW/H must be positive')
  assert(Number.isFinite(targetAspect) && targetAspect > 0, 'targetAspect must be positive finite')
  const sourceAspect = sourceW / sourceH
  let cropW: number
  let cropH: number
  if (sourceAspect > targetAspect) {
    cropH = sourceH
    cropW = cropH * targetAspect
  } else {
    cropW = sourceW
    cropH = cropW / targetAspect
  }
  const x = (sourceW - cropW) / 2
  const y = (sourceH - cropH) / 2
  return { x, y, w: cropW, h: cropH }
}

/**
 * The frame an export STARTS from (T-83): the whole source, or — when the
 * user drew a manual crop — that crop's rectangle in source pixels.
 *
 * The export pipeline treats a manual crop as the new source frame and cuts
 * each platform's shape out of it (`buildVideoFilter`), so every question the
 * UI asks about a platform's fit — the grid's indicator, the safe-zone
 * pre-flight, the output preview — is a question about THIS frame, not about
 * the file on disk. `crop` is the stored rect (fractions of the source). A
 * rect that is not a usable size (NaN from a hand-edited project) is treated
 * as no crop, since the renderer must not throw while drawing; main clamps the
 * same rect to a 2-px minimum, which is a different failure for a different
 * file.
 */
export function cropFrameSize(
  sourceW: number,
  sourceH: number,
  crop: { w: number; h: number } | null | undefined
): { w: number; h: number } {
  assert(sourceW > 0 && sourceH > 0, 'sourceW/H must be positive')
  if (!crop) return { w: sourceW, h: sourceH }
  const w = Math.max(2, crop.w * sourceW)
  const h = Math.max(2, crop.h * sourceH)
  if (!Number.isFinite(w) || !Number.isFinite(h)) return { w: sourceW, h: sourceH }
  return { w, h }
}

/**
 * The part of the source that ends up in an output of shape `aspect` (T-83),
 * in source pixels: the manual crop's rectangle (or the whole frame when there
 * is none) with the centered cut to `aspect` taken out of it. The same two
 * steps `buildVideoFilter` runs — crop, then cut to the platform's shape —
 * without its even-pixel rounding, since the only reader is a preview canvas.
 */
export function outputSourceRect(
  sourceW: number,
  sourceH: number,
  crop: CropRect | null | undefined,
  aspect: number
): CropBox {
  const frame = cropFrameSize(sourceW, sourceH, crop)
  const offsetX = crop ? crop.x * sourceW : 0
  const offsetY = crop ? crop.y * sourceH : 0
  const fx = Number.isFinite(offsetX) ? Math.max(0, offsetX) : 0
  const fy = Number.isFinite(offsetY) ? Math.max(0, offsetY) : 0
  const cut = computeCropBox(frame.w, frame.h, aspect)
  return { x: fx + cut.x, y: fy + cut.y, w: cut.w, h: cut.h }
}

/**
 * True iff the rectangle `inner` is fully contained within rectangle `outer`.
 * Used to detect when a user's chosen crop would clip another platform's
 * required safe zone — if the platform's centered safe-zone rect is NOT
 * contained in the user's crop, that platform would lose subject framing.
 */
export function rectContains(outer: CropBox, inner: CropBox): boolean {
  // Tolerance accounts for floating-point: 0.5 px of slop on each side.
  const eps = 0.5
  return (
    inner.x >= outer.x - eps &&
    inner.y >= outer.y - eps &&
    inner.x + inner.w <= outer.x + outer.w + eps &&
    inner.y + inner.h <= outer.y + outer.h + eps
  )
}

/**
 * Given the user's chosen crop and a list of additional platform aspect
 * ratios they're also exporting, return the labels that would be clipped —
 * i.e. the platform's centered safe-zone rect doesn't fit inside the crop.
 */
export function findClippedSafeZones(
  sourceW: number,
  sourceH: number,
  userCrop: CropBox,
  otherTargetRatios: ReadonlyArray<{ label: string; aspect: number }>
): string[] {
  assert(otherTargetRatios.length < 100, 'aspect list too long')
  const clipped: string[] = []
  for (const target of otherTargetRatios) {
    const safeZone = computeCropBox(sourceW, sourceH, target.aspect)
    if (!rectContains(userCrop, safeZone)) {
      clipped.push(target.label)
    }
  }
  return clipped
}

/**
 * T-133/T-137 — how much of a 9:16 picture the short-form apps cover with their
 * own tabs and title (top), caption and progress bar (bottom) and buttons
 * (right), as fractions of the frame.
 *
 * These are approximations. No platform publishes pixel values for an ordinary
 * post; the figures follow what the published safe-zone checkers roughly agree
 * on (Socialync, Revid, AdManage, Kapwing, Adaptlypost, read 2026-12-23). The
 * apps change their layouts, so re-check there.
 */
export const PLATFORM_UI_INSETS = {
  tiktok: { name: 'TikTok', possessive: "TikTok's", top: 0.06, bottom: 0.2, right: 0.12 },
  reels: { name: 'Reels', possessive: "Reels'", top: 0.11, bottom: 0.22, right: 0.1 },
  'youtube-shorts': { name: 'Shorts', possessive: "Shorts'", top: 0.15, bottom: 0.3, right: 0.16 }
} as const

export type ShortFormPlatform = keyof typeof PLATFORM_UI_INSETS

/** Where "+ Add text" puts a new overlay: the fraction of the height. */
export const NEW_OVERLAY_Y = 0.6

/** The platforms among these export targets that draw over the picture: a
 *  short-form one, exported tall. Each is listed once. */
export function shortFormPlatforms(
  targets: ReadonlyArray<{ id: PlatformId; aspectRatio: number }>
): ShortFormPlatform[] {
  const found = targets
    .filter((t) => Math.abs(t.aspectRatio - 9 / 16) < 0.01)
    .map((t) => t.id)
    .filter((id): id is ShortFormPlatform => id in PLATFORM_UI_INSETS)
  return [...new Set(found)]
}

/** The part of a 9:16 `frame` the platform leaves uncovered. */
export function uiSafeRect(platform: ShortFormPlatform, frame: CropBox): CropBox {
  const inset = PLATFORM_UI_INSETS[platform]
  return {
    x: frame.x,
    y: frame.y + frame.h * inset.top,
    w: frame.w * (1 - inset.right),
    h: frame.h * (1 - inset.top - inset.bottom)
  }
}

/** The facecam slot's share of the stacked 9:16 frame's height. */
const FACECAM_SLOT_HEIGHT = 9 / 16 / FACECAM_SLOT_ASPECT

export interface StackedGuideFrame {
  slot: keyof ReframeBoxes
  /** The slot's box on the picture. */
  frame: CropBox
  /** The part of it no ticked platform draws over. */
  clear: CropBox
}

/**
 * T-142 — the 9:16 guide of a "Facecam over gameplay" clip. The stacked frame
 * is on screen as the two boxes, so each carries the part of the platforms'
 * bands that falls in its slot: the top band on the facecam, the bottom one on
 * the gameplay, and the right-hand buttons down both. `picture` is the on-screen
 * picture; the rectangles are relative to its top-left corner.
 */
export function stackedGuideFrames(
  boxes: ReframeBoxes,
  picture: { w: number; h: number },
  platforms: readonly ShortFormPlatform[]
): StackedGuideFrame[] {
  const safe = platforms.map((p) => uiSafeRect(p, { x: 0, y: 0, w: 1, h: 1 }))
  const clearW = Math.min(1, ...safe.map((r) => r.w))
  const clearTop = Math.max(0, ...safe.map((r) => r.y))
  const clearBottom = Math.min(1, ...safe.map((r) => r.y + r.h))
  const slots = [
    { slot: 'facecam' as const, from: 0, to: FACECAM_SLOT_HEIGHT },
    { slot: 'gameplay' as const, from: FACECAM_SLOT_HEIGHT, to: 1 }
  ]
  return slots.map(({ slot, from, to }) => {
    const box = boxes[slot]
    const frame = {
      x: box.x * picture.w,
      y: box.y * picture.h,
      w: box.w * picture.w,
      h: box.h * picture.h
    }
    const inSlot = (at: number): number => Math.max(0, Math.min(1, (at - from) / (to - from)))
    const top = inSlot(clearTop)
    const clear = {
      x: frame.x,
      y: frame.y + frame.h * top,
      w: frame.w * clearW,
      h: frame.h * (inSlot(clearBottom) - top)
    }
    return { slot, frame, clear }
  })
}

/** The watermark's gap from the edges of a frame nothing draws over. */
const WATERMARK_PADDING = 20

/**
 * T-139 — how far the watermark sits from the two edges of its corner, in
 * output pixels: the usual padding, plus whatever `platforms` cover on those
 * sides. A file posted to several gets the widest band of each. The corner the
 * user picked never changes.
 */
export function watermarkOffset(
  position: WatermarkSpec['position'],
  platforms: readonly ShortFormPlatform[],
  w: number,
  h: number
): { x: number; y: number } {
  const [vertical, horizontal] = position.split('-') as ['top' | 'bottom', 'left' | 'right']
  const insets = platforms.map((p) => PLATFORM_UI_INSETS[p])
  // Nothing is drawn along the left edge.
  const side = horizontal === 'right' ? Math.max(0, ...insets.map((i) => i.right)) : 0
  const end = Math.max(0, ...insets.map((i) => i[vertical]))
  return {
    x: WATERMARK_PADDING + Math.round(w * side),
    y: WATERMARK_PADDING + Math.round(h * end)
  }
}

/** What of the platform's `box` (in the frame's own pixels) reaches under: its
 *  title along the top, its buttons along the bottom and right, or both. */
export function platformUiUnder(
  platform: ShortFormPlatform,
  frame: { w: number; h: number },
  box: CropBox
): Array<'title' | 'buttons'> {
  const safe = uiSafeRect(platform, { x: 0, y: 0, w: frame.w, h: frame.h })
  const eps = 0.5
  const under: Array<'title' | 'buttons'> = []
  if (box.y < safe.y - eps) under.push('title')
  if (box.x + box.w > safe.w + eps || box.y + box.h > safe.y + safe.h + eps) under.push('buttons')
  return under
}

/**
 * Where a text overlay lands on the output frame: top-left at x/y, as
 * `drawTextFilter` places it, one `sizePx` tall per line. The caller measures
 * the width, which needs the font.
 */
export function overlayTextBox(
  overlay: { x: number; y: number; sizePx: number; text: string },
  frame: { w: number; h: number },
  lineWidth: (line: string) => number
): CropBox {
  const lines = overlay.text.split('\n')
  return {
    x: overlay.x * frame.w,
    y: overlay.y * frame.h,
    w: Math.max(...lines.map(lineWidth)),
    h: overlay.sizePx * lines.length
  }
}
