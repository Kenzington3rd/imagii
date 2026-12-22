import { useEffect, useState } from 'react'
import { nanoid } from 'nanoid'
import { ensureVideoJobListeners, useVideoJobs, useVideoStore } from './store/videoStore'
import { OutputDirLabel } from '../../components/OutputDirLabel'
import { PanelHeader } from '../../components/PanelHeader'
import { reportFailure } from '../../lib/reportFailure'
import { toastSaved } from '../../lib/savedToast'
import { buildWatermark } from '@shared/watermark'
import { cropFrameSize } from '@shared/safeZone'

type ReframePosition = 'left' | 'center' | 'right'

// This is a FIXED strip, not a tracker (T-85). Round 15 renamed "Smart" to
// "Auto (centered)" because it was only ever a centered crop, but the panel
// still said "Auto-reframe", the tutorial said it would "follow the action",
// and the fourth button duplicated Center. The code decides where the strip
// sits from the side you pick and nothing else, so the copy says that: three
// sides, no 'smart' value left to mislead (main's type and validator dropped
// it too — nothing ever persisted a position, so there is nothing to migrate).
const POSITIONS: Array<{ id: ReframePosition; label: string; hint: string }> = [
  { id: 'left', label: 'Left', hint: 'A 9:16 strip nearer the left edge' },
  { id: 'center', label: 'Center', hint: 'The middle 9:16 strip' },
  { id: 'right', label: 'Right', hint: 'A 9:16 strip nearer the right edge' }
]

/** Plain words for the phase a reframe is in (never the raw id, T-100). */
export function reframePhaseLabel(phase: string): string {
  if (phase === 'rendering') return 'Rendering…'
  if (phase === 'analyzing') return 'Checking the video…'
  if (phase === 'done') return 'Done'
  return 'Starting…'
}

export function ReframePanel(): JSX.Element | null {
  const source = useVideoStore((s) => s.source)
  const clips = useVideoStore((s) => s.clips)
  const selectedClipId = useVideoStore((s) => s.selectedClipId)
  const [position, setPosition] = useState<ReframePosition>('center')
  const [outDir, setOutDir] = useState<string | null>(null)
  // T-112: the running job (and the id its Cancel targets) outlives the panel.
  const { running, percent: progress, phase, jobId: runningId } = useVideoJobs((s) => s.reframe)

  useEffect(() => {
    ensureVideoJobListeners()
  }, [])

  if (!source) return null
  const clip = clips.find((c) => c.id === selectedClipId)
  if (!clip) return null

  const isHorizontal = source.probe.width > source.probe.height
  if (!isHorizontal) return null

  // T-120: the strip is cut from the clip's crop. A crop already 9:16 or
  // narrower leaves the three positions nothing to choose between.
  const frame = clip.cropRect
    ? cropFrameSize(source.probe.width, source.probe.height, clip.cropRect)
    : null
  const cropNote = !frame
    ? null
    : frame.w / frame.h - 9 / 16 >= 0.01
      ? 'The strip is cut from the crop you drew for this clip.'
      : 'Your crop is already 9:16 or narrower, so Left, Center and Right give the same result.'

  async function pickDir(): Promise<void> {
    const picked = await window.api.video.pickOutputDir()
    if (picked) setOutDir(picked)
  }

  async function reframe(): Promise<void> {
    if (!source || !clip) return
    // M13 fix (round 15): the previous `outDir!` referenced the React state,
    // which on the first run was still `null` AT the point of the IPC call —
    // setOutDir() hadn't been committed yet. Capture the resolved value in a
    // local and pass that down. This is a real correctness fix, not a
    // cosmetic !-removal.
    let resolvedOutDir = outDir
    if (!resolvedOutDir) {
      const picked = await window.api.video.pickOutputDir()
      if (!picked) return
      setOutDir(picked)
      resolvedOutDir = picked
    }
    if (useVideoJobs.getState().reframe.running) return
    const jobId = nanoid(10)
    const { patch } = useVideoJobs.getState()
    ensureVideoJobListeners()
    patch('reframe', { running: true, jobId, percent: 0, phase: 'starting' })
    try {
      const result = await window.api.video.reframe({
        jobId,
        sourcePath: source.filePath,
        outDir: resolvedOutDir,
        position,
        clip,
        // The one Export saved, as Clip Kit reads it (T-85).
        watermark: buildWatermark(
          await window.api.settings.get<string>('streamerHandle'),
          await window.api.settings.get<string>('watermarkPosition')
        ),
        targetWidth: 1080,
        targetHeight: 1920
      })
      toastSaved('Saved the vertical version', result.outputPath)
    } catch (err) {
      reportFailure(err, { failed: 'Reframe failed.', canceled: 'Reframe canceled.' })
    } finally {
      patch('reframe', { running: false, jobId: null })
    }
  }

  async function cancel(): Promise<void> {
    if (!runningId) return
    await window.api.video.cancelReframe(runningId)
  }

  return (
    <div className="card p-3 flex flex-col gap-3 text-sm" data-tutorial="video-reframe">
      <PanelHeader
        icon="phone"
        actions={
          <span className="text-xs text-ink-dim">
            {source.probe.width}×{source.probe.height} → 1080×1920
          </span>
        }
      >
        Reframe to 9:16 (center crop)
      </PanelHeader>
      <p className="text-xs text-ink-dim">
        Cuts the trimmed range into a vertical 9:16 version for TikTok, Reels, and Shorts.
        It takes a fixed strip — it does not track faces or action. It keeps the clip's speed,
        crop, color, text and effects, plus your watermark.
      </p>
      {cropNote ? <p className="text-xs text-ink-muted">{cropNote}</p> : null}
      <div className="grid grid-cols-3 gap-1.5">
        {POSITIONS.map((p) => (
          <button
            key={p.id}
            title={p.hint}
            onClick={() => setPosition(p.id)}
            className={`px-2 py-1.5 text-xs rounded border ${
              position === p.id
                ? 'bg-accent text-bg-base border-accent'
                : 'bg-bg-hover border-ink-dim/30 hover:border-accent'
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <button className="btn-ghost px-3 py-1.5 text-xs" onClick={pickDir}>
          <OutputDirLabel outDir={outDir} />
        </button>
        <button
          className="btn-primary px-4 py-1.5 ml-auto disabled:opacity-50"
          disabled={running}
          onClick={reframe}
        >
          {running ? 'Reframing…' : 'Reframe to 9:16'}
        </button>
      </div>
      {running ? (
        <div className="flex items-center gap-2 text-xs text-ink-muted">
          <span>{reframePhaseLabel(phase)}</span>
          {/* Only the render can be measured; before it there is no number. */}
          <div
            className="flex-1 h-1.5 bg-bg-hover rounded-full overflow-hidden"
            role="progressbar"
            aria-label={reframePhaseLabel(phase)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={phase === 'rendering' ? Math.round(progress) : undefined}
          >
            {phase === 'rendering' || phase === 'done' ? (
              <div className="h-full bg-accent" style={{ width: `${Math.round(progress)}%` }} />
            ) : (
              <div className="h-full bg-accent progress-indeterminate" />
            )}
          </div>
          {phase === 'rendering' || phase === 'done' ? (
            <span className="font-mono w-10 text-right">{Math.round(progress)}%</span>
          ) : null}
          {/* Round 17 B1 */}
          <button
            className="btn-ghost px-2 py-1.5 text-xs text-danger hover:text-danger-soft"
            onClick={cancel}
            title="Cancel reframe"
          >
            Cancel
          </button>
        </div>
      ) : null}
    </div>
  )
}
