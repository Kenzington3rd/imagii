import { useCallback, useEffect, useRef, useState } from 'react'
import type { PlatformId } from '@shared/clip'
import { overlayFontFor } from '@shared/fonts'
import { outputSourceRect } from '@shared/safeZone'
import {
  FACECAM_SLOT_ASPECT,
  GAMEPLAY_SLOT_ASPECT,
  isStacked,
  reframeBoxes
} from '@shared/reframeLayout'
import { useVideoStore } from './store/videoStore'
import { ALL_PLATFORM_IDS, PLATFORM_INFO } from './presets'
import { PanelHeader } from '../../components/PanelHeader'
import { BG_BASE } from '../../styles/tokens'

/** Longest side of the preview canvas, in CSS pixels. */
const PREVIEW_MAX_DIM = 240

/** A seek lands within a frame of where it was asked to; the text's time
 *  window is judged with that much slack. */
const WINDOW_SLACK_SEC = 0.05

/** The stacked layout (T-129) is a 9:16 picture; other shapes do not have it. */
const isVertical = (id: PlatformId): boolean =>
  Math.abs(PLATFORM_INFO[id].aspectRatio - 9 / 16) < 0.01

function previewScaleFor(width: number, height: number): number {
  return Math.min(PREVIEW_MAX_DIM / width, PREVIEW_MAX_DIM / height)
}

interface OutputPreviewProps {
  videoElement: HTMLVideoElement | null
}

export function OutputPreview({ videoElement }: OutputPreviewProps): JSX.Element | null {
  const source = useVideoStore((s) => s.source)
  const clips = useVideoStore((s) => s.clips)
  const selectedClipId = useVideoStore((s) => s.selectedClipId)
  const currentTime = useVideoStore((s) => s.currentTime)
  const [previewPlatform, setPreviewPlatform] = useState<PlatformId>('reels')
  const canvasRef = useRef<HTMLCanvasElement>(null)

  const draw = useCallback((): void => {
    if (!videoElement || !source) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const platform = PLATFORM_INFO[previewPlatform]
    const clip = clips.find((c) => c.id === selectedClipId)
    // T-83: the same two steps the export runs — the manual crop (when there
    // is one) is the frame, and the platform's shape is a centered cut OUT of
    // it. Drawing the crop straight onto the platform's canvas, as this did,
    // previewed the stretch the export no longer produces.
    const crop = outputSourceRect(
      source.probe.width,
      source.probe.height,
      clip?.cropRect,
      platform.aspectRatio
    )
    const targetW = platform.width
    const targetH = platform.height
    const previewScale = previewScaleFor(targetW, targetH)
    canvas.width = Math.round(targetW * previewScale)
    canvas.height = Math.round(targetH * previewScale)
    ctx.fillStyle = BG_BASE
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    try {
      if (clip && isStacked(clip) && isVertical(previewPlatform)) {
        const { width, height } = source.probe
        const boxes = reframeBoxes(clip, width, height)
        const topHeight = Math.round(canvas.height / 3)
        const slots = [
          [boxes.facecam, FACECAM_SLOT_ASPECT, 0, topHeight],
          [boxes.gameplay, GAMEPLAY_SLOT_ASPECT, topHeight, canvas.height - topHeight]
        ] as const
        for (const [box, aspect, top, slotHeight] of slots) {
          const cut = outputSourceRect(width, height, box, aspect)
          ctx.drawImage(
            videoElement,
            cut.x,
            cut.y,
            cut.w,
            cut.h,
            0,
            top,
            canvas.width,
            slotHeight
          )
        }
      } else {
        ctx.drawImage(
          videoElement,
          crop.x,
          crop.y,
          crop.w,
          crop.h,
          0,
          0,
          canvas.width,
          canvas.height
        )
      }
    } catch {
      /* video may not be ready */
    }
  }, [videoElement, source, clips, selectedClipId, previewPlatform])

  useEffect(() => {
    // Redraw for the current edit state (platform, crop, selected clip) even
    // if the picture itself never changes.
    draw()
    if (!videoElement) return
    // T-38: `loadeddata` promises DATA, not a painted frame. Drawing on it
    // raced the decoder — the preview came up black about half the time and
    // then had nothing left to redraw it, because the only other triggers
    // were playback events. `requestVideoFrameCallback` is the platform's
    // answer to exactly this question: it fires once a frame has been
    // PRESENTED, so there is always something to mirror. Re-armed inside its
    // own callback it also covers seeks and playback, which is why it is the
    // only media subscription the preview needs. (Chromium-only, which is
    // the app's only runtime.)
    const video = videoElement
    let handle = video.requestVideoFrameCallback(function onFrame() {
      draw()
      handle = video.requestVideoFrameCallback(onFrame)
    })
    return () => video.cancelVideoFrameCallback(handle)
  }, [videoElement, draw])

  if (!source) return null

  // T-113: the export draws each overlay with its top-left corner at x/y of the
  // output frame, `sizePx` output pixels tall, only inside its time window.
  // The preview does the same, scaled down.
  const { width, height } = PLATFORM_INFO[previewPlatform]
  const textScale = previewScaleFor(width, height)
  const stacked = isStacked(clips.find((c) => c.id === selectedClipId))
  const shownText = (clips.find((c) => c.id === selectedClipId)?.textOverlays ?? []).filter(
    (o) =>
      currentTime >= o.startSec - WINDOW_SLACK_SEC && currentTime <= o.endSec + WINDOW_SLACK_SEC
  )

  return (
    <div className="card p-3 flex flex-col gap-2 text-sm">
      <PanelHeader
        icon="search"
        actions={
          <select
            value={previewPlatform}
            onChange={(e) => setPreviewPlatform(e.target.value as PlatformId)}
            className="input px-2 py-0.5 text-xs"
            aria-label="Preview platform"
          >
            {ALL_PLATFORM_IDS.map((id) => (
              <option key={id} value={id}>
                {PLATFORM_INFO[id].label} ({PLATFORM_INFO[id].width}×
                {PLATFORM_INFO[id].height})
              </option>
            ))}
          </select>
        }
      >
        Output preview
      </PanelHeader>
      <div className="flex justify-center bg-bg-base rounded p-2">
        <div className="relative overflow-hidden rounded shadow-md">
          <canvas ref={canvasRef} className="block" />
          {shownText.map((o) => (
            <span
              key={o.id}
              data-preview-overlay
              className="absolute whitespace-pre leading-none pointer-events-none"
              style={{
                left: `${o.x * 100}%`,
                top: `${o.y * 100}%`,
                fontSize: o.sizePx * textScale,
                fontFamily: `"${overlayFontFor(o.font).id}", sans-serif`,
                color: o.colorHex
              }}
            >
              {o.text}
            </span>
          ))}
        </div>
      </div>
      <p className="text-xs text-ink-dim">
        {stacked && isVertical(previewPlatform)
          ? 'This is what Reframe to 9:16 makes: your facecam over your gameplay, with your text on top. The files from the Export panel do not use this layout.'
          : "Live snapshot at the playhead position: your crop first, then this platform's shape cut from it, with your text on top. Move the playhead to see different moments."}
        {stacked && !isVertical(previewPlatform)
          ? ' Pick a vertical platform above to see your facecam over gameplay.'
          : ''}
      </p>
    </div>
  )
}
