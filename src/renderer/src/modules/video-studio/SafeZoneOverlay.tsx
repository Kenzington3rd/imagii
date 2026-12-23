import type { CropRect } from '@shared/clip'
import {
  outputSourceRect,
  PLATFORM_UI_INSETS,
  uiSafeRect,
  type CropBox,
  type ShortFormPlatform
} from '@shared/safeZone'
import { ACCENT, BG_BASE, EMBER, SIGNAL_CYAN, SIGNAL_PINK } from '../../styles/tokens'

interface SafeZoneOverlayProps {
  /** The picture's rectangle inside the player box, in CSS pixels — see
   *  Player's `useVideoContentRect`. null until it can be measured. */
  rect: CropBox | null
  show: boolean
  ratios: Array<'9:16' | '1:1' | '4:5' | '16:9'>
  /** The clip's manual crop: the frame every export is cut from (T-83). */
  crop?: CropRect | null
  /** The ticked short-form platforms, whose own UI is shaded (T-133). */
  platforms?: ShortFormPlatform[]
}

export const RATIO_VALUE: Record<string, number> = {
  '9:16': 9 / 16,
  '1:1': 1,
  '4:5': 4 / 5,
  '16:9': 16 / 9
}

const RATIO_COLOR: Record<string, string> = {
  '9:16': SIGNAL_PINK,
  '1:1': EMBER,
  '4:5': SIGNAL_CYAN,
  '16:9': ACCENT
}

/**
 * The framing guides, drawn on the PICTURE rather than on the player's black
 * box (T-39). A guide is a promise about what a platform will keep, so one
 * drawn across a letterbox bar is worse than no guide at all.
 */
export function SafeZoneOverlay({
  rect,
  show,
  ratios,
  crop = null,
  platforms = []
}: SafeZoneOverlayProps): JSX.Element | null {
  if (!show || !rect || rect.w <= 0 || rect.h <= 0) return null
  const picture = rect
  const frameFor = (aspect: number): CropBox => outputSourceRect(picture.w, picture.h, crop, aspect)
  // What every ticked platform leaves clear; the rest of the 9:16 frame is
  // shaded once, so two platforms do not stack their tint.
  const tall = frameFor(9 / 16)
  const safe = platforms.map((p) => uiSafeRect(p, tall))
  const clearW = Math.min(tall.w, ...safe.map((r) => r.w))
  const clearH = Math.min(tall.h, ...safe.map((r) => r.h))

  return (
    <div
      className="absolute pointer-events-none"
      style={{ left: picture.x, top: picture.y, width: picture.w, height: picture.h }}
    >
      <svg width={picture.w} height={picture.h} viewBox={`0 0 ${picture.w} ${picture.h}`}>
        {platforms.length > 0 ? (
          <g data-ui-inset>
            <path
              d={`M${tall.x} ${tall.y}h${tall.w}v${tall.h}h${-tall.w}z M${tall.x} ${tall.y}h${clearW}v${clearH}h${-clearW}z`}
              fillRule="evenodd"
              fill={SIGNAL_PINK}
              fillOpacity={0.3}
            />
            {platforms.map((p, i) => (
              <text
                key={p}
                x={tall.x + 4}
                y={tall.y + clearH + 12 * (i + 1)}
                fontSize={11}
                fontFamily="monospace"
                fill={SIGNAL_PINK}
                stroke={BG_BASE}
                strokeWidth={3}
                paintOrder="stroke"
              >
                {PLATFORM_UI_INSETS[p].name}
              </text>
            ))}
          </g>
        ) : null}
        {ratios.map((label) => {
          const targetAspect = RATIO_VALUE[label]
          if (!targetAspect) return null
          // The same two steps the export runs: the manual crop, then the
          // centered cut to this shape.
          const box = frameFor(targetAspect)
          const x = box.x
          const y = box.y
          const cropW = box.w
          const cropH = box.h
          const color = RATIO_COLOR[label] ?? ACCENT
          return (
            <g key={label}>
              <rect
                x={x}
                y={y}
                width={cropW}
                height={cropH}
                fill="none"
                stroke={color}
                strokeWidth={2}
                strokeDasharray="6 4"
                opacity={0.85}
              />
              <text
                x={x + 6}
                y={y + 18}
                fontSize={12}
                fontFamily="monospace"
                fill={color}
                opacity={0.95}
              >
                {label}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}
