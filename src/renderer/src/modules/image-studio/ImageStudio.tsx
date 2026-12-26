import { useEffect } from 'react'

// INIT-F (round 15): human-readable tool labels for the header badge.
const TOOL_LABELS: Record<string, string> = {
  select: 'Select',
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  line: 'Line',
  pencil: 'Pencil'
}
import { HomeLink } from '../../components/HomeLink'
import { Icon } from '../../components/Icon'
import { hasDialogClaim } from '../../hooks/useFocusTrap'
import { Canvas } from './Canvas'
import { Toolbar } from './Toolbar'
import { LayerPanel } from './LayerPanel'
import { PropertiesPanel } from './PropertiesPanel'
import { ImportPanel } from './ImportPanel'
import { ExportDialog } from './ExportDialog'
import { useCanvasStore } from './state/canvasStore'
import { Tutorial } from '../../components/Tutorial'
import { TutorialButton } from '../../components/TutorialButton'
import { useTutorial } from '../../hooks/useTutorial'
import { useUndoRedoHotkeys } from '../../hooks/useUndoRedoHotkeys'
import { imageTutorial } from '../../tutorials/imageTutorial'

export function ImageStudio(): JSX.Element {
  const undo = useCanvasStore((s) => s.undo)
  const redo = useCanvasStore((s) => s.redo)
  const canUndo = useCanvasStore((s) => s.canUndo())
  const canRedo = useCanvasStore((s) => s.canRedo())
  const tool = useCanvasStore((s) => s.tool)
  const setTool = useCanvasStore((s) => s.setTool)
  const removeLayer = useCanvasStore((s) => s.removeLayer)
  const selectedLayerId = useCanvasStore((s) => s.selectedLayerId)
  const hasDocument = useCanvasStore((s) => s.hasDocument)
  // T-86: held until there is a canvas (a template picked, an image imported,
  // a blank one made) — the picker alone is not a canvas to tour.
  const tutorial = useTutorial(imageTutorial, hasDocument)

  // T-15: undo/redo moved to the shared hook; this listener keeps the
  // canvas-only bindings (delete + tool switching).
  useUndoRedoHotkeys(undo, redo)

  useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      // T-68/T-75: a dialog or tour coachmark is a claim over the window.
      // Without this, Delete removed the selected layer behind its scrim and
      // R/O/L/P switched the tool on a canvas the user could not see.
      if (hasDialogClaim()) return
      const tag = (e.target as HTMLElement).tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      const ctrl = e.ctrlKey || e.metaKey
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedLayerId) {
          e.preventDefault()
          removeLayer(selectedLayerId)
        }
      } else if (e.key === 'v' || e.key === 'V') {
        if (!ctrl) setTool('select')
      } else if (e.key === 'r' || e.key === 'R') {
        setTool('rect')
      } else if (e.key === 'o' || e.key === 'O') {
        setTool('ellipse')
      } else if (e.key === 'l' || e.key === 'L') {
        setTool('line')
      } else if (e.key === 'p' || e.key === 'P') {
        setTool('pencil')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectedLayerId, removeLayer, setTool])

  return (
    <main className="h-full overflow-hidden max-lg:overflow-auto [@media(max-height:720px)]:overflow-auto px-6 py-5 flex flex-col gap-4">
      <header className="flex items-center justify-between flex-shrink-0">
        <div>
          <HomeLink />
          <h1 tabIndex={-1} className="text-2xl font-semibold mt-1">Stream Graphics</h1>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <button
            className="btn-ghost px-3 py-1.5 disabled:opacity-50 inline-flex items-center gap-1.5"
            disabled={!canUndo}
            onClick={undo}
          >
            <Icon name="undo" size={15} /> Undo
          </button>
          <button
            className="btn-ghost px-3 py-1.5 disabled:opacity-50 inline-flex items-center gap-1.5"
            disabled={!canRedo}
            onClick={redo}
          >
            <Icon name="redo" size={15} /> Redo
          </button>
          {/* INIT-F (round 15): map the internal tool ids to readable labels.
              The Toolbar already shows the active tool visually so this is a
              redundancy aimed at AT / quick visual confirmation. */}
          <span className="ml-2 text-xs text-ink-muted">Tool: {TOOL_LABELS[tool] ?? tool}</span>
          <TutorialButton onClick={tutorial.start} />
        </div>
      </header>

      {!hasDocument ? (
        <ImportPanel />
      ) : (
        <>
          <ImportPanel />
          <Toolbar />
          <div className="flex-1 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_clamp(300px,22%,380px)] gap-4 min-h-0 max-lg:flex-none [@media(max-height:720px)]:flex-none">
            <div className="flex flex-col gap-3 min-h-0 min-w-0">
              <Canvas />
              <ExportDialog />
            </div>
            <div className="flex flex-col gap-3 overflow-y-auto">
              <LayerPanel />
              <PropertiesPanel />
            </div>
          </div>
        </>
      )}

      {tutorial.active ? (
        <Tutorial def={tutorial.def} onClose={tutorial.stop} />
      ) : null}
    </main>
  )
}
