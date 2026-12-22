import { useState } from 'react'
import { BLANK_SIZES, CANVAS_MAX_PX, CANVAS_MIN_PX } from '@shared/canvas'
import { Modal } from '../../components/Modal'
import { useCanvasStore } from './state/canvasStore'

interface BlankCanvasDialogProps {
  open: boolean
  onClose: () => void
}

const inRange = (n: number): boolean =>
  Number.isInteger(n) && n >= CANVAS_MIN_PX && n <= CANVAS_MAX_PX

/** T-114: start from an empty canvas, at a size a streamer actually makes. */
export function BlankCanvasDialog({ open, onClose }: BlankCanvasDialogProps): JSX.Element | null {
  const setDocument = useCanvasStore((s) => s.setDocument)
  const hasDocument = useCanvasStore((s) => s.hasDocument)
  const [width, setWidth] = useState('1280')
  const [height, setHeight] = useState('720')
  const [transparent, setTransparent] = useState(false)
  const valid = inRange(Number(width)) && inRange(Number(height))

  function create(w: number, h: number, seeThrough: boolean): void {
    // A blank page is white for the same reason canvasStore's default is: it
    // is document content. Emotes and badges need to be see-through.
    setDocument({
      width: w,
      height: h,
      background: seeThrough ? 'transparent' : '#ffffff',
      layers: []
    })
    onClose()
  }

  return (
    <Modal open={open} onClose={onClose} title="Blank canvas" className="w-full max-w-lg">
      <div className="flex items-center justify-between p-4 border-b border-ink-dim/30">
        <h2 className="text-lg font-semibold">Blank canvas</h2>
        <button className="text-ink-dim hover:text-ink-base" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="p-4 flex flex-col gap-4 max-h-[70vh] overflow-auto">
        {hasDocument ? (
          <p className="text-xs text-ink-muted">Replaces the current canvas. Undo brings it back.</p>
        ) : null}
        <div className="grid grid-cols-2 gap-2">
          {BLANK_SIZES.map((s) => (
            <button
              key={s.label}
              className="btn-ghost px-3 py-2 text-left"
              onClick={() => create(s.width, s.height, s.transparent)}
            >
              <span className="block text-sm">{s.label}</span>{' '}
              <span className="block text-xs text-ink-muted font-mono">
                {s.width} × {s.height}
              </span>
            </button>
          ))}
        </div>
        <form
          className="flex flex-col gap-2 text-sm"
          onSubmit={(e) => {
            e.preventDefault()
            if (valid) create(Number(width), Number(height), transparent)
          }}
        >
          <div className="text-xs text-ink-muted">Custom size</div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5">
              Width
              <input
                type="number"
                value={width}
                onChange={(e) => setWidth(e.target.value)}
                className="w-24 bg-bg-base rounded px-2 py-1 font-mono"
              />
            </label>
            <label className="flex items-center gap-1.5">
              Height
              <input
                type="number"
                value={height}
                onChange={(e) => setHeight(e.target.value)}
                className="w-24 bg-bg-base rounded px-2 py-1 font-mono"
              />
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={transparent}
                onChange={(e) => setTransparent(e.target.checked)}
              />
              See-through background
            </label>
            <button type="submit" className="btn-primary ml-auto" disabled={!valid}>
              Create
            </button>
          </div>
          {!valid ? (
            <p className="text-xs text-danger" role="alert">
              Width and height must be {CANVAS_MIN_PX} to {CANVAS_MAX_PX} pixels.
            </p>
          ) : null}
        </form>
      </div>
    </Modal>
  )
}
