import { useState, type KeyboardEvent } from 'react'
import type {
  CanvasLayer,
  EllipseLayer,
  LineLayer,
  RectLayer,
  TextLayer
} from '@shared/canvas'
import { useCanvasStore } from './state/canvasStore'
import { PanelHeader } from '../../components/PanelHeader'

const ROTATION_PRESETS = [0, 15, 30, 45, 90, 180, 270]

/** A typed field's edit is one undo step: it ends on leaving, or on Enter (T-126). */
function endsOnLeave(key: string): {
  onBlur: () => void
  onKeyDown: (e: KeyboardEvent) => void
} {
  const end = (): void => useCanvasStore.getState().endGesture(key)
  return {
    onBlur: end,
    onKeyDown: (e) => {
      if (e.key === 'Enter') end()
    }
  }
}

export function PropertiesPanel(): JSX.Element | null {
  const layers = useCanvasStore((s) => s.doc.layers)
  const selectedLayerId = useCanvasStore((s) => s.selectedLayerId)
  const updateLayer = useCanvasStore((s) => s.updateLayer)
  const setRotation = useCanvasStore((s) => s.setRotation)
  const endGesture = useCanvasStore((s) => s.endGesture)

  const layer = layers.find((l) => l.id === selectedLayerId)
  if (!layer) return null

  return (
    <div className="card p-3 flex flex-col gap-3 text-sm">
      <PanelHeader icon="gear">Properties</PanelHeader>

      <label className="flex items-center gap-2">
        <span className="text-xs text-ink-muted w-16">Name</span>
        <input
          type="text"
          value={layer.name}
          onChange={(e) =>
            updateLayer(layer.id, { name: e.target.value }, `${layer.id}:name`)
          }
          {...endsOnLeave(`${layer.id}:name`)}
          className="input flex-1 min-w-0 px-2 py-1"
        />
      </label>

      <div className="grid grid-cols-2 gap-2">
        <label className="flex items-center gap-1.5">
          <span className="text-xs text-ink-muted">x</span>
          <input
            type="number"
            value={Math.round(layer.x)}
            onChange={(e) =>
              updateLayer(layer.id, { x: Number(e.target.value) }, `${layer.id}:x`)
            }
            {...endsOnLeave(`${layer.id}:x`)}
            className="input flex-1 min-w-0 px-1 py-0.5 font-mono"
          />
        </label>
        <label className="flex items-center gap-1.5">
          <span className="text-xs text-ink-muted">y</span>
          <input
            type="number"
            value={Math.round(layer.y)}
            onChange={(e) =>
              updateLayer(layer.id, { y: Number(e.target.value) }, `${layer.id}:y`)
            }
            {...endsOnLeave(`${layer.id}:y`)}
            className="input flex-1 min-w-0 px-1 py-0.5 font-mono"
          />
        </label>
      </div>

      <SizeFields layer={layer} />

      {/* T-17: the seven rotation presets used to live inside this label, so
          every preset click also targeted the rotation field. Same defect
          class the sweep flagged in ClipList / TextOverlayEditor; the label
          now wraps only its own input. */}
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2">
          <span className="text-xs text-ink-muted w-16">Rotation</span>
          <input
            type="number"
            step={0.5}
            value={Number(layer.rotation.toFixed(2))}
            onChange={(e) =>
              updateLayer(
                layer.id,
                { rotation: Number(e.target.value) || 0 },
                `${layer.id}:rotation`
              )
            }
            {...endsOnLeave(`${layer.id}:rotation`)}
            className="input w-20 px-1 py-0.5 font-mono"
          />
        </label>
        <span className="text-ink-dim">°</span>
        <div className="flex flex-wrap gap-1">
          {ROTATION_PRESETS.map((r) => (
            <button
              key={r}
              className="px-1.5 py-0.5 text-xs bg-bg-hover rounded hover:bg-accent hover:text-bg-base"
              onClick={() => setRotation(layer.id, r)}
            >
              {r}
            </button>
          ))}
        </div>
      </div>

      <label className="flex items-center gap-2">
        <span className="text-xs text-ink-muted w-16">Opacity</span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={layer.opacity}
          onChange={(e) =>
            updateLayer(layer.id, { opacity: Number(e.target.value) }, `opacity:${layer.id}`)
          }
          // No onBlur: the slider losing focus blurs AFTER this one's first input,
          // which split the next drag into two steps (T-78).
          onPointerUp={() => endGesture()}
          onKeyUp={() => endGesture()}
          className="flex-1"
          // M11 fix (round 15)
          aria-label="Layer opacity"
          aria-valuetext={`${Math.round(layer.opacity * 100)} percent`}
        />
        <span className="text-xs font-mono text-ink-muted w-10">
          {Math.round(layer.opacity * 100)}%
        </span>
      </label>

      {layer.type === 'rect' || layer.type === 'ellipse' ? <FillField layer={layer} /> : null}
      {layer.type === 'rect' || layer.type === 'ellipse' || layer.type === 'line' ? (
        <StrokeFields layer={layer} />
      ) : null}

      {layer.type === 'text' ? <TextFields layer={layer as TextLayer} /> : null}

      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={!layer.hint}
          onChange={(e) => updateLayer(layer.id, { hint: !e.target.checked })}
        />
        Include in export
      </label>
      {layer.visible ? null : (
        <p className="text-xs text-ink-muted">
          This layer is hidden, so it won't export either way.
        </p>
      )}
    </div>
  )
}

/**
 * A pixel size that can be cleared and retyped: the box holds the raw typing
 * until it is a usable number, then writes it; leaving shows the real value.
 */
function PxField({
  label,
  value,
  placeholder,
  gestureKey,
  onCommit
}: {
  label: string
  value: number | undefined
  placeholder?: string
  gestureKey: string
  onCommit: (px: number) => void
}): JSX.Element {
  const [draft, setDraft] = useState<string | null>(null)
  const gesture = endsOnLeave(gestureKey)
  return (
    <label className="flex items-center gap-1.5">
      <span className="text-xs text-ink-muted">{label}</span>
      <input
        type="number"
        min={1}
        placeholder={placeholder}
        value={draft ?? (value === undefined ? '' : Math.round(value))}
        onChange={(e) => {
          setDraft(e.target.value)
          const px = Number(e.target.value)
          if (px >= 1) onCommit(px)
        }}
        onBlur={() => {
          setDraft(null)
          gesture.onBlur()
        }}
        onKeyDown={gesture.onKeyDown}
        className="input flex-1 min-w-0 px-1 py-0.5 font-mono"
      />
    </label>
  )
}

/** Width and height as drawn (size times any resize). Lines are points, not a box. */
function SizeFields({ layer }: { layer: CanvasLayer }): JSX.Element | null {
  const updateLayer = useCanvasStore((s) => s.updateLayer)
  if (layer.type === 'line') return null
  const sx = Math.abs(layer.scaleX) || 1
  const sy = Math.abs(layer.scaleY) || 1
  const set = (field: 'width' | 'height', patch: object): void =>
    updateLayer(layer.id, patch as Partial<CanvasLayer>, `${layer.id}:${field}`)
  // Keyed by layer so half-typed text never follows the selection elsewhere.
  if (layer.type === 'text') {
    return (
      <div className="grid grid-cols-2 gap-2" key={layer.id}>
        <PxField
          label="W"
          placeholder="auto"
          gestureKey={`${layer.id}:width`}
          value={layer.width === undefined ? undefined : layer.width * sx}
          onCommit={(px) => set('width', { width: px / sx })}
        />
      </div>
    )
  }
  const ellipse = layer.type === 'ellipse'
  const width = ellipse ? layer.radiusX * 2 : layer.width
  const height = ellipse ? layer.radiusY * 2 : layer.height
  return (
    <div className="grid grid-cols-2 gap-2" key={layer.id}>
      <PxField
        label="W"
        value={width * sx}
        gestureKey={`${layer.id}:width`}
        onCommit={(px) =>
          set('width', ellipse ? { radiusX: px / sx / 2 } : { width: px / sx })
        }
      />
      <PxField
        label="H"
        value={height * sy}
        gestureKey={`${layer.id}:height`}
        onCommit={(px) =>
          set('height', ellipse ? { radiusY: px / sy / 2 } : { height: px / sy })
        }
      />
    </div>
  )
}

function FillField({ layer }: { layer: RectLayer | EllipseLayer }): JSX.Element {
  const updateLayer = useCanvasStore((s) => s.updateLayer)
  return (
    <label className="flex items-center gap-2">
      <span className="text-xs text-ink-muted w-16">Fill</span>
      <input
        type="text"
        value={layer.fill}
        onChange={(e) =>
          updateLayer(
            layer.id,
            { fill: e.target.value } as Partial<CanvasLayer>,
            `${layer.id}:fill`
          )
        }
        {...endsOnLeave(`${layer.id}:fill`)}
        className="input flex-1 min-w-0 px-2 py-1 font-mono text-xs"
      />
    </label>
  )
}

function StrokeFields({ layer }: { layer: RectLayer | EllipseLayer | LineLayer }): JSX.Element {
  const updateLayer = useCanvasStore((s) => s.updateLayer)
  return (
    <>
      <label className="flex items-center gap-2">
        <span className="text-xs text-ink-muted w-16">Stroke</span>
        <input
          type="text"
          value={layer.stroke}
          onChange={(e) =>
            updateLayer(
              layer.id,
              { stroke: e.target.value } as Partial<CanvasLayer>,
              `${layer.id}:stroke`
            )
          }
          {...endsOnLeave(`${layer.id}:stroke`)}
          className="input flex-1 min-w-0 px-2 py-1 font-mono text-xs"
        />
      </label>
      <label className="flex items-center gap-2">
        <span className="text-xs text-ink-muted w-16">Stroke px</span>
        <input
          type="number"
          min={0}
          value={layer.strokeWidth}
          onChange={(e) =>
            updateLayer(
              layer.id,
              { strokeWidth: Number(e.target.value) || 0 } as Partial<CanvasLayer>,
              `${layer.id}:strokeWidth`
            )
          }
          {...endsOnLeave(`${layer.id}:strokeWidth`)}
          className="input w-20 px-1 py-0.5 font-mono"
        />
      </label>
    </>
  )
}

function TextFields({ layer }: { layer: TextLayer }): JSX.Element {
  const updateLayer = useCanvasStore((s) => s.updateLayer)
  return (
    <>
      <label className="flex items-start gap-2">
        <span className="text-xs text-ink-muted w-16 mt-1">Text</span>
        <textarea
          value={layer.text}
          onChange={(e) =>
            updateLayer(
              layer.id,
              { text: e.target.value } as Partial<CanvasLayer>,
              `${layer.id}:text`
            )
          }
          // Not on Enter: here it types a new line, part of the same edit.
          onBlur={endsOnLeave(`${layer.id}:text`).onBlur}
          className="input flex-1 min-w-0 px-2 py-1 min-h-[60px] resize-none"
        />
      </label>
      <label className="flex items-center gap-2">
        <span className="text-xs text-ink-muted w-16">Size</span>
        <input
          type="number"
          min={4}
          value={layer.fontSize}
          onChange={(e) =>
            updateLayer(
              layer.id,
              { fontSize: Number(e.target.value) || 4 } as Partial<CanvasLayer>,
              `${layer.id}:fontSize`
            )
          }
          {...endsOnLeave(`${layer.id}:fontSize`)}
          className="input w-20 px-1 py-0.5 font-mono"
        />
      </label>
      <label className="flex items-center gap-2">
        <span className="text-xs text-ink-muted w-16">Color</span>
        <input
          type="text"
          value={layer.fill}
          onChange={(e) =>
            updateLayer(
              layer.id,
              { fill: e.target.value } as Partial<CanvasLayer>,
              `${layer.id}:fill`
            )
          }
          {...endsOnLeave(`${layer.id}:fill`)}
          className="input flex-1 min-w-0 px-2 py-1 font-mono text-xs"
        />
      </label>
    </>
  )
}
