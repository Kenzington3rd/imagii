/**
 * T-129 — the "Facecam over gameplay" vertical layout: two boxes on the
 * source picture, stacked in a 9:16 frame. Main and the renderer both read
 * the slot shapes from here, so a box on the player is what the file holds.
 */
import type { Clip, CropRect, ReframeLayout } from './clip'
import { assertOptionalCropRect } from './validators'

/** Width over height of each slot of a 1080x1920 frame: the facecam takes the
 *  top third (1080x640), the game the rest (1080x1280). */
export const FACECAM_SLOT_ASPECT = 1080 / 640
export const GAMEPLAY_SLOT_ASPECT = 1080 / 1280

/** The facecam box starts this wide, as a fraction of the picture. */
const FACECAM_DEFAULT_WIDTH = 0.25

export type ReframeBoxes = Pick<ReframeLayout, 'facecam' | 'gameplay'>

/** Where the two boxes start: the facecam in the top-left corner, the game in
 *  the centre strip, each already its slot's shape. */
export function defaultReframeBoxes(sourceW: number, sourceH: number): ReframeBoxes {
  const sourceAspect = sourceW > 0 && sourceH > 0 ? sourceW / sourceH : 16 / 9
  const camH = Math.min(1, (FACECAM_DEFAULT_WIDTH * sourceAspect) / FACECAM_SLOT_ASPECT)
  const camW = (camH * FACECAM_SLOT_ASPECT) / sourceAspect
  const gameW = Math.min(1, GAMEPLAY_SLOT_ASPECT / sourceAspect)
  const gameH = Math.min(1, (gameW * sourceAspect) / GAMEPLAY_SLOT_ASPECT)
  return {
    facecam: { x: 0, y: 0, w: camW, h: camH },
    gameplay: { x: (1 - gameW) / 2, y: (1 - gameH) / 2, w: gameW, h: gameH }
  }
}

function usable(rect: unknown): rect is CropRect {
  if (!rect) return false
  try {
    assertOptionalCropRect(rect, 'box')
    return true
  } catch {
    return false
  }
}

/** The boxes a clip holds, or the defaults for one it lacks. A damaged box in a
 *  hand-edited project reads as the default, which the player then shows. */
export function reframeBoxes(
  clip: Pick<Clip, 'reframeLayout'>,
  sourceW: number,
  sourceH: number
): ReframeBoxes {
  const defaults = defaultReframeBoxes(sourceW, sourceH)
  const { facecam, gameplay } = clip.reframeLayout ?? {}
  return {
    facecam: usable(facecam) ? facecam : defaults.facecam,
    gameplay: usable(gameplay) ? gameplay : defaults.gameplay
  }
}

export function isStacked(clip: Pick<Clip, 'reframeLayout'> | null | undefined): boolean {
  return clip?.reframeLayout?.stacked === true
}

/** T-138: is a file of this shape (width over height) made from the two boxes?
 *  The stack is a 9:16 picture; other shapes keep the clip's crop. */
export function usesStackedLayout(
  clip: Pick<Clip, 'reframeLayout'> | null | undefined,
  aspectRatio: number
): boolean {
  return isStacked(clip) && Math.abs(aspectRatio - 9 / 16) < 0.01
}
