import { useState } from 'react'
import { nanoid } from 'nanoid'
import toast from 'react-hot-toast'
import { useVideoJobs } from './store/videoStore'
import { OutputDirLabel } from '../../components/OutputDirLabel'
import { PanelHeader } from '../../components/PanelHeader'
import { reportFailure } from '../../lib/reportFailure'
import { toastSaved } from '../../lib/savedToast'

type Position = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'

export function PipPanel(): JSX.Element {
  const [overlayWidth, setOverlayWidth] = useState(360)
  const [position, setPosition] = useState<Position>('bottom-right')
  const [margin, setMargin] = useState(32)
  // T-100: the running composite (and the id its Cancel targets) outlives the panel.
  const { running, jobId, basePath, overlayPath, outDir } = useVideoJobs((s) => s.pip)
  const patch = useVideoJobs((s) => s.patch)

  async function pick(key: 'basePath' | 'overlayPath'): Promise<void> {
    const f = await window.api.video.pickFile()
    if (f) patch('pip', { [key]: f })
  }

  async function pickDir(): Promise<void> {
    const d = await window.api.video.pickOutputDir()
    if (d) patch('pip', { outDir: d })
  }

  async function run(): Promise<void> {
    if (!basePath || !overlayPath) {
      toast.error('Pick both files')
      return
    }
    let dir = outDir
    if (!dir) {
      dir = await window.api.video.pickOutputDir()
      if (!dir) return
      patch('pip', { outDir: dir })
    }
    if (useVideoJobs.getState().pip.running) return
    const jobId = nanoid(10)
    patch('pip', { running: true, jobId })
    try {
      const result = await window.api.video.pipComposite({
        jobId,
        basePath,
        overlayPath,
        outDir: dir,
        overlayWidth,
        position,
        margin
      })
      toastSaved('Saved the picture-in-picture video', result.outputPath)
    } catch (err) {
      reportFailure(err, {
        failed: 'Picture-in-picture failed.',
        canceled: 'Picture-in-picture canceled.'
      })
    } finally {
      patch('pip', { running: false, jobId: null })
    }
  }

  async function cancel(): Promise<void> {
    if (!jobId) return
    await window.api.video.cancelPip(jobId)
  }

  function nameOf(path: string | null): string {
    if (!path) return 'none'
    const c = path.replace(/\\/g, '/')
    return c.substring(c.lastIndexOf('/') + 1)
  }

  return (
    <div className="card p-3 flex flex-col gap-3 text-sm">
      <PanelHeader icon="image">Picture-in-picture composite</PanelHeader>
      <p className="text-xs text-ink-dim">
        Overlay one video on top of another (e.g. webcam on screen). Audio comes from the base
        video.
      </p>
      <div className="grid grid-cols-2 gap-2">
        <button
          className="btn-ghost px-3 py-1.5 text-xs text-left truncate"
          onClick={() => pick('basePath')}
          title={basePath ?? ''}
        >
          Base: {nameOf(basePath)}
        </button>
        <button
          className="btn-ghost px-3 py-1.5 text-xs text-left truncate"
          onClick={() => pick('overlayPath')}
          title={overlayPath ?? ''}
        >
          Overlay: {nameOf(overlayPath)}
        </button>
      </div>
      <div className="grid grid-cols-3 gap-2 text-xs">
        <label className="flex flex-col gap-1">
          <span className="text-ink-muted">Overlay width (px)</span>
          <input
            type="number"
            min={120}
            max={960}
            step={20}
            value={overlayWidth}
            onChange={(e) => setOverlayWidth(Number(e.target.value) || 360)}
            className="bg-bg-base rounded px-2 py-1"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-ink-muted">Margin (px)</span>
          <input
            type="number"
            min={0}
            max={200}
            step={4}
            value={margin}
            onChange={(e) => setMargin(Number(e.target.value) || 0)}
            className="bg-bg-base rounded px-2 py-1"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-ink-muted">Position</span>
          <select
            className="bg-bg-base rounded px-1 py-1"
            value={position}
            onChange={(e) => setPosition(e.target.value as Position)}
          >
            <option value="top-left">Top left</option>
            <option value="top-right">Top right</option>
            <option value="bottom-left">Bottom left</option>
            <option value="bottom-right">Bottom right</option>
          </select>
        </label>
      </div>
      <div className="flex items-center gap-2">
        <button className="btn-ghost px-3 py-1.5 text-xs" onClick={pickDir}>
          <OutputDirLabel outDir={outDir} />
        </button>
        <button
          className="btn-primary px-3 py-1.5 text-xs ml-auto disabled:opacity-50"
          disabled={running}
          onClick={run}
        >
          {running ? 'Compositing…' : 'Composite'}
        </button>
        {/* Round 17 B5 */}
        {running ? (
          <button
            className="btn-ghost px-2 py-1.5 text-xs text-danger hover:text-danger-soft"
            onClick={cancel}
            title="Cancel PiP composite"
          >
            Cancel
          </button>
        ) : null}
      </div>
      {/* Main has no measure of a composite's progress, so no number (T-89). */}
      {running ? (
        <div
          className="h-1.5 bg-bg-hover rounded-full overflow-hidden"
          role="progressbar"
          aria-label="Compositing"
        >
          <div className="h-full bg-accent progress-indeterminate" />
        </div>
      ) : null}
    </div>
  )
}
