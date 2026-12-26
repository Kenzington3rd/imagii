import { Rnd } from 'react-rnd'
import type { CropBox } from '@shared/safeZone'
import type { CropRect } from '@shared/clip'
import {
  FACECAM_SLOT_ASPECT,
  GAMEPLAY_SLOT_ASPECT,
  isStacked,
  reframeBoxes
} from '@shared/reframeLayout'
import { useVideoStore } from './store/videoStore'
import { BG_BASE, withAlpha } from '../../styles/tokens'

export type AspectMode = 'free' | '16:9' | '9:16' | '1:1' | '4:5'

const ASPECTS: Record<AspectMode, number | null> = {
  free: null,
  '16:9': 16 / 9,
  '9:16': 9 / 16,
  '1:1': 1,
  '4:5': 4 / 5
}

const PRESETS: AspectMode[] = ['free', '16:9', '9:16', '1:1', '4:5']

interface CropControlsProps {
  enabled: boolean
  onEnabledChange: (on: boolean) => void
  aspect: AspectMode
  onAspectChange: (mode: AspectMode) => void
}

/**
 * The Crop control row. Rendered ABOVE the player box (T-39): the tutorial's
 * crop step tells the user to "check 'Crop' above the player", and the row
 * used to render as a flex sibling of the <video> INSIDE the player's black
 * box — beside the picture, squeezing it sideways.
 *
 * The rectangle it switches on is `CropOverlay` below, which Player renders
 * inside the box. They are two components rather than one so each sits where
 * it belongs; the pair's shared state (on/off, locked aspect) lives in Player.
 */
export function CropControls({
  enabled,
  onEnabledChange,
  aspect,
  onAspectChange
}: CropControlsProps): JSX.Element | null {
  const source = useVideoStore((s) => s.source)
  const clips = useVideoStore((s) => s.clips)
  const selectedClipId = useVideoStore((s) => s.selectedClipId)
  const setClipCrop = useVideoStore((s) => s.setClipCrop)
  const endGesture = useVideoStore((s) => s.endGesture)

  const clip = clips.find((c) => c.id === selectedClipId) ?? null
  if (!source || !clip) return null
  const activeClip = clip
  const probe = source.probe

  function applyAspectPreset(mode: AspectMode): void {
    onAspectChange(mode)
    const ratio = ASPECTS[mode]
    if (!ratio) return
    // T-39: normalized against the SOURCE frame, which is what the stored
    // rect means everywhere else — ExportPanel and OutputPreview both
    // multiply it back out by the probe's dimensions. The rendered picture is
    // contain-fitted to that same aspect, so this is the number the on-screen
    // box used to supply, minus the dependency on the window's width.
    const sourceAspect = probe.width / probe.height
    if (!Number.isFinite(sourceAspect) || sourceAspect <= 0) return
    let normW: number
    let normH: number
    if (ratio > sourceAspect) {
      normW = 0.9
      normH = (normW * sourceAspect) / ratio
    } else {
      normH = 0.9
      normW = (normH * ratio) / sourceAspect
    }
    setClipCrop(activeClip.id, {
      x: (1 - normW) / 2,
      y: (1 - normH) / 2,
      w: normW,
      h: normH
    })
    // T-40: one click is one whole edit. These buttons share `setClipCrop`'s
    // coalescing key with the crop drag and with each other, so without this
    // "16:9 then 9:16 then 1:1" was a single undo step.
    endGesture()
  }

  function clearCrop(): void {
    setClipCrop(activeClip.id, null)
    endGesture()
  }

  return (
    // T-16: the tutorial's crop step highlighted nothing — this control
    // row is what its copy describes ("check 'Crop' above the player").
    <div className="flex items-center gap-2 text-xs" data-tutorial="video-crop">
      <label className="flex items-center gap-1.5 text-ink-muted">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => {
            const value = e.target.checked
            onEnabledChange(value)
            if (!value) clearCrop()
          }}
        />
        Crop
      </label>
      {enabled ? (
        <>
          {PRESETS.map((m) => (
            <button
              key={m}
              aria-pressed={aspect === m}
              className={`px-2 py-1 rounded ${
                aspect === m ? 'bg-accent text-bg-base' : 'bg-bg-hover text-ink-base'
              }`}
              onClick={() => applyAspectPreset(m)}
            >
              {m}
            </button>
          ))}
          <button className="ml-auto text-ink-dim hover:text-ink-base" onClick={clearCrop}>
            Reset
          </button>
        </>
      ) : null}
    </div>
  )
}

interface CropOverlayProps {
  /** The picture's rectangle inside the player box, in CSS pixels — see
   *  Player's `useVideoContentRect`. null until it can be measured. */
  rect: CropBox | null
  aspect: AspectMode
}

/**
 * The draggable crop rectangle, positioned on the PICTURE rather than on the
 * player's black box (T-39). The stored rect is normalized to the frame, so
 * anchoring it to the box let a user place a crop over a black bar and get
 * an export that framed something else entirely.
 */
export function CropOverlay({ rect, aspect }: CropOverlayProps): JSX.Element | null {
  const clips = useVideoStore((s) => s.clips)
  const selectedClipId = useVideoStore((s) => s.selectedClipId)
  const setClipCrop = useVideoStore((s) => s.setClipCrop)
  const endGesture = useVideoStore((s) => s.endGesture)

  const clip = clips.find((c) => c.id === selectedClipId) ?? null
  if (!clip || !rect || rect.w <= 0 || rect.h <= 0) return null
  const activeClip = clip
  const picture = rect

  const cropRect = clip.cropRect ?? { x: 0, y: 0, w: 1, h: 1 }
  const lockRatio = ASPECTS[aspect]

  return (
    <div
      className="absolute pointer-events-none"
      style={{ left: picture.x, top: picture.y, width: picture.w, height: picture.h }}
    >
      <Rnd
        bounds="parent"
        lockAspectRatio={lockRatio ?? false}
        position={{
          x: cropRect.x * picture.w,
          y: cropRect.y * picture.h
        }}
        size={{
          width: cropRect.w * picture.w,
          height: cropRect.h * picture.h
        }}
        // T-40: Rnd's *Stop callbacks ARE the gesture end — closing the
        // coalescing window here is what makes a second drag of the
        // rectangle its own undo step instead of a silent extension of the
        // first one.
        onDragStop={(_e, d) => {
          setClipCrop(activeClip.id, {
            x: Math.max(0, Math.min(1 - cropRect.w, d.x / picture.w)),
            y: Math.max(0, Math.min(1 - cropRect.h, d.y / picture.h)),
            w: cropRect.w,
            h: cropRect.h
          })
          endGesture()
        }}
        onResizeStop={(_e, _dir, ref, _delta, position) => {
          setClipCrop(activeClip.id, {
            x: Math.max(0, position.x / picture.w),
            y: Math.max(0, position.y / picture.h),
            w: ref.offsetWidth / picture.w,
            h: ref.offsetHeight / picture.h
          })
          endGesture()
        }}
        className="pointer-events-auto border-2 border-accent"
        style={{
          boxShadow: `0 0 0 9999px ${withAlpha(BG_BASE, 0.5)}`,
          boxSizing: 'border-box'
        }}
      />
    </div>
  )
}

/** Drawn in this order, so the facecam stays on top where the two overlap. */
const REFRAME_BOXES = [
  {
    key: 'gameplay',
    label: 'Gameplay',
    aspect: GAMEPLAY_SLOT_ASPECT,
    border: 'border-ink-base',
    chip: 'bg-ink-base'
  },
  {
    key: 'facecam',
    label: 'Facecam',
    aspect: FACECAM_SLOT_ASPECT,
    border: 'border-accent',
    chip: 'bg-accent'
  }
] as const

/**
 * T-129 — the two boxes of "Facecam over gameplay", dragged and resized like
 * the crop rectangle above. Each is held to its slot's shape, so what is
 * inside the box is what the file holds.
 */
export function ReframeBoxesOverlay({ rect }: { rect: CropBox | null }): JSX.Element | null {
  const source = useVideoStore((s) => s.source)
  const clips = useVideoStore((s) => s.clips)
  const selectedClipId = useVideoStore((s) => s.selectedClipId)
  const setLayout = useVideoStore((s) => s.setClipReframeLayout)
  const endGesture = useVideoStore((s) => s.endGesture)

  const clip = clips.find((c) => c.id === selectedClipId) ?? null
  if (!source || !clip || !isStacked(clip) || !rect || rect.w <= 0 || rect.h <= 0) return null
  // Reframe, and so this layout, is offered for horizontal video only.
  if (source.probe.width <= source.probe.height) return null
  const activeClip = clip
  const picture = rect
  const boxes = reframeBoxes(clip, source.probe.width, source.probe.height)

  function place(key: keyof typeof boxes, x: number, y: number, w: number, h: number): void {
    const width = Math.min(1, w)
    const height = Math.min(1, h)
    const next: CropRect = {
      x: Math.max(0, Math.min(1 - width, x)),
      y: Math.max(0, Math.min(1 - height, y)),
      w: width,
      h: height
    }
    setLayout(activeClip.id, { stacked: true, ...boxes, [key]: next })
    endGesture()
  }

  return (
    <div
      className="absolute pointer-events-none"
      style={{ left: picture.x, top: picture.y, width: picture.w, height: picture.h }}
    >
      {REFRAME_BOXES.map(({ key, label, aspect, border, chip }) => {
        const box = boxes[key]
        return (
          <Rnd
            key={key}
            bounds="parent"
            lockAspectRatio={aspect}
            position={{ x: box.x * picture.w, y: box.y * picture.h }}
            size={{ width: box.w * picture.w, height: box.h * picture.h }}
            onDragStop={(_e, d) => place(key, d.x / picture.w, d.y / picture.h, box.w, box.h)}
            onResizeStop={(_e, _dir, ref, _delta, position) =>
              place(
                key,
                position.x / picture.w,
                position.y / picture.h,
                ref.offsetWidth / picture.w,
                ref.offsetHeight / picture.h
              )
            }
            className={`reframe-box-${key} pointer-events-auto border-2 ${border}`}
            // A dark edge outside the coloured one, so a box stays visible on
            // footage of its own colour.
            style={{ boxSizing: 'border-box', boxShadow: `0 0 0 1px ${BG_BASE}` }}
          >
            <span className={`absolute left-0 top-0 px-1 text-xs text-bg-base ${chip}`}>
              {label}
            </span>
          </Rnd>
        )
      })}
    </div>
  )
}
