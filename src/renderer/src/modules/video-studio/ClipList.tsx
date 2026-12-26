import { handleGestureEndPointerUp, historyKeys, useVideoStore } from './store/videoStore'
import { ClipKitButton } from './ClipKitButton'
import { HookIndicator } from './HookIndicator'
import { MarkerOffer } from './MarkerOffer'
import { Icon } from '../../components/Icon'
import { PanelHeader } from '../../components/PanelHeader'

function formatShort(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

export function ClipList(): JSX.Element {
  const clips = useVideoStore((s) => s.clips)
  const selectedClipId = useVideoStore((s) => s.selectedClipId)
  const selectClip = useVideoStore((s) => s.selectClip)
  const addClip = useVideoStore((s) => s.addClip)
  const removeClip = useVideoStore((s) => s.removeClip)
  const renameClip = useVideoStore((s) => s.renameClip)
  const setClipSpeed = useVideoStore((s) => s.setClipSpeed)
  const endGesture = useVideoStore((s) => s.endGesture)
  const source = useVideoStore((s) => s.source)
  const selected = clips.find((c) => c.id === selectedClipId)
  const selectedSpeed = selected?.speedMultiplier ?? 1

  return (
    // T-40: the speed slider and each rename field coalesce their own stream
    // of events into one undo step, and only a gesture END can tell that
    // stream from the next one. pointerup bubbles, so one handler here closes
    // the window for the slider, its Reset button and every rename input.
    // T-80: every pointerup — including the click that moves the caret inside
    // a rename field mid-edit. `handleGestureEndPointerUp` lets that one
    // through; a text field's gesture ends on blur.
    // T-128: blur is per control and names its own key. A panel-wide blur
    // ended the slider drag that had just taken focus away from a field.
    <div className="card p-4 flex flex-col gap-3" onPointerUp={handleGestureEndPointerUp}>
      <PanelHeader
        icon="film"
        actions={
          <button className="btn-ghost px-3 py-1 text-xs" onClick={addClip}>
            + Add clip
          </button>
        }
      >
        Clips ({clips.length})
      </PanelHeader>
      <MarkerOffer />
      {selected ? (
        <div className="flex flex-col gap-1.5 px-1 py-1.5 bg-bg-hover rounded">
          <div className="flex items-center gap-2 text-xs">
            <span className="text-ink-muted">Speed</span>
            <input
              type="range"
              min={0.25}
              max={4}
              step={0.05}
              value={selectedSpeed}
              onChange={(e) => setClipSpeed(selected.id, Number(e.target.value))}
              onBlur={() => endGesture(historyKeys.speed(selected.id))}
              className="flex-1"
              // M11 fix (round 15)
              aria-label="Clip playback speed"
              aria-valuetext={`${selectedSpeed.toFixed(2)} times normal speed`}
            />
            <span className="font-mono w-10 text-right">{selectedSpeed.toFixed(2)}×</span>
            <button
              className="text-ink-dim hover:text-ink-base flex"
              // A click is a whole edit, keyboard or mouse.
              onClick={() => {
                setClipSpeed(selected.id, 1)
                endGesture(historyKeys.speed(selected.id))
              }}
              title="Reset to 1×"
              aria-label="Reset speed to 1×"
            >
              <Icon name="refresh" size={14} />
            </button>
          </div>
          {/* Phase 4C: hook indicator. Lazy-fetches first-3-seconds energy
              for the selected clip. Hover for the explanation. */}
          {source ? (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-ink-muted">First 3 s:</span>
              <HookIndicator
                sourcePath={source.filePath}
                startSec={selected.startSec}
                endSec={selected.endSec}
                peakSec={selected.peakSec}
              />
            </div>
          ) : null}
          {/* Phase 4D: one-click clip kit (5 platforms + 3 thumbnails). */}
          <div className="flex items-center justify-end">
            <ClipKitButton clip={selected} />
          </div>
        </div>
      ) : null}
      <ul className="flex flex-col gap-2">
        {clips.map((clip) => {
          const isSelected = clip.id === selectedClipId
          return (
            <li
              key={clip.id}
              className={`flex items-center gap-2 px-3 py-2 rounded-md border ${
                isSelected
                  ? 'border-accent bg-bg-hover'
                  : 'border-ink-dim/30 hover:bg-bg-hover'
              }`}
            >
              {/* T-17: the rename input used to sit INSIDE the row-select
                  button, which made the row an ambiguous activation target
                  and needed an onClick stopPropagation to keep typing from
                  selecting. Siblings instead: the input handles its own
                  clicks (no ancestor handler left to stop), and the select
                  button keeps the whole timecode column as its hit area. */}
              <input
                type="text"
                value={clip.name}
                onChange={(e) => renameClip(clip.id, e.target.value)}
                onBlur={() => endGesture(historyKeys.rename(clip.id))}
                className="input bg-transparent flex-1 min-w-0 focus:bg-bg-base px-1 text-sm"
                aria-label={`Rename clip ${clip.name}`}
              />
              <button
                onClick={() => selectClip(clip.id)}
                aria-pressed={isSelected}
                className="text-left flex items-center gap-3 text-xs text-ink-muted font-mono hover:text-ink-base"
                title="Select clip"
                aria-label={`Select clip ${clip.name}`}
              >
                {formatShort(clip.startSec)} → {formatShort(clip.endSec)}
              </button>
              {clips.length > 1 ? (
                <button
                  onClick={() => {
                    // UX round 18: destructive — confirm before removing.
                    // (Undo can bring it back, but a confirm still beats a
                    // surprise; same pattern as CustomPresetManager.)
                    if (!confirm(`Remove clip "${clip.name}"?`)) return
                    removeClip(clip.id)
                  }}
                  className="text-xs text-ink-dim hover:text-danger px-2"
                  title="Remove clip"
                  // UX round 18: the ✕ glyph would otherwise win the
                  // accessible-name computation over the title attribute.
                  aria-label="Remove clip"
                >
                  ✕
                </button>
              ) : null}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
