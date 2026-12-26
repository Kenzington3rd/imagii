import { useCanvasStore } from './state/canvasStore'
import { Icon } from '../../components/Icon'
import { PanelHeader } from '../../components/PanelHeader'
import { assertDefined } from '@shared/assert'
import { hintTag } from '@shared/canvas'

export function LayerPanel(): JSX.Element {
  const layers = useCanvasStore((s) => s.doc.layers)
  const selectedLayerId = useCanvasStore((s) => s.selectedLayerId)
  const selectLayer = useCanvasStore((s) => s.selectLayer)
  const removeLayer = useCanvasStore((s) => s.removeLayer)
  const toggleVisible = useCanvasStore((s) => s.toggleVisible)
  const toggleLocked = useCanvasStore((s) => s.toggleLocked)
  const reorderLayers = useCanvasStore((s) => s.reorderLayers)
  const duplicateLayer = useCanvasStore((s) => s.duplicateLayer)

  // M13 fix (round 15): `!` on every array index swap. The index guards
  // above (idx < ids.length - 1, idx > 0) make these logically safe, but
  // the assertDefined gives a clean error if the guard ever drifts.
  function moveUp(id: string): void {
    const ids = layers.map((l) => l.id)
    const idx = ids.indexOf(id)
    if (idx < ids.length - 1) {
      const next = [...ids]
      const a = assertDefined(next[idx], `layer id at ${idx}`)
      const b = assertDefined(next[idx + 1], `layer id at ${idx + 1}`)
      next[idx] = b
      next[idx + 1] = a
      reorderLayers(next)
    }
  }

  function moveDown(id: string): void {
    const ids = layers.map((l) => l.id)
    const idx = ids.indexOf(id)
    if (idx > 0) {
      const next = [...ids]
      const a = assertDefined(next[idx], `layer id at ${idx}`)
      const b = assertDefined(next[idx - 1], `layer id at ${idx - 1}`)
      next[idx] = b
      next[idx - 1] = a
      reorderLayers(next)
    }
  }

  return (
    <div className="card p-3 flex flex-col gap-2" data-tutorial="image-layers">
      <PanelHeader icon="layers">Layers ({layers.length})</PanelHeader>
      {layers.length === 0 ? (
        <p className="text-xs text-ink-dim">
          Drop or paste an image, or draw with the toolbar above.
        </p>
      ) : null}
      <ul className="flex flex-col gap-1">
        {[...layers].reverse().map((layer) => {
          const isSelected = layer.id === selectedLayerId
          return (
            <li
              key={layer.id}
              onClick={() => selectLayer(layer.id)}
              className={`flex items-center gap-1.5 px-2 py-1.5 rounded cursor-pointer text-sm ${
                isSelected ? 'bg-accent/15 border border-accent' : 'hover:bg-bg-hover border border-transparent'
              }`}
            >
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  toggleVisible(layer.id)
                }}
                className={`w-5 flex justify-center ${
                  layer.visible ? 'text-ink-base' : 'text-ink-dim'
                } hover:text-accent`}
                title="Show/hide"
              >
                <Icon name={layer.visible ? 'eye' : 'eye-off'} size={14} />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  toggleLocked(layer.id)
                }}
                className={`w-5 flex justify-center ${
                  layer.locked ? 'text-accent' : 'text-ink-dim'
                } hover:text-accent`}
                title={layer.locked ? 'Unlock' : 'Lock'}
                aria-label={layer.locked ? 'Unlock layer' : 'Lock layer'}
              >
                <Icon name={layer.locked ? 'lock' : 'unlock'} size={14} />
              </button>
              <span className="flex-1 min-w-0 flex flex-col items-start">
                {/* The row's keyboard way in. Its click reaches the li's
                    handler, which also covers the row around it. */}
                <button
                  type="button"
                  aria-pressed={isSelected}
                  title={layer.name}
                  className="max-w-full text-left line-clamp-2 break-words"
                >
                  {layer.name}
                </button>
                {/* T-91: said where the user is looking, not only in docs — a
                    hint or a reference stays on the canvas but is left out of
                    every export. Text, not just color, and AA on the row. */}
                {hintTag(layer) ? (
                  <span className="text-xs text-ink-muted whitespace-nowrap" title="won't export">
                    {hintTag(layer)!.split(' \u2014 ')[0]}
                    {hintTag(layer)!.includes(' \u2014 ') ? (
                      <span className="sr-only"> {'\u2014'} won't export</span>
                    ) : null}
                  </span>
                ) : null}
              </span>
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  moveUp(layer.id)
                }}
                className="text-ink-dim hover:text-ink-base px-1 flex"
                title="Move up"
                aria-label="Move layer up"
              >
                <Icon name="chevron-up" size={14} />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  moveDown(layer.id)
                }}
                className="text-ink-dim hover:text-ink-base px-1 flex"
                title="Move down"
                aria-label="Move layer down"
              >
                <Icon name="chevron-down" size={14} />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  duplicateLayer(layer.id)
                }}
                className="text-ink-dim hover:text-ink-base px-1 flex"
                title="Duplicate"
                aria-label="Duplicate layer"
              >
                <Icon name="copy" size={14} />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  removeLayer(layer.id)
                }}
                className="text-ink-dim hover:text-danger px-1 flex"
                title="Remove layer"
                aria-label="Remove layer"
              >
                <Icon name="close" size={14} />
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
