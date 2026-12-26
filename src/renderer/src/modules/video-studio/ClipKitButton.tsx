import { useState } from 'react'
import toast from 'react-hot-toast'
import { nanoid } from 'nanoid'
import path from 'path-browserify'
import type { Clip } from '@shared/clip'
import { sanitizeFilename } from '@shared/filename'
import { kitCaptionsOutcomeMessage } from '@shared/captions'
import { buildWatermark } from '@shared/watermark'
import { outputDurationSec, type PlatformInfo } from './presets'
import {
  KIT_VERTICAL_NOTE,
  buildKitQueue,
  describeKitLimit,
  formatClipLength,
  isVerticalClip,
  kitEffectivePresets,
  platformsOverLimit
} from './clipKit'
import { readEvenVolume } from './readEvenVolume'
import { CancelledError } from '@shared/cancel'
import { userFacingError } from '@shared/userFacingError'
import { useVideoJobs, useVideoStore } from './store/videoStore'
import { Icon } from '../../components/Icon'
import { Modal } from '../../components/Modal'
import { reportFailure } from '../../lib/reportFailure'

interface ClipKitButtonProps {
  clip: Clip
}

/** Why the captions file was left out of a kit, in plain words (T-100). */
export function srtNotBundledMessage(reason: string): string {
  const failed = "The captions file wasn't added to your Clip Kit."
  if (reason === 'source SRT not found') {
    return `${failed} It has been moved or deleted. Transcribe again, then make the kit again.`
  }
  if (reason === 'source SRT is outside the captions directory') {
    return `${failed} Transcribe again, then make the kit again.`
  }
  return userFacingError(reason, failed).message
}

/**
 * Phase 4D: one-click "Clip Kit" export. Bundles every platform export
 * + 3 thumbnail JPGs into a single named subfolder, ready to drag into a
 * posting tool. With a transcript, the captions are either burned into the
 * videos or bundled as the clip's own .srt, never both (T-123).
 *
 * Orchestration is renderer-side (multiple IPC calls), not a single
 * monolithic main-process call — this lets the UI report progress per
 * piece and lets the user cancel partway via the existing cancel paths.
 */
export function ClipKitButton({ clip }: ClipKitButtonProps): JSX.Element | null {
  const source = useVideoStore((s) => s.source)
  const srtPath = useVideoStore((s) => s.srtPath)
  const captionStyle = useVideoStore((s) => s.captionStyle)
  const burnCaptions = useVideoStore((s) => s.burnCaptionsOnExport)
  // T-112: the running kit lives in the job store, so it is still here (with
  // its Cancel) after a trip to another studio or another clip.
  const kit = useVideoJobs((s) => s.clipKit)
  const { running, phase } = kit
  const otherClip = running && kit.clipId !== clip.id
  // INIT-I (round 16): confirm before cancelling. Clip Kit always has at
  // least 5 platform exports + 3 thumbs queued, so we always confirm here.
  const [showCancelConfirm, setShowCancelConfirm] = useState(false)
  // T-85: the kit's one question. It used to raise the safe-zone modal on
  // every run — picking "every platform" IS the answer to that question,
  // and each platform's centered cut is made on purpose (T-83) — so what a
  // user is asked now is the thing the kit cannot know for them: that the
  // clip is past a platform's typical upload limit.
  const [pendingOver, setPendingOver] = useState<PlatformInfo[] | null>(null)

  if (!source) return null

  // Source seconds: where the three thumbnails are taken from.
  const clipDuration = Math.max(0.1, clip.endSec - clip.startSec)
  // Output seconds (T-97): how long the files the kit writes will run, which
  // is what a platform's limit is about and what the question below quotes.
  const outputSec = outputDurationSec(clip)

  const kitSource = {
    filePath: source.filePath,
    width: source.probe.width,
    height: source.probe.height
  }
  // T-119: a vertical clip makes one file fewer, so the button counts them.
  const fileCount = kitEffectivePresets(kitSource, clip).length
  const vertical = isVerticalClip(kitSource, clip)

  const captions = burnCaptions && srtPath ? { srtPath, style: captionStyle } : undefined
  const withCaptions = captions
    ? ', with captions burned in'
    : srtPath
      ? ', with a captions file'
      : ''

  function startKit(): void {
    if (!source) return
    // The effective set: a vertical clip makes no YouTube 1080p file, so it
    // is not asked about.
    const over = platformsOverLimit(clip, kitEffectivePresets(kitSource, clip))
    if (over.length > 0) {
      setPendingOver(over)
      return
    }
    void runKit()
  }

  function cancelKit(): void {
    if (!kit.batchId) return
    useVideoJobs.getState().patch('clipKit', { cancelRequested: true })
    void window.api.video.cancelBatch(kit.batchId)
  }

  async function runKit(): Promise<void> {
    if (!source || useVideoJobs.getState().clipKit.running) return
    // INIT-E (round 15): seed the picker default with the previous Clip Kit
    // parent. The picker doesn't accept a default in our IPC today, but
    // saving the value on success means future iterations / a friendlier
    // "Use last folder" button can pull from settings.
    const parentDir = await window.api.video.pickOutputDir()
    if (!parentDir) return
    // One id for everything this kit starts, so its Cancel reaches all of it
    // (T-98) and nothing else.
    const batchId = nanoid(10)
    const { patch } = useVideoJobs.getState()
    const setPhase = (next: string): void => patch('clipKit', { phase: next })
    const stopIfCanceled = (): void => {
      if (useVideoJobs.getState().clipKit.cancelRequested) throw new CancelledError()
    }
    patch('clipKit', {
      running: true,
      batchId,
      clipId: clip.id,
      clipName: clip.name,
      cancelRequested: false
    })
    try {
      setPhase('Creating folder…')
      const kitDir = await window.api.video.makeKitDir({
        parentDir,
        clipName: clip.name
      })

      // Tech-debt fix: per-file names get the same sanitizer as the
      // subfolder. Otherwise a clip named with punctuation/symbols
      // produces filenames ffmpeg can write but Windows Explorer renders
      // awkwardly, and the revealInFolder path has to match exactly.
      const safeName = sanitizeFilename(clip.name)

      // One job per platform for this single clip.
      setPhase(`Exporting ${fileCount} platform versions…`)
      // T-85: the watermark an earlier Export SAVED, read where the Export
      // panel reads it (`streamerHandle` + `watermarkPosition`). The kit
      // queued `watermark: null`, so the panel next door stamped a clip and
      // the kit made from the same clip did not.
      const watermark = buildWatermark(
        await window.api.settings.get<string>('streamerHandle'),
        await window.api.settings.get<string>('watermarkPosition')
      )
      const queue = buildKitQueue({
        source: kitSource,
        clip,
        kitDir,
        safeName,
        watermark,
        captions,
        evenVolume: await readEvenVolume(useVideoStore.getState().clips),
        newJobId: () => nanoid(10)
      })
      stopIfCanceled()
      const results = await window.api.video.exportBatch(queue, batchId)

      // Three thumbnails at 25%, 50%, 75% of the clip duration. These run
      // sequentially — they're each ~200-500ms so the total is bounded
      // and the per-step progress message stays informative.
      setPhase('Extracting 3 thumbnail frames…')
      const thumbTimes = [0.25, 0.5, 0.75]
      const len = thumbTimes.length
      for (let i = 0; i < len; i++) {
        const t = thumbTimes[i] ?? 0.5
        const timeSec = clip.startSec + t * clipDuration
        const outPath = path.join(kitDir, `${safeName}_thumb_${i + 1}.jpg`)
        await window.api.video.extractFrame({
          sourcePath: source.filePath,
          timeSec,
          outputPath: outPath,
          batchId,
          // T-119: the picture the clip shows, at thumbnail size.
          cropRect: clip.cropRect,
          width: 1280,
          height: 720
        })
      }

      // Bundle the SRT when the project has a transcript. A failure here
      // (file moved since transcription) is reported and the user still gets
      // the rest of the kit. Not when the captions are burned in (T-123):
      // uploading both draws them twice.
      stopIfCanceled()
      let noCueInRange = false
      if (srtPath && !captions) {
        setPhase('Bundling captions…')
        const srtDest = path.join(kitDir, `${safeName}.srt`)
        const result = await window.api.captions.copySrtTo({
          srcPath: srtPath,
          destPath: srtDest,
          // T-122: the transcript is timed against the whole video; the
          // uploaded clip starts at zero. T-120 is extracting this speed rule
          // into a shared helper.
          range: {
            startSec: clip.startSec,
            endSec: clip.endSec,
            speed: clip.speedMultiplier && clip.speedMultiplier > 0 ? clip.speedMultiplier : 1
          }
        })
        if (!result.ok && result.reason === 'no cue in range') {
          noCueInRange = true
        } else if (!result.ok) {
          toast(srtNotBundledMessage(result.reason), {
            icon: <Icon name="warning" size={18} />,
            duration: 6000
          })
        }
      }

      stopIfCanceled()
      const captionsNote = srtPath
        ? kitCaptionsOutcomeMessage({
            burn: captions !== undefined,
            skippedVideos: results.filter((r) => r.captionsSkipped).length,
            noCueInRange
          })
        : null
      const saved = vertical ? `Saved your Clip Kit. ${KIT_VERTICAL_NOTE}` : 'Saved your Clip Kit'
      // One toast says it all, so nothing about the kit is said twice.
      toast.success(captionsNote ? `${saved}. ${captionsNote}` : saved, {
        duration: vertical || captionsNote ? 10000 : 6000
      })
      // INIT-E (round 15): persist the parent on success.
      void window.api.settings.set('clipKit.lastOutputDir', parentDir)
      // Reveal the folder so the user can grab it for posting.
      const first = queue[0]?.outputFilename
      if (first) void window.api.video.revealInFolder(path.join(kitDir, first))
    } catch (err) {
      reportFailure(err, {
        failed: 'Clip Kit failed.',
        canceled: 'Clip Kit canceled. Files already finished are in your folder.'
      })
    } finally {
      patch('clipKit', { running: false, phase: '' })
    }
  }

  return (
    <span className="inline-flex items-center gap-1">
      <button
        onClick={startKit}
        disabled={running}
        title={
          vertical
            ? `Export this vertical clip for ${fileCount} platforms + 3 thumbnails into one folder (no YouTube 1080p: it gets a Short instead)${withCaptions}`
            : `Export this clip for all ${fileCount} platforms + 3 thumbnails into one folder${withCaptions}`
        }
        className="text-xs px-2 py-1 rounded border border-accent/40 bg-accent/10 hover:bg-accent/20 text-ink-base disabled:opacity-50 inline-flex items-center gap-1.5"
      >
        <Icon name="package" size={13} />
        {running
          ? `${otherClip ? `${kit.clipName}: ` : ''}${phase || 'Working…'}`
          : `Clip Kit (${fileCount} + thumbs)`}
      </button>
      {running ? (
        // B8 fix (round 15) + INIT-I (round 16): the Clip Kit batch can run
        // several minutes; users who pick the wrong source need an abort,
        // and the multi-job confirm prevents a misclick from torching the
        // batch silently.
        <button
          onClick={() => setShowCancelConfirm(true)}
          className="text-xs px-2 py-1 rounded border border-ink-dim/40 hover:bg-bg-hover"
        >
          Cancel
        </button>
      ) : null}
      <Modal
        open={pendingOver !== null}
        onClose={() => setPendingOver(null)}
        title="This clip is long for some platforms"
        className="max-w-md w-full p-5 ring-1 ring-ember/40"
      >
        <div className="flex items-center gap-2 mb-3">
          <span className="text-warn">
            <Icon name="warning" size={18} />
          </span>
          <div aria-hidden="true" className="text-lg font-semibold">This clip is long for some platforms</div>
        </div>
        <p className="text-sm text-ink-base mb-3">
          This clip is {formatClipLength(outputSec)}. It is longer than the typical limit for:
        </p>
        <ul className="bg-bg-hover rounded p-2 text-xs flex flex-col gap-1.5 mb-4">
          {(pendingOver ?? []).map((info) => (
            <li key={info.id}>{describeKitLimit(info)}</li>
          ))}
        </ul>
        <div className="flex justify-end gap-2">
          <button className="btn-ghost px-3 py-1.5 text-sm" onClick={() => setPendingOver(null)}>
            Cancel
          </button>
          <button
            className="btn-primary px-4 py-1.5 text-sm"
            onClick={() => {
              setPendingOver(null)
              void runKit()
            }}
          >
            Export anyway
          </button>
        </div>
      </Modal>
      <Modal
        open={showCancelConfirm}
        onClose={() => setShowCancelConfirm(false)}
        title="Cancel Clip Kit"
        className="max-w-sm w-full p-5"
      >
        <div aria-hidden="true" className="text-lg font-semibold mb-2">Cancel Clip Kit</div>
        <p className="text-sm text-ink-base mb-4">
          Cancel the Clip Kit batch ({fileCount} exports + thumbnails)?
        </p>
        <div className="flex justify-end gap-2">
          <button
            className="btn-ghost px-3 py-1.5 text-sm"
            onClick={() => setShowCancelConfirm(false)}
          >
            Keep running
          </button>
          <button
            className="btn-primary px-3 py-1.5 text-sm"
            onClick={() => {
              setShowCancelConfirm(false)
              cancelKit()
            }}
          >
            Cancel jobs
          </button>
        </div>
      </Modal>
    </span>
  )
}
