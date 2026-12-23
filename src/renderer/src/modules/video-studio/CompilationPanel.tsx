import { useState } from 'react'
import { nanoid } from 'nanoid'
import { countOf } from '@shared/plural'
import { buildWatermark } from '@shared/watermark'
import { useVideoJobs, useVideoStore } from './store/videoStore'
import { OutputDirLabel } from '../../components/OutputDirLabel'
import { PanelHeader } from '../../components/PanelHeader'
import { reportFailure } from '../../lib/reportFailure'
import { toastSaved } from '../../lib/savedToast'
import { evaluateSuccess, PLATFORM_INFO } from './presets'
import { SuccessIndicator } from './SuccessIndicator'
import { readEvenVolume } from './readEvenVolume'

export function CompilationPanel(): JSX.Element | null {
  const source = useVideoStore((s) => s.source)
  const clips = useVideoStore((s) => s.clips)
  const [fadeMs, setFadeMs] = useState(300)
  const [outDir, setOutDir] = useState<string | null>(null)
  // T-112: the running job (and the id its Cancel targets) outlives the panel.
  const { running: busy, jobId: runningId } = useVideoJobs((s) => s.compile)

  if (!source) return null
  // T-92: the card used to appear only at the second clip, so a person with one
  // clip never learned that compiling existed. It is always here now; with one
  // clip it says what it is waiting for instead of vanishing.
  const needsSecondClip = clips.length < 2

  // T-120: the montage is a 1920x1080 picture, so each clip gets the export
  // grid's verdict for that shape, said before the compile starts.
  const target = PLATFORM_INFO.youtube
  const { width: sourceW, height: sourceH } = source.probe
  const losing = clips.filter(
    // Compile does not use the stacked layout, so judge the crop it does use.
    (c) =>
      evaluateSuccess(target, { ...c, reframeLayout: undefined }, sourceW, sourceH, false)
        .level !== 'green'
  )

  async function pickDir(): Promise<void> {
    const picked = await window.api.video.pickOutputDir()
    if (picked) setOutDir(picked)
  }

  async function exportCompilation(): Promise<void> {
    if (!source) return
    let dir = outDir
    if (!dir) {
      dir = await window.api.video.pickOutputDir()
      if (!dir) return
      setOutDir(dir)
    }
    if (useVideoJobs.getState().compile.running) return
    const jobId = nanoid(10)
    const { patch } = useVideoJobs.getState()
    patch('compile', { running: true, jobId })
    try {
      const targetW = 1920
      const targetH = 1080
      const result = await window.api.video.concat({
        jobId,
        sourcePath: source.filePath,
        outDir: dir,
        // T-120: the clips as they are, so each keeps its whole recipe.
        segments: clips,
        // The one Export saved, as Clip Kit reads it (T-85).
        watermark: buildWatermark(
          await window.api.settings.get<string>('streamerHandle'),
          await window.api.settings.get<string>('watermarkPosition')
        ),
        fadeMs,
        evenVolume: await readEvenVolume(clips),
        width: targetW,
        height: targetH
      })
      toastSaved('Saved the compilation', result.outputPath)
    } catch (err) {
      reportFailure(err, { failed: 'Compilation failed.', canceled: 'Compilation canceled.' })
    } finally {
      patch('compile', { running: false, jobId: null })
    }
  }

  async function cancel(): Promise<void> {
    if (!runningId) return
    await window.api.video.cancelConcat(runningId)
  }

  return (
    <div className="card p-3 flex flex-col gap-3 text-sm">
      <PanelHeader icon="film">Compile clips ({clips.length})</PanelHeader>
      <p className="text-xs text-ink-dim">
        Stitch all clips into one 1920×1080 montage MP4 with optional crossfades. Order = clip
        list order. Each clip keeps its speed, crop, color, text and effects, plus your watermark.
      </p>
      {losing.length === 0 && clips[0] ? (
        <SuccessIndicator
          platform={target}
          clip={clips[0]}
          sourceWidth={sourceW}
          sourceHeight={sourceH}
          judgeLength={false}
        />
      ) : null}
      {losing.length > 0 ? (
        <ul className="flex flex-col gap-1 max-h-32 overflow-y-auto" aria-label="Clips that lose picture">
          {losing.map((c) => (
            <li key={c.id} className="flex flex-col gap-0.5 text-xs">
              <span className="text-ink truncate">{c.name}</span>
              <SuccessIndicator
                platform={target}
                clip={c}
                sourceWidth={sourceW}
                sourceHeight={sourceH}
                judgeLength={false}
              />
            </li>
          ))}
        </ul>
      ) : null}
      {needsSecondClip ? (
        <p className="text-xs text-warn">Add a second clip to compile.</p>
      ) : null}
      <label className="flex items-center gap-2 text-xs">
        <span className="text-ink-muted w-16">Fade</span>
        <input
          type="range"
          min={0}
          max={1500}
          step={50}
          value={fadeMs}
          onChange={(e) => setFadeMs(Number(e.target.value))}
          className="flex-1"
          // M11 fix (round 15): name + formatted value for AT.
          aria-label="Crossfade duration in milliseconds"
          aria-valuetext={`${fadeMs} milliseconds`}
        />
        <span className="font-mono w-14 text-right">{fadeMs} ms</span>
      </label>
      <div className="flex items-center gap-2">
        <button className="btn-ghost px-3 py-1.5 text-xs" onClick={pickDir}>
          <OutputDirLabel outDir={outDir} />
        </button>
        <button
          className="btn-ghost px-3 py-1.5 text-xs ml-auto disabled:opacity-50"
          disabled={busy || needsSecondClip}
          onClick={exportCompilation}
        >
          {busy ? 'Stitching…' : `Compile ${countOf(clips.length, 'clip')}`}
        </button>
        {/* Round 17 B4 */}
        {busy ? (
          <button
            className="btn-ghost px-2 py-1.5 text-xs text-danger hover:text-danger-soft"
            onClick={cancel}
            title="Cancel compilation"
          >
            Cancel
          </button>
        ) : null}
      </div>
    </div>
  )
}
