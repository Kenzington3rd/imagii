export type LayerType = 'image' | 'rect' | 'ellipse' | 'line' | 'text'

export interface BaseLayer {
  id: string
  type: LayerType
  name: string
  visible: boolean
  locked: boolean
  x: number
  y: number
  rotation: number
  scaleX: number
  scaleY: number
  opacity: number
  /**
   * T-91: this layer is guidance for the person editing — a facecam hole, a
   * "Drop face here" hint, an "@yourhandle" placeholder, a mood-board
   * reference — and is LEFT OUT of every export. It still draws on the canvas
   * and stays in the project; only the capture skips it
   * (`captureDocument`). Absent means false, so every layer saved before this
   * field existed exports as it always did. Editing a text layer's words
   * clears it (canvasStore.updateLayer): text the user wrote is theirs.
   * Properties shows it as "Include in export" (T-103).
   */
  hint?: boolean
  /**
   * T-103: the person set "Include in export" on this layer themselves, so
   * retyping it no longer changes `hint` — their choice outranks the
   * placeholder rule. Absent means `hint` is still whatever the template said.
   */
  hintChosen?: boolean
  /**
   * T-103: this text is still the template's stand-in ("YOUR TITLE HERE",
   * "Your Name"). Unlike a hint it DOES export; Export names it first. Editing
   * the words clears it. Absent means false.
   */
  sample?: boolean
}

export interface ImageLayer extends BaseLayer {
  type: 'image'
  src: string
  width: number
  height: number
}

export interface RectLayer extends BaseLayer {
  type: 'rect'
  width: number
  height: number
  fill: string
  stroke: string
  strokeWidth: number
  cornerRadius: number
}

export interface EllipseLayer extends BaseLayer {
  type: 'ellipse'
  radiusX: number
  radiusY: number
  fill: string
  stroke: string
  strokeWidth: number
}

export interface LineLayer extends BaseLayer {
  type: 'line'
  points: number[]
  stroke: string
  strokeWidth: number
  closed: boolean
}

export interface TextLayer extends BaseLayer {
  type: 'text'
  text: string
  fontSize: number
  fontFamily: string
  fill: string
  /** Text box width; the words wrap inside it. Absent = as wide as the text. */
  width?: number
}

export type CanvasLayer = ImageLayer | RectLayer | EllipseLayer | LineLayer | TextLayer

export interface CanvasDocument {
  width: number
  height: number
  background: string
  layers: CanvasLayer[]
}

export type ImageExportFormat = 'png' | 'jpg' | 'svg' | 'pdf'

/** The two formats the Export button writes (T-91). */
export type ImageSaveFormat = 'png' | 'jpg'

/** One picture to save through the native Save dialog. */
export interface ImageSaveRequest {
  /** `data:image/png;base64,…` or `data:image/jpeg;base64,…` from Konva. */
  dataUrl: string
  /** The name the dialog opens with; main keeps only a safe file name from it. */
  defaultName: string
  format: ImageSaveFormat
}

/** Several pictures written into ONE folder the user picks (one dialog, not N). */
export interface ImageSaveManyRequest {
  /** The folder picker's title — says what is being saved. */
  title: string
  files: Array<{ name: string; dataUrl: string }>
}

export interface ImageExportSpec {
  format: ImageExportFormat
  quality: number
  dpi: number
  perLayer: boolean
}

/**
 * The Konva `name` the canvas gives every hint layer's node. `captureDocument`
 * (ExportDialog.tsx) switches off whatever carries it for the duration of an
 * export, the same way it switches off the editor's `chrome` layers (T-53).
 */
export const HINT_NODE_NAME = 'hint'

/** Mark a layer as guidance that never reaches an export (see `BaseLayer.hint`). */
export function asHint<T extends CanvasLayer>(layer: T): T {
  return { ...layer, hint: true }
}

/** Mark a text layer as the template's stand-in copy (see `BaseLayer.sample`). */
export function asSample<T extends CanvasLayer>(layer: T): T {
  return { ...layer, sample: true }
}

/** The sample layers an export would actually write into the file. */
export function unchangedSamples(layers: CanvasLayer[]): CanvasLayer[] {
  return layers.filter((l) => l.sample && !l.hint && l.visible && l.opacity > 0)
}

/** What Export says about those layers, by name, or null when there are none. */
export function sampleNotice(layers: CanvasLayer[]): string | null {
  const names = layers.map((l) => l.name.trim() || 'A text layer')
  const last = names.pop()
  if (last === undefined) return null
  const subject = names.length ? `${names.join(', ')} and ${last} still have` : `${last} still has`
  return `${subject} the template's sample text.`
}

/**
 * The small tag the Layers panel puts on a layer an export will leave out, or
 * null for a layer that exports. A picture left out reads as a reference (a
 * mood-board drop is the one place imagii does that itself); everything else
 * reads as a hint.
 */
export function hintTag(layer: CanvasLayer): string | null {
  if (!layer.hint) return null
  // T-103: a layer the person excluded themselves is not a "hint" or a
  // "reference", it is their layer, left out on purpose. Say only the fact.
  if (layer.hintChosen) return "won't export"
  return layer.type === 'image' ? "reference \u2014 won't export" : "hint \u2014 won't export"
}

/** The sizes the "Blank canvas" picker offers: what a streamer actually makes. */
export const BLANK_SIZES = [
  { label: 'Twitch panel', width: 320, height: 100, transparent: false },
  { label: 'Offline screen', width: 1920, height: 1080, transparent: false },
  { label: 'YouTube thumbnail', width: 1280, height: 720, transparent: false },
  { label: 'Twitch banner', width: 1200, height: 480, transparent: false },
  { label: 'X header', width: 1500, height: 500, transparent: false },
  { label: 'Emote', width: 112, height: 112, transparent: true },
  { label: 'Badge', width: 72, height: 72, transparent: true },
  { label: 'Vertical', width: 1080, height: 1920, transparent: false }
] as const

/** Side limits for a hand-typed canvas size. */
export const CANVAS_MIN_PX = 16
export const CANVAS_MAX_PX = 8192

/**
 * Which of two inks reads on `background`, by WCAG relative luminance. Anything
 * that is not a hex colour ('transparent': an overlay sits over gameplay, and
 * the editor shows it on a dark checkerboard) takes the light ink.
 */
export function inkForBackground(background: string, darkInk: string, lightInk: string): string {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(background)
  if (!match) return lightInk
  const hex = match[1]!.length === 3 ? match[1]!.replace(/./g, '$&$&') : match[1]!
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5 ? darkInk : lightInk
}

/**
 * The colour a new mark at (x, y) would sit on: the topmost solid (hex-filled,
 * fully opaque, unrotated) box covering the point, else the background.
 */
// simplification: pictures, ellipses, translucent and rotated boxes are not
// sampled; reading the rendered pixel under the point is the upgrade path.
export function surfaceColorAt(doc: CanvasDocument, x: number, y: number): string {
  for (let i = doc.layers.length - 1; i >= 0; i -= 1) {
    const l = doc.layers[i]!
    if (l.type !== 'rect' || !l.visible || l.hint || l.opacity < 1 || l.rotation !== 0) continue
    const inside =
      x >= l.x && x <= l.x + l.width * l.scaleX && y >= l.y && y <= l.y + l.height * l.scaleY
    if (inside && l.fill.startsWith('#') && (l.fill.length === 7 || l.fill.length === 4)) {
      return l.fill
    }
  }
  return doc.background
}
