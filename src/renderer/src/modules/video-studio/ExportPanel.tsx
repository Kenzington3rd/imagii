import { ProgressBar } from '../../components/ProgressBar'
import { useCallback, useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { nanoid } from 'nanoid'
import type {
  Clip,
  ExportJobSpec,
  WatermarkSpec
} from '@shared/clip'
import type { CustomPreset } from '@shared/customPresets'
import { expandFilenameTemplate } from '@shared/filename'
import { countOf } from '@shared/plural'
import { captionsSkippedMessage } from '@shared/captions'
import {
  computeCropBox,
  cropFrameSize,
  findClippedSafeZones,
  overlayTextBox,
  PLATFORM_UI_INSETS,
  platformUiUnder,
  shortFormPlatforms,
  type ShortFormPlatform
} from '@shared/safeZone'
import { usesStackedLayout } from '@shared/reframeLayout'
import { overlayFontFor } from '@shared/fonts'
import { assertDefined } from '@shared/assert'
import { WATERMARK_POSITIONS, buildWatermark, isWatermarkPosition } from '@shared/watermark'
import {
  ensureVideoJobListeners,
  useVideoJobs,
  useVideoStore,
  type ExportRow
} from './store/videoStore'
import {
  ALL_PLATFORM_IDS,
  PLATFORM_INFO,
  customPresetInfo,
  exportFps,
  resolveEvenVolume,
  type PlatformInfo
} from './presets'
import { useEvenVolumeBox } from './readEvenVolume'
import { SuccessIndicator } from './SuccessIndicator'
import { CustomPresetManager } from './CustomPresetManager'
import { SafeZoneWarningModal } from './SafeZoneWarningModal'
import { Icon } from '../../components/Icon'
import { OutputDirLabel } from '../../components/OutputDirLabel'
import { PanelHeader } from '../../components/PanelHeader'
import { Modal } from '../../components/Modal'
import { reportFailure } from '../../lib/reportFailure'

export interface SafeZoneRow {
  clipName: string
  clippedZones: string[]
  /** Text overlays an app's own title or buttons would sit on top of (T-133). */
  coveredText?: string[]
}

/** The drawn width of one line of overlay text, in output pixels. */
function lineWidth(line: string, font: string, sizePx: number): number {
  const ctx =
    typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
  // Unit tests have no canvas; half the size per character is close enough.
  if (!ctx) return line.length * sizePx * 0.5
  ctx.font = `${sizePx}px "${overlayFontFor(font).id}", sans-serif`
  return ctx.measureText(line).width
}

/** "TikTok's, Reels' and Shorts'" */
function joinedPossessives(platforms: ShortFormPlatform[]): string {
  const names = platforms.map((p) => PLATFORM_UI_INSETS[p].possessive)
  const last = names.pop()
  return names.length > 0 ? `${names.join(', ')} and ${last}` : `${last}`
}

/** One plain line for each of the clip's text overlays that sits where a
 *  ticked short-form platform draws its title, and one where it draws its
 *  buttons. */
function findCoveredText(clip: Clip, targets: PlatformInfo[]): string[] {
  const out: string[] = []
  for (const overlay of clip.textOverlays) {
    const text = overlay.text.trim()
    const shows = overlay.startSec < clip.endSec && overlay.endSec > clip.startSec
    if (!text || !shows) continue
    const hits = targets.flatMap((t) => {
      const frame = { w: t.width, h: t.height }
      const box = overlayTextBox(overlay, frame, (line) =>
        lineWidth(line, overlay.font, overlay.sizePx)
      )
      return shortFormPlatforms([t]).map((p) => ({ p, under: platformUiUnder(p, frame, box) }))
    })
    const name = text.length > 30 ? `${text.slice(0, 29)}…` : text
    for (const part of ['title', 'buttons'] as const) {
      const under = [...new Set(hits.filter((h) => h.under.includes(part)).map((h) => h.p))]
      if (under.length === 0) continue
      const what = part === 'title' && under.length > 1 ? 'titles' : part
      out.push(`"${name}" sits under ${joinedPossessives(under)} ${what}.`)
    }
  }
  return out
}

const WATERMARK_POSITION_LABELS: Record<WatermarkSpec['position'], string> = {
  'bottom-right': 'Bottom right',
  'bottom-left': 'Bottom left',
  'top-right': 'Top right',
  'top-left': 'Top left'
}

/**
 * Every export target queued on one clip, platform presets first and the
 * user's own custom presets after — the order the grid draws them in and
 * the order the queue runs them in. A custom preset id with no preset
 * behind it is dropped rather than resolved to a placeholder: the panel
 * prunes those on every refresh, and a stale one must never become a job.
 */
function queuedPresets(
  clip: Clip,
  customPresets: ReadonlyArray<CustomPreset>
): Array<{ key: string; info: PlatformInfo; custom: CustomPreset | null }> {
  const out: Array<{ key: string; info: PlatformInfo; custom: CustomPreset | null }> = []
  for (const id of clip.selectedPresets) {
    out.push({ key: id, info: PLATFORM_INFO[id], custom: null })
  }
  for (const id of clip.customPresetIds ?? []) {
    const preset = customPresets.find((p) => p.id === id)
    if (preset) out.push({ key: preset.id, info: customPresetInfo(preset), custom: preset })
  }
  return out
}

/**
 * Phase 3.4: for each clip×preset pair in the export queue, ask whether
 * the chosen preset's centered crop would lose the safe zone of any
 * other selected preset. The bound is `clips.length × presets.length`,
 * with hard caps in the validators.
 *
 * T-83: "the frame" is the clip's EFFECTIVE frame — the manual crop's
 * rectangle when it has one, the whole source otherwise — because that is what
 * the export pipeline cuts every platform's shape out of. Asking the question
 * of the source instead warned about edges the user had already cropped away,
 * and named the wrong platform as the one losing picture: with a 9:16 crop
 * the tall platforms keep all of it and the wide one is the one cut down.
 *
 * T-133: the same pass names text overlays that a ticked short-form platform
 * would cover, which needs only one target.
 *
 * Exported for ExportPanel.test.ts. (Clip Kit no longer runs this pre-flight
 * at all: choosing "all five platforms" already answers the question it asks,
 * T-85.) T-50: custom presets are export targets too, so they
 * take part in the pre-flight — a 16:9 custom preset beside Reels loses
 * the same safe zone a platform 16:9 preset would.
 */
export function findSafeZoneIssues(
  clips: ReadonlyArray<Clip>,
  sourceWidth: number,
  sourceHeight: number,
  customPresets: ReadonlyArray<CustomPreset> = []
): SafeZoneRow[] {
  const rows: SafeZoneRow[] = []
  const clipCount = clips.length
  for (let i = 0; i < clipCount; i++) {
    const clip = clips[i]
    if (!clip) continue
    const selected = queuedPresets(clip, customPresets).map((p) => p.info)
    const frame = cropFrameSize(sourceWidth, sourceHeight, clip.cropRect)
    // For each target the user picked for this clip, compute its centered
    // crop of the frame, then check whether any of the OTHER selected
    // targets' safe zones would fall outside that crop.
    const clippedSet = new Set<string>()
    // T-138: a stacked 9:16 file is not a centre cut of the frame, so it
    // neither loses anything to another shape nor costs another shape anything.
    const framed = selected.filter((p) => !usesStackedLayout(clip, p.aspectRatio))
    for (const preset of framed) {
      const userCrop = computeCropBox(frame.w, frame.h, preset.aspectRatio)
      const others = framed
        .filter((p) => p !== preset)
        .map((p) => ({ label: p.label, aspect: p.aspectRatio }))
      for (const lost of findClippedSafeZones(frame.w, frame.h, userCrop, others)) {
        // Read as: the picture this other platform shows is cut down when
        // `preset` is made. The modal prints it as-is, so it has to be plain.
        clippedSet.add(`${lost} frame → cut down for ${preset.label}`)
      }
    }
    const coveredText = findCoveredText(clip, selected)
    if (clippedSet.size > 0 || coveredText.length > 0) {
      rows.push({
        clipName: clip.name,
        clippedZones: [...clippedSet],
        ...(coveredText.length > 0 && { coveredText })
      })
    }
  }
  return rows
}

export function ExportPanel(): JSX.Element | null {
  const source = useVideoStore((s) => s.source)
  const clips = useVideoStore((s) => s.clips)
  const selectedClipId = useVideoStore((s) => s.selectedClipId)
  const togglePreset = useVideoStore((s) => s.togglePreset)
  const toggleCustomPreset = useVideoStore((s) => s.toggleCustomPreset)
  const pruneCustomPresets = useVideoStore((s) => s.pruneCustomPresets)
  const srtPath = useVideoStore((s) => s.srtPath)
  const captionStyle = useVideoStore((s) => s.captionStyle)
  const burnCaptions = useVideoStore((s) => s.burnCaptionsOnExport)
  const setBurnCaptions = useVideoStore((s) => s.setBurnCaptionsOnExport)

  const [customPresets, setCustomPresets] = useState<CustomPreset[]>([])
  const [pickedDir, setOutDir] = useState<string | null>(null)
  // T-112: the queue belongs to the app, not to this mount of the panel.
  const { running, rows: jobs, batchId, outDir: queueDir } = useVideoJobs((s) => s.export)
  // While a batch runs, the folder button names where it is writing.
  const outDir = running ? queueDir : (pickedDir ?? queueDir)
  const [watermarkText, setWatermarkText] = useState<string>('')
  const [watermarkPosition, setWatermarkPosition] = useState<WatermarkSpec['position']>(
    'bottom-right'
  )
  const [filenameTemplate, setFilenameTemplate] = useState('{source}_{clip}_{preset}')
  // T-131: undefined until the user ticks or unticks it themselves; until
  // then the box follows the platforms that are ticked.
  const savedEvenVolume = useEvenVolumeBox((s) => s.saved)
  const [showPresetManager, setShowPresetManager] = useState(false)
  const [pendingSafeZoneRows, setPendingSafeZoneRows] = useState<SafeZoneRow[] | null>(null)
  // INIT-I (round 16): show a confirm before cancelling when >=2 jobs are
  // running. The 20-clip mistake-click scenario is the motivator.
  const [showCancelConfirm, setShowCancelConfirm] = useState(false)

  useEffect(() => {
    let cancelled = false
    window.api.settings.get<string>('streamerHandle').then((handle) => {
      if (cancelled) return
      if (handle) setWatermarkText(handle)
    })
    // T-49: the corner comes back with the handle. Remembering the text but
    // not where it goes gave a user who picked "top left" bottom-right back
    // on the next launch, with no way to tell which one the export used.
    window.api.settings
      .get<WatermarkSpec['position']>('watermarkPosition')
      .then((position) => {
        if (cancelled || !position) return
        if (isWatermarkPosition(position)) setWatermarkPosition(position)
      })
    window.api.settings.get<string>('filenameTemplate').then((tpl) => {
      if (cancelled) return
      if (tpl) setFilenameTemplate(tpl)
    })
    window.api.settings.get<boolean>('export.evenVolume').then((saved) => {
      if (cancelled) return
      if (typeof saved === 'boolean') useEvenVolumeBox.setState({ saved })
    })
    // INIT-E (round 15): seed the output dir from the last successful export
    // so a power user doing back-to-back batches doesn't re-pick every time.
    window.api.settings.get<string>('export.lastOutputDir').then((dir) => {
      if (cancelled) return
      if (dir) setOutDir(dir)
    })
    return () => {
      cancelled = true
    }
  }, [])

  // T-50: the panel owns the saved-preset list, because it is the surface
  // that turns those presets into export targets. The manager edits them and
  // calls back here; every read also prunes ids the clips still hold for a
  // preset that is now gone, so a delete unqueues it everywhere at once.
  const refreshCustomPresets = useCallback(async (): Promise<void> => {
    const list = await window.api.video.listCustomPresets()
    setCustomPresets(list)
    pruneCustomPresets(list.map((p) => p.id))
  }, [pruneCustomPresets])

  useEffect(() => {
    void refreshCustomPresets()
  }, [refreshCustomPresets])

  useEffect(() => {
    ensureVideoJobListeners()
  }, [])

  const evenVolume = resolveEvenVolume(savedEvenVolume, clips, customPresets)
  useEffect(() => {
    useEvenVolumeBox.setState({ ticked: evenVolume })
  }, [evenVolume])

  if (!source) return null

  const selectedClip = clips.find((c) => c.id === selectedClipId)

  async function pickOutDir(): Promise<void> {
    const picked = await window.api.video.pickOutputDir()
    if (picked) setOutDir(picked)
  }

  async function startExport(): Promise<void> {
    if (!source) return
    // T-113: no folder yet means ask for one and carry on, as GIF and Compile do.
    let dir = outDir
    if (!dir) {
      dir = await window.api.video.pickOutputDir()
      if (!dir) return
      setOutDir(dir)
    }
    // Phase 3.4: check for safe-zone collisions across the user's selected
    // platforms before kicking off the queue. If anything is flagged, defer
    // the actual run to the modal's "Continue anyway".
    const issues = findSafeZoneIssues(
      clips,
      source.probe.width,
      source.probe.height,
      customPresets
    )
    if (issues.length > 0) {
      setPendingSafeZoneRows(issues)
      return
    }
    await runExportQueue(dir)
  }

  function cancelBatch(): void {
    if (batchId) void window.api.video.cancelBatch(batchId)
  }

  async function runExportQueue(outDir: string | null): Promise<void> {
    if (!source) return
    if (!outDir || useVideoJobs.getState().export.running) return
    // T-85: the same constructor Clip Kit uses on the saved values, so the
    // panel and the kit cannot stamp two different looks.
    const watermark: WatermarkSpec | null = buildWatermark(watermarkText, watermarkPosition)
    if (filenameTemplate) await window.api.settings.set('filenameTemplate', filenameTemplate)
    const sourceBase = source.fileName.replace(/\.[^.]+$/, '')
    const queue: ExportJobSpec[] = []
    const statuses: ExportRow[] = []
    for (const clip of clips) {
      // Platform presets first, then the clip's custom presets — one job per
      // target, whichever kind it is (T-50). `target.custom` is what tells
      // main to encode at the custom geometry; `target.info.id` stays the
      // base platform so the advisory tables and the filter graph still have
      // a platform row to start from.
      for (const target of queuedPresets(clip, customPresets)) {
        const jobId = nanoid(10)
        const filename = expandFilenameTemplate(filenameTemplate, {
          source: sourceBase,
          clip: clip.name,
          // {preset} reads as the user sees the target named: the platform
          // id for a platform preset, the preset's own name for a custom one
          // (two custom presets on the same base must not collide).
          preset: target.custom ? target.custom.name : target.info.id,
          handle: watermark?.text,
          ext: 'mp4'
        })
        queue.push({
          jobId,
          sourcePath: source.filePath,
          outDir,
          clip,
          preset: target.info.id,
          customPreset: target.custom,
          watermark,
          outputFilename: filename,
          ...(evenVolume && { evenVolume }),
          ...(burnCaptions && srtPath && { captions: { srtPath, style: captionStyle } })
        })
        statuses.push({
          jobId,
          clipName: clip.name,
          presetLabel: target.info.label,
          percent: 0
        })
      }
    }
    // No empty-queue branch: `totalQueued` counts the same `queuedPresets`
    // this loop pushes, and the Export button is disabled while that count is
    // zero, so the queue can never arrive here empty. T-49 deleted the
    // nothing-queued toast that used to sit here — copy no path can reach is
    // copy nobody notices going wrong.
    const newBatchId = nanoid(10)
    const { patch } = useVideoJobs.getState()
    ensureVideoJobListeners()
    patch('export', { running: true, batchId: newBatchId, outDir, rows: statuses })
    try {
      const results = await window.api.video.exportBatch(queue, newBatchId)
      toast.success(`Exported ${countOf(queue.length, 'file')}`)
      const skipped = results.filter((r) => r.captionsSkipped).length
      if (skipped > 0) {
        toast(captionsSkippedMessage(skipped), {
          icon: <Icon name="warning" size={18} />,
          duration: 6000
        })
      }
      // INIT-E (round 15): persist the choice on success so the next batch
      // defaults to the same folder.
      void window.api.settings.set('export.lastOutputDir', outDir)
    } catch (err) {
      // T-84: one verdict for the toast AND the rows. A cancel is neutral and
      // says what survived; a failure is plain words. Either way the rows that
      // did not finish keep saying so after the toast fades.
      const { cancelled, message } = reportFailure(err, {
        failed: 'Export failed.',
        canceled: 'Export canceled. Files already finished are in your folder.'
      })
      patch('export', {
        rows: useVideoJobs
          .getState()
          .export.rows.map((j) =>
            j.percent < 100 ? { ...j, error: message, canceled: cancelled } : j
          )
      })
    } finally {
      patch('export', { running: false })
    }
  }

  // Counts custom targets too, so the button's number is the number of files
  // the batch will actually write (T-50).
  const totalQueued = clips.reduce(
    (acc, c) => acc + queuedPresets(c, customPresets).length,
    0
  )

  /** Everything the user can tick for a clip: the platforms, then the
   *  saved custom presets in the order the manager lists them (by name). */
  const gridTargets: Array<{ key: string; info: PlatformInfo; custom: CustomPreset | null }> = [
    ...ALL_PLATFORM_IDS.map((id) => ({ key: id, info: PLATFORM_INFO[id], custom: null })),
    ...customPresets.map((p) => ({ key: p.id, info: customPresetInfo(p), custom: p }))
  ]

  const remainingJobCount = jobs.filter((j) => j.percent < 100 && !j.error).length

  return (
    <>
    <SafeZoneWarningModal
      open={pendingSafeZoneRows !== null}
      affectedClips={pendingSafeZoneRows ?? []}
      onCancel={() => setPendingSafeZoneRows(null)}
      onContinue={() => {
        setPendingSafeZoneRows(null)
        void runExportQueue(outDir)
      }}
    />
    {/* INIT-I (round 16): confirm before cancelling a multi-job batch. */}
    <Modal
      open={showCancelConfirm}
      onClose={() => setShowCancelConfirm(false)}
      title="Cancel running jobs"
      className="max-w-sm w-full p-5"
    >
      <div aria-hidden="true" className="text-lg font-semibold mb-2">Cancel running jobs</div>
      <p className="text-sm text-ink-base mb-4">
        Cancel {countOf(remainingJobCount, 'running job')}?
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
            cancelBatch()
          }}
        >
          Cancel jobs
        </button>
      </div>
    </Modal>
    <div className="card p-4 flex flex-col gap-4" data-tutorial="video-export">
      <PanelHeader
        icon="download"
        actions={
          <div className="flex items-center gap-2">
            <button
              className="btn-ghost px-3 py-1.5 text-sm inline-flex items-center gap-1.5"
              onClick={() => setShowPresetManager(true)}
              title="Manage custom export presets"
            >
              <Icon name="gear" size={14} /> Presets
            </button>
            <button className="btn-ghost px-3 py-1.5 text-sm" onClick={pickOutDir}>
              <OutputDirLabel outDir={outDir} />
            </button>
            <button
              className="btn-primary px-4 py-1.5 text-sm disabled:opacity-50"
              disabled={running || totalQueued === 0}
              onClick={startExport}
            >
              {/* T-94: the button says what it will produce. "Export 6" left a
                  user who had scanned a VOD for highlights to guess whether
                  that meant their five excerpts or five plus the whole video. */}
              {running ? 'Exporting…' : totalQueued === 0 ? 'Export' : `Export ${countOf(totalQueued, 'file')}`}
            </button>
            {running ? (
              // B8 fix (round 15) + INIT-I (round 16): a long batch had no
              // abort path, and a misclick during a 20-clip batch was too
              // costly — confirm before stopping >=2 jobs. T-112: only THIS
              // batch stops; a Clip Kit running beside it carries on.
              <button
                className="btn-ghost px-3 py-1.5 text-sm"
                onClick={() => {
                  const remaining = jobs.filter((j) => j.percent < 100 && !j.error).length
                  if (remaining >= 2) {
                    setShowCancelConfirm(true)
                  } else {
                    cancelBatch()
                  }
                }}
              >
                Cancel
              </button>
            ) : null}
          </div>
        }
      >
        Export
      </PanelHeader>

      {srtPath ? (
        <label className="flex items-center gap-2 text-xs self-end">
          <input
            type="checkbox"
            checked={burnCaptions}
            onChange={(e) => setBurnCaptions(e.target.checked)}
          />
          <span>Burn captions into exports</span>
          <span className="text-ink-dim">Clip Kit too</span>
        </label>
      ) : null}

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={evenVolume}
            aria-describedby="export-even-volume-hint"
            onChange={(e) => {
              useEvenVolumeBox.setState({ saved: e.target.checked })
              void window.api.settings.set('export.evenVolume', e.target.checked)
            }}
          />
          <span>Even volume</span>
        </label>
        <span id="export-even-volume-hint" className="text-ink-dim">
          Brings every clip to the same loudness, the level TikTok, Reels and Shorts expect.
          Clip Kit, Compile and Reframe too
        </span>
      </div>

      <div className="flex items-center gap-2 text-xs">
        <span className="text-ink-muted">Watermark:</span>
        <input
          type="text"
          aria-label="Watermark handle"
          placeholder="@yourhandle (leave blank for none)"
          value={watermarkText}
          // T-113: saved as typed, cleared included, so Clip Kit always
          // stamps what this field says.
          onChange={(e) => {
            setWatermarkText(e.target.value)
            void window.api.settings.set('streamerHandle', e.target.value.trim())
          }}
          className="input flex-1 px-2 py-1 font-mono"
          maxLength={40}
        />
        <select
          className="input px-2 py-1"
          value={watermarkPosition}
          onChange={(e) => {
            const position = e.target.value as WatermarkSpec['position']
            setWatermarkPosition(position)
            void window.api.settings.set('watermarkPosition', position)
          }}
          aria-label="Watermark position"
          aria-describedby="export-watermark-hint"
        >
          {WATERMARK_POSITIONS.map((position) => (
            <option key={position} value={position}>
              {WATERMARK_POSITION_LABELS[position]}
            </option>
          ))}
        </select>
      </div>
      <p id="export-watermark-hint" className="text-xs text-ink-dim">
        On TikTok, Reels and Shorts it moves inside the area their buttons leave clear.
      </p>

      <div className="flex items-center gap-2 text-xs">
        <span className="text-ink-muted">Filename:</span>
        <input
          type="text"
          value={filenameTemplate}
          onChange={(e) => setFilenameTemplate(e.target.value)}
          className="input flex-1 px-2 py-1 font-mono"
          aria-label="File name pattern"
          placeholder="{source}_{clip}_{preset}"
        />
        <span className="text-ink-dim font-mono">
          Tokens: {'{source} {clip} {preset} {date} {time} {handle}'}
        </span>
      </div>

      {selectedClip ? (
        <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
          {/* T-50: the platforms, then every saved custom preset. Same
              checkbox, same geometry line, same success indicator — a saved
              preset is an export target, so it looks and behaves like one.
              The only difference is the "custom" tag that lets the eye split
              the two groups. */}
          {gridTargets.map((target) => {
            const checked = target.custom
              ? (selectedClip.customPresetIds ?? []).includes(target.key)
              : selectedClip.selectedPresets.includes(target.info.id)
            const detailId = `export-target-${target.key}-detail`
            return (
              // T-92: the label wraps the checkbox and the platform's NAME and
              // nothing else. Round 50 (T-83) put the verdict's reasons inside
              // the label to make them visible, and a screen reader then read
              // the whole paragraph as the checkbox's name ("YouTube 1920×1080
              // OK Under the 1-minute sweet spot · 25% of the picture's height
              // is trimmed…"). The size, frame rate and verdict sit beside it
              // as the checkbox's DESCRIPTION (aria-describedby): announced
              // after the name, never part of it. The label's ::after stretches
              // over the card, so the whole card is still one hit area.
              <div
                key={target.key}
                data-export-target={target.key}
                className={`relative px-3 py-2 rounded-md border transition-colors ${
                  checked
                    ? 'border-accent bg-accent/10'
                    : 'border-ink-dim/30 hover:bg-bg-hover'
                }`}
              >
                <label className="flex items-center gap-2 text-sm cursor-pointer after:absolute after:inset-0 after:content-['']">
                  <input
                    type="checkbox"
                    checked={checked}
                    aria-describedby={detailId}
                    // Above the label's stretched ::after, so a click on the box
                    // itself lands on the box (a pointer, a test) rather than on
                    // an overlay that forwards it.
                    className="relative z-10"
                    onChange={() =>
                      target.custom
                        ? toggleCustomPreset(selectedClip.id, target.key)
                        : togglePreset(selectedClip.id, target.info.id)
                    }
                  />
                  <span className="font-medium truncate">{target.info.label}</span>
                  {target.custom ? (
                    <span className="text-xs uppercase tracking-wide text-ink-dim border border-ink-dim/40 rounded px-1 shrink-0">
                      Custom
                    </span>
                  ) : null}
                </label>
                <div id={detailId} className="pl-7 min-w-0">
                  <div className="text-xs text-ink-dim mt-0.5">
                    {target.info.width}×{target.info.height} · {exportFps(target.info, source.probe.fps)}{' '}
                    fps
                  </div>
                  <div className="mt-1">
                    {/* T-83 / T-97: the verdict is about the clip as it will be
                        exported — its crop is the frame, its speed sets the
                        length — so it gets the clip, not numbers read off the
                        source. */}
                    <SuccessIndicator
                      platform={target.info}
                      clip={selectedClip}
                      sourceWidth={source.probe.width}
                      sourceHeight={source.probe.height}
                    />
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      ) : null}

      {jobs.length > 0 ? (
        <div className="flex flex-col gap-2 mt-2">
          <PanelHeader icon="package">Queue</PanelHeader>
          {jobs.map((j) => (
            <div key={j.jobId} className="flex items-center gap-3 text-sm">
              <span className="flex-1 truncate">
                {j.clipName} · {j.presetLabel}
              </span>
              <ProgressBar
                label={`Export progress: ${j.clipName}, ${j.presetLabel}`}
                percent={j.percent}
                tone={j.canceled ? 'canceled' : j.error ? 'failed' : 'active'}
                className="w-40"
              />
              <span
                className="font-mono text-xs text-ink-muted w-10 text-right"
                role="status"
                aria-live="polite"
              >
                {Math.round(j.percent)}%
              </span>
              {/* T-84: the words for a bar that stopped. The toast fades in a
                  few seconds; a red bar alone never said whether the file was
                  lost to a fault or to the user's own Cancel. */}
              {j.error ? (
                <span
                  className={`text-xs font-medium ${j.canceled ? 'text-ink-muted' : 'text-danger'}`}
                  title={j.error}
                >
                  {j.canceled ? 'Canceled' : 'Failed'}
                </span>
              ) : null}
              {j.outputPath ? (
                <button
                  className="text-xs text-accent hover:underline"
                  // M13 fix (round 15): see audio ExportDialog — closure-time
                  // narrowing escape; assertDefined keeps the contract explicit.
                  onClick={() =>
                    window.api.video.revealInFolder(
                      assertDefined(j.outputPath, 'j.outputPath')
                    )
                  }
                >
                  Show in folder
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      <CustomPresetManager
        open={showPresetManager}
        onClose={() => setShowPresetManager(false)}
        presets={customPresets}
        onChanged={refreshCustomPresets}
      />
    </div>
    </>
  )
}
