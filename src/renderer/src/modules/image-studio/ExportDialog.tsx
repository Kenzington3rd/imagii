import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { HINT_NODE_NAME, sampleNotice, unchangedSamples } from '@shared/canvas'
import { ThumbnailVariants } from './ThumbnailVariants'
import { Icon } from '../../components/Icon'
import { PanelHeader } from '../../components/PanelHeader'
import { reportFailure } from '../../lib/reportFailure'
import { useCanvasStore } from './state/canvasStore'
import { PICTURE_READY_EVENT } from './pictureReady'

type FormatOption = 'png' | 'jpg'

/**
 * Pick a sensible default export scale for the user's display.
 *
 * Since T-45 the export is the DOCUMENT — `1×` is one document pixel per
 * exported pixel whatever the window is doing — so this is no longer about
 * matching the canvas. It is about the deliverable: a HiDPI user (DPR ≥ 2,
 * a 4K monitor at 200% or a Retina panel) reviews their own thumbnail on a
 * screen that packs two device pixels into every CSS pixel, and a 1× file
 * scaled up to fill that preview looks soft. Defaulting them to 2× hands
 * them a file with the pixels their screen can actually show, at the cost
 * of size; a DPR-1 user gains nothing from the extra bytes and stays at 1×.
 * Konva's `toDataURL({ pixelRatio })` takes the multiplier directly. Clamps
 * to the supported select-box options so the picker stays in sync with the
 * resolved default, and the picker still overrides it. Pure function for tests.
 */
export function defaultExportScale(dpr: number): number {
  if (!Number.isFinite(dpr) || dpr <= 0) return 1
  if (dpr >= 2.5) return 3
  if (dpr >= 1.75) return 2
  return 1
}

// INIT-B (round 15): Twitch's emote pack expects 28, 56, and 112 px PNGs of
// the same artwork. We detect that the user is working on the emote
// template via the canvas dimensions (112x112) and emit all three on Export.
const EMOTE_PACK_SIZES = [28, 56, 112] as const

/**
 * The size of the file the Export button writes, in pixels (T-91). Konva sizes
 * its output canvas `width * pixelRatio` and an HTML canvas truncates a
 * fractional size, so 0.5x of a 1201-wide document is 600 — the readout floors
 * the same way the capture does, which is what makes it a measurement of the
 * file and not an estimate of it.
 */
export function outputPixels(
  docWidth: number,
  docHeight: number,
  scale: number
): { width: number; height: number } {
  return { width: Math.floor(docWidth * scale), height: Math.floor(docHeight * scale) }
}

/** What YouTube asks of a custom thumbnail. */
const YOUTUBE_THUMB = { width: 1280, height: 720 } as const

/** 16:9 and not transparent; see `thumbnailSizeNote` for why. */
export function isThumbnailShaped(width: number, height: number, transparent: boolean): boolean {
  if (transparent || width <= 0 || height <= 0) return false
  return Math.abs(width / height - 16 / 9) < 0.01
}

/**
 * The soft note under the size readout when a thumbnail-shaped export is bigger
 * than YouTube's thumbnail size, or null. "Thumbnail-shaped" is 16:9 and not
 * transparent: a document does not know it is a thumbnail, and a transparent
 * 1920x1080 PNG is a stream overlay, not something that goes to YouTube. A
 * 16:9 scene card will see the note too; it is a statement of fact about the
 * size, not a warning that the export is wrong.
 */
export function thumbnailSizeNote(
  width: number,
  height: number,
  transparent: boolean
): string | null {
  const bigger = width > YOUTUBE_THUMB.width || height > YOUTUBE_THUMB.height
  return isThumbnailShaped(width, height, transparent) && bigger
    ? `Bigger than YouTube's thumbnail size (${YOUTUBE_THUMB.width}x${YOUTUBE_THUMB.height}).`
    : null
}

/** YouTube refuses a thumbnail file bigger than this (T-134). */
const YOUTUBE_MAX_BYTES = 2_000_000
/** What "Use JPG" sets, and what the note's figure is measured at. */
const NUDGE_QUALITY = 0.9
/** How long the canvas has to sit still before it is encoded for its size. */
const MEASURE_DELAY_MS = 300

function megabytes(bytes: number): string {
  return `${Math.max(0.1, bytes / 1_000_000).toFixed(1)} MB`
}

/** "about 2.4 MB", or KB under 1 MB. Millions of bytes, the unit of the limit. */
export function fileSizeText(bytes: number): string {
  if (bytes >= 999_500) return `about ${megabytes(bytes)}`
  return `about ${Math.max(1, Math.round(bytes / 1000))} KB`
}

/**
 * The note for a thumbnail YouTube would refuse, or null. `jpgBytes` is a real
 * encode at 90%; without one there is no figure to quote, so no PNG note.
 */
export function youTubeLimitNote(file: {
  thumbnail: boolean
  format: FormatOption
  bytes: number
  jpgBytes: number | null
}): string | null {
  const { thumbnail, format, bytes, jpgBytes } = file
  if (!thumbnail || bytes <= YOUTUBE_MAX_BYTES) return null
  const limit = "YouTube's limit is 2 MB."
  if (format === 'jpg') return `${limit} Try a lower Quality or a smaller Scale.`
  if (jpgBytes === null) return null
  const jpg = `${limit} JPG at ${NUDGE_QUALITY * 100}% would be about ${megabytes(jpgBytes)}`
  return jpgBytes > YOUTUBE_MAX_BYTES ? `${jpg}, so pick a smaller Scale too.` : `${jpg}.`
}

/**
 * The Konva name Canvas.tsx tags its editor-only stage layers with — the grid
 * overlay and the selection/draw-preview overlay that carries the Transformer.
 * `captureDocument` switches every layer carrying it off for the capture.
 */
const CHROME_LAYER = 'chrome'

/** The slice of a Konva node the export path switches on and off. */
interface ExportNode {
  visible(): boolean
  visible(value: boolean): void
}

/** The slice of a Konva layer the export path drives. */
interface ExportLayer extends ExportNode {
  hasName(name: string): boolean
}

/**
 * The slice of the Konva stage the export path drives. Exported because
 * `ThumbnailVariants` captures through the same helper (T-46) and reads the
 * same `window.__imagiiStage` hook Canvas.tsx publishes.
 */
export interface ExportStage {
  scaleX(): number
  scaleY(): number
  scale(value: { x: number; y: number }): void
  getLayers(): ExportLayer[]
  /** Konva's selector search; `.hint` finds every hint layer's node (T-91). */
  find(selector: string): ExportNode[]
  toDataURL: (opts: {
    mimeType?: string
    quality?: number
    pixelRatio?: number
    width?: number
    height?: number
  }) => string
  /** The same render as a canvas, for the size readout's `toBlob` (T-136). */
  toCanvas: (opts: { pixelRatio: number; width: number; height: number }) => HTMLCanvasElement
}

/**
 * Render the stage at DOCUMENT resolution: exactly `width * pixelRatio` by
 * `height * pixelRatio` pixels, whatever size the window happens to be.
 *
 * T-45. The on-screen stage is scaled to fit its container (Canvas.tsx:168),
 * so a bare `stage.toDataURL({ pixelRatio })` renders `stage.width()` — which
 * is `doc.width * fitZoom` — and every export came out the size of the
 * viewport instead of the size of the document: a 1280x720 template landed at
 * 956x537 at "1x" and changed with the window, and the 112x112 emote doc,
 * pinned to the 4x zoom cap, wrote 112/224/448 under filenames promising
 * 28/56/112. The labels are the promise; this is what makes them true.
 *
 * Neutralising the stage scale for the capture and passing the document box
 * explicitly takes the zoom out of the arithmetic rather than compensating
 * for it: Konva sizes the output canvas `width * pixelRatio`
 * (Stage._toKonvaCanvas), so 112 x 0.25 is exactly 28 instead of a float
 * quotient that can truncate a pixel away.
 *
 * T-53. The same capture drew the EDITOR over the document.
 * `Stage._toKonvaCanvas` paints every layer whose `isVisible()` is true, and
 * Canvas.tsx keeps the grid overlay and the Transformer (selection border and
 * its eight anchors) in stage layers of their own — so exporting with a shape
 * selected, or with Grid checked, wrote the app's own furniture into the PNG
 * the user posts. Both layers are tagged `chrome`; this switches them off for
 * the capture and puts each one's PRIOR flag back in the `finally`, because a
 * layer may legitimately be off already and "restore" must not mean "show
 * everything". The exclusion is enumerated rather than inferred: a future
 * editor-only layer is chrome the moment it carries the tag, and invisible in
 * exports from that moment.
 *
 * T-91. The same switch-off now covers HINT layers: the facecam hole and its
 * "Facecam goes here", the "@yourhandle" and "Game name" placeholders, the
 * safe-area frames, a 40%-opacity mood-board reference. They draw on the canvas
 * so the person editing can see them, and are left out of the file they post.
 * Their nodes carry `HINT_NODE_NAME` (Canvas.tsx tags them from `layer.hint`)
 * and live INSIDE the document layer, so they are found by name rather than by
 * layer — and put back by the same rule as the chrome: each one's PRIOR flag,
 * in the `finally`.
 *
 * Nothing the user can see is touched. Konva renders into a fresh off-screen
 * canvas; hide, capture and restore are one synchronous block, so the
 * `display:none` that Konva writes onto a hidden layer's canvas element
 * (`Layer._checkVisibility`) is reverted before the browser can paint; and
 * Konva's own redraw is rAF-deferred (`Node._requestDraw` -> `batchDraw`), so
 * the frame it eventually draws sees the restored scale and the restored flags.
 */
export function captureDocument(
  stage: ExportStage,
  width: number,
  height: number,
  opts: { mimeType: string; quality: number; pixelRatio: number }
): string {
  return asDocument(stage, () => stage.toDataURL({ ...opts, width, height }))
}

/** Run one synchronous capture with the zoom, the chrome and the hints off. */
function asDocument<T>(stage: ExportStage, capture: () => T): T {
  const scaleX = stage.scaleX()
  const scaleY = stage.scaleY()
  const hidden: ExportNode[] = [
    ...stage.getLayers().filter((layer) => layer.hasName(CHROME_LAYER)),
    ...stage.find(`.${HINT_NODE_NAME}`)
  ]
  const priorFlags = hidden.map((node) => ({ node, visible: node.visible() }))
  try {
    stage.scale({ x: 1, y: 1 })
    for (const { node } of priorFlags) node.visible(false)
    return capture()
  } finally {
    for (const { node, visible } of priorFlags) node.visible(visible)
    stage.scale({ x: scaleX, y: scaleY })
  }
}

interface ExportSettings {
  format: FormatOption
  quality: number
  scale: number
  emotePack: boolean
}

interface FileSize {
  settings: string
  bytes: number
  /** The same picture as a 90% JPG, measured only when the note needs it. */
  jpgBytes: number | null
}

/**
 * Runs one job at a time, in the order asked. A job that a newer one (or its
 * own cancel) has replaced is never started if it is still waiting, and its
 * result is dropped if it had already begun. Returns that cancel.
 */
export function latestOnly(): <T>(
  job: (current: () => boolean) => Promise<T>,
  done: (result: T) => void
) => () => void {
  let latest = 0
  let queue: Promise<void> = Promise.resolve()
  return (job, done) => {
    const id = ++latest
    const current = (): boolean => id === latest
    queue = queue
      .then(async () => {
        if (!current()) return
        const result = await job(current)
        if (current()) done(result)
      })
      .catch((err) => console.warn('[export] could not measure the file size', err))
    return () => {
      if (current()) latest++
    }
  }
}

/** The bytes a canvas encodes to, without holding the UI for it; 0 on failure. */
function blobBytes(canvas: HTMLCanvasElement, mimeType: string, quality: number): Promise<number> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob?.size ?? 0), mimeType, quality)
  })
}

/**
 * Encode what Export would write and count it. `bytes` is the sum for the emote
 * pack. Null when there is no stage or the capture fails: no size is shown
 * rather than a guessed one.
 *
 * T-136: the render is synchronous (it has to be, to hide and restore the
 * editor's layers), the encode is not. Encodes run one after the other, and
 * both sizes of a thumbnail come off the one render, so they are of the same
 * picture even if the canvas changes meanwhile.
 */
export async function measureExport(
  doc: { width: number; height: number },
  { format, quality, scale, emotePack }: ExportSettings,
  thumbnail: boolean,
  current: () => boolean
): Promise<Omit<FileSize, 'settings'> | null> {
  const stage = (window as unknown as { __imagiiStage?: ExportStage }).__imagiiStage
  if (!stage) return null
  const { width, height } = doc
  const render = (pixelRatio: number): HTMLCanvasElement =>
    asDocument(stage, () => stage.toCanvas({ pixelRatio, width, height }))
  try {
    if (emotePack) {
      let bytes = 0
      for (const canvas of EMOTE_PACK_SIZES.map((size) => render(size / width))) {
        bytes += await blobBytes(canvas, 'image/png', quality)
      }
      return bytes > 0 ? { bytes, jpgBytes: null } : null
    }
    const canvas = render(scale)
    const bytes = await blobBytes(canvas, format === 'png' ? 'image/png' : 'image/jpeg', quality)
    if (bytes <= 0) return null
    const nudge = format === 'png' && thumbnail && bytes > YOUTUBE_MAX_BYTES && current()
    const jpgBytes = nudge ? await blobBytes(canvas, 'image/jpeg', NUDGE_QUALITY) : 0
    return { bytes, jpgBytes: jpgBytes || null }
  } catch (err) {
    console.warn('[export] could not measure the file size', err)
    return null
  }
}

/**
 * The size of the file Export would write now (T-134), measured once the canvas
 * and the settings have been still for a moment. Null while there is no
 * measurement for the current settings.
 */
function useFileSize(settings: ExportSettings, thumbnail: boolean): FileSize | null {
  const doc = useCanvasStore((s) => s.doc)
  const [measured, setMeasured] = useState<FileSize | null>(null)
  // A picture decodes after its layer is added; Canvas.tsx says when it lands.
  const [pictures, setPictures] = useState(0)
  useEffect(() => {
    const onPicture = (): void => setPictures((n) => n + 1)
    window.addEventListener(PICTURE_READY_EVENT, onPicture)
    return () => window.removeEventListener(PICTURE_READY_EVENT, onPicture)
  }, [])
  const [run] = useState(latestOnly)
  const { format, quality, scale, emotePack } = settings
  const key = `${format} ${quality} ${scale} ${emotePack}`
  useEffect(() => {
    let cancel: (() => void) | undefined
    const timer = setTimeout(() => {
      cancel = run(
        (current) =>
          measureExport(doc, { format, quality, scale, emotePack }, thumbnail, current),
        (size) => setMeasured(size ? { settings: key, ...size } : null)
      )
    }, MEASURE_DELAY_MS)
    return () => {
      clearTimeout(timer)
      cancel?.()
    }
  }, [doc, format, quality, scale, emotePack, thumbnail, key, pictures, run])
  // Never show one setting's size beside another's.
  return measured?.settings === key ? measured : null
}

export function ExportDialog(): JSX.Element {
  const doc = useCanvasStore((s) => s.doc)
  const [format, setFormat] = useState<FormatOption>('png')
  const [quality, setQuality] = useState(0.92)
  // Pick a default scale based on the user's display DPR — 1× on
  // standard 1080p, 2× on 4K-at-200%, 3× on extreme HiDPI. The user
  // can still override via the picker; this just means the first
  // export on a 4K screen looks correct without manual intervention.
  const [scale, setScale] = useState(() => defaultExportScale(window.devicePixelRatio))
  const [busy, setBusy] = useState(false)
  const [showVariants, setShowVariants] = useState(false)
  // The Twitch emote template's 112×112 PNG exports as the 28/56/112 trio, at
  // those sizes whatever Scale says.
  const emotePack = doc.width === 112 && doc.height === 112 && format === 'png'
  const out = outputPixels(doc.width, doc.height, scale)
  const thumbnail = isThumbnailShaped(doc.width, doc.height, doc.background === 'transparent')
  const size = useFileSize({ format, quality, scale, emotePack }, thumbnail)
  const limitNote = size && !emotePack ? youTubeLimitNote({ thumbnail, format, ...size }) : null
  const formatRef = useRef<HTMLSelectElement>(null)
  // T-103: a heads-up, never a gate — the button stays live and says what it does.
  const sampleNote = sampleNotice(unchangedSamples(doc.layers))
  const sizeNote = emotePack ? null : thumbnailSizeNote(out.width, out.height, doc.background === 'transparent')

  async function exportImage(): Promise<void> {
    setBusy(true)
    try {
      const stage = (window as unknown as { __imagiiStage?: ExportStage }).__imagiiStage
      if (!stage) {
        toast.error('Canvas not ready')
        return
      }
      const mime = format === 'png' ? 'image/png' : 'image/jpeg'
      // INIT-B (round 15): emote pack auto-export. When the canvas is the
      // Twitch emote template's native 112×112, emit the full 28/56/112 trio
      // so the user gets the upload-ready pack in one click. Against the
      // document box (T-45) the pixelRatio is exact: 28 = 0.25, 56 = 0.5,
      // 112 = 1, so the bytes carry the sizes the filenames promise.
      //
      // T-91: saving goes through main, which answers only after the native
      // dialog has and the files are on disk. The toast below is therefore
      // raised AFTER a real save — and a canceled dialog (null) raises
      // nothing, because the user changed their mind; it is not an error and
      // not a success. The pack is ONE folder picker for the three files, not
      // three Save dialogs in a row.
      if (emotePack) {
        const stamp = Date.now()
        const files = EMOTE_PACK_SIZES.map((size) => ({
          name: `imagii-emote-${size}-${stamp}.png`,
          dataUrl: captureDocument(stage, doc.width, doc.height, {
            mimeType: 'image/png',
            quality,
            pixelRatio: size / doc.width
          })
        }))
        const saved = await window.api.image.saveMany({
          title: 'Choose a folder for the emote pack (28, 56 and 112 px)',
          files
        })
        if (saved === null) return
        toast.success(`Emote pack saved (3 PNGs: 28, 56, 112)`)
        return
      }
      const dataUrl = captureDocument(stage, doc.width, doc.height, {
        mimeType: mime,
        quality,
        pixelRatio: scale
      })
      const saved = await window.api.image.save({
        dataUrl,
        defaultName: `imagii-${Date.now()}.${format}`,
        format
      })
      if (saved === null) return
      toast.success(`${format.toUpperCase()} saved`)
    } catch (err) {
      reportFailure(err, { failed: 'Export failed.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card p-3 flex items-center gap-2 text-sm flex-wrap" data-tutorial="image-export">
      <PanelHeader icon="download">Export</PanelHeader>
      <select
        ref={formatRef}
        className="input px-2 py-1"
        aria-label="File format"
        value={format}
        onChange={(e) => setFormat(e.target.value as FormatOption)}
      >
        <option value="png">PNG</option>
        <option value="jpg">JPG</option>
      </select>
      {format === 'jpg' ? (
        <label className="flex items-center gap-1.5 text-xs">
          <span className="text-ink-muted">Quality</span>
          <input
            type="range"
            min={0.5}
            max={1}
            step={0.05}
            value={quality}
            onChange={(e) => setQuality(Number(e.target.value))}
            className="w-24"
            // M11 fix (round 15)
            aria-label="JPG export quality"
            aria-valuetext={`${Math.round(quality * 100)} percent`}
          />
          <span className="font-mono w-10 text-right">{Math.round(quality * 100)}%</span>
        </label>
      ) : null}
      <label className="flex items-center gap-1.5 text-xs">
        <span className="text-ink-muted">Scale</span>
        <select
          className="input px-1 py-0.5 disabled:opacity-50"
          value={scale}
          disabled={emotePack}
          title={emotePack ? 'The emote pack is always 28, 56 and 112 px' : undefined}
          onChange={(e) => setScale(Number(e.target.value))}
        >
          <option value="0.5">0.5×</option>
          <option value="1">1×</option>
          <option value="2">2×</option>
          <option value="3">3× (HiDPI)</option>
        </select>
      </label>
      {/* T-91: what the file will be, in pixels, from the same arithmetic the
          capture uses — so "2× is the default on a HiDPI screen" is no longer
          a surprise 2560x1440 thumbnail. */}
      <span className="text-xs text-ink-muted font-mono" data-testid="export-output-size">
        {emotePack
          ? 'Output: 3 PNGs — 28x28, 56x56, 112x112'
          : `Output: ${out.width}x${out.height}`}
      </span>
      <span className="text-xs text-ink-muted font-mono" data-testid="export-file-size">
        {size ? `${fileSizeText(size.bytes)}${emotePack ? ' in all' : ''}` : 'measuring size…'}
      </span>
      {sampleNote ? <p className="basis-full text-xs text-ink-muted">{sampleNote}</p> : null}
      <button
        className="btn-ghost px-3 py-1 text-xs inline-flex items-center gap-1.5"
        onClick={() => setShowVariants(true)}
        title="Generate 3 color-graded thumbnail variants"
      >
        <Icon name="sparkle" size={13} /> Variants
      </button>
      <button
        className="btn-primary px-4 py-1 disabled:opacity-50"
        disabled={busy}
        onClick={exportImage}
      >
        {busy ? 'Exporting…' : sampleNote ? 'Export anyway' : 'Export'}
      </button>
      {sizeNote ? <p className="basis-full text-xs text-ink-muted">{sizeNote}</p> : null}
      {limitNote ? (
        <div className="basis-full flex items-center gap-2 flex-wrap text-xs text-ink-muted">
          <p role="status">{limitNote}</p>
          {format === 'png' ? (
            <button
              className="btn-ghost px-3 py-1 text-xs"
              onClick={() => {
                setFormat('jpg')
                setQuality(NUDGE_QUALITY)
                // The button goes away with the note; keep the keyboard here.
                formatRef.current?.focus()
              }}
            >
              Use JPG
            </button>
          ) : null}
        </div>
      ) : null}
      <ThumbnailVariants open={showVariants} onClose={() => setShowVariants(false)} />
    </div>
  )
}
