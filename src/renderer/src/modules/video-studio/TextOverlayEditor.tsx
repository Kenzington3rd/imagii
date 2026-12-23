import { useMemo, useState } from 'react'
import type { InputHTMLAttributes } from 'react'
import { clampDraft } from '@shared/clampDraft'
import { OVERLAY_FONTS, overlayFontFor } from '@shared/fonts'
import { handleGestureEndPointerUp, useVideoStore } from './store/videoStore'
import { PanelHeader } from '../../components/PanelHeader'

type DraftNumberProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange' | 'type' | 'min' | 'max'
> & {
  value: number
  min: number
  /** Infinity for a field with no ceiling. */
  max: number
  onCommit: (next: number) => void
  format?: (value: number) => string
}

/**
 * T-113 — a number field that lets you finish typing. The text is yours until
 * you leave the field or press Enter; then it is clamped and saved. Escape
 * puts the old value back. The spinner and the arrow keys are whole values
 * already, so they save at once.
 */
export function DraftNumberInput({
  value,
  min,
  max,
  onCommit,
  format = String,
  ...rest
}: DraftNumberProps): JSX.Element {
  const [draft, setDraft] = useState<string | null>(null)

  function commit(text: string): void {
    setDraft(null)
    const next = clampDraft(text, min, max, value)
    if (next !== value) onCommit(next)
  }

  return (
    <input
      {...rest}
      className={`input ${rest.className ?? ''}`}
      type="number"
      min={min}
      max={Number.isFinite(max) ? max : undefined}
      value={draft ?? format(value)}
      onChange={(e) => {
        // Typing and pasting carry an inputType; the spinner does not.
        if ('inputType' in e.nativeEvent) setDraft(e.target.value)
        else commit(e.target.value)
      }}
      onBlur={() => {
        if (draft !== null) commit(draft)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && draft !== null) commit(draft)
        if (e.key === 'Escape') setDraft(null)
      }}
    />
  )
}

const seconds = (value: number): string => value.toFixed(2)

export function TextOverlayEditor(): JSX.Element | null {
  const source = useVideoStore((s) => s.source)
  const clips = useVideoStore((s) => s.clips)
  const selectedClipId = useVideoStore((s) => s.selectedClipId)
  const addTextOverlay = useVideoStore((s) => s.addTextOverlay)
  const updateTextOverlay = useVideoStore((s) => s.updateTextOverlay)
  const removeTextOverlay = useVideoStore((s) => s.removeTextOverlay)
  const endGesture = useVideoStore((s) => s.endGesture)

  const clip = useMemo(
    () => clips.find((c) => c.id === selectedClipId) ?? null,
    [clips, selectedClipId]
  )

  if (!source || !clip) return null

  function addOverlay(): void {
    if (!clip) return
    addTextOverlay(clip.id, {
      text: 'Your text here',
      font: 'Arial',
      sizePx: 48,
      colorHex: '#ffffff',
      x: 0.1,
      y: 0.85,
      startSec: clip.startSec,
      endSec: clip.endSec
    })
  }

  return (
    // T-40: one overlay's every field shares a coalescing key, so typing a
    // caption and later retyping its colour were one undo step. Leaving a
    // field (focusout) or releasing a control ends that edit; both bubble, so
    // one pair here covers every input in every overlay row.
    // T-80: a click INSIDE the caption or a number field being edited bubbles
    // that same pointerup — `handleGestureEndPointerUp` lets it through, so
    // moving the caret mid-caption no longer starts a new undo step. Leaving
    // the field still ends the edit.
    <div
      className="card p-4 flex flex-col gap-3"
      onPointerUp={handleGestureEndPointerUp}
      onBlur={endGesture}
      // Enter commits a field, so the next change is a new step (T-126).
      onKeyDown={(e) => {
        if (e.key === 'Enter') endGesture()
      }}
    >
      <PanelHeader
        icon="text"
        actions={
          <button className="btn-ghost px-3 py-1 text-xs" onClick={addOverlay}>
            + Add text
          </button>
        }
      >
        Text overlays ({clip.textOverlays.length})
      </PanelHeader>

      {clip.textOverlays.length === 0 ? (
        <p className="text-xs text-ink-dim">
          Add a text overlay to draw a caption on the exported video.
        </p>
      ) : null}

      <ul className="flex flex-col gap-3">
        {clip.textOverlays.map((overlay) => (
          <li
            key={overlay.id}
            className="border border-ink-dim/30 rounded-md p-3 flex flex-col gap-2"
          >
            <input
              type="text"
              value={overlay.text}
              onChange={(e) =>
                updateTextOverlay(clip.id, overlay.id, { text: e.target.value })
              }
              className="input px-2 py-1 text-sm"
              aria-label="Overlay text"
              placeholder="Caption"
            />
            {/* One field per row: the side column is 300 px at its narrowest. */}
            <div className="flex flex-col gap-2 text-xs">
              <label className="flex items-center gap-1.5">
                <span className="text-ink-muted w-14 shrink-0">Font</span>
                <select
                  value={overlayFontFor(overlay.font).id}
                  onChange={(e) =>
                    updateTextOverlay(clip.id, overlay.id, { font: e.target.value })
                  }
                  className="input px-1 py-0.5 flex-1 min-w-0"
                >
                  {OVERLAY_FONTS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.id}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1.5">
                <span className="text-ink-muted w-14 shrink-0">Size</span>
                <DraftNumberInput
                  min={8}
                  max={400}
                  value={overlay.sizePx}
                  onCommit={(n) =>
                    updateTextOverlay(clip.id, overlay.id, { sizePx: Math.round(n) })
                  }
                  className="bg-bg-base rounded px-1 py-0.5 flex-1 min-w-0"
                  aria-label="Text size"
                />
              </label>
              <label className="flex items-center gap-1.5">
                <span className="text-ink-muted w-14 shrink-0">Color</span>
                <input
                  type="color"
                  value={overlay.colorHex}
                  onChange={(e) =>
                    updateTextOverlay(clip.id, overlay.id, { colorHex: e.target.value })
                  }
                  className="bg-bg-base rounded h-6 flex-1 cursor-pointer"
                  aria-label="Text color"
                />
              </label>
              <label className="flex items-center gap-1.5">
                <span className="text-ink-muted w-14 shrink-0">X / Y</span>
                <DraftNumberInput
                  step={0.01}
                  min={0}
                  max={1}
                  value={overlay.x}
                  onCommit={(x) => updateTextOverlay(clip.id, overlay.id, { x })}
                  className="bg-bg-base rounded px-1 py-0.5 flex-1 min-w-0"
                  aria-label="Text position across, 0 to 1"
                />
                <DraftNumberInput
                  step={0.01}
                  min={0}
                  max={1}
                  value={overlay.y}
                  onCommit={(y) => updateTextOverlay(clip.id, overlay.id, { y })}
                  className="bg-bg-base rounded px-1 py-0.5 flex-1 min-w-0"
                  aria-label="Text position down, 0 to 1"
                />
              </label>
              {/* T-17: the remove button used to sit inside this label, so a
                  click on it also targeted the label's field. The label now
                  wraps only the time fields; the button is a sibling. */}
              <div className="flex items-center gap-1.5">
                <label className="flex items-center gap-1.5">
                  <span className="text-ink-muted w-14 shrink-0">Time</span>
                  <DraftNumberInput
                    step={0.1}
                    min={0}
                    max={Infinity}
                    value={overlay.startSec}
                    format={seconds}
                    onCommit={(startSec) =>
                      updateTextOverlay(clip.id, overlay.id, { startSec })
                    }
                    className="bg-bg-base rounded px-1 py-0.5 w-16"
                    aria-label="Overlay start second"
                  />
                </label>
                <span className="text-ink-dim">→</span>
                <DraftNumberInput
                  step={0.1}
                  min={overlay.startSec}
                  max={Infinity}
                  value={overlay.endSec}
                  format={seconds}
                  onCommit={(endSec) => updateTextOverlay(clip.id, overlay.id, { endSec })}
                  className="bg-bg-base rounded px-1 py-0.5 flex-1 min-w-0"
                  aria-label="Overlay end second"
                />
                <span className="text-ink-dim">s</span>
                <button
                  onClick={() => removeTextOverlay(clip.id, overlay.id)}
                  className="shrink-0 text-ink-dim hover:text-danger px-1"
                  title="Remove"
                  aria-label="Remove overlay"
                >
                  ✕
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
