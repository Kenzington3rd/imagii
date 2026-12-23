import { create } from 'zustand'
import { nanoid } from 'nanoid'
import { ACCENT, ACCENT_MUTED, BG_BASE, EMBER, INK_BASE, withAlpha } from '../../../styles/tokens'
import type {
  CanvasDocument,
  CanvasLayer,
  EllipseLayer,
  ImageLayer,
  LineLayer,
  RectLayer,
  TextLayer
} from '@shared/canvas'
import { inkForBackground, surfaceColorAt } from '@shared/canvas'
import { endGestureFor, recordStep, type UndoHistory } from '@shared/undoHistory'

export type Tool = 'select' | 'rect' | 'ellipse' | 'line' | 'pencil'

interface CanvasState {
  doc: CanvasDocument
  history: UndoHistory<CanvasDocument>
  /** Set while a slider is being dragged, so the drag is one undo step (T-78). */
  historyKey: string | null
  selectedLayerId: string | null
  /** A canvas is open (even an empty one). False = the start screen (T-114). */
  hasDocument: boolean
  tool: Tool
  showGrid: boolean
  snapToGrid: boolean
  gridSize: number

  setTool: (tool: Tool) => void
  setShowGrid: (show: boolean) => void
  setSnapToGrid: (snap: boolean) => void
  setGridSize: (size: number) => void

  selectLayer: (id: string | null) => void
  addLayer: (layer: CanvasLayer) => void
  /** `historyKey` names the slider being dragged; leave it out for a discrete edit. */
  updateLayer: (id: string, patch: Partial<CanvasLayer>, historyKey?: string) => void
  /** The next change is a new undo step. A typed field passes its own key, so
   *  leaving it cannot end another control's gesture. */
  endGesture: (historyKey?: string) => void
  removeLayer: (id: string) => void
  reorderLayers: (orderedIds: string[]) => void
  toggleVisible: (id: string) => void
  toggleLocked: (id: string) => void
  setRotation: (id: string, rotation: number) => void
  duplicateLayer: (id: string) => void

  setBackground: (color: string) => void
  setCanvasSize: (width: number, height: number) => void
  /** Replace the document WITHOUT recording an undo step, clearing the
   *  history — "open a file", not "edit the canvas". Called with no
   *  argument it resets to an empty document. T-47: a session restore goes
   *  through here rather than `setDocument`, so the app never opens with
   *  Home's Undo offering to revert the work it just brought back. */
  resetDocument: (doc?: CanvasDocument) => void
  /** Replace the document as an undoable edit (templates, image import). */
  setDocument: (doc: CanvasDocument) => void

  undo: () => void
  redo: () => void
  canUndo: () => boolean
  canRedo: () => boolean
}

/**
 * T-71 note on where the token line falls in this file.
 *
 * The four `make*Layer` defaults below were authored FROM the palette —
 * three of them were the token hex spelled long-hand (accent, ember,
 * bg-base) and the fourth was a raw `rose-500`, the same palette leak T-56
 * found in WaveformView. They are the app's own default marks, so they
 * follow the tokens: a retheme should hand the user shapes in imagii's
 * colors, not in a colour frozen from round 19.
 *
 * `background` below is the exception and stays literal. A blank page is
 * white because pages are white — it is document content, not chrome, and
 * no token expresses it. Same reasoning keeps `templates.ts` and
 * `assetCatalog.ts` on literals; see DESIGN_GUIDE's exception list.
 */
function defaultDoc(): CanvasDocument {
  return {
    width: 1200,
    height: 800,
    background: '#ffffff',
    layers: []
  }
}

/**
 * A layer with `patch` applied. Beyond the merge: a TEXT layer whose words are
 * changed stops being the template's sample (T-103) and stops being a hint
 * (T-91). "@yourhandle" is a placeholder only until the user types their own
 * handle — after that it is their text, and an export that silently dropped it
 * would ship a graphic missing the one thing they filled in. A hint the user
 * set with "Include in export" is their choice and survives retyping.
 */
export function applyLayerPatch(layer: CanvasLayer, patch: Partial<CanvasLayer>): CanvasLayer {
  const next = { ...layer, ...(patch as Partial<typeof layer>) } as CanvasLayer
  if ('hint' in patch) next.hintChosen = true
  const retyped =
    layer.type === 'text' && 'text' in patch && (patch as Partial<TextLayer>).text !== layer.text
  if (!retyped) return next
  if (layer.sample) next.sample = false
  if (layer.hint && !layer.hintChosen) next.hint = false
  return next
}

export const useCanvasStore = create<CanvasState>((set, get) => ({
  doc: defaultDoc(),
  history: { past: [], future: [] },
  historyKey: null,
  selectedLayerId: null,
  hasDocument: false,
  tool: 'select',
  showGrid: false,
  snapToGrid: false,
  gridSize: 20,

  setTool: (tool) => set({ tool }),
  setShowGrid: (show) => set({ showGrid: show }),
  setSnapToGrid: (snap) => set({ snapToGrid: snap }),
  setGridSize: (size) => set({ gridSize: Math.max(2, size) }),

  // A field that unmounts with the selection may never blur (T-126).
  selectLayer: (id) => set({ selectedLayerId: id, historyKey: null }),
  addLayer: (layer) => {
    const prev = get().doc
    set({
      doc: { ...prev, layers: [...prev.layers, layer] },
      hasDocument: true,
      selectedLayerId: layer.id,
      ...recordStep(get(), null, prev)
    })
  },
  endGesture: (historyKey) => {
    const end = endGestureFor(get(), historyKey)
    if (end) set(end)
  },
  updateLayer: (id, patch, historyKey) => {
    const prev = get().doc
    set({
      doc: {
        ...prev,
        layers: prev.layers.map((l) => (l.id === id ? applyLayerPatch(l, patch) : l))
      },
      ...recordStep(get(), historyKey ?? null, prev)
    })
  },
  removeLayer: (id) => {
    const prev = get().doc
    set({
      doc: { ...prev, layers: prev.layers.filter((l) => l.id !== id) },
      selectedLayerId: get().selectedLayerId === id ? null : get().selectedLayerId,
      ...recordStep(get(), null, prev)
    })
  },
  reorderLayers: (orderedIds) => {
    const prev = get().doc
    const map = new Map(prev.layers.map((l) => [l.id, l]))
    const next = orderedIds.map((id) => map.get(id)).filter((l): l is CanvasLayer => Boolean(l))
    set({ doc: { ...prev, layers: next }, ...recordStep(get(), null, prev) })
  },
  toggleVisible: (id) => {
    const prev = get().doc
    set({
      doc: {
        ...prev,
        layers: prev.layers.map((l) => (l.id === id ? { ...l, visible: !l.visible } : l))
      },
      ...recordStep(get(), null, prev)
    })
  },
  toggleLocked: (id) => {
    const prev = get().doc
    set({
      doc: {
        ...prev,
        layers: prev.layers.map((l) => (l.id === id ? { ...l, locked: !l.locked } : l))
      },
      ...recordStep(get(), null, prev)
    })
  },
  setRotation: (id, rotation) => {
    const prev = get().doc
    set({
      doc: {
        ...prev,
        layers: prev.layers.map((l) => (l.id === id ? { ...l, rotation } : l))
      },
      ...recordStep(get(), null, prev)
    })
  },
  duplicateLayer: (id) => {
    const prev = get().doc
    const original = prev.layers.find((l) => l.id === id)
    if (!original) return
    const copy: CanvasLayer = {
      ...original,
      id: nanoid(8),
      name: `${original.name} copy`,
      x: original.x + 20,
      y: original.y + 20
    }
    set({
      doc: { ...prev, layers: [...prev.layers, copy] },
      selectedLayerId: copy.id,
      ...recordStep(get(), null, prev)
    })
  },

  setBackground: (color) => {
    const prev = get().doc
    set({
      doc: { ...prev, background: color },
      ...recordStep(get(), null, prev)
    })
  },
  setCanvasSize: (width, height) => {
    const prev = get().doc
    set({
      doc: { ...prev, width, height },
      ...recordStep(get(), null, prev)
    })
  },
  resetDocument: (doc) => {
    set({
      doc: doc ?? defaultDoc(),
      hasDocument: doc !== undefined,
      history: { past: [], future: [] },
      historyKey: null,
      selectedLayerId: null
    })
  },
  setDocument: (doc) => {
    const prev = get().doc
    set({
      doc,
      hasDocument: true,
      selectedLayerId: null,
      ...recordStep(get(), null, prev)
    })
  },

  undo: () => {
    const { history, doc } = get()
    if (history.past.length === 0) return
    const last = history.past[history.past.length - 1]!
    set({
      doc: last,
      history: { past: history.past.slice(0, -1), future: [doc, ...history.future] },
      historyKey: null
    })
  },
  redo: () => {
    const { history, doc } = get()
    if (history.future.length === 0) return
    const next = history.future[0]!
    set({
      doc: next,
      history: { past: [...history.past, doc], future: history.future.slice(1) },
      historyKey: null
    })
  },
  canUndo: () => get().history.past.length > 0,
  canRedo: () => get().history.future.length > 0
}))

/**
 * Where a new picture lands: at (60, 60) if all of it fits there, otherwise
 * shrunk and centred with a margin, so its handles are on screen even on a
 * 72px badge.
 */
function placePicture(width: number, height: number): { x: number; y: number; width: number; height: number } {
  const { width: docW, height: docH } = useCanvasStore.getState().doc
  if (width + 60 <= docW && height + 60 <= docH) return { x: 60, y: 60, width, height }
  const scale = Math.min(1, (docW * 0.8) / width, (docH * 0.8) / height)
  const w = width * scale
  const h = height * scale
  return { x: (docW - w) / 2, y: (docH - h) / 2, width: w, height: h }
}

export function makeImageLayer(src: string, width: number, height: number): ImageLayer {
  return {
    id: nanoid(8),
    type: 'image',
    name: 'Image',
    visible: true,
    locked: false,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    opacity: 1,
    src,
    ...placePicture(width, height)
  }
}

/**
 * A mood-board picture dropped on the canvas as a 40%-opacity reference to
 * trace or match (T-91: a `hint`, so the export leaves it out — a faded
 * competitor thumbnail is never part of what the user posts).
 */
export function makeReferenceLayer(
  src: string,
  width: number,
  height: number,
  title: string
): ImageLayer {
  return {
    ...makeImageLayer(src, width, height),
    name: title.slice(0, 40),
    opacity: 0.4,
    hint: true
  }
}

export function makeRectLayer(x: number, y: number, w = 200, h = 120): RectLayer {
  return {
    id: nanoid(8),
    type: 'rect',
    name: 'Rectangle',
    visible: true,
    locked: false,
    x,
    y,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    opacity: 1,
    width: w,
    height: h,
    fill: withAlpha(ACCENT, 0.4),
    stroke: ACCENT,
    strokeWidth: 2,
    cornerRadius: 8
  }
}

export function makeEllipseLayer(x: number, y: number, rx = 80, ry = 60): EllipseLayer {
  return {
    id: nanoid(8),
    type: 'ellipse',
    name: 'Ellipse',
    visible: true,
    locked: false,
    x,
    y,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    opacity: 1,
    radiusX: rx,
    radiusY: ry,
    fill: withAlpha(ACCENT_MUTED, 0.4),
    stroke: ACCENT_MUTED,
    strokeWidth: 2
  }
}

export function makeLineLayer(points: number[], closed = false): LineLayer {
  return {
    id: nanoid(8),
    type: 'line',
    name: closed ? 'Polygon' : 'Line',
    visible: true,
    locked: false,
    x: 0,
    y: 0,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    opacity: 1,
    points,
    stroke: EMBER,
    strokeWidth: 3,
    closed
  }
}

export function makeTextLayer(x: number, y: number, text = 'Text'): TextLayer {
  const doc = useCanvasStore.getState().doc
  // A spot that is off a small canvas (emote, badge, panel) is moved onto it.
  if (x + 80 > doc.width) x = Math.max(0, Math.round((doc.width - 70) / 2))
  if (y + 32 > doc.height) y = Math.max(0, Math.round((doc.height - 32) / 2))
  return {
    id: nanoid(8),
    type: 'text',
    name: 'Text',
    visible: true,
    locked: false,
    x,
    y,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    opacity: 1,
    text,
    fontSize: 32,
    fontFamily: 'Inter, sans-serif',
    fill: inkForBackground(surfaceColorAt(doc, x + 20, y + 16), BG_BASE, INK_BASE)
  }
}
