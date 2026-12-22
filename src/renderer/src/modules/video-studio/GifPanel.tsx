import { useState } from 'react'
import { nanoid } from 'nanoid'
import { useVideoJobs, useVideoStore } from './store/videoStore'
import { OutputDirLabel } from '../../components/OutputDirLabel'
import { PanelHeader } from '../../components/PanelHeader'
import { reportFailure } from '../../lib/reportFailure'
import { toastSaved } from '../../lib/savedToast'

export function GifPanel(): JSX.Element | null {
  const source = useVideoStore((s) => s.source)
  const clips = useVideoStore((s) => s.clips)
  const selectedClipId = useVideoStore((s) => s.selectedClipId)
  const [width, setWidth] = useState(480)
  const [fps, setFps] = useState(15)
  const [speed, setSpeed] = useState(1)
  const [outDir, setOutDir] = useState<string | null>(null)
  // T-112: the running job (and the id its Cancel targets) outlives the panel.
  const { running: busy, jobId: runningId } = useVideoJobs((s) => s.gif)

  if (!source) return null
  const clip = clips.find((c) => c.id === selectedClipId)
  if (!clip) return null

  const duration = clip.endSec - clip.startSec
  const tooLong = duration > 10

  async function pickDir(): Promise<void> {
    const picked = await window.api.video.pickOutputDir()
    if (picked) setOutDir(picked)
  }

  async function exportGif(): Promise<void> {
    if (!source || !clip) return
    let dir = outDir
    if (!dir) {
      dir = await window.api.video.pickOutputDir()
      if (!dir) return
      setOutDir(dir)
    }
    if (useVideoJobs.getState().gif.running) return
    const jobId = nanoid(10)
    const { patch } = useVideoJobs.getState()
    patch('gif', { running: true, jobId })
    try {
      const result = await window.api.video.exportGif({
        jobId,
        sourcePath: source.filePath,
        outDir: dir,
        startSec: clip.startSec,
        endSec: clip.endSec,
        width,
        fps,
        speed,
        // T-96: the GIF is made from the crop the user drew for this clip.
        cropRect: clip.cropRect
      })
      toastSaved('Saved the GIF', result.outputPath)
    } catch (err) {
      reportFailure(err, { failed: 'GIF export failed.', canceled: 'GIF canceled.' })
    } finally {
      patch('gif', { running: false, jobId: null })
    }
  }

  async function cancel(): Promise<void> {
    if (!runningId) return
    await window.api.video.cancelGif(runningId)
  }

  return (
    <div className="card p-3 flex flex-col gap-3 text-sm">
      <PanelHeader icon="image">Export as GIF</PanelHeader>
      {tooLong ? (
        <p className="text-xs text-warn">
          GIF exports over about 10 s get huge. Trim the clip first.
        </p>
      ) : null}
      <div className="grid grid-cols-3 gap-2">
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-ink-muted">Width</span>
          <select
            className="bg-bg-base rounded px-1 py-0.5"
            value={width}
            onChange={(e) => setWidth(Number(e.target.value))}
          >
            <option value="240">240 px</option>
            <option value="320">320 px</option>
            <option value="480">480 px</option>
            <option value="640">640 px</option>
            <option value="800">800 px</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-ink-muted">Frame rate</span>
          <select
            className="bg-bg-base rounded px-1 py-0.5"
            value={fps}
            onChange={(e) => setFps(Number(e.target.value))}
          >
            <option value="10">10 fps</option>
            <option value="12">12 fps</option>
            <option value="15">15 fps</option>
            <option value="20">20 fps</option>
            <option value="24">24 fps</option>
            <option value="30">30 fps</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-ink-muted">Speed</span>
          <select
            className="bg-bg-base rounded px-1 py-0.5"
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
          >
            <option value="0.5">0.5×</option>
            <option value="1">1×</option>
            <option value="1.5">1.5×</option>
            <option value="2">2×</option>
            <option value="3">3×</option>
          </select>
        </label>
      </div>
      <div className="flex items-center gap-2">
        <button className="btn-ghost px-3 py-1.5 text-xs" onClick={pickDir}>
          <OutputDirLabel outDir={outDir} />
        </button>
        <button
          className="btn-primary px-4 py-1.5 ml-auto disabled:opacity-50"
          disabled={busy}
          onClick={exportGif}
          // The GIF job has no percent feed — this button label IS the
          // progress line. aria-live announces the Exporting…/done flip to
          // screen readers (role="status" would clobber the button role).
          aria-live="polite"
        >
          {busy ? 'Exporting…' : 'Export GIF'}
        </button>
        {/* Round 17 B2 */}
        {busy ? (
          <button
            className="btn-ghost px-2 py-1.5 text-xs text-danger hover:text-danger-soft"
            onClick={cancel}
            title="Cancel GIF export"
          >
            Cancel
          </button>
        ) : null}
      </div>
    </div>
  )
}
