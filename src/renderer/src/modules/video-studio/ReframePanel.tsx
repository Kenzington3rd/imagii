import { ProgressBar } from '../../components/ProgressBar'
import { useEffect, useState } from 'react'
import { nanoid } from 'nanoid'
import { ensureVideoJobListeners, useVideoJobs, useVideoStore } from './store/videoStore'
import { OutputDirLabel } from '../../components/OutputDirLabel'
import { PanelHeader } from '../../components/PanelHeader'
import { reportFailure } from '../../lib/reportFailure'
import { toastSaved } from '../../lib/savedToast'
import { buildWatermark } from '@shared/watermark'
import { readEvenVolume, useEvenVolumeBox } from './readEvenVolume'
import { cropFrameSize } from '@shared/safeZone'
import { isStacked, reframeBoxes } from '@shared/reframeLayout'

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

function choiceClass(chosen: boolean): string {
  return `px-2 py-1.5 text-xs rounded border ${
    chosen
      ? 'bg-accent text-bg-base border-accent'
      : 'bg-bg-hover border-ink-dim/30 hover:border-accent'
  }`
}

/** Plain words for the phase a reframe is in (never the raw id, T-100). */
export function reframePhaseLabel(phase: string): string {
  if (phase === 'rendering') return 'Rendering…'
  if (phase === 'analyzing') return 'Checking the video…'
  if (phase === 'done') return 'Done'
  return 'Starting…'
}

/**
 * T-141: what happens to the sound, and how to change it from where the Export
 * box stands. With no saved choice the box can show unticked while this file is
 * still levelled, and "turn it off" alone could not be followed.
 */
export function soundNote({ saved, ticked }: { saved?: boolean; ticked: boolean }): string {
  if (saved === false) {
    return 'Even volume is off in Export, so the original sound is kept. Tick it to level the sound.'
  }
  const levelled =
    'Sound is levelled to what TikTok, Reels and Shorts expect. Turn Even volume off in Export to keep the original.'
  return saved === undefined && !ticked
    ? `${levelled} It already looks off there, so tick it once, then untick it.`
    : levelled
}

export function ReframePanel(): JSX.Element | null {
  const source = useVideoStore((s) => s.source)
  const clips = useVideoStore((s) => s.clips)
  const selectedClipId = useVideoStore((s) => s.selectedClipId)
  const setLayout = useVideoStore((s) => s.setClipReframeLayout)
  const endGesture = useVideoStore((s) => s.endGesture)
  const [position, setPosition] = useState<ReframePosition>('center')
  const [outDir, setOutDir] = useState<string | null>(null)
  const evenVolume = useEvenVolumeBox()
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
  // T-129: the layout lives on the clip, with the boxes placed for it.
  const stacked = isStacked(clip)
  const boxes = reframeBoxes(clip, source.probe.width, source.probe.height)

  /** A strip keeps the boxes, so choosing the layout again brings them back. */
  function chooseStacked(on: boolean): void {
    if (!clip || on === stacked) return
    setLayout(clip.id, { ...boxes, stacked: on })
    endGesture()
  }

  const cropNote = !frame
    ? null
    : stacked
      ? 'The two boxes decide what is kept. The crop you drew for this clip is not used for vertical files.'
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
        ...(stacked ? { layout: 'stacked' as const, ...boxes } : {}),
        clip,
        // The one Export saved, as Clip Kit reads it (T-85).
        watermark: buildWatermark(
          await window.api.settings.get<string>('streamerHandle'),
          await window.api.settings.get<string>('watermarkPosition')
        ),
        evenVolume: await readEvenVolume(clips, { shortForm: true }),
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
        {stacked ? 'Reframe to 9:16 (stacked)' : 'Reframe to 9:16 (center crop)'}
      </PanelHeader>
      <p className="text-xs text-ink-dim">
        Cuts the trimmed range into a vertical 9:16 version for TikTok, Reels, and Shorts.{' '}
        {stacked
          ? "It stacks the two boxes you place; they stay put and do not track faces or action. It keeps the clip's speed, color, text and effects, plus your watermark."
          : "It takes a fixed strip — it does not track faces or action. It keeps the clip's speed, crop, color, text and effects, plus your watermark."}
      </p>
      <p className="text-xs text-ink-muted">{soundNote(evenVolume)}</p>
      {cropNote ? <p className="text-xs text-ink-muted">{cropNote}</p> : null}
      <div className="grid grid-cols-3 gap-1.5">
        {POSITIONS.map((p) => (
          <button
            key={p.id}
            title={p.hint}
            onClick={() => {
              setPosition(p.id)
              chooseStacked(false)
            }}
            aria-pressed={!stacked && position === p.id}
            className={choiceClass(!stacked && position === p.id)}
          >
            {p.label}
          </button>
        ))}
        <button
          title="Your webcam on top, the game below"
          onClick={() => chooseStacked(true)}
          aria-pressed={stacked}
          className={`col-span-3 ${choiceClass(stacked)}`}
        >
          Facecam over gameplay
        </button>
      </div>
      {stacked ? (
        <p className="text-xs text-ink-muted">
          Your webcam on top, the game below. On the player, drag the Facecam box onto your
          webcam and the Gameplay box onto the game. Drag a corner to resize. Export and Clip Kit
          use this layout for vertical files too.
        </p>
      ) : null}
      <div className="flex items-center gap-2">
        <button className="btn-ghost px-3 py-1.5 text-xs" onClick={pickDir}>
          <OutputDirLabel outDir={outDir} />
        </button>
        <button
          className="btn-ghost px-4 py-1.5 ml-auto disabled:opacity-50"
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
          <ProgressBar
            label={reframePhaseLabel(phase)}
            percent={phase === 'rendering' || phase === 'done' ? progress : null}
          />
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
