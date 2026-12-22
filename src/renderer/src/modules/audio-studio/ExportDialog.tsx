import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { nanoid } from 'nanoid'
import type { AudioOutputFormat } from '@shared/audio'
import { AUDIO_FORMAT_LABELS, AUDIO_PASS_LABELS } from '@shared/audio'
import { assertDefined } from '@shared/assert'
import { ensureAudioJobListener, useAudioJob, useAudioStore } from './state/audioStore'
import { PanelHeader } from '../../components/PanelHeader'
import { reportFailure } from '../../lib/reportFailure'

const FORMATS: AudioOutputFormat[] = ['mp3', 'wav', 'flac', 'aac']

export function ExportDialog(): JSX.Element | null {
  const source = useAudioStore((s) => s.source)
  const chain = useAudioStore((s) => s.chain)
  const [format, setFormat] = useState<AudioOutputFormat>('mp3')
  const [bitrate, setBitrate] = useState('192k')
  const [muxBack, setMuxBack] = useState(true)
  const job = useAudioJob((s) => s.job)
  const running = useAudioJob((s) => s.running)

  useEffect(() => {
    ensureAudioJobListener()
  }, [])

  if (!source) return null

  async function startExport(): Promise<void> {
    if (!source) return
    const saveFormat = source.fromVideo && muxBack ? 'mp4' : format
    let outputPath: string | null
    try {
      const defaultName = await window.api.audio.suggestOutputName(
        source.fromVideo?.videoPath ?? source.filePath,
        saveFormat
      )
      outputPath = await window.api.audio.pickOutputFile({ defaultName, format: saveFormat })
    } catch (err) {
      // Before the first await this was outside any catch: a rejection here
      // left the button looking fine and the user with no word at all.
      reportFailure(err, { failed: 'Export failed.' })
      return
    }
    if (!outputPath) return

    const jobId = nanoid(10)
    // The first phase is the measuring pass when loudness is on (the render
    // can only start once it is done) — naming "Rendering…" first would say
    // the wrong thing for as long as the measure takes.
    // The Save dialog was open for a while; another export may have started.
    if (useAudioJob.getState().running) return
    ensureAudioJobListener()
    useAudioJob.getState().start({
      jobId,
      pass: chain.loudnorm ? 'measure' : 'render',
      plan: {
        measure: chain.loudnorm,
        mux: Boolean(source.fromVideo && muxBack && chain.cutRegions.length > 0)
      },
      percent: 0
    })
    try {
      let result
      if (source.fromVideo && muxBack) {
        result = await window.api.audio.mux({
          jobId,
          videoPath: source.fromVideo.videoPath,
          sourcePath: source.filePath,
          outputPath,
          chain
        })
        toast.success('Cleaned audio attached to the video')
      } else {
        result = await window.api.audio.export({
          jobId,
          sourcePath: source.filePath,
          outputPath,
          chain,
          format,
          bitrate: format === 'mp3' || format === 'aac' ? bitrate : undefined
        })
        toast.success('Cleaned audio exported')
      }
      if (result.loudnessSkipped) {
        toast('This audio is silent, so volume levelling was skipped', { duration: 8000 })
      }
      useAudioJob.getState().finish({ percent: 100, outputPath })
    } catch (err) {
      // T-84: a Cancel arrives here too — the killed ffmpeg rejects this
      // call — carrying the sentinel, so the neutral line is raised from ONE
      // place (cancelExport below only asks main to stop).
      const { cancelled } = reportFailure(err, {
        failed: 'Export failed.',
        canceled: 'Audio export canceled.'
      })
      useAudioJob.getState().finish({ stopped: cancelled ? 'Canceled' : 'Failed' })
    }
  }

  // B10 fix (round 16): audio export+mux passes can run for minutes on a
  // long source. Round 15 wired Cancel into video export / ClipKit /
  // RecordStudio but the audio dialog was missed. Backend cancelAudioJob
  // already exists.
  async function cancelExport(): Promise<void> {
    if (!job) return
    try {
      await window.api.audio.cancel(job.jobId)
    } catch {
      /* the export call rejecting on the kill is the signal; nothing to add */
    }
  }

  return (
    <div className="card p-4 flex flex-col gap-3">
      <PanelHeader icon="download">Export</PanelHeader>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label className="flex items-center gap-1.5">
          <span className="text-ink-muted text-xs">Format</span>
          <select
            className="bg-bg-base rounded px-2 py-1 disabled:opacity-50"
            value={format}
            onChange={(e) => setFormat(e.target.value as AudioOutputFormat)}
            disabled={Boolean(source.fromVideo && muxBack)}
          >
            {FORMATS.map((f) => (
              <option key={f} value={f}>
                {AUDIO_FORMAT_LABELS[f]}
              </option>
            ))}
          </select>
        </label>
        {(format === 'mp3' || format === 'aac') &&
        !(source.fromVideo && muxBack) ? (
          <label className="flex items-center gap-1.5">
            <span className="text-ink-muted text-xs">Bitrate</span>
            <select
              className="bg-bg-base rounded px-2 py-1"
              value={bitrate}
              onChange={(e) => setBitrate(e.target.value)}
            >
              <option value="128k">128 kbps</option>
              <option value="192k">192 kbps</option>
              <option value="256k">256 kbps</option>
              <option value="320k">320 kbps</option>
            </select>
          </label>
        ) : null}
        {source.fromVideo ? (
          <label className="flex items-center gap-1.5 text-sm">
            <input
              type="checkbox"
              checked={muxBack}
              onChange={(e) => setMuxBack(e.target.checked)}
            />
            Re-attach to video (output .mp4)
          </label>
        ) : null}
        {source.fromVideo && muxBack && chain.cutRegions.length > 0 ? (
          <p className="basis-full text-xs text-ink-dim">
            Parts you removed come out of the picture too, so imagii re-encodes the video to
            match. That takes longer than attaching the sound alone.
          </p>
        ) : null}

        <button
          className="btn-primary px-4 py-1.5 ml-auto disabled:opacity-50"
          disabled={running}
          onClick={startExport}
        >
          {running ? 'Exporting…' : 'Export'}
        </button>
        {running && job ? (
          <button
            type="button"
            className="px-3 py-1.5 text-sm rounded bg-bg-hover hover:bg-bg-elevated text-ink-base"
            onClick={cancelExport}
          >
            Cancel
          </button>
        ) : null}
      </div>

      {job ? (
        <div className="flex items-center gap-3 text-sm">
          {/* T-100: the same two words as the video queue for a bar that stopped. */}
          <span
            className={`text-xs w-36 ${
              job.stopped === 'Failed' ? 'text-danger font-medium' : 'text-ink-muted'
            }`}
            role="status"
          >
            {job.stopped ?? AUDIO_PASS_LABELS[job.pass]}
          </span>
          <div
            className="flex-1 h-1.5 bg-bg-hover rounded-full overflow-hidden"
            role="progressbar"
            aria-label="Audio export progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(job.percent)}
          >
            <div
              className={`h-full ${
                job.stopped === 'Canceled'
                  ? 'bg-ink-dim'
                  : job.stopped
                    ? 'bg-danger-strong'
                    : 'bg-accent'
              }`}
              style={{ width: `${Math.round(job.percent)}%` }}
            />
          </div>
          <span className="font-mono text-xs text-ink-muted w-10 text-right">
            {Math.round(job.percent)}%
          </span>
          {job.outputPath ? (
            <button
              className="text-xs text-accent hover:underline"
              // M13 fix (round 15): `!` was guarded by the outer `job.outputPath ?`
              // ternary, but the inner closure runs later (click) and TS narrowing
              // doesn't survive that gap. assertDefined makes the contract explicit
              // and gives a clean error if the queue state ever drifts.
              onClick={() =>
                window.api.audio.revealInFolder(
                  assertDefined(job.outputPath, 'job.outputPath')
                )
              }
            >
              Show in folder
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
