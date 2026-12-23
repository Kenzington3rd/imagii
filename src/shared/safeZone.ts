import { assert } from './assert'
import type { CropRect, PlatformId } from './clip'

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
 * T-133 — how much of a 9:16 picture the short-form apps cover with their own
 * caption, buttons and progress bar, as fractions of the frame.
 *
 * These are approximate figures for an ordinary (organic) post, as set in the
 * T-133 ticket. The apps publish no fixed table for that. Where to re-check:
 * TikTok Ads Manager help, "TikTok Auction In-Feed Ads" (2026), which offers
 * safe-zone template files; Google Ads Help, answer 9128498, for Shorts; Meta
 * Business Help Center for Reels. Their guidance is for ads, which reserve
 * more than these numbers do.
 */
export const PLATFORM_UI_INSETS = {
  tiktok: { name: 'TikTok', possessive: "TikTok's", bottom: 0.2, right: 0.12 },
  reels: { name: 'Reels', possessive: "Reels'", bottom: 0.22, right: 0.1 },
  'youtube-shorts': { name: 'Shorts', possessive: "Shorts'", bottom: 0.18, right: 0.12 }
} as const

export type ShortFormPlatform = keyof typeof PLATFORM_UI_INSETS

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
  return { x: frame.x, y: frame.y, w: frame.w * (1 - inset.right), h: frame.h * (1 - inset.bottom) }
}

/** True when `box` (in the frame's own pixels) reaches into a covered strip. */
export function coversPlatformUi(
  platform: ShortFormPlatform,
  frame: { w: number; h: number },
  box: CropBox
): boolean {
  const safe = uiSafeRect(platform, { x: 0, y: 0, w: frame.w, h: frame.h })
  const eps = 0.5
  return box.x + box.w > safe.w + eps || box.y + box.h > safe.h + eps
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
