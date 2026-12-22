import { useState } from 'react'
import { nanoid } from 'nanoid'
import { clipSpeed, type Clip } from '@shared/clip'
import { buildWatermark } from '@shared/watermark'
import { useVideoJobs, useVideoStore } from './store/videoStore'
import { OutputDirLabel } from '../../components/OutputDirLabel'
import { PanelHeader } from '../../components/PanelHeader'
import { reportFailure } from '../../lib/reportFailure'
import { toastSaved } from '../../lib/savedToast'
import { outputDurationSec } from './presets'

const SPEEDS = [0.5, 1, 1.5, 2, 3]

/** Will the GIF itself run over about 10 s? The range divided by the speed the
 *  GIF is made at (T-120), not the source seconds. */
export function gifRunsLong(clip: Pick<Clip, 'startSec' | 'endSec'>, speed: number): boolean {
  return outputDurationSec({ ...clip, speedMultiplier: speed }) > 10
}

export function GifPanel(): JSX.Element | null {
  const source = useVideoStore((s) => s.source)
  const clips = useVideoStore((s) => s.clips)
  const selectedClipId = useVideoStore((s) => s.selectedClipId)
  const [width, setWidth] = useState(480)
  const [fps, setFps] = useState(15)
  // T-120: the clip's own speed until the user picks one for this clip's GIF.
  const [picked, setPicked] = useState<{ clipId: string; speed: number } | null>(null)
  const [outDir, setOutDir] = useState<string | null>(null)
  // T-112: the running job (and the id its Cancel targets) outlives the panel.
  const { running: busy, jobId: runningId } = useVideoJobs((s) => s.gif)

  if (!source) return null
  const clip = clips.find((c) => c.id === selectedClipId)
  if (!clip) return null

  const speed = picked?.clipId === clip.id ? picked.speed : clipSpeed(clip)
  const speeds = SPEEDS.includes(speed) ? SPEEDS : [...SPEEDS, speed].sort((a, b) => a - b)
  const tooLong = gifRunsLong(clip, speed)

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
        // T-124: the clip as it is, so the GIF keeps its whole recipe.
        clip,
        watermark: buildWatermark(
          await window.api.settings.get<string>('streamerHandle'),
          await window.api.settings.get<string>('watermarkPosition')
        ),
        width,
        fps,
        speed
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
      <p className="text-xs text-ink-dim">
        Makes a GIF of the selected clip at the speed picked here. It keeps the clip's crop,
        color, text and effects, plus your watermark.
      </p>
      {tooLong ? (
        <p className="text-xs text-warn">
          GIF exports over about 10 s get huge. Trim the clip first.
        </p>
      ) : null}
      <div className="grid grid-cols-3 gap-2">
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-ink-muted">Width</span>
          <select
            className="input px-1 py-0.5"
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
            className="input px-1 py-0.5"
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
            className="input px-1 py-0.5"
            value={speed}
            onChange={(e) => setPicked({ clipId: clip.id, speed: Number(e.target.value) })}
          >
            {speeds.map((s) => (
              <option key={s} value={String(s)}>
                {Number(s.toFixed(2))}×
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="flex items-center gap-2">
        <button className="btn-ghost px-3 py-1.5 text-xs" onClick={pickDir}>
          <OutputDirLabel outDir={outDir} />
        </button>
        <button
          className="btn-ghost px-4 py-1.5 ml-auto disabled:opacity-50"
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
