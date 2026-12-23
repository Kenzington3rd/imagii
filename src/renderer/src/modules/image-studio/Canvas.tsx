import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Stage,
  Layer as KonvaLayer,
  Image as KonvaImage,
  Rect,
  Ellipse,
  Line,
  Text,
  Transformer,
  Group
} from 'react-konva'
import useImage from 'use-image'
import type Konva from 'konva'
import {
  HINT_NODE_NAME,
  type CanvasLayer,
  type ImageLayer,
  type LineLayer,
  type RectLayer,
  type EllipseLayer,
  type TextLayer
} from '@shared/canvas'
import {
  makeEllipseLayer,
  makeLineLayer,
  makeRectLayer,
  useCanvasStore
} from './state/canvasStore'
import { PICTURE_READY_EVENT } from './pictureReady'
import { ACCENT, BG_BASE, CHECKER_A, CHECKER_B, EMBER, INK_MUTED, withAlpha } from '../../styles/tokens'

interface ImageNodeProps {
  layer: ImageLayer
  onSelect: () => void
  onChange: (patch: Partial<ImageLayer>) => void
  onReady: () => void
  draggable: boolean
  shapeRef: (node: Konva.Node | null) => void
}

function ImageNode({
  layer,
  onSelect,
  onChange,
  onReady,
  draggable,
  shapeRef
}: ImageNodeProps): JSX.Element | null {
  const [img] = useImage(layer.src, 'anonymous')
  // The bitmap decodes after the layer is selected, so the node appears late:
  // say so, or the handles have nothing to attach to.
  useEffect(() => {
    if (img) onReady()
  }, [img, onReady])
  if (!img) return null
  return (
    <KonvaImage
      ref={shapeRef}
      image={img}
      x={layer.x}
      y={layer.y}
      width={layer.width}
      height={layer.height}
      rotation={layer.rotation}
      scaleX={layer.scaleX}
      scaleY={layer.scaleY}
      opacity={layer.opacity}
      name={layer.hint ? HINT_NODE_NAME : undefined}
      draggable={draggable}
      onClick={onSelect}
      onTap={onSelect}
      onDragEnd={(e) => onChange({ x: e.target.x(), y: e.target.y() })}
      onTransformEnd={(e) => {
        const node = e.target
        // A resize is stored as the picture's size, not as a zoom factor, so
        // the W and H fields say what is on screen. The node is reset by hand:
        // react-konva does not re-apply a prop that did not change.
        const width = node.width() * Math.abs(node.scaleX())
        const height = node.height() * Math.abs(node.scaleY())
        const scaleX = Math.sign(node.scaleX()) || 1
        const scaleY = Math.sign(node.scaleY()) || 1
        node.scaleX(scaleX)
        node.scaleY(scaleY)
        onChange({
          x: node.x(),
          y: node.y(),
          rotation: node.rotation(),
          scaleX,
          scaleY,
          width,
          height
        })
      }}
    />
  )
}

/**
 * T-71: the grid was two hand-copied `rgba(165,154,151,0.18)` literals —
 * `INK_MUTED` at 18%, spelled out, twice. `withAlpha` is the mechanical
 * form; a literal cannot follow the token it was copied from.
 */
const GRID_LINE = withAlpha(INK_MUTED, 0.18)

function GridOverlay({
  width,
  height,
  size
}: {
  width: number
  height: number
  size: number
}): JSX.Element {
  const lines: JSX.Element[] = []
  for (let x = 0; x <= width; x += size) {
    lines.push(
      <Line
        key={`vx-${x}`}
        points={[x, 0, x, height]}
        stroke={GRID_LINE}
        strokeWidth={1}
        listening={false}
      />
    )
  }
  for (let y = 0; y <= height; y += size) {
    lines.push(
      <Line
        key={`vy-${y}`}
        points={[0, y, width, y]}
        stroke={GRID_LINE}
        strokeWidth={1}
        listening={false}
      />
    )
  }
  return <Group>{lines}</Group>
}

export function Canvas(): JSX.Element {
  const doc = useCanvasStore((s) => s.doc)
  const tool = useCanvasStore((s) => s.tool)
  const showGrid = useCanvasStore((s) => s.showGrid)
  const snapToGrid = useCanvasStore((s) => s.snapToGrid)
  const gridSize = useCanvasStore((s) => s.gridSize)
  const selectedLayerId = useCanvasStore((s) => s.selectedLayerId)
  const selectLayer = useCanvasStore((s) => s.selectLayer)
  const addLayer = useCanvasStore((s) => s.addLayer)
  const updateLayer = useCanvasStore((s) => s.updateLayer)

  const stageRef = useRef<Konva.Stage>(null)
  const transformerRef = useRef<Konva.Transformer>(null)
  const nodeRefs = useRef<Record<string, Konva.Node | null>>({})
  const [drawing, setDrawing] = useState<{ start: { x: number; y: number }; current: { x: number; y: number } } | null>(null)
  const [pencilPoints, setPencilPoints] = useState<number[] | null>(null)

  const [containerSize, setContainerSize] = useState({ w: 800, h: 600 })
  const containerRef = useRef<HTMLDivElement>(null)
  const [imagesLoaded, setImagesLoaded] = useState(0)
  const onImageReady = useCallback(() => setImagesLoaded((n) => n + 1), [])
  // The Export card measures the file (T-134): a late picture changes it.
  useEffect(() => {
    if (imagesLoaded > 0) window.dispatchEvent(new Event(PICTURE_READY_EVENT))
  }, [imagesLoaded])

  useEffect(() => {
    if (!containerRef.current) return
    function update(): void {
      const rect = containerRef.current?.getBoundingClientRect()
      if (rect) setContainerSize({ w: Math.max(100, rect.width), h: Math.max(100, rect.height) })
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(containerRef.current)
    return () => ro.disconnect()
  }, [])

  const selected = doc.layers.find((l) => l.id === selectedLayerId)

  // `tool` is a dependency because the Transformer is only mounted for Select:
  // coming back to it mounts a new, empty one.
  useEffect(() => {
    const transformer = transformerRef.current
    if (!transformer) return
    const node = selected && !selected.locked ? nodeRefs.current[selected.id] : null
    transformer.nodes(node ? [node] : [])
    transformer.getLayer()?.batchDraw()
  }, [selected, doc.layers, tool, imagesLoaded])

  function snap(value: number, _axis: 'x' | 'y'): number {
    if (!snapToGrid) return value
    return Math.round(value / gridSize) * gridSize
  }

  // Fit-to-container scaling, with a generous max-zoom cap. Previously
  // capped at 1.0, which meant a 1920×1080 document on a 4K monitor with
  // a 2500-wide container only rendered at 1:1 (1920×1080), leaving lots
  // of empty space. Now allows up to 4× zoom so big monitors get a big
  // visible canvas, while a 112×112 emote can't blow up to fill a 4K
  // screen entirely (which would look comically pixelated). 4× balances:
  //   - 1080p doc on 4K (container ~2500): 1.3× fits, sharp
  //   - 720p doc on 4K (container ~2500): 1.8× fits, sharp
  //   - 112px emote on 4K (container ~2500): cap to 4×, still readable
  const MAX_STAGE_ZOOM = 4
  const stageScale = Math.min(
    containerSize.w / doc.width,
    containerSize.h / doc.height,
    MAX_STAGE_ZOOM
  )
  const stageWidth = doc.width * stageScale
  const stageHeight = doc.height * stageScale

  function pointerInDocCoords(): { x: number; y: number } | null {
    const stage = stageRef.current
    if (!stage) return null
    const pos = stage.getPointerPosition()
    if (!pos) return null
    return { x: pos.x / stageScale, y: pos.y / stageScale }
  }

  function handleMouseDown(e: Konva.KonvaEventObject<MouseEvent>): void {
    if (tool === 'select') {
      if (e.target === e.target.getStage()) selectLayer(null)
      return
    }
    const pos = pointerInDocCoords()
    if (!pos) return
    if (tool === 'pencil') {
      setPencilPoints([snap(pos.x, 'x'), snap(pos.y, 'y')])
      return
    }
    setDrawing({
      start: { x: snap(pos.x, 'x'), y: snap(pos.y, 'y') },
      current: { x: snap(pos.x, 'x'), y: snap(pos.y, 'y') }
    })
  }

  function handleMouseMove(): void {
    const pos = pointerInDocCoords()
    if (!pos) return
    if (tool === 'pencil' && pencilPoints) {
      setPencilPoints((prev) =>
        prev ? [...prev, snap(pos.x, 'x'), snap(pos.y, 'y')] : prev
      )
      return
    }
    if (drawing) {
      setDrawing({ ...drawing, current: { x: snap(pos.x, 'x'), y: snap(pos.y, 'y') } })
    }
  }

  function handleMouseUp(): void {
    if (tool === 'pencil' && pencilPoints) {
      if (pencilPoints.length >= 4) {
        addLayer(makeLineLayer(pencilPoints, false))
      }
      setPencilPoints(null)
      return
    }
    if (!drawing) return
    const w = drawing.current.x - drawing.start.x
    const h = drawing.current.y - drawing.start.y
    const x = w >= 0 ? drawing.start.x : drawing.current.x
    const y = h >= 0 ? drawing.start.y : drawing.current.y
    const absW = Math.abs(w)
    const absH = Math.abs(h)
    if (absW > 4 && absH > 4) {
      if (tool === 'rect') addLayer(makeRectLayer(x, y, absW, absH))
      else if (tool === 'ellipse')
        addLayer(makeEllipseLayer(x + absW / 2, y + absH / 2, absW / 2, absH / 2))
      else if (tool === 'line')
        addLayer(makeLineLayer([drawing.start.x, drawing.start.y, drawing.current.x, drawing.current.y]))
    }
    setDrawing(null)
  }

  function setNodeRef(id: string): (node: Konva.Node | null) => void {
    return (node) => {
      nodeRefs.current[id] = node
    }
  }

  function renderLayer(layer: CanvasLayer): JSX.Element | null {
    if (!layer.visible) return null
    const draggable = tool === 'select' && !layer.locked
    const onSelect = (): void => selectLayer(layer.id)
    const baseProps = {
      x: layer.x,
      y: layer.y,
      rotation: layer.rotation,
      scaleX: layer.scaleX,
      scaleY: layer.scaleY,
      opacity: layer.opacity,
      // T-91: a hint node carries this name so the export capture can switch
      // it off (captureDocument), exactly as it does the `chrome` layers.
      name: layer.hint ? HINT_NODE_NAME : undefined,
      draggable,
      onClick: onSelect,
      onTap: onSelect,
      onDragEnd: (e: Konva.KonvaEventObject<DragEvent>) =>
        updateLayer(layer.id, {
          x: snap(e.target.x(), 'x'),
          y: snap(e.target.y(), 'y')
        }),
      onTransformEnd: (e: Konva.KonvaEventObject<Event>) => {
        const node = e.target
        updateLayer(layer.id, {
          x: node.x(),
          y: node.y(),
          rotation: node.rotation(),
          scaleX: node.scaleX(),
          scaleY: node.scaleY()
        })
      }
    }
    switch (layer.type) {
      case 'image':
        return (
          <ImageNode
            key={layer.id}
            layer={layer}
            onSelect={onSelect}
            onChange={(p) => updateLayer(layer.id, p)}
            onReady={onImageReady}
            draggable={draggable}
            shapeRef={setNodeRef(layer.id)}
          />
        )
      case 'rect': {
        const r = layer as RectLayer
        return (
          <Rect
            key={layer.id}
            ref={setNodeRef(layer.id)}
            {...baseProps}
            width={r.width}
            height={r.height}
            fill={r.fill}
            stroke={r.stroke}
            strokeWidth={r.strokeWidth}
            cornerRadius={r.cornerRadius}
          />
        )
      }
      case 'ellipse': {
        const el = layer as EllipseLayer
        return (
          <Ellipse
            key={layer.id}
            ref={setNodeRef(layer.id)}
            {...baseProps}
            radiusX={el.radiusX}
            radiusY={el.radiusY}
            fill={el.fill}
            stroke={el.stroke}
            strokeWidth={el.strokeWidth}
          />
        )
      }
      case 'line': {
        const l = layer as LineLayer
        return (
          <Line
            key={layer.id}
            ref={setNodeRef(layer.id)}
            {...baseProps}
            points={l.points}
            stroke={l.stroke}
            strokeWidth={l.strokeWidth}
            closed={l.closed}
            lineCap="round"
            lineJoin="round"
            tension={0.2}
          />
        )
      }
      case 'text': {
        const t = layer as TextLayer
        return (
          <Text
            key={layer.id}
            ref={setNodeRef(layer.id)}
            {...baseProps}
            text={t.text}
            width={t.width}
            fontSize={t.fontSize}
            fontFamily={t.fontFamily}
            fill={t.fill}
          />
        )
      }
      default:
        return null
    }
  }

  useEffect(() => {
    if (stageRef.current) {
      ;(window as unknown as { __imagiiStage?: Konva.Stage }).__imagiiStage = stageRef.current
    }
  })

  return (
    <div ref={containerRef} className="relative flex-1 min-h-0 max-lg:flex-none max-lg:h-[60vh] [@media(max-height:720px)]:flex-none [@media(max-height:720px)]:h-[60vh] bg-bg-base/60 rounded-lg overflow-hidden flex items-center justify-center">
      <Stage
        ref={stageRef}
        width={stageWidth}
        height={stageHeight}
        scaleX={stageScale}
        scaleY={stageScale}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        style={{
          boxShadow: `0 8px 32px ${withAlpha(BG_BASE, 0.4)}`,
          // See-through canvases show a checkerboard so their edges are
          // visible. CSS only, so it never reaches an export (T-54).
          background:
            doc.background === 'transparent'
              ? `repeating-conic-gradient(${CHECKER_A} 0% 25%, ${CHECKER_B} 0% 50%) 0 0 / 16px 16px`
              : undefined
        }}
      >
        <KonvaLayer>
          {/*
            T-54: the document's background, drawn as the first NODE of the
            document layer. It used to be a CSS `background` on the stage
            element, which Konva cannot see — `Stage._toKonvaCanvas` draws
            nodes — so every export dropped it: PNGs came out transparent and
            JPGs, having no alpha, composited onto black, while the canvas
            showed the template's fill. Drawing it here rather than painting
            it inside the capture keeps ONE render of `doc.background`, so the
            screen and every export (single, emote pack, variants, anything
            added later) agree by construction instead of by two code paths
            staying in step. It is deliberately NOT tagged `chrome`: that tag
            means "hide for the capture", which is the opposite of why this
            exists. `listening={false}` keeps an empty-canvas click on the
            Stage itself, which is what deselects. A `transparent` fill (the
            overlay and emote templates) draws nothing at all, so those
            documents still export with a real alpha channel.
          */}
          <Rect
            name="background"
            x={0}
            y={0}
            width={doc.width}
            height={doc.height}
            fill={doc.background}
            listening={false}
          />
          {doc.layers.map(renderLayer)}
        </KonvaLayer>
        {/*
          T-53: the two layers below are the EDITOR's, not the document's — the
          grid the user aligns against and the in-progress/selection chrome.
          Konva's `Stage._toKonvaCanvas` draws every visible layer, so they are
          tagged `chrome` for `captureDocument` (ExportDialog.tsx) to switch off
          for the duration of a capture. A new editor-only layer needs the same
          tag or it lands in the user's PNG.
        */}
        {showGrid ? (
          <KonvaLayer name="grid chrome" listening={false}>
            <GridOverlay width={doc.width} height={doc.height} size={gridSize} />
          </KonvaLayer>
        ) : null}
        <KonvaLayer name="overlay chrome">
          {drawing && (tool === 'rect' || tool === 'ellipse' || tool === 'line') ? (
            tool === 'line' ? (
              <Line
                points={[drawing.start.x, drawing.start.y, drawing.current.x, drawing.current.y]}
                stroke={ACCENT}
                strokeWidth={2}
                dash={[4, 4]}
              />
            ) : tool === 'rect' ? (
              <Rect
                x={Math.min(drawing.start.x, drawing.current.x)}
                y={Math.min(drawing.start.y, drawing.current.y)}
                width={Math.abs(drawing.current.x - drawing.start.x)}
                height={Math.abs(drawing.current.y - drawing.start.y)}
                stroke={ACCENT}
                strokeWidth={2}
                dash={[4, 4]}
              />
            ) : (
              <Ellipse
                x={(drawing.start.x + drawing.current.x) / 2}
                y={(drawing.start.y + drawing.current.y) / 2}
                radiusX={Math.abs(drawing.current.x - drawing.start.x) / 2}
                radiusY={Math.abs(drawing.current.y - drawing.start.y) / 2}
                stroke={ACCENT}
                strokeWidth={2}
                dash={[4, 4]}
              />
            )
          ) : null}
          {pencilPoints && pencilPoints.length >= 4 ? (
            <Line
              points={pencilPoints}
              stroke={EMBER}
              strokeWidth={3}
              lineCap="round"
              lineJoin="round"
              tension={0.2}
            />
          ) : null}
          {tool === 'select' ? (
            <Transformer
              ref={transformerRef}
              rotateEnabled
              // A dragged corner keeps a picture or words in shape; boxes are free.
              keepRatio={selected?.type === 'image' || selected?.type === 'text'}
              borderStroke={ACCENT}
              anchorStroke={ACCENT}
              anchorFill={BG_BASE}
              boundBoxFunc={(oldBox, newBox) =>
                newBox.width < 5 || newBox.height < 5 ? oldBox : newBox
              }
            />
          ) : null}
        </KonvaLayer>
      </Stage>
      <div className="absolute bottom-2 right-2 text-xs text-ink-dim font-mono bg-bg-elevated/80 px-2 py-0.5 rounded">
        {doc.width} × {doc.height} · {Math.round(stageScale * 100)}%
      </div>
    </div>
  )
}
