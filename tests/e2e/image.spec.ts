import {
  test,
  expect,
  _electron as electron,
  type ElectronApplication,
  type Locator,
  type Page
} from '@playwright/test'
import { spawn } from 'node:child_process'
import { mkdirSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { ffmpegPath } from '../../src/main/ffmpeg/paths'
import {
  CANVAS_TEMPLATES,
  type CanvasTemplate
} from '../../src/renderer/src/modules/image-studio/templates'
import { dragThrough, dragTo } from './drag'
import { ACCENT, BG_BASE, INK_BASE } from '../../src/renderer/src/styles/tokens'
import { BLANK_SIZES } from '../../src/shared/canvas'
import { installToastLog, readToastLog } from './toastLog'

// ESM-friendly __dirname (Playwright loads specs as ESM under our setup).
const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

/**
 * T-25: the Image Studio ("Stream Graphics") surface — ledger Image(66) —
 * driven through the REAL built app.
 *
 * House patterns from export.spec.ts / audio.spec.ts: a hermetic per-test
 * userData dir seeded on disk BEFORE launch, the MutationObserver toast log,
 * a dialog spy installed before the first click so "no dialog at all" is
 * assertable, and end states asserted on what the user can see (LayerPanel
 * rows, PropertiesPanel readouts, the canvas readout) or on the BYTES that
 * land on disk.
 *
 * Expectations are DERIVED, never transcribed: `CANVAS_TEMPLATES` is imported
 * from the same module the UI renders, so a template edited in `src/` moves
 * this spec's expectations with it.
 *
 * ── Three mechanisms worth explaining ──────────────────────────────────
 *
 * 1. The Konva stage. `window.__imagiiStage` (Canvas.tsx:360) is the ledger's
 *    own hook. `stageShapes()` reads the document layer's children — class +
 *    attrs — which is the rendered end state of `doc.layers`: React re-renders
 *    every node from the store, so a value read back off a node is the value
 *    the store holds. Invisible layers render `null`, which is what makes the
 *    eye toggle assertable at the stage.
 *
 * 2. Mouse work is in DOC coordinates. The stage is scaled to fit its
 *    container (Canvas.tsx:168), so every screen point is computed from the
 *    live `stage.scaleX()` and the canvas rect (`stageGeom`). Transformer
 *    anchors are Konva nodes, not DOM: their screen position comes from
 *    `getAbsolutePosition()`, which already includes the stage scale.
 *
 * 3. Saves. Since T-91 an export does not click a hidden `<a download>`: it
 *    asks MAIN to save (`image:save` / `image:saveMany`), which opens a native
 *    dialog and writes the file. The dialogs are the OS boundary, so
 *    `installSaveStub` replaces `dialog.showSaveDialog` / `showOpenDialog` IN
 *    MAIN and answers them — with a path in a temp dir (saved) or with
 *    "canceled" — and records every call. Everything else is real: the click,
 *    the capture, the IPC, the validation, the bytes written. So every export
 *    assertion below lands on a real file, and "the user canceled" is a state
 *    the tests can put the app in (the old `<a download>` could not be
 *    canceled from here, which is how it got to toast "saved" for one).
 *
 * ── Product findings ───────────────────────────────────────────────────
 *
 * BUG-EXPORT-ZOOM and BUG-EMOTE-SIZES were raised here as defect pins —
 * exports came out at the size of the on-screen stage (`doc.width *
 * fit-to-container zoom`), so a 1280x720 template wrote 956x537 at "1x" and
 * the 112x112 emote doc, pinned to the 4x zoom cap, wrote 112/224/448 under
 * filenames promising 28/56/112. FIXED in T-45 (ExportDialog.tsx
 * `captureDocument`); the pins are now the positive assertions in `PNG and
 * JPG export real bytes…`, `emote pack…` and `the export is the document, not
 * the window…`, which is the window-resize invariance proof.
 *
 * T-53 was raised here too and is FIXED: Konva's `Stage._toKonvaCanvas` draws
 * every visible layer, and Canvas.tsx keeps the Transformer and the grid in
 * stage layers, so exporting with a shape selected or Grid checked baked the
 * editor's own chrome into the PNG. `captureDocument` now hides the layers
 * named `chrome` for the capture; the proof is `editor chrome stays out of the
 * file…`, which exports the same document four ways and compares bytes.
 *
 * BUG-VARIANTS-STALE is FIXED in T-46: the variants dialog kept its previews
 * across a close AND across every edit, so reopening it offered renders of a
 * canvas that no longer existed with no Generate button in sight. The previews
 * now belong to the document they were rendered from — `variants: …` drives
 * both halves (untouched canvas keeps them, changed canvas offers Generate).
 * The same ticket routed the variant capture through `captureDocument`, so a
 * saved variant is the document (1280x720) rather than the window (956x537).
 *
 * T-54 is FIXED: `doc.background` was a CSS style on the stage element, which
 * Konva cannot see, so no export carried it — PNGs came out transparent and
 * JPGs composited onto black while the canvas showed the template's fill. It
 * is now the first NODE of the document layer (Canvas.tsx), so screen and
 * export are one render. `the document background lands in the bytes…` samples
 * a real pixel out of the exported PNG and JPG, and out of an emote pack that
 * must stay transparent.
 *
 * ── Mutation proofs (run by hand, restored byte-identical afterwards) ───
 *
 * Assertions here that could have passed vacuously. Each was proven to
 * discriminate by mutating the TEST (A-E) or `src/` (F-G) and watching it fail;
 * every mutation was reverted and the file md5-checked afterwards:
 *   A. snap: dropping `snap.check()` made the exact `x === 120` read 132.37.
 *   B. locked drag: dropping the lock click moved the shape 200 -> 260.4, so
 *      "x unchanged" is a real refusal and not a gesture that does nothing.
 *   C. INPUT guard: moving focus off the name field before the SAME Delete
 *      press dropped the layer count 3 -> 2.
 *   D. template application: asserting a different template's layers failed on
 *      the derived row-name list, so `expectTemplateApplied` really compares.
 *   E. paste: dropping the `clipboard.writeImage` call left Ctrl+V adding
 *      nothing, so the pasted layer really comes from the clipboard image.
 *   F. T-54 (src): deleting the background Rect from Canvas.tsx put the
 *      exported PNG's probe pixel back to rgba(0,0,0,0) and the JPG's to
 *      black — the two halves of the defect this test exists for.
 *   G. T-46 (src): putting the raw `stage.toDataURL` back in the variants
 *      capture wrote 956x537 again; dropping the `previews.doc === doc`
 *      check put four tiles of the dead canvas back on the reopen.
 */

const SCREENSHOTS = path.join(__dirname, 'screenshots')

// ── fixtures ───────────────────────────────────────────────────────────────

function runBinary(bin: string, args: string[]): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args)
    let stderr = ''
    child.stderr.on('data', (b) => (stderr += String(b)))
    child.on('error', reject)
    child.on('close', (code) => resolve({ code: code ?? -1, stderr }))
  })
}

/** A real 64x48 PNG, made by the repo's own bundled ffmpeg (export.spec pattern). */
const FIXTURE_PNG_W = 64
const FIXTURE_PNG_H = 48

async function makeFixturePng(outPath: string): Promise<void> {
  const result = await runBinary(ffmpegPath, [
    '-y',
    '-f',
    'lavfi',
    '-i',
    `color=c=red:s=${FIXTURE_PNG_W}x${FIXTURE_PNG_H}`,
    '-frames:v',
    '1',
    outPath
  ])
  if (result.code !== 0) {
    throw new Error(`fixture ffmpeg exit ${result.code}: ${result.stderr.slice(-800)}`)
  }
}

/** Hermetic userData with every overlay flag pre-seeded (smoke.spec shape). */
function seedUserData(userDataDir: string): void {
  mkdirSync(userDataDir, { recursive: true })
  writeFileSync(
    path.join(userDataDir, 'config.json'),
    JSON.stringify(
      { welcomeSeen: true, tutorialSeen: { video: true, audio: true, image: true, ai: true } },
      null,
      2
    ),
    'utf8'
  )
}

// ── image byte probes (no dependency needed for either header) ──────────────

interface Size {
  w: number
  h: number
}

function pngSize(buf: Buffer): Size {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG')
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) }
}

/**
 * A 6-digit hex colour as channels, so a background expectation is DERIVED
 * from the template module rather than transcribed into this spec.
 */
function hexRgb(hex: string): { r: number; g: number; b: number } {
  const match = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!match) throw new Error(`not a 6-digit hex colour: ${hex}`)
  const n = Number.parseInt(match[1] as string, 16)
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 }
}

/** JPEG is lossy; a flat area round-trips within a channel or two. */
const JPEG_TOL = 4

function jpegSize(buf: Buffer): Size {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error('not a JPEG')
  let i = 2
  while (i < buf.length - 8) {
    if (buf[i] !== 0xff) {
      i += 1
      continue
    }
    const marker = buf[i + 1] as number
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2
      continue
    }
    const len = buf.readUInt16BE(i + 2)
    const isSof =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
    if (isSof) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) }
    i += 2 + len
  }
  throw new Error('no JPEG SOF marker')
}

// ── the studio harness ─────────────────────────────────────────────────────

interface DialogSpy {
  messages: string[]
  action: 'accept' | 'dismiss'
}

function installDialogSpy(window: Page): DialogSpy {
  const spy: DialogSpy = { messages: [], action: 'accept' }
  window.on('dialog', (dialog) => {
    spy.messages.push(dialog.message())
    void (spy.action === 'accept' ? dialog.accept() : dialog.dismiss())
  })
  return spy
}

interface Studio {
  app: ElectronApplication
  window: Page
  root: string
  /** The generated PNG — dropped, picked through the file chooser, pasted. */
  fixturePng: string
  /** Where the stubbed Save dialog and folder picker put files. */
  downloadDir: string
  dialogs: DialogSpy
}

interface SaveCalls {
  /** `showSaveDialog` options, in call order. */
  save: Array<{ title?: string; defaultPath?: string; filters?: Array<{ name: string; extensions: string[] }> }>
  /** `showOpenDialog` options (the folder picker), in call order. */
  open: Array<{ title?: string; properties?: string[] }>
}

/**
 * Stand in for the OS dialogs, in the MAIN process. Nothing in `src/` changes:
 * `dialog` is Electron's own object and the `image:save*` handlers read it at
 * call time. `answer: 'save'` picks `dir` (the Save dialog returns
 * `dir/<default name>`, the folder picker returns `dir`); `'cancel'` is the
 * user dismissing it; `'unwritable'` picks a folder that does not exist, so
 * the write itself fails. Every call is recorded.
 */
async function installSaveStub(app: ElectronApplication, dir: string): Promise<void> {
  await app.evaluate(({ dialog }, outDir) => {
    const g = globalThis as unknown as {
      __imgSave: { answer: 'save' | 'cancel' | 'unwritable'; dir: string; calls: SaveCalls }
    }
    g.__imgSave = { answer: 'save', dir: outDir, calls: { save: [], open: [] } }
    const target = dialog as unknown as { showSaveDialog: unknown; showOpenDialog: unknown }
    target.showSaveDialog = async (_win: unknown, options: SaveCalls['save'][number]) => {
      g.__imgSave.calls.save.push(options)
      if (g.__imgSave.answer === 'cancel') return { canceled: true, filePath: undefined }
      const leaf = (options.defaultPath ?? 'out').split(/[\\/]/).pop()
      // 'unwritable': the user picked a place the write then cannot reach
      // (a folder that is gone) — the one honest way for a save to FAIL.
      const folder = g.__imgSave.answer === 'unwritable' ? `${g.__imgSave.dir}/no-such-folder` : g.__imgSave.dir
      return { canceled: false, filePath: `${folder}/${leaf}` }
    }
    target.showOpenDialog = async (_win: unknown, options: SaveCalls['open'][number]) => {
      g.__imgSave.calls.open.push(options)
      if (g.__imgSave.answer === 'cancel') return { canceled: true, filePaths: [] }
      return { canceled: false, filePaths: [g.__imgSave.dir] }
    }
  }, dir)
}

/** The user's answer to the next dialogs: save where the stub says, or cancel. */
async function answerDialogs(
  app: ElectronApplication,
  answer: 'save' | 'cancel' | 'unwritable'
): Promise<void> {
  await app.evaluate((_electron, a) => {
    ;(globalThis as unknown as { __imgSave: { answer: string } }).__imgSave.answer = a
  }, answer)
}

function saveCalls(app: ElectronApplication): Promise<SaveCalls> {
  return app.evaluate(
    () => (globalThis as unknown as { __imgSave: { calls: SaveCalls } }).__imgSave.calls
  )
}

/**
 * Resize the REAL OS window. Playwright's viewport controls do nothing to an
 * Electron window, so this goes through `BrowserWindow` in the main process —
 * the same resize a user dragging the window corner performs, which is what
 * moves Canvas.tsx's fit-to-container zoom.
 */
async function setWindowSize(
  app: ElectronApplication,
  width: number,
  height: number
): Promise<void> {
  await app.evaluate(({ BrowserWindow }, size) => {
    const win = BrowserWindow.getAllWindows()[0]
    if (!win) throw new Error('no BrowserWindow to resize')
    win.setSize(size.width, size.height)
  }, { width, height })
}

/** File names currently in the save folder, sorted (a folder has no order to promise). */
function savedNames(studio: Studio): string[] {
  return readdirSync(studio.downloadDir).sort()
}

function clearDownloads(studio: Studio): void {
  for (const name of readdirSync(studio.downloadDir)) {
    rmSync(path.join(studio.downloadDir, name), { force: true })
  }
}

/** Wait until exactly `n` files have been saved, then read their bytes (name order). */
async function waitForDownloads(studio: Studio, n: number): Promise<Buffer[]> {
  await expect
    .poll(() => savedNames(studio).length, { timeout: 30_000, intervals: [200] })
    .toBe(n)
  // A name shows up in the folder before its bytes are flushed; reading it
  // then yields an empty buffer (seen once as a RangeError in pngSize).
  // Wait until every file has stopped growing.
  const sizes = (): number[] =>
    savedNames(studio).map((name) => statSync(path.join(studio.downloadDir, name)).size)
  await expect
    .poll(
      async () => {
        const before = sizes()
        await studio.window.waitForTimeout(100)
        const after = sizes()
        return before.every((b, i) => b > 0 && b === after[i])
      },
      { timeout: 30_000, intervals: [200] }
    )
    .toBe(true)
  return savedNames(studio).map((name) => readFileSync(path.join(studio.downloadDir, name)))
}

/** The bytes of the one saved file whose name matches `pattern`. */
function savedFile(studio: Studio, pattern: RegExp): Buffer {
  const hits = savedNames(studio).filter((n) => pattern.test(n))
  if (hits.length !== 1) throw new Error(`expected one saved file like ${pattern}, got ${JSON.stringify(savedNames(studio))}`)
  return readFileSync(path.join(studio.downloadDir, hits[0] as string))
}

/** Let any toast the click was going to raise raise it, then read the log. */
async function toastsAfterSettling(studio: Studio): Promise<string[]> {
  await studio.window.waitForTimeout(1_000)
  return readToastLog(studio.window)
}

/**
 * One pixel out of exported bytes, decoded by the repo's OWN bundled ffmpeg —
 * the same binary the fixtures come from, so no new dependency and no
 * hand-rolled PNG/JPEG decoder. `crop=1:1:x:y` into a 4-byte `rawvideo`/`rgba`
 * dump: a PNG round-trips exactly (probed), a JPEG lands within `JPEG_TOL`.
 *
 * T-54 needs this because dimensions are blind to content — the same lesson
 * T-53 wrote down. A PNG can be exactly 1280x720 with every pixel of the
 * document's background missing.
 *
 * `format=rgba` runs BEFORE the crop deliberately: a JPEG decodes to
 * subsampled yuvj420p, and `crop` rounds a 1x1 box down to the chroma grid —
 * i.e. to 0x0, which ffmpeg rejects outright ("positive size for width '0'").
 * Converting first makes the frame 4:4:4 so one pixel is a legal crop, and
 * makes both formats take the identical path.
 */
async function samplePixel(
  studio: Studio,
  bytes: Buffer,
  ext: 'png' | 'jpg',
  x: number,
  y: number
): Promise<{ r: number; g: number; b: number; a: number }> {
  const source = path.join(studio.root, `probe.${ext}`)
  const raw = path.join(studio.root, 'probe.raw')
  writeFileSync(source, bytes)
  const result = await runBinary(ffmpegPath, [
    '-y',
    '-i',
    source,
    '-vf',
    `format=rgba,crop=1:1:${x}:${y}`,
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgba',
    raw
  ])
  if (result.code !== 0) {
    throw new Error(
      `pixel probe exit ${result.code} on ${bytes.length} ${ext} bytes ` +
        `(${bytes.subarray(0, 4).toString('hex')}): ${result.stderr.slice(-800)}`
    )
  }
  const px = readFileSync(raw)
  if (px.length < 4) throw new Error(`pixel probe wrote ${px.length} bytes, wanted 4`)
  return { r: px[0] as number, g: px[1] as number, b: px[2] as number, a: px[3] as number }
}

async function openStudio(label: string): Promise<Studio> {
  if (!existsSync(SCREENSHOTS)) mkdirSync(SCREENSHOTS, { recursive: true })
  const root = path.join(os.tmpdir(), `imagii-e2e-image-${label}-${Date.now().toString(36)}`)
  const userDataDir = path.join(root, 'userData')
  const sourceDir = path.join(root, 'source')
  const downloadDir = path.join(root, 'downloads')
  mkdirSync(sourceDir, { recursive: true })
  mkdirSync(downloadDir, { recursive: true })
  const fixturePng = path.join(sourceDir, 'e2e-red.png')
  await makeFixturePng(fixturePng)
  seedUserData(userDataDir)

  const mainEntry = path.resolve(__dirname, '../../out/main/index.js')
  if (!existsSync(mainEntry)) {
    throw new Error(
      `out/main/index.js missing. Run \`npm run build\` before \`npm run test:e2e\`. Checked: ${mainEntry}`
    )
  }
  const app = await electron.launch({
    args: [mainEntry, `--user-data-dir=${userDataDir}`],
    env: { ...process.env, ELECTRON_DISABLE_SANDBOX: '1' }
  })
  await installSaveStub(app, downloadDir)
  const window = await app.firstWindow()
  const dialogs = installDialogSpy(window)

  await window.waitForLoadState('domcontentloaded')
  await expect(window.locator('h1', { hasText: 'imagii' })).toBeVisible({ timeout: 30_000 })
  await window.locator('a', { hasText: 'Stream Graphics' }).first().click()
  await expect(window.locator('h1', { hasText: 'Stream Graphics' })).toBeVisible({ timeout: 30_000 })
  await expect(window.getByText('Pick a template to start')).toBeVisible({ timeout: 15_000 })
  await installToastLog(window)

  return { app, window, root, fixturePng, downloadDir, dialogs }
}

async function closeStudio(studio: Studio): Promise<void> {
  await studio.app.close()
  try {
    rmSync(studio.root, { recursive: true, force: true })
  } catch {
    /* ignore */
  }
}

// ── stage readers ──────────────────────────────────────────────────────────

interface ShapeInfo {
  cls: string
  x: number
  y: number
  rotation: number
  opacity: number
  scaleX: number
  scaleY: number
  draggable: boolean
  width?: number
  height?: number
  radiusX?: number
  radiusY?: number
  points?: number[]
  text?: string
  fontSize?: number
  fill?: string
  stroke?: string
  strokeWidth?: number
}

/**
 * Every USER node in the stage's DOCUMENT layer (children[0]) — the render of
 * `doc.layers`, in doc order. Invisible layers are absent by design
 * (Canvas.tsx returns null for them).
 *
 * T-54 put one node in that layer which is not a user layer: the background
 * rect, drawn first and named `background`, which is how `doc.background`
 * reaches the exported bytes. It is skipped by name — no user layer carries a
 * Konva `name` at all (Canvas.tsx's `baseProps` never sets one), so the skip
 * cannot swallow a real shape.
 */
function stageShapes(window: Page): Promise<ShapeInfo[]> {
  return window.evaluate(() => {
    const stage = (window as unknown as { __imagiiStage?: unknown }).__imagiiStage as
      | {
          children: Array<{
            children: Array<{ getClassName(): string; attrs: { name?: string } }>
          }>
        }
      | undefined
    if (!stage) throw new Error('__imagiiStage is not set')
    const doc = stage.children[0]
    if (!doc) return []
    return doc.children
      .filter((n) => n.attrs.name !== 'background')
      .map((n) => ({ cls: n.getClassName(), ...n.attrs })) as ShapeInfo[]
  })
}

async function lastShape(window: Page): Promise<ShapeInfo> {
  const shapes = await stageShapes(window)
  const last = shapes[shapes.length - 1]
  if (!last) throw new Error('stage has no shapes')
  return last
}

/** Image layers only render once `use-image` has decoded the data URL. */
function expectShapeCount(window: Page, n: number): Promise<void> {
  return expect
    .poll(async () => (await stageShapes(window)).length, { timeout: 20_000, intervals: [100] })
    .toBe(n)
}

/**
 * Pointer coordinates reach the app as whole screen pixels, which is up to
 * ~1.5 document pixels at the fit-to-container zoom. Every expectation that
 * comes out of a GESTURE carries that tolerance; values the app computed
 * itself (snapped coordinates, duplicate offsets, field edits) are exact.
 */
const MOUSE_TOL = 2

function expectNear(actual: number | undefined, expected: number, what: string): void {
  expect(actual, `${what} ≈ ${expected}`).toBeGreaterThan(expected - MOUSE_TOL)
  expect(actual, `${what} ≈ ${expected}`).toBeLessThan(expected + MOUSE_TOL)
}

interface StageGeom {
  /** Viewport coordinates of the stage canvas's top-left corner. */
  left: number
  top: number
  /** Fit-to-container zoom — doc px * scale = screen px. */
  scale: number
  /** The stage's own pixel size, which is what an export renders. */
  stageW: number
  stageH: number
  /** Number of Konva layers: document, [grid], overlay. */
  layers: number
}

function stageGeom(window: Page): Promise<StageGeom> {
  return window.evaluate(() => {
    const stage = (
      window as unknown as {
        __imagiiStage?: { scaleX(): number; width(): number; height(): number; children: unknown[] }
      }
    ).__imagiiStage
    if (!stage) throw new Error('__imagiiStage is not set')
    const canvas = document.querySelector('canvas')
    if (!canvas) throw new Error('stage canvas not found')
    const r = canvas.getBoundingClientRect()
    return {
      left: r.left,
      top: r.top,
      scale: stage.scaleX(),
      stageW: stage.width(),
      stageH: stage.height(),
      layers: stage.children.length
    }
  })
}

/** How many Line nodes the grid overlay layer is drawing (0 when absent). */
function gridLineCount(window: Page): Promise<number> {
  return window.evaluate(() => {
    const stage = (window as unknown as { __imagiiStage?: unknown }).__imagiiStage as {
      children: Array<{ children: Array<{ children?: unknown[]; getClassName(): string }> }>
    }
    // The grid, when shown, is the middle layer: [document, grid, overlay].
    if (stage.children.length < 3) return 0
    const grid = stage.children[1]
    const group = grid?.children[0]
    return group && Array.isArray(group.children) ? group.children.length : 0
  })
}

/**
 * Stage layers that are currently switched off. Always 0 between captures:
 * `captureDocument` hides the chrome layers only for the duration of one
 * synchronous `toDataURL` and restores each one's prior flag in a `finally`.
 */
function hiddenLayerCount(window: Page): Promise<number> {
  return window.evaluate(() => {
    const stage = (window as unknown as { __imagiiStage?: unknown }).__imagiiStage as {
      getLayers(): Array<{ visible(): boolean }>
    }
    if (!stage) throw new Error('__imagiiStage is not set')
    return stage.getLayers().filter((l) => !l.visible()).length
  })
}

/** How many nodes the Transformer currently has attached (0 or 1 here). */
function transformerNodeCount(window: Page): Promise<number> {
  return window.evaluate(() => {
    const stage = (window as unknown as { __imagiiStage?: unknown }).__imagiiStage as {
      findOne(sel: string): { nodes(): unknown[] } | undefined
    }
    const tr = stage.findOne('Transformer')
    return tr ? tr.nodes().length : 0
  })
}

/** Viewport position of a named Transformer anchor ('bottom-right', …). */
async function anchorPoint(window: Page, name: string): Promise<{ x: number; y: number }> {
  const geom = await stageGeom(window)
  const local = await window.evaluate((anchor) => {
    const stage = (window as unknown as { __imagiiStage?: unknown }).__imagiiStage as {
      findOne(sel: string): { findOne(s: string): { getAbsolutePosition(): { x: number; y: number } } | undefined } | undefined
    }
    const tr = stage.findOne('Transformer')
    if (!tr) throw new Error('no Transformer on the stage')
    const a = tr.findOne(`.${anchor}`)
    if (!a) throw new Error(`transformer anchor ${anchor} not found`)
    return a.getAbsolutePosition()
  }, name)
  // getAbsolutePosition() is already in stage pixels (scale applied).
  return { x: geom.left + local.x, y: geom.top + local.y }
}

// ── mouse helpers, in DOC coordinates ──────────────────────────────────────

interface Point {
  x: number
  y: number
}

async function toScreen(window: Page, p: Point): Promise<Point> {
  const g = await stageGeom(window)
  return { x: g.left + p.x * g.scale, y: g.top + p.y * g.scale }
}

/**
 * Width, in DOC units, of whatever the draw tools are previewing on the
 * `overlay chrome` layer right now — 0 when nothing is being drawn. This is
 * what `dragOnStage` waits for before releasing the button.
 */
function drawPreviewWidth(window: Page): Promise<number> {
  return window.evaluate(() => {
    const stage = (window as unknown as { __imagiiStage?: unknown }).__imagiiStage as {
      scaleX(): number
      getLayers(): Array<{
        name(): string
        getChildren(): Array<{ getClassName(): string; getClientRect(): { width: number } }>
      }>
    }
    if (!stage) throw new Error('__imagiiStage is not set')
    const overlay = stage.getLayers().find((l) => l.name() === 'overlay chrome')
    const preview = overlay?.getChildren().find((c) => c.getClassName() !== 'Transformer')
    if (!preview) return 0
    return preview.getClientRect().width / stage.scaleX()
  })
}

/**
 * The draw gesture: press, one move to the far corner, release once the
 * preview the tool draws has reached that size. One mouse round trip inside
 * the button-down window — see tests/e2e/drag.ts for the crossing-event race
 * that makes the extra `steps` a liability rather than insurance (T-55).
 *
 * `expectPreview: false` is for the deliberately sub-threshold drags, whose
 * whole point is that nothing lands. `via` is for the pencil, whose stroke is
 * literally one point per move — it needs intermediate positions to be a
 * polyline rather than a segment.
 */
async function dragOnStage(
  window: Page,
  from: Point,
  to: Point,
  options: { expectPreview?: boolean; via?: Point[] } = {}
): Promise<void> {
  const docWidth = Math.abs(to.x - from.x)
  const start = await toScreen(window, from)
  const through = [...(options.via ?? []), to]
  const screen: Point[] = []
  for (const p of through) screen.push(await toScreen(window, p))
  await dragThrough(window, start, screen, async (_point, i) => {
    if (i !== screen.length - 1 || options.expectPreview === false) return
    await expect
      .poll(() => drawPreviewWidth(window), {
        timeout: 10_000,
        message: `draw ${from.x},${from.y} -> ${to.x},${to.y}: preview never reached ${docWidth} doc px`
      })
      // getClientRect() includes the 2 px dashed preview stroke, so the
      // preview reads a hair WIDER than the drag once it has all landed.
      .toBeGreaterThan(docWidth - MOUSE_TOL)
  })
}

/** A click at a doc coordinate (used to hit a shape and select it). */
async function clickDoc(window: Page, p: Point): Promise<void> {
  const s = await toScreen(window, p)
  await window.mouse.click(s.x, s.y)
}

// ── panel locators ─────────────────────────────────────────────────────────

const LAYERS = '[data-tutorial="image-layers"]'
const TOOLBAR = '[data-tutorial="image-toolbar"]'
const IMPORT = '[data-tutorial="image-import"]'
const EXPORT = '[data-tutorial="image-export"]'

function propsCard(window: Page): Locator {
  return window.locator('.card').filter({ has: window.locator('h3', { hasText: 'Properties' }) })
}

/** The input inside the PropertiesPanel label whose caption is exactly `label`. */
function field(window: Page, label: string): Locator {
  return propsCard(window)
    .locator('label')
    .filter({ has: window.getByText(label, { exact: true }) })
    .locator('input, textarea')
}

/** LayerPanel row names, top row first (the panel renders doc order reversed). */
function layerNames(window: Page): Promise<string[]> {
  return window.locator(`${LAYERS} li button[aria-pressed]`).allInnerTexts()
}

function layerRow(window: Page, name: string): Locator {
  return window
    .locator(`${LAYERS} li`)
    .filter({ has: window.getByText(name, { exact: true }) })
}

function expectLayerCount(window: Page, n: number): Promise<void> {
  return expect(window.locator(LAYERS)).toContainText(`Layers (${n})`)
}

// ── template helpers ───────────────────────────────────────────────────────

function templateById(id: string): CanvasTemplate {
  const t = CANVAS_TEMPLATES.find((c) => c.id === id)
  if (!t) throw new Error(`template ${id} is gone from templates.ts`)
  return t
}

/** The card for a template, pinned by its exact name (names share prefixes). */
function templateCard(window: Page, t: CanvasTemplate): Locator {
  return window
    .locator('button.card')
    .filter({ has: window.getByText(t.name, { exact: true }) })
}

const KONVA_CLASS: Record<string, string> = {
  rect: 'Rect',
  ellipse: 'Ellipse',
  line: 'Line',
  text: 'Text',
  image: 'Image'
}

/**
 * The template really landed: LayerPanel rows, canvas size readout, and every
 * Konva node's class and position, all derived from the template module.
 */
async function expectTemplateApplied(window: Page, t: CanvasTemplate): Promise<void> {
  await expectLayerCount(window, t.doc.layers.length)
  await expect(window.getByText(`${t.doc.width} × ${t.doc.height}`)).toBeVisible()
  expect(await layerNames(window)).toEqual([...t.doc.layers].reverse().map((l) => l.name))
  const shapes = await stageShapes(window)
  expect(shapes.map((s) => s.cls)).toEqual(t.doc.layers.map((l) => KONVA_CLASS[l.type]))
  expect(shapes.map((s) => [s.x, s.y])).toEqual(t.doc.layers.map((l) => [l.x, l.y]))
}

/** Get to the loaded state with one text layer on the default 1200x800 doc. */
async function startBlank(window: Page): Promise<void> {
  await window.getByRole('button', { name: 'Start with text' }).click()
  await expectLayerCount(window, 1)
}

// ═══════════════════════════════════════════════════════════════════════════

test.describe('Image Studio — templates', () => {
  test('an empty-state template card applies that template document', async () => {
    test.setTimeout(120_000)
    const studio = await openStudio('tmpl-empty')
    const { window } = studio
    try {
      // Every template in the module is offered, grouped under its category.
      await expect(window.locator('button.card')).toHaveCount(CANVAS_TEMPLATES.length)
      for (const label of ['Thumbnails', 'Stream overlays', 'Banners', 'Emotes']) {
        await expect(window.locator('h3', { hasText: label })).toBeVisible()
      }

      const t = templateById('yt-thumb-clean')
      await expect(templateCard(window, t)).toContainText(t.description)
      await templateCard(window, t).click()

      // The empty state is gone and the editor is up.
      await expect(window.getByText('Pick a template to start')).toHaveCount(0)
      await expect(window.locator(TOOLBAR)).toBeVisible()
      await expectTemplateApplied(window, t)
      await window.screenshot({ path: path.join(SCREENSHOTS, 'image-01-template.png') })
    } finally {
      await closeStudio(studio)
    }
  })

  test('the Templates dialog applies, and closes four ways without applying', async () => {
    test.setTimeout(120_000)
    const studio = await openStudio('tmpl-dialog')
    const { window } = studio
    try {
      const first = templateById('yt-thumb-clean')
      const second = templateById('emote-blank-112')
      await templateCard(window, first).click()
      await expectTemplateApplied(window, first)

      const openDialog = window.locator(IMPORT).getByRole('button', { name: 'Templates' })
      const dialog = window.locator('[role="dialog"]')

      // ── open + apply ──
      await openDialog.click()
      await expect(dialog).toBeVisible()
      await expect(dialog).toContainText(
        `${CANVAS_TEMPLATES.length} templates · clicking one replaces the current canvas.`
      )
      await expect(dialog.locator('button.card')).toHaveCount(CANVAS_TEMPLATES.length)
      await dialog.locator('button.card').filter({ has: window.getByText(second.name, { exact: true }) }).click()
      await expect(dialog).toHaveCount(0)
      await expectTemplateApplied(window, second)

      // ── the three dismissals, each proven not to change the document ──
      const dismissals: Array<[string, () => Promise<void>]> = [
        [
          'close button',
          async () => dialog.getByRole('button', { name: 'Close', exact: true }).click()
        ],
        ['Escape', async () => window.keyboard.press('Escape')],
        ['scrim', async () => window.mouse.click(8, 8)]
      ]
      for (const [label, dismiss] of dismissals) {
        await openDialog.click()
        await expect(dialog, `${label}: dialog opens`).toBeVisible()
        await dismiss()
        await expect(dialog, `${label}: dialog closes`).toHaveCount(0)
        // Still the emote doc — no dismissal is allowed to apply anything.
        await expectTemplateApplied(window, second)
      }
    } finally {
      await closeStudio(studio)
    }
  })
})

test.describe('Image Studio — tools and drawing', () => {
  test('all five tools switch by button and by keyboard, +More discloses two', async () => {
    test.setTimeout(120_000)
    const studio = await openStudio('tools')
    const { window } = studio
    try {
      await startBlank(window)
      const toolbar = window.locator(TOOLBAR)

      // Line and Pencil are behind the disclosure to start with.
      await expect(toolbar.getByRole('button', { name: 'Line' })).toHaveCount(0)
      await expect(toolbar.getByRole('button', { name: 'Pencil' })).toHaveCount(0)
      await expect(window.getByText('Tool: Select')).toBeVisible()

      // ── buttons ──
      await toolbar.getByRole('button', { name: 'Rectangle' }).click()
      await expect(window.getByText('Tool: Rectangle')).toBeVisible()
      await expect(toolbar.getByRole('button', { name: 'Rectangle' })).toHaveClass(/bg-accent/)
      await toolbar.getByRole('button', { name: 'Ellipse' }).click()
      await expect(window.getByText('Tool: Ellipse')).toBeVisible()
      await expect(toolbar.getByRole('button', { name: 'Rectangle' })).not.toHaveClass(/bg-accent/)

      // ── + More ──
      await toolbar.getByRole('button', { name: '+ More' }).click()
      await expect(toolbar.getByRole('button', { name: '+ More' })).toHaveCount(0)
      await toolbar.getByRole('button', { name: 'Line' }).click()
      await expect(window.getByText('Tool: Line')).toBeVisible()
      await toolbar.getByRole('button', { name: 'Pencil' }).click()
      await expect(window.getByText('Tool: Pencil')).toBeVisible()
      await toolbar.getByRole('button', { name: 'Select' }).click()
      await expect(window.getByText('Tool: Select')).toBeVisible()

      // ── keyboard, including the advanced pair that stays visible while active ──
      for (const [key, label] of [
        ['r', 'Rectangle'],
        ['o', 'Ellipse'],
        ['l', 'Line'],
        ['p', 'Pencil'],
        ['v', 'Select']
      ] as const) {
        await window.keyboard.press(key)
        await expect(window.getByText(`Tool: ${label}`)).toBeVisible()
        await expect(
          toolbar.getByRole('button', { name: label })
        ).toHaveClass(/bg-accent/)
      }

      // The uppercase bindings are the same rows in ImageStudio.tsx:53-63.
      await window.keyboard.press('Shift+R')
      await expect(window.getByText('Tool: Rectangle')).toBeVisible()

      // Ctrl+V is the paste path, not the Select shortcut (ImageStudio.tsx:54).
      await window.keyboard.press('Control+v')
      await expect(window.getByText('Tool: Rectangle')).toBeVisible()

      // ── the header's TutorialButton replays the image tutorial ──
      // The seed marks it seen, so the only way a coachmark appears is the
      // button. (Skip writes the flag — T-86 — but it is already true here.)
      await window.getByRole('button', { name: 'Show tutorial' }).click()
      const coachmark = window.locator('[role="dialog"]')
      await expect(coachmark).toContainText('Welcome to Stream Graphics')
      await coachmark.getByRole('button', { name: 'Next' }).click()
      await expect(coachmark).toContainText('Start your canvas')
      await coachmark.getByRole('button', { name: 'Skip' }).click()
      await expect(coachmark).toHaveCount(0)
    } finally {
      await closeStudio(studio)
    }
  })

  test('rect, ellipse, line and pencil each commit a layer from one drag', async () => {
    test.setTimeout(120_000)
    const studio = await openStudio('draw')
    const { window } = studio
    try {
      await startBlank(window)
      const toolbar = window.locator(TOOLBAR)
      await toolbar.getByRole('button', { name: '+ More' }).click()

      // ── rect: x/y is the top-left of the drag, w/h its extent ──
      await toolbar.getByRole('button', { name: 'Rectangle' }).click()
      await dragOnStage(window, { x: 200, y: 150 }, { x: 400, y: 300 })
      await expectLayerCount(window, 2)
      expect(await layerNames(window)).toEqual(['Rectangle', 'Text'])
      const rect = await lastShape(window)
      expect(rect.cls).toBe('Rect')
      expectNear(rect.x, 200, 'rect x')
      expectNear(rect.y, 150, 'rect y')
      expectNear(rect.width, 200, 'rect width')
      expectNear(rect.height, 150, 'rect height')
      expect(rect.fill).toBe('rgba(255, 49, 49, 0.4)')

      // A drag that ends up-and-left of its start still commits a positive box.
      await dragOnStage(window, { x: 700, y: 500 }, { x: 600, y: 400 })
      await expectLayerCount(window, 3)
      const backwards = await lastShape(window)
      expectNear(backwards.x, 600, 'backwards x')
      expectNear(backwards.y, 400, 'backwards y')
      expectNear(backwards.width, 100, 'backwards width')
      expectNear(backwards.height, 100, 'backwards height')

      // ── ellipse: centred on the drag box, radii are half of it ──
      await toolbar.getByRole('button', { name: 'Ellipse' }).click()
      await dragOnStage(window, { x: 200, y: 400 }, { x: 400, y: 500 })
      await expectLayerCount(window, 4)
      const ellipse = await lastShape(window)
      expect(ellipse.cls).toBe('Ellipse')
      expectNear(ellipse.x, 300, 'ellipse centre x')
      expectNear(ellipse.y, 450, 'ellipse centre y')
      expectNear(ellipse.radiusX, 100, 'ellipse radiusX')
      expectNear(ellipse.radiusY, 50, 'ellipse radiusY')

      // ── line: two points, start and end ──
      await toolbar.getByRole('button', { name: 'Line' }).click()
      await dragOnStage(window, { x: 800, y: 200 }, { x: 1000, y: 350 })
      await expectLayerCount(window, 5)
      const line = await lastShape(window)
      expect(line.cls).toBe('Line')
      expect(line.points).toHaveLength(4)
      const pts = line.points as number[]
      expectNear(pts[0], 800, 'line x1')
      expectNear(pts[1], 200, 'line y1')
      expectNear(pts[2], 1000, 'line x2')
      expectNear(pts[3], 350, 'line y2')

      // ── pencil: a freehand polyline, one point per mousemove ──
      // The only gesture here whose intermediate positions are the content, so
      // it names them instead of taking the one-move path.
      await toolbar.getByRole('button', { name: 'Pencil' }).click()
      await dragOnStage(
        window,
        { x: 500, y: 600 },
        { x: 900, y: 700 },
        {
          via: [
            { x: 600, y: 625 },
            { x: 700, y: 650 },
            { x: 800, y: 675 }
          ]
        }
      )
      await expectLayerCount(window, 6)
      const pencil = await lastShape(window)
      expect(pencil.cls).toBe('Line')
      expect((pencil.points as number[]).length).toBeGreaterThan(4)
      // Both drawing tools that produce a Line name it "Line" (canvasStore.ts:285).
      expect(await layerNames(window)).toEqual([
        'Line',
        'Line',
        'Ellipse',
        'Rectangle',
        'Rectangle',
        'Text'
      ])

      // ── a drag under the 4px floor commits nothing (Canvas.tsx:230) ──
      await toolbar.getByRole('button', { name: 'Rectangle' }).click()
      await dragOnStage(window, { x: 100, y: 700 }, { x: 102, y: 702 }, { expectPreview: false })
      await expectLayerCount(window, 6)
      await window.screenshot({ path: path.join(SCREENSHOTS, 'image-02-drawn.png') })
    } finally {
      await closeStudio(studio)
    }
  })

  test('the grid renders, and snap quantizes a committed draw to the grid size', async () => {
    test.setTimeout(120_000)
    const studio = await openStudio('grid')
    const { window } = studio
    try {
      await startBlank(window)
      const toolbar = window.locator(TOOLBAR)
      const grid = toolbar.getByLabel('Grid', { exact: true })
      const snap = toolbar.getByLabel('Snap', { exact: true })
      const size = toolbar.getByLabel('Grid size in pixels')

      // ── the grid overlay is a real third Konva layer of real lines ──
      expect((await stageGeom(window)).layers).toBe(2)
      await grid.check()
      await expect
        .poll(async () => (await stageGeom(window)).layers, { timeout: 10_000 })
        .toBe(3)
      // 1200x800 doc at the default 20px grid: 61 verticals + 41 horizontals.
      expect(await gridLineCount(window)).toBe(1200 / 20 + 1 + (800 / 20 + 1))
      await size.fill('40')
      await expect.poll(() => gridLineCount(window), { timeout: 10_000 }).toBe(31 + 21)
      await window.screenshot({ path: path.join(SCREENSHOTS, 'image-03-grid.png') })

      // ── snap OFF: the draw lands where the mouse was ──
      await toolbar.getByRole('button', { name: 'Rectangle' }).click()
      await dragOnStage(window, { x: 133, y: 93 }, { x: 333, y: 253 })
      await expectLayerCount(window, 2)
      const free = await lastShape(window)
      expectNear(free.x, 133, 'unsnapped x')
      expectNear(free.y, 93, 'unsnapped y')
      // Not on the grid — which is what makes the snapped draw below a proof.
      expect(free.x % 40).not.toBe(0)
      expect(free.y % 40).not.toBe(0)

      // ── snap ON: the same gesture quantizes to multiples of 40 ──
      // Math.round(133/40)*40 = 120 and Math.round(93/40)*40 = 80
      // (canvasStore rule read off Canvas.tsx:153-156). At the DEFAULT grid of
      // 20 the same gesture would land on 140/100, so this also proves the
      // grid-size field feeds the snap.
      await snap.check()
      await dragOnStage(window, { x: 133, y: 93 }, { x: 333, y: 253 })
      await expectLayerCount(window, 3)
      const snapped = await lastShape(window)
      expect(snapped.x).toBe(120)
      expect(snapped.y).toBe(80)
      expect(snapped.width).toBe(200)
      expect(snapped.height).toBe(160)

      // ── unchecking really turns both back off ──
      await grid.uncheck()
      await expect
        .poll(async () => (await stageGeom(window)).layers, { timeout: 10_000 })
        .toBe(2)
      await snap.uncheck()
      await dragOnStage(window, { x: 133, y: 93 }, { x: 333, y: 253 })
      await expectLayerCount(window, 4)
      expectNear((await lastShape(window)).x, 133, 'unsnapped again x')
    } finally {
      await closeStudio(studio)
    }
  })
})

test.describe('Image Studio — selection', () => {
  test('clicking a shape attaches the Transformer and fills the properties panel', async () => {
    test.setTimeout(120_000)
    const studio = await openStudio('select')
    const { window } = studio
    try {
      await startBlank(window)
      await window.locator(TOOLBAR).getByRole('button', { name: 'Rectangle' }).click()
      await dragOnStage(window, { x: 300, y: 300 }, { x: 600, y: 500 })
      await expectLayerCount(window, 2)
      // Drawing selects what it just drew (canvasStore.addLayer).
      await expect(propsCard(window)).toBeVisible()
      await expect(field(window, 'Name')).toHaveValue('Rectangle')

      // Clicking empty canvas with the Select tool clears the selection.
      await window.locator(TOOLBAR).getByRole('button', { name: 'Select' }).click()
      await clickDoc(window, { x: 900, y: 700 })
      await expect(propsCard(window)).toHaveCount(0)
      await expect.poll(() => transformerNodeCount(window), { timeout: 10_000 }).toBe(0)

      // Clicking the shape selects it: Transformer attaches AND the panel fills.
      await clickDoc(window, { x: 450, y: 400 })
      await expect(propsCard(window)).toBeVisible()
      await expect(field(window, 'Name')).toHaveValue('Rectangle')
      await expect.poll(() => transformerNodeCount(window), { timeout: 10_000 }).toBe(1)
      await window.screenshot({ path: path.join(SCREENSHOTS, 'image-04-selected.png') })
    } finally {
      await closeStudio(studio)
    }
  })

  test('drag-end and a Transformer handle drag both persist into the document', async () => {
    test.setTimeout(120_000)
    const studio = await openStudio('geometry')
    const { window } = studio
    try {
      await startBlank(window)
      await window.locator(TOOLBAR).getByRole('button', { name: 'Rectangle' }).click()
      await dragOnStage(window, { x: 300, y: 300 }, { x: 600, y: 500 })
      await window.locator(TOOLBAR).getByRole('button', { name: 'Select' }).click()
      await clickDoc(window, { x: 450, y: 400 })
      const start = await lastShape(window)
      // The number fields are the store's own readout (PropertiesPanel.tsx:35).
      await expect(field(window, 'x')).toHaveValue(String(Math.round(start.x)))
      await expect(field(window, 'y')).toHaveValue(String(Math.round(start.y)))

      // ── drag the shape: onDragEnd writes x/y through updateLayer ──
      // T-62: through drag.ts, like every other gesture in this directory —
      // Konva moves the node live, so `x` is the extent to wait for before
      // the button comes up (see tests/e2e/drag.ts for the crossing-event
      // race that makes the wait load-bearing).
      const g = await stageGeom(window)
      const from = await toScreen(window, { x: 450, y: 400 })
      await dragTo(
        window,
        from,
        { x: from.x + 80 * g.scale, y: from.y + 60 * g.scale },
        {
          extent: {
            label: 'shape drag to +80,+60 doc px',
            read: async () => (await lastShape(window)).x,
            settled: (x) => x > start.x + 80 - MOUSE_TOL
          }
        }
      )
      await expect
        .poll(async () => (await lastShape(window)).x, { timeout: 10_000 })
        .toBeGreaterThan(start.x + 70)
      const dragged = await lastShape(window)
      expectNear(dragged.x, start.x + 80, 'dragged x')
      expectNear(dragged.y, start.y + 60, 'dragged y')
      await expect(field(window, 'x')).toHaveValue(String(Math.round(dragged.x)))
      await expect(field(window, 'y')).toHaveValue(String(Math.round(dragged.y)))

      // ── drag a corner anchor: onTransformEnd writes scale + position ──
      // The Transformer scales the node while the button is down, so the
      // scale IS the drawn state this drag waits on (T-62).
      const before = await lastShape(window)
      const anchor = await anchorPoint(window, 'bottom-right')
      await dragTo(
        window,
        anchor,
        { x: anchor.x + 60 * g.scale, y: anchor.y + 40 * g.scale },
        {
          extent: {
            label: 'bottom-right anchor drag',
            read: async () => (await lastShape(window)).scaleX,
            settled: (scaleX) => scaleX > before.scaleX + 0.1
          }
        }
      )
      await expect
        .poll(async () => (await lastShape(window)).scaleX, { timeout: 10_000 })
        .toBeGreaterThan(before.scaleX + 0.1)
      const scaled = await lastShape(window)
      expect(scaled.scaleY).toBeGreaterThan(before.scaleY + 0.05)
      expect(scaled.width).toBe(before.width) // scale, not a resize of the box

      // It went through the STORE, not just the Konva node: one Undo reverses
      // the transform and Redo restores it.
      await window.getByRole('button', { name: 'Undo' }).click()
      await expect
        .poll(async () => (await lastShape(window)).scaleX, { timeout: 10_000 })
        .toBeCloseTo(before.scaleX, 3)
      await window.getByRole('button', { name: 'Redo' }).click()
      await expect
        .poll(async () => (await lastShape(window)).scaleX, { timeout: 10_000 })
        .toBeCloseTo(scaled.scaleX, 3)
    } finally {
      await closeStudio(studio)
    }
  })

  test('Delete and Backspace remove the selected layer; typing in a field does not', async () => {
    test.setTimeout(120_000)
    const studio = await openStudio('delete-keys')
    const { window } = studio
    try {
      await startBlank(window)
      const toolbar = window.locator(TOOLBAR)
      await toolbar.getByRole('button', { name: 'Rectangle' }).click()
      await dragOnStage(window, { x: 200, y: 200 }, { x: 400, y: 350 })
      await dragOnStage(window, { x: 500, y: 200 }, { x: 700, y: 350 })
      await expectLayerCount(window, 3)

      // ── the INPUT guard first (ImageStudio.tsx:45-46): typing in the name
      //    field and pressing Delete edits TEXT, it does not delete the layer.
      const name = field(window, 'Name')
      await name.click()
      await name.fill('Keep me')
      await window.keyboard.press('End')
      await window.keyboard.press('Backspace')
      await window.keyboard.press('Delete')
      await expect(name).toHaveValue('Keep m')
      await expectLayerCount(window, 3)
      expect(await layerNames(window)).toContain('Keep m')

      // ── Delete, with focus off the field ──
      await window.locator(LAYERS).getByText('Keep m', { exact: true }).click()
      await window.keyboard.press('Delete')
      await expectLayerCount(window, 2)
      expect(await layerNames(window)).not.toContain('Keep m')
      // Removing the selected layer clears the selection (canvasStore.ts:113).
      await expect(propsCard(window)).toHaveCount(0)

      // ── Backspace, the other binding ──
      await window.locator(LAYERS).getByText('Rectangle', { exact: true }).click()
      await expect(propsCard(window)).toBeVisible()
      await window.keyboard.press('Backspace')
      await expectLayerCount(window, 1)
      expect(await layerNames(window)).toEqual(['Text'])

      // Neither key raised a confirm — deletion here is undo-backed by design.
      expect(studio.dialogs.messages).toEqual([])
      await window.getByRole('button', { name: 'Undo' }).click()
      await expectLayerCount(window, 2)
    } finally {
      await closeStudio(studio)
    }
  })

  test('T-68: every studio hotkey is inert behind an open dialog, and works again after it closes', async () => {
    test.setTimeout(120_000)
    const studio = await openStudio('modal-hotkeys')
    const { window } = studio
    try {
      await startBlank(window)
      const toolbar = window.locator(TOOLBAR)
      await toolbar.getByRole('button', { name: 'Rectangle' }).click()
      await dragOnStage(window, { x: 200, y: 200 }, { x: 400, y: 350 })
      await dragOnStage(window, { x: 500, y: 200 }, { x: 700, y: 350 })
      await toolbar.getByRole('button', { name: 'Select' }).click()
      await expectLayerCount(window, 3)
      await window.locator(LAYERS).getByText('Rectangle', { exact: true }).first().click()
      await expect(propsCard(window)).toBeVisible()
      await expect(window.getByText('Tool: Select')).toBeVisible()
      const names = await layerNames(window)

      // The Variants dialog, over a canvas with a selected layer behind it.
      await window.locator(EXPORT).getByRole('button', { name: 'Variants' }).click()
      const dialog = window.locator('[role="dialog"]')
      await expect(dialog).toBeVisible()

      // ── the destructive one: Delete and Backspace reach the layer behind
      //    the scrim on the old build, and the user's only clue is a row
      //    that has vanished by the time they close the dialog. ──
      await window.keyboard.press('Delete')
      await expectLayerCount(window, 3)
      await window.keyboard.press('Backspace')
      await expectLayerCount(window, 3)
      expect(await layerNames(window)).toEqual(names)

      // ── the tool switches: R/O/L/P retarget the canvas underneath ──
      for (const key of ['r', 'o', 'l', 'p']) {
        await window.keyboard.press(key)
        await expect(window.getByText('Tool: Select')).toBeVisible()
      }

      // ── the shared undo hook is the same hole (useUndoRedoHotkeys guards
      //    INPUT/TEXTAREA only), so Ctrl+Z used to roll the document back
      //    while the dialog that was rendered FROM that document stayed up. ──
      await window.keyboard.press('Control+z')
      await expectLayerCount(window, 3)
      expect(await layerNames(window)).toEqual(names)

      // ── T-72: `?` is a window-level binding too, and the app-wide
      //    HotkeyOverlay renders its OWN Modal — so on the old build it
      //    stacked a second dialog on top of the one the user was in,
      //    covering the dialog they had opened on purpose. ──
      await window.keyboard.press('?')
      await expect(window.locator('[role="dialog"]')).toHaveCount(1)
      await expect(window.getByText('Press Esc or ? to close.')).toHaveCount(0)
      // …and the one dialog still up is the one the user opened.
      await expect(dialog.getByRole('button', { name: 'Generate 3 variants' })).toBeVisible()

      // ── and the dialog itself is unharmed: its own keys still work ──
      await expect(dialog).toBeVisible()
      await window.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)

      // ── with the dialog gone every binding is live again. The fix is
      //    "not while a Modal is open", not "hotkeys off". ──
      await window.keyboard.press('r')
      await expect(window.getByText('Tool: Rectangle')).toBeVisible()
      await toolbar.getByRole('button', { name: 'Select' }).click()
      await window.locator(LAYERS).getByText('Rectangle', { exact: true }).first().click()
      await window.keyboard.press('Delete')
      await expectLayerCount(window, 2)
      await window.keyboard.press('Control+z')
      await expectLayerCount(window, 3)

      // ── T-72's other half: `?` is inert BEHIND a dialog, not disabled.
      //    With nothing open it still toggles, and it can still close the
      //    overlay it opened — the self-exemption. A blanket isModalOpen()
      //    guard would have trapped the overlay open forever. ──
      await window.keyboard.press('?')
      await expect(window.getByText('Press Esc or ? to close.')).toBeVisible()
      await window.keyboard.press('?')
      await expect(window.locator('[role="dialog"]')).toHaveCount(0)
    } finally {
      await closeStudio(studio)
    }
  })
  test('T-75: studio hotkeys are inert under an open tutorial coachmark, and work again after it closes', async () => {
    test.setTimeout(120_000)
    const studio = await openStudio('coachmark-hotkeys')
    const { window } = studio
    try {
      await startBlank(window)
      const toolbar = window.locator(TOOLBAR)
      await toolbar.getByRole('button', { name: 'Rectangle' }).click()
      await dragOnStage(window, { x: 200, y: 200 }, { x: 400, y: 350 })
      await toolbar.getByRole('button', { name: 'Select' }).click()
      await window.locator(LAYERS).getByText('Rectangle', { exact: true }).first().click()
      await expect(propsCard(window)).toBeVisible()
      const names = await layerNames(window)

      await window.getByRole('button', { name: 'Show tutorial' }).click()
      const coachmark = window.locator('[role="dialog"][aria-label*="tutorial"]')
      await expect(coachmark).toBeVisible()

      // The canvas behind the scrim must not hear any of these.
      await window.keyboard.press('Delete')
      await expectLayerCount(window, 2)
      await window.keyboard.press('Backspace')
      await expectLayerCount(window, 2)
      for (const key of ['r', 'o', 'l', 'p']) {
        await window.keyboard.press(key)
        await expect(window.getByText('Tool: Select')).toBeVisible()
      }
      await window.keyboard.press('Control+z')
      await expectLayerCount(window, 2)
      expect(await layerNames(window)).toEqual(names)

      // `?` stays live during a tour (T-72).
      await window.keyboard.press('?')
      await expect(window.getByText('Press Esc or ? to close.')).toBeVisible()
      await window.keyboard.press('?')
      await expect(window.getByText('Press Esc or ? to close.')).toHaveCount(0)
      await expect(coachmark).toBeVisible()

      // Tour closed: the same keys reach their real end states.
      await window.keyboard.press('Escape')
      await expect(coachmark).toHaveCount(0)
      await window.keyboard.press('r')
      await expect(window.getByText('Tool: Rectangle')).toBeVisible()
      await window.keyboard.press('Delete')
      await expectLayerCount(window, 1)
      await window.keyboard.press('Control+z')
      await expectLayerCount(window, 2)
    } finally {
      await closeStudio(studio)
    }
  })

  test('T-127: Ctrl+V adds no layer under a tutorial coachmark or dialog, and pastes once it closes', async () => {
    test.setTimeout(120_000)
    const studio = await openStudio('coachmark-paste')
    const { window } = studio
    try {
      await startBlank(window)
      const png = readFileSync(studio.fixturePng).toString('base64')
      await studio.app.evaluate(async ({ clipboard, nativeImage }, dataUrl) => {
        clipboard.writeImage(nativeImage.createFromDataURL(dataUrl))
      }, `data:image/png;base64,${png}`)
      // Counts the image pastes that reach the window, so "no layer" below
      // cannot pass just because Ctrl+V never fired under the scrim.
      await window.evaluate(() => {
        const w = globalThis as unknown as { imagePastes: number }
        w.imagePastes = 0
        globalThis.addEventListener('paste', (e) => {
          const items = Array.from((e as ClipboardEvent).clipboardData?.items ?? [])
          if (items.some((item) => item.type.startsWith('image/'))) w.imagePastes += 1
        })
      })
      const imagePastes = (): Promise<number> =>
        window.evaluate(() => (globalThis as unknown as { imagePastes: number }).imagePastes)
      async function pasteIsIgnored(sent: number, layers: number): Promise<void> {
        await window.keyboard.press('Control+v')
        await expect.poll(imagePastes).toBe(sent)
        // Import is async (read, decode, add); give a wrong one time to land.
        await window.waitForTimeout(1_500)
        await expectLayerCount(window, layers)
      }

      await window.getByRole('button', { name: 'Show tutorial' }).click()
      const coachmark = window.locator('[role="dialog"][aria-label*="tutorial"]')
      await expect(coachmark).toBeVisible()
      await pasteIsIgnored(1, 1)

      await window.keyboard.press('Escape')
      await expect(coachmark).toHaveCount(0)
      await window.keyboard.press('Control+v')
      await expectLayerCount(window, 2)

      // A Modal holds the same claim.
      await window.locator(IMPORT).getByRole('button', { name: 'Blank canvas' }).click()
      await expect(window.locator('[role="dialog"]')).toBeVisible()
      await pasteIsIgnored(3, 2)

      await window.keyboard.press('Escape')
      await expect(window.locator('[role="dialog"]')).toHaveCount(0)
      await window.keyboard.press('Control+v')
      await expectLayerCount(window, 3)
    } finally {
      await closeStudio(studio)
    }
  })
})

test.describe('Image Studio — layer panel', () => {
  test('every per-row control reaches its end state, and delete asks nothing', async () => {
    test.setTimeout(120_000)
    const studio = await openStudio('layers')
    const { window } = studio
    try {
      await startBlank(window)
      const toolbar = window.locator(TOOLBAR)
      await toolbar.getByRole('button', { name: 'Rectangle' }).click()
      await dragOnStage(window, { x: 200, y: 200 }, { x: 400, y: 350 })
      await toolbar.getByRole('button', { name: 'Ellipse' }).click()
      await dragOnStage(window, { x: 600, y: 200 }, { x: 800, y: 350 })
      await expectLayerCount(window, 3)
      // Doc order is [Text, Rectangle, Ellipse]; the panel shows it reversed.
      expect(await layerNames(window)).toEqual(['Ellipse', 'Rectangle', 'Text'])

      const rectRow = layerRow(window, 'Rectangle')

      // ── select ──
      await rectRow.click()
      await expect(field(window, 'Name')).toHaveValue('Rectangle')
      await expect(rectRow).toHaveClass(/border-accent/)

      // ── eye: an invisible layer stops rendering on the stage ──
      expect(await stageShapes(window)).toHaveLength(3)
      await rectRow.getByTitle('Show/hide').click()
      await expect.poll(async () => (await stageShapes(window)).length, { timeout: 10_000 }).toBe(2)
      expect((await stageShapes(window)).map((s) => s.cls)).toEqual(['Text', 'Ellipse'])
      await rectRow.getByTitle('Show/hide').click()
      await expect.poll(async () => (await stageShapes(window)).length, { timeout: 10_000 }).toBe(3)

      // ── lock: the shape refuses to be dragged ──
      await expect(rectRow.getByRole('button', { name: 'Lock layer' })).toBeVisible()
      const beforeLock = (await stageShapes(window))[1]
      await rectRow.getByRole('button', { name: 'Lock layer' }).click()
      await expect(rectRow.getByRole('button', { name: 'Unlock layer' })).toBeVisible()
      await toolbar.getByRole('button', { name: 'Select' }).click()
      await expect
        .poll(async () => (await stageShapes(window))[1]?.draggable, { timeout: 10_000 })
        .toBe(false)
      const g = await stageGeom(window)
      const grab = await toScreen(window, { x: 300, y: 275 })
      // T-62: through drag.ts, with no `extent` — a gesture that must commit
      // NOTHING has no drawn state to wait for, which is exactly the case
      // drag.ts documents as the one legitimate omission.
      await dragTo(window, grab, { x: grab.x + 60 * g.scale, y: grab.y + 40 * g.scale })
      const afterLock = (await stageShapes(window))[1]
      expect(afterLock?.x).toBe(beforeLock?.x)
      expect(afterLock?.y).toBe(beforeLock?.y)
      await rectRow.getByRole('button', { name: 'Unlock layer' }).click()
      await expect(rectRow.getByRole('button', { name: 'Lock layer' })).toBeVisible()

      // ── up / down reorder the document ──
      await rectRow.getByRole('button', { name: 'Move layer up' }).click()
      expect(await layerNames(window)).toEqual(['Rectangle', 'Ellipse', 'Text'])
      expect((await stageShapes(window)).map((s) => s.cls)).toEqual(['Text', 'Ellipse', 'Rect'])
      await rectRow.getByRole('button', { name: 'Move layer down' }).click()
      expect(await layerNames(window)).toEqual(['Ellipse', 'Rectangle', 'Text'])
      expect((await stageShapes(window)).map((s) => s.cls)).toEqual(['Text', 'Rect', 'Ellipse'])
      // The bottom row cannot go further down, the top row no further up.
      await layerRow(window, 'Text').getByRole('button', { name: 'Move layer down' }).click()
      expect(await layerNames(window)).toEqual(['Ellipse', 'Rectangle', 'Text'])
      await layerRow(window, 'Ellipse').getByRole('button', { name: 'Move layer up' }).click()
      expect(await layerNames(window)).toEqual(['Ellipse', 'Rectangle', 'Text'])

      // ── duplicate: a copy offset by 20px, selected, on top ──
      await rectRow.getByRole('button', { name: 'Duplicate layer' }).click()
      await expectLayerCount(window, 4)
      expect(await layerNames(window)).toEqual([
        'Rectangle copy',
        'Ellipse',
        'Rectangle',
        'Text'
      ])
      await expect(field(window, 'Name')).toHaveValue('Rectangle copy')
      // The +20 offset is the app's own arithmetic, so it is exact against the
      // layer it was copied from. The nominal 220 is not: the source rect's
      // own coordinate came out of a DRAG, so it carries MOUSE_TOL like every
      // other gesture-derived expectation in this file. T-62 —
      // `toBeCloseTo(220, 0)` (< 0.5 doc px) was deterministically red at
      // 1600x1200, where one screen pixel is ~1.3 doc px at the fit zoom.
      const source = (await stageShapes(window))[1]
      const copy = await lastShape(window)
      expect(copy.x).toBeCloseTo((source?.x ?? 0) + 20, 5)
      expect(copy.y).toBeCloseTo((source?.y ?? 0) + 20, 5)
      expectNear(copy.x, 220, 'duplicate x')
      expectNear(copy.y, 220, 'duplicate y')

      // ── delete: no confirm dialog (the documented design), row gone ──
      await layerRow(window, 'Rectangle copy').getByRole('button', { name: 'Remove layer' }).click()
      await expectLayerCount(window, 3)
      expect(studio.dialogs.messages).toEqual([])
      expect(await layerNames(window)).toEqual(['Ellipse', 'Rectangle', 'Text'])
      await window.screenshot({ path: path.join(SCREENSHOTS, 'image-05-layers.png') })
    } finally {
      await closeStudio(studio)
    }
  })
})

test.describe('Image Studio — properties panel', () => {
  test('one drag of the opacity slider is one undo step, and two drags are two (T-78)', async () => {
    test.setTimeout(120_000)
    const studio = await openStudio('opacity-undo')
    const { window } = studio
    try {
      await startBlank(window)
      await layerRow(window, 'Text').click()
      const opacity = window.getByRole('slider', { name: 'Layer opacity' })
      async function drag(from: number, to: number): Promise<void> {
        await opacity.scrollIntoViewIfNeeded()
        const box = await opacity.boundingBox()
        if (!box) throw new Error('slider has no box')
        const at = (f: number) => ({ x: box.x + box.width * f, y: box.y + box.height / 2 })
        await dragThrough(window, at(from), [at((from + to) / 2), at(to)])
      }

      await expect(opacity).toHaveValue('1')
      await drag(0.95, 0.5)
      await expect(opacity).not.toHaveValue('1')
      // Focus is still on the slider, which is where the user's Ctrl+Z lands.
      await window.keyboard.press('Control+z')
      await expect(opacity).toHaveValue('1')
      await expectLayerCount(window, 1)

      await drag(0.95, 0.5)
      const first = await opacity.inputValue()
      await drag(0.5, 0.1)
      await expect(opacity).not.toHaveValue(first)
      await window.getByRole('button', { name: 'Undo' }).click()
      await expect(opacity).toHaveValue(first)
      await window.getByRole('button', { name: 'Undo' }).click()
      await expect(opacity).toHaveValue('1')
      await expectLayerCount(window, 1)
    } finally {
      await closeStudio(studio)
    }
  })

  test('a typed layer name is one undo step (T-126)', async () => {
    test.setTimeout(120_000)
    const studio = await openStudio('name-undo')
    const { window } = studio
    try {
      await startBlank(window)
      await layerRow(window, 'Text').click()
      const name = field(window, 'Name')
      const undo = window.getByRole('button', { name: 'Undo' })
      const retype = async (text: string): Promise<void> => {
        await name.selectText()
        await name.pressSequentially(text)
      }

      // The app's own history: one press takes the whole word back.
      await retype('Intro')
      await window.keyboard.press('Tab')
      await undo.click()
      await expect(name).toHaveValue('Text')

      // Enter ends an edit too.
      await retype('Intro')
      await name.press('Enter')
      await name.pressSequentially(' card')
      await window.keyboard.press('Tab')
      await undo.click()
      await expect(name).toHaveValue('Intro')
      await undo.click()
      await expect(name).toHaveValue('Text')

      // Tab lands on the x box; Ctrl+Z there is the browser's own field undo,
      // which must still bring the name back in one press.
      await retype('Intro')
      await window.keyboard.press('Tab')
      await window.keyboard.press('Control+z')
      await expect(name).toHaveValue('Text')
      await expectLayerCount(window, 1)
    } finally {
      await closeStudio(studio)
    }
  })

  test('every shape field, all seven rotation presets, and the opacity readout', async () => {
    test.setTimeout(120_000)
    const studio = await openStudio('props-shape')
    const { window } = studio
    try {
      await startBlank(window)
      await window.locator(TOOLBAR).getByRole('button', { name: 'Rectangle' }).click()
      await dragOnStage(window, { x: 300, y: 250 }, { x: 600, y: 450 })
      await expectLayerCount(window, 2)

      // ── name ──
      await field(window, 'Name').fill('Face box')
      expect(await layerNames(window)).toEqual(['Face box', 'Text'])

      // ── x / y ──
      await field(window, 'x').fill('123')
      await field(window, 'y').fill('456')
      await expect
        .poll(async () => (await lastShape(window)).x, { timeout: 10_000 })
        .toBe(123)
      expect((await lastShape(window)).y).toBe(456)

      // ── rotation field, then all seven presets ──
      await field(window, 'Rotation').fill('33.5')
      await expect.poll(async () => (await lastShape(window)).rotation, { timeout: 10_000 }).toBe(33.5)
      for (const preset of [0, 15, 30, 45, 90, 180, 270]) {
        await propsCard(window).getByRole('button', { name: String(preset), exact: true }).click()
        await expect(field(window, 'Rotation')).toHaveValue(String(preset))
        await expect
          .poll(async () => (await lastShape(window)).rotation, { timeout: 10_000 })
          .toBe(preset)
      }

      // ── opacity slider + its percent readout ──
      const opacity = window.getByRole('slider', { name: 'Layer opacity' })
      await expect(propsCard(window)).toContainText('100%')
      await opacity.fill('0.4')
      await expect(propsCard(window)).toContainText('40%')
      await expect.poll(async () => (await lastShape(window)).opacity, { timeout: 10_000 }).toBe(0.4)
      await opacity.fill('0')
      await expect(propsCard(window)).toContainText('0%')

      // ── fill / stroke / stroke px ──
      await field(window, 'Fill').fill('#00ff88')
      await field(window, 'Stroke').fill('#123456')
      await field(window, 'Stroke px').fill('7')
      await expect.poll(async () => (await lastShape(window)).fill, { timeout: 10_000 }).toBe('#00ff88')
      const styled = await lastShape(window)
      expect(styled.stroke).toBe('#123456')
      expect(styled.strokeWidth).toBe(7)

      // An ellipse gets the same three fields; a line has a stroke and no fill.
      await window.locator(TOOLBAR).getByRole('button', { name: 'Ellipse' }).click()
      await dragOnStage(window, { x: 700, y: 250 }, { x: 900, y: 400 })
      await expect(field(window, 'Fill')).toHaveValue('rgba(245, 46, 46, 0.4)')
      await window.locator(TOOLBAR).getByRole('button', { name: '+ More' }).click()
      await window.locator(TOOLBAR).getByRole('button', { name: 'Line' }).click()
      await dragOnStage(window, { x: 200, y: 600 }, { x: 500, y: 700 })
      await expect(field(window, 'Name')).toHaveValue('Line')
      await expect(field(window, 'Fill')).toHaveCount(0)
      await expect(field(window, 'Stroke px')).toHaveValue('3')
      await window.screenshot({ path: path.join(SCREENSHOTS, 'image-06-properties.png') })
    } finally {
      await closeStudio(studio)
    }
  })

  test('a text layer gets its own text, size and color fields', async () => {
    test.setTimeout(120_000)
    const studio = await openStudio('props-text')
    const { window } = studio
    try {
      await startBlank(window)
      await window.locator(LAYERS).getByText('Text', { exact: true }).click()
      await expect(field(window, 'Name')).toHaveValue('Text')

      const textarea = field(window, 'Text')
      await expect(textarea).toHaveValue('Text')
      await textarea.fill('SUBSCRIBE\nNOW')
      await expect
        .poll(async () => (await lastShape(window)).text, { timeout: 10_000 })
        .toBe('SUBSCRIBE\nNOW')

      await field(window, 'Size').fill('72')
      await expect.poll(async () => (await lastShape(window)).fontSize, { timeout: 10_000 }).toBe(72)

      await field(window, 'Color').fill('#ff3131')
      await expect.poll(async () => (await lastShape(window)).fill, { timeout: 10_000 }).toBe('#ff3131')

      // The text layer never offers the shape-only fields.
      await expect(field(window, 'Stroke')).toHaveCount(0)
      await expect(field(window, 'Stroke px')).toHaveCount(0)
    } finally {
      await closeStudio(studio)
    }
  })
})

test.describe('Image Studio — import', () => {
  test('drop, file chooser, +Add text and paste all add a layer', async () => {
    test.setTimeout(150_000)
    const studio = await openStudio('import')
    const { window } = studio
    try {
      const png = readFileSync(studio.fixturePng).toString('base64')

      // ── drop on the EMPTY state's "or start blank" zone ──
      await dropPng(window, png, 'dropped-empty.png')
      await expectLayerCount(window, 1)
      await expect
        .poll(() => readToastLog(window), { timeout: 15_000, intervals: [200] })
        .toContain('Added dropped-empty.png')
      // The layer exists before its bitmap does — `use-image` decodes the data
      // URL asynchronously and Canvas.tsx:41 renders nothing until it resolves.
      await expectShapeCount(window, 1)
      const first = await lastShape(window)
      expect(first.cls).toBe('Image')
      // Under the 800px cap the fixture keeps its natural size (ImportPanel.tsx:70).
      expect(first.x).toBe(60)
      expect(first.y).toBe(60)
      expect(await layerNames(window)).toEqual(['dropped-empty.png'])

      // ── drop again, now on the LOADED state's import row ──
      await dropPng(window, png, 'dropped-loaded.png')
      await expectLayerCount(window, 2)
      expect(await layerNames(window)).toEqual(['dropped-loaded.png', 'dropped-empty.png'])

      // ── a non-image is refused by name, with its own copy ──
      await dropPng(window, png, 'stream-notes.txt')
      await expect
        .poll(() => readToastLog(window), { timeout: 15_000, intervals: [200] })
        .toContain('Unsupported file type')
      await expectLayerCount(window, 2)

      // ── + Import image: the real <input type=file> click path ──
      const chooserPromise = window.waitForEvent('filechooser', { timeout: 15_000 })
      await window.locator(IMPORT).getByRole('button', { name: '+ Import image' }).click()
      const chooser = await chooserPromise
      expect(chooser.isMultiple()).toBe(false)
      await chooser.setFiles(studio.fixturePng)
      await expectLayerCount(window, 3)
      expect((await layerNames(window))[0]).toBe('e2e-red.png')

      // ── + Add text ──
      await window.locator(IMPORT).getByRole('button', { name: '+ Add text' }).click()
      await expectLayerCount(window, 4)
      await expectShapeCount(window, 4)
      const text = await lastShape(window)
      expect(text.cls).toBe('Text')
      expect(text.x).toBe(120)
      expect(text.y).toBe(120)
      expect(text.fontSize).toBe(32)

      // ── paste: a REAL image on Electron's clipboard + a real Ctrl+V ──
      // The ledger lists this row as HL-clipboard; it turns out to be fully
      // drivable, so it is covered rather than dispositioned.
      await studio.app.evaluate(async ({ clipboard, nativeImage }, dataUrl) => {
        clipboard.writeImage(nativeImage.createFromDataURL(dataUrl))
      }, `data:image/png;base64,${png}`)
      await window.keyboard.press('Control+v')
      await expectLayerCount(window, 5)
      await expectShapeCount(window, 5)
      const pasted = await lastShape(window)
      expect(pasted.cls).toBe('Image')
      expect(pasted.width).toBe(FIXTURE_PNG_W)
      expect(pasted.height).toBe(FIXTURE_PNG_H)
      await window.screenshot({ path: path.join(SCREENSHOTS, 'image-07-imported.png') })

      // ── emptying the canvas keeps the canvas and its tools (T-114) ──
      for (let i = 5; i > 0; i -= 1) {
        await window.locator(`${LAYERS} li`).first().getByRole('button', { name: 'Remove layer' }).click()
      }
      await expectLayerCount(window, 0)
      await expect(window.getByText('Pick a template to start')).toHaveCount(0)
      await expect(window.locator(TOOLBAR)).toBeVisible()
      const emptyChooser = window.waitForEvent('filechooser', { timeout: 15_000 })
      await window.locator(IMPORT).getByRole('button', { name: '+ Import image' }).click()
      await (await emptyChooser).setFiles(studio.fixturePng)
      await expectLayerCount(window, 1)
      expect(await layerNames(window)).toEqual(['e2e-red.png'])
    } finally {
      await closeStudio(studio)
    }
  })
})

/**
 * Dispatch a `drop` carrying a File with REAL PNG bytes. ImportPanel reads the
 * bytes through FileReader + Image decode (unlike Video/Audio, which read the
 * Electron `path` expando), so a placeholder file would not survive the flow.
 * Finds whichever drop zone the current state renders: the loaded state's own
 * card carries the tutorial id, the empty state nests it under "Or start blank".
 */
async function dropPng(window: Page, base64: string, fileName: string): Promise<void> {
  await window.evaluate(
    ({ base64, fileName }) => {
      const host = document.querySelector('[data-tutorial="image-import"]')
      if (!host) throw new Error('image import zone not found')
      const zone = host.classList.contains('card') ? host : host.querySelector('div.card')
      if (!zone) throw new Error('image drop zone not found')
      const bin = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
      const file = new File([bin], fileName, { type: 'image/png' })
      const event = new Event('drop', { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'dataTransfer', { value: { files: [file] } })
      zone.dispatchEvent(event)
    },
    { base64, fileName }
  )
}

test.describe('Image Studio — export', () => {
  test('PNG and JPG export real bytes, and the scale select changes their size', async () => {
    test.setTimeout(150_000)
    const studio = await openStudio('export')
    const { window } = studio
    try {
      const t = templateById('yt-thumb-bold')
      await templateCard(window, t).click()
      await expectTemplateApplied(window, t)
      const exportPanel = window.locator(EXPORT)
      const exportButton = exportPanel.getByRole('button', { name: /^Export( anyway)?$/ })
      const geom = await stageGeom(window)

      const output = exportPanel.getByTestId('export-output-size')

      // ── PNG at 1x ──
      await exportPanel.getByLabel('Scale').selectOption('1')
      // T-91: the readout beside Scale says what the file will be BEFORE the
      // click — from the document and the scale, the same arithmetic the
      // capture uses. 1x of a 1280x720 thumbnail is YouTube's own size, so
      // there is nothing to add.
      await expect(output).toHaveText('Output: 1280x720')
      await expect(exportPanel).not.toContainText("Bigger than YouTube's thumbnail size")
      await exportButton.click()
      const [png1] = await waitForDownloads(studio, 1)
      const size1 = pngSize(png1 as Buffer)
      await expect
        .poll(() => readToastLog(window), { timeout: 15_000, intervals: [200] })
        .toContain('PNG saved')
      expect(savedNames(studio)[0]).toMatch(/^imagii-\d+\.png$/)
      // The native Save dialog was really asked, for a .png, once.
      const calls1 = await saveCalls(studio.app)
      expect(calls1.save).toHaveLength(1)
      expect(calls1.save[0]?.defaultPath).toMatch(/^imagii-\d+\.png$/)
      expect(calls1.save[0]?.filters).toEqual([{ name: 'PNG image', extensions: ['png'] }])

      // T-45: "1×" means one document pixel per exported pixel. The on-screen
      // stage is a fit-to-container render (Canvas.tsx:168-174) and is NOT the
      // document size here — asserted first, so every dimension below is a
      // claim about the export math and not an accident of this window.
      expect(geom.stageW, 'the stage is zoomed, not 1:1').not.toBe(t.doc.width)
      expect(size1).toEqual({ w: t.doc.width, h: t.doc.height })

      // ── scale 2x: same click, exactly twice the document ──
      await clearDownloads(studio)
      await exportPanel.getByLabel('Scale').selectOption('2')
      // The default scale on a HiDPI screen is 2x, which makes a thumbnail
      // YouTube will not take at face value — the readout and the soft note
      // say so before the file exists, and the file then matches the readout.
      await expect(output).toHaveText('Output: 2560x1440')
      await expect(exportPanel).toContainText("Bigger than YouTube's thumbnail size (1280x720).")
      await exportButton.click()
      const [png2] = await waitForDownloads(studio, 1)
      const size2 = pngSize(png2 as Buffer)
      expect(size2).toEqual({ w: t.doc.width * 2, h: t.doc.height * 2 })

      // ── scale 0.5x, the other end of the picker ──
      await clearDownloads(studio)
      await exportPanel.getByLabel('Scale').selectOption('0.5')
      await expect(output).toHaveText('Output: 640x360')
      await expect(exportPanel).not.toContainText("Bigger than YouTube's thumbnail size")
      await exportButton.click()
      const [pngHalf] = await waitForDownloads(studio, 1)
      expect(pngSize(pngHalf as Buffer)).toEqual({
        w: t.doc.width * 0.5,
        h: t.doc.height * 0.5
      })

      // ── JPG: format select swaps the encoder and reveals the quality slider ──
      await clearDownloads(studio)
      await expect(window.getByRole('slider', { name: 'JPG export quality' })).toHaveCount(0)
      await exportPanel.getByRole('combobox').first().selectOption('jpg')
      const quality = window.getByRole('slider', { name: 'JPG export quality' })
      await expect(quality).toBeVisible()
      await expect(exportPanel).toContainText('92%')
      await exportPanel.getByLabel('Scale').selectOption('1')

      await quality.fill('1')
      await expect(exportPanel).toContainText('100%')
      await exportButton.click()
      const [jpgHigh] = await waitForDownloads(studio, 1)
      expect(savedNames(studio)[0]).toMatch(/^imagii-\d+\.jpg$/)
      expect((await saveCalls(studio.app)).save.at(-1)?.filters).toEqual([
        { name: 'JPEG image', extensions: ['jpg', 'jpeg'] }
      ])
      expect(jpegSize(jpgHigh as Buffer)).toEqual(size1)

      await clearDownloads(studio)
      await quality.fill('0.5')
      await expect(exportPanel).toContainText('50%')
      await exportButton.click()
      const [jpgLow] = await waitForDownloads(studio, 1)
      // The slider reached the encoder: same pixels, materially fewer bytes.
      expect(jpegSize(jpgLow as Buffer)).toEqual(size1)
      expect((jpgLow as Buffer).length).toBeLessThan((jpgHigh as Buffer).length * 0.9)
      await expect
        .poll(() => readToastLog(window), { timeout: 15_000, intervals: [200] })
        .toContain('JPG saved')
      await window.screenshot({ path: path.join(SCREENSHOTS, 'image-08-export.png') })
    } finally {
      await closeStudio(studio)
    }
  })

  test('T-134: the dialog says the file size, and offers JPG when a thumbnail PNG is over 2 MB', async () => {
    test.setTimeout(150_000)
    const studio = await openStudio('size')
    const { window } = studio
    try {
      const t = templateById('yt-thumb-bold')
      await templateCard(window, t).click()
      await expectTemplateApplied(window, t)
      const exportPanel = window.locator(EXPORT)
      const sizeReadout = exportPanel.getByTestId('export-file-size')
      const format = exportPanel.getByLabel('File format')
      await exportPanel.getByLabel('Scale').selectOption('1')
      await expect(sizeReadout).toHaveText(/^about \d+ KB$/)
      await expect(exportPanel).not.toContainText("YouTube's limit")

      // Noise does not compress, so a full-frame picture of it is a PNG over 2 MB.
      const noise = await window.evaluate(() => {
        const c = document.createElement('canvas')
        c.width = 1280
        c.height = 720
        const ctx = c.getContext('2d') as CanvasRenderingContext2D
        const img = ctx.createImageData(c.width, c.height)
        for (let i = 0; i < img.data.length; i++) {
          img.data[i] = i % 4 === 3 ? 255 : Math.floor(Math.random() * 256)
        }
        ctx.putImageData(img, 0, 0)
        return c.toDataURL('image/png').split(',')[1] as string
      })
      await dropPng(window, noise, 'noise.png')
      await expectLayerCount(window, t.doc.layers.length + 1)
      // Import fits a picture inside 800 px; stretch it over the whole frame.
      for (const [label, value] of [['x', '0'], ['y', '0'], ['W', '1280'], ['H', '720']] as const) {
        await field(window, label).fill(value)
        await field(window, label).blur()
      }

      await expect(sizeReadout).toHaveText(/^about [2-9]\.\d MB$/, { timeout: 15_000 })
      await expect(exportPanel).toContainText(
        /YouTube's limit is 2 MB\. JPG at 90% would be about \d\.\d MB\./
      )
      await window.screenshot({ path: path.join(SCREENSHOTS, 'image-size-nudge.png') })

      await exportPanel.getByRole('button', { name: 'Use JPG' }).click()
      await expect(format).toHaveValue('jpg')
      await expect(format).toBeFocused()
      await expect(exportPanel).toContainText('90%')
      await expect(exportPanel).not.toContainText("YouTube's limit")
      await expect(sizeReadout).toHaveText(/^about (\d+ KB|1\.\d MB)$/)

      const said = (await sizeReadout.textContent()) as string
      const [, number, unit] = /about ([\d.]+) (KB|MB)/.exec(said) as RegExpExecArray
      const claimed = Number(number) * (unit === 'MB' ? 1_000_000 : 1_000)
      await exportPanel.getByRole('button', { name: /^Export( anyway)?$/ }).click()
      const [jpg] = await waitForDownloads(studio, 1)
      expect(jpegSize(jpg as Buffer)).toEqual({ w: 1280, h: 720 })
      expect(Math.abs((jpg as Buffer).length - claimed)).toBeLessThan(claimed * 0.1)

      // Quality moves the readout too.
      await window.getByRole('slider', { name: 'JPG export quality' }).fill('0.5')
      await expect(sizeReadout).not.toHaveText(said)
      await expect(sizeReadout).toHaveText(/^about/)
    } finally {
      await closeStudio(studio)
    }
  })

  test('emote pack: a 112x112 PNG export writes three files through ONE folder dialog', async () => {
    test.setTimeout(150_000)
    const studio = await openStudio('emote')
    const { window } = studio
    try {
      const t = templateById('emote-blank-112')
      expect([t.doc.width, t.doc.height]).toEqual([112, 112])
      await templateCard(window, t).click()
      await expectTemplateApplied(window, t)
      const geom = await stageGeom(window)
      const exportPanel = window.locator(EXPORT)
      const exportButton = exportPanel.getByRole('button', { name: 'Export', exact: true })

      // T-91: the readout tells the truth for the pack — three sizes, not
      // whatever Scale says — and Scale steps aside with the reason on it.
      await expect(exportPanel.getByTestId('export-output-size')).toHaveText(
        'Output: 3 PNGs — 28x28, 56x56, 112x112'
      )
      await expect(exportPanel.getByLabel('Scale')).toBeDisabled()

      // ── the user cancels the folder picker: nothing is written, nothing is said ──
      await answerDialogs(studio.app, 'cancel')
      await exportButton.click()
      await expect(exportButton).toBeEnabled({ timeout: 15_000 })
      expect(await toastsAfterSettling(studio)).toEqual([])
      expect(savedNames(studio)).toEqual([])
      const afterCancel = await saveCalls(studio.app)
      expect(afterCancel.open).toHaveLength(1)

      // ── …then saves ──
      await answerDialogs(studio.app, 'save')
      await exportButton.click()
      const files = await waitForDownloads(studio, 3)
      const names = savedNames(studio)
      await expect
        .poll(() => readToastLog(window), { timeout: 15_000, intervals: [200] })
        .toContain('Emote pack saved (3 PNGs: 28, 56, 112)')

      // ONE folder dialog for the pack (the cancel above was the first), and
      // not one Save dialog among them: three files, one question.
      const calls = await saveCalls(studio.app)
      expect(calls.open).toHaveLength(2)
      expect(calls.save).toHaveLength(0)
      expect(calls.open[1]?.properties).toEqual(['openDirectory', 'createDirectory'])
      expect(calls.open[1]?.title).toMatch(/emote pack/i)

      // One click, three files, named for the trio Twitch expects.
      expect(names.map((n) => n.replace(/\d{10,}/, 'STAMP')).sort()).toEqual([
        'imagii-emote-112-STAMP.png',
        'imagii-emote-28-STAMP.png',
        'imagii-emote-56-STAMP.png'
      ])
      const bySize = (n: number): Buffer => savedFile(studio, new RegExp(`^imagii-emote-${n}-\\d+\\.png$`))
      const sizes = [28, 56, 112].map((n) => pngSize(bySize(n)))

      // T-45: the bytes carry the sizes the filenames and the toast promise.
      // This doc sits at the 4x zoom cap (Canvas.tsx:167) — 112 document px
      // are drawn as 448 screen px — which is exactly the zoom that used to
      // leak into the capture and write 112/224/448. Asserting the cap is
      // really engaged first is what makes the trio below a claim about the
      // export math rather than a coincidence of window size.
      expect(geom.stageW, 'the on-screen stage really is magnified').toBeGreaterThan(t.doc.width)
      expect(sizes.map((s) => s.w)).toEqual([28, 56, 112])
      expect(sizes.map((s) => s.h)).toEqual([28, 56, 112])
      // Three distinct renders, not one file written three times.
      expect(new Set(files.map((f) => (f as Buffer).length)).size).toBe(3)

      // JPG on the same doc takes the ordinary single-file path (a Save dialog).
      await clearDownloads(studio)
      await exportPanel.getByRole('combobox').first().selectOption('jpg')
      await expect(exportPanel.getByLabel('Scale')).toBeEnabled()
      await exportPanel.getByLabel('Scale').selectOption('2')
      await expect(exportPanel.getByTestId('export-output-size')).toHaveText('Output: 224x224')
      await exportButton.click()
      const single = await waitForDownloads(studio, 1)
      expect(single).toHaveLength(1)
      expect(savedNames(studio)[0]).toMatch(/^imagii-\d+\.jpg$/)
      expect((await saveCalls(studio.app)).save).toHaveLength(1)
      await window.screenshot({ path: path.join(SCREENSHOTS, 'image-09-emote.png') })
    } finally {
      await closeStudio(studio)
    }
  })

  test('the export is the document, not the window: two window sizes, same bytes', async () => {
    test.setTimeout(150_000)
    const studio = await openStudio('export-resize')
    const { window } = studio
    try {
      const t = templateById('yt-thumb-bold')
      await templateCard(window, t).click()
      await expectTemplateApplied(window, t)
      const exportPanel = window.locator(EXPORT)
      const exportButton = exportPanel.getByRole('button', { name: /^Export( anyway)?$/ })
      await exportPanel.getByLabel('Scale').selectOption('1')

      /** Resize, wait for the stage to re-fit, export, return bytes + zoom. */
      async function exportAtWindowSize(
        w: number,
        h: number
      ): Promise<{ bytes: Buffer; stageW: number }> {
        const previous = (await stageGeom(window)).stageW
        await setWindowSize(studio.app, w, h)
        // The ResizeObserver in Canvas.tsx re-fits the stage asynchronously;
        // waiting for the zoom to actually MOVE is what makes this a real
        // second window size rather than the same one measured twice.
        await expect
          .poll(async () => (await stageGeom(window)).stageW, { timeout: 20_000, intervals: [100] })
          .not.toBe(previous)
        await clearDownloads(studio)
        await exportButton.click()
        const [bytes] = await waitForDownloads(studio, 1)
        return { bytes: bytes as Buffer, stageW: (await stageGeom(window)).stageW }
      }

      // Both sizes clear the 1024x640 window minimum (src/main/index.ts:68).
      const narrow = await exportAtWindowSize(1100, 700)
      const wide = await exportAtWindowSize(1560, 980)

      // The window really is showing the canvas at two different zooms…
      expect(wide.stageW).toBeGreaterThan(narrow.stageW)
      expect(narrow.stageW).not.toBe(t.doc.width)
      expect(wide.stageW).not.toBe(t.doc.width)

      // …and neither zoom reaches the file. Same dimensions, byte for byte
      // the same PNG: the capture never sees the on-screen scale at all.
      expect(pngSize(narrow.bytes)).toEqual({ w: t.doc.width, h: t.doc.height })
      expect(pngSize(wide.bytes)).toEqual({ w: t.doc.width, h: t.doc.height })
      expect(
        wide.bytes.equals(narrow.bytes),
        'same document, same pixels, regardless of window size'
      ).toBe(true)
    } finally {
      await closeStudio(studio)
    }
  })

  test('editor chrome stays out of the file: selection and grid leave the bytes alone', async () => {
    test.setTimeout(180_000)
    const studio = await openStudio('export-chrome')
    const { window } = studio
    try {
      const t = templateById('yt-thumb-bold')
      await templateCard(window, t).click()
      await expectTemplateApplied(window, t)
      const exportPanel = window.locator(EXPORT)
      const exportButton = exportPanel.getByRole('button', { name: /^Export( anyway)?$/ })
      await exportPanel.getByLabel('Scale').selectOption('1')
      const gridToggle = window.locator(TOOLBAR).getByLabel('Grid', { exact: true })
      // The layer this test selects: a box well inside the document, so its
      // Transformer border and all eight anchors would land INSIDE the exported
      // area if they leaked — an edge shape's handles could clip out of frame
      // and hide the bug. Derived from the template module, not transcribed.
      const target = t.doc.layers[2]
      if (!target) throw new Error('yt-thumb-bold lost the layer this test selects')

      async function exportOnce(): Promise<Buffer> {
        await clearDownloads(studio)
        await exportButton.click()
        const [bytes] = await waitForDownloads(studio, 1)
        return bytes as Buffer
      }

      // ── 1. baseline: nothing selected, no grid ──
      expect(await transformerNodeCount(window)).toBe(0)
      expect((await stageGeom(window)).layers).toBe(2)
      const baseline = await exportOnce()
      expect(pngSize(baseline)).toEqual({ w: t.doc.width, h: t.doc.height })
      // Two identical clicks already produce identical bytes. Without this,
      // a difference further down would not prove anything about chrome.
      expect(
        (await exportOnce()).equals(baseline),
        'the same canvas exports deterministically'
      ).toBe(true)

      // ── 2. Grid on — a real third Konva layer of real lines ──
      await gridToggle.check()
      await expect.poll(async () => (await stageGeom(window)).layers, { timeout: 10_000 }).toBe(3)
      expect(await gridLineCount(window)).toBeGreaterThan(0)
      const withGrid = await exportOnce()

      // ── 3. Grid on AND a layer selected — handles drawn over the artwork ──
      await layerRow(window, target.name).click()
      await expect.poll(() => transformerNodeCount(window), { timeout: 10_000 }).toBe(1)
      const withBoth = await exportOnce()

      // The capture put every chrome layer back exactly as it found it: the
      // grid is still drawing and the handles are still on the user's shape.
      expect((await stageGeom(window)).layers).toBe(3)
      expect(await gridLineCount(window)).toBeGreaterThan(0)
      expect(await transformerNodeCount(window)).toBe(1)
      expect(await hiddenLayerCount(window)).toBe(0)

      // ── 4. selection only ──
      await gridToggle.uncheck()
      await expect.poll(async () => (await stageGeom(window)).layers, { timeout: 10_000 }).toBe(2)
      expect(await transformerNodeCount(window)).toBe(1)
      const withSelection = await exportOnce()

      // T-53: the file is the document the user made. Selection handles and the
      // grid are editor chrome — on the canvas, absent from every byte. Named
      // and compared as one list so a red run says WHICH chrome leaked rather
      // than stopping at the first case.
      const leaked = (
        [
          ['grid on', withGrid],
          ['grid on + selected', withBoth],
          ['selected', withSelection]
        ] as Array<[string, Buffer]>
      )
        .filter(([, bytes]) => !bytes.equals(baseline))
        .map(([label]) => label)
      expect(leaked, 'exports that differ from the deselected/grid-off export').toEqual([])
      expect(await hiddenLayerCount(window)).toBe(0)
      await window.screenshot({ path: path.join(SCREENSHOTS, 'image-11-export-chrome.png') })
    } finally {
      await closeStudio(studio)
    }
  })

  test('the document background lands in the bytes, and a transparent doc stays transparent', async () => {
    test.setTimeout(180_000)
    const studio = await openStudio('export-background')
    const { window } = studio
    try {
      const t = templateById('yt-thumb-bold')
      const bg = hexRgb(t.doc.background)
      await templateCard(window, t).click()
      await expectTemplateApplied(window, t)
      const exportPanel = window.locator(EXPORT)
      const exportButton = exportPanel.getByRole('button', { name: /^Export( anyway)?$/ })
      const format = exportPanel.getByRole('combobox').first()
      await exportPanel.getByLabel('Scale').selectOption('1')

      // A document point no layer covers, so whatever is there is the
      // BACKGROUND and nothing else. Guarded against the template rather than
      // trusted: rects are checked against their own box, and text (which
      // renders right and down from its origin) against its origin.
      const BG_X = 10
      const BG_Y = 500
      for (const layer of t.doc.layers) {
        if (layer.type === 'rect') {
          const hit =
            BG_X >= layer.x &&
            BG_X < layer.x + layer.width &&
            BG_Y >= layer.y &&
            BG_Y < layer.y + layer.height
          expect(hit, `background probe must miss "${layer.name}"`).toBe(false)
        } else if (layer.type === 'text') {
          expect(
            BG_X < layer.x || BG_Y < layer.y,
            `background probe must miss "${layer.name}"`
          ).toBe(true)
        }
      }

      // ── PNG: the canvas shows the template's dark fill, so the file must ──
      await exportButton.click()
      const [png] = await waitForDownloads(studio, 1)
      expect(pngSize(png as Buffer)).toEqual({ w: t.doc.width, h: t.doc.height })
      expect(
        await samplePixel(studio, png as Buffer, 'png', BG_X, BG_Y),
        'T-54: the exported PNG carries doc.background, opaque'
      ).toEqual({ ...bg, a: 255 })

      // ── JPG: no alpha channel at all, so a dropped background is BLACK ──
      await clearDownloads(studio)
      await format.selectOption('jpg')
      await exportButton.click()
      const [jpg] = await waitForDownloads(studio, 1)
      const jpgPx = await samplePixel(studio, jpg as Buffer, 'jpg', BG_X, BG_Y)
      for (const channel of ['r', 'g', 'b'] as const) {
        expect(
          Math.abs(jpgPx[channel] - bg[channel]),
          `T-54: exported JPG ${channel}=${jpgPx[channel]} near ${bg[channel]}`
        ).toBeLessThanOrEqual(JPEG_TOL)
      }

      // ── the emote template WANTS transparency — that is the point of an
      //    emote — and keeps it. Same click, opposite expectation. ──
      const emote = templateById('emote-blank-112')
      expect(emote.doc.background, 'the emote template is a transparent doc').toBe('transparent')
      await window.locator(IMPORT).getByRole('button', { name: 'Templates' }).click()
      const dialog = window.locator('[role="dialog"]')
      await dialog
        .locator('button.card')
        .filter({ has: window.getByText(emote.name, { exact: true }) })
        .click()
      await expect(dialog).toHaveCount(0)
      await expectTemplateApplied(window, emote)

      await clearDownloads(studio)
      await format.selectOption('png')
      await exportButton.click()
      await waitForDownloads(studio, 3)
      const full = savedFile(studio, /^imagii-emote-112-\d+\.png$/)
      expect(pngSize(full)).toEqual({ w: emote.doc.width, h: emote.doc.height })
      // The corner: outside the base circle (centre 56,56 r 50), so the only
      // thing that could be there is a background that should not exist.
      expect(
        (await samplePixel(studio, full, 'png', 2, 2)).a,
        'T-54: an emote exports with a real alpha channel'
      ).toBe(0)
      // Positive control: the middle of the same PNG is the circle's fill, so
      // "transparent corner" is a claim about the background and not about an
      // export that came out empty.
      const centre = await samplePixel(studio, full, 'png', emote.doc.width / 2, emote.doc.height / 2)
      const circle = emote.doc.layers[0]
      if (!circle || circle.type !== 'ellipse') throw new Error('emote template lost its circle')
      expect(centre).toEqual({ ...hexRgb(circle.fill), a: 255 })
      await window.screenshot({ path: path.join(SCREENSHOTS, 'image-12-export-background.png') })
    } finally {
      await closeStudio(studio)
    }
  })

  test('variants: generate four tiles, save one, regenerate, save all', async () => {
    test.setTimeout(150_000)
    const studio = await openStudio('variants')
    const { window } = studio
    try {
      const t = templateById('yt-thumb-bold')
      await templateCard(window, t).click()
      await expectTemplateApplied(window, t)
      // The on-screen stage is a fit-to-container render and is NOT the
      // document size — asserted first, so the dimension claims below are
      // claims about the capture math and not accidents of this window (the
      // T-45 pattern, now that variants share `captureDocument`).
      expect((await stageGeom(window)).stageW, 'the stage is zoomed, not 1:1').not.toBe(t.doc.width)

      const variantsButton = window.locator(EXPORT).getByRole('button', { name: 'Variants' })
      await variantsButton.click()
      const dialog = window.locator('[role="dialog"]')
      const generate = dialog.getByRole('button', { name: 'Generate 3 variants' })
      const tiles = dialog.locator('img')
      const tileUrls = (): Promise<string[]> =>
        tiles.evaluateAll((imgs) => imgs.map((i) => (i as HTMLImageElement).src))
      await expect(dialog).toContainText('Generate three color-graded variants')

      // ── generate: original + punchy + warm + cool ──
      await generate.click()
      await expect(tiles).toHaveCount(4, { timeout: 30_000 })
      for (const label of [
        'Original (unchanged)',
        'Punchy (more contrast + saturation)',
        'Warm (golden hour vibe)',
        'Cool (blue-shifted)'
      ]) {
        await expect(dialog.getByText(label, { exact: true })).toBeVisible()
      }
      // The three grades really differ from the original render.
      const urls = await tileUrls()
      expect(new Set(urls).size).toBe(4)
      await window.screenshot({ path: path.join(SCREENSHOTS, 'image-10-variants.png') })

      // ── save one tile: T-46, the saved bytes are the DOCUMENT ──
      const saveWarm = dialog.locator('.card').filter({ hasText: 'Warm' }).getByRole('button', { name: 'Save' })
      // A canceled dialog writes nothing and says nothing (T-91).
      await answerDialogs(studio.app, 'cancel')
      await saveWarm.click()
      await expect.poll(async () => (await saveCalls(studio.app)).save.length).toBe(1)
      expect(await toastsAfterSettling(studio)).toEqual([])
      expect(savedNames(studio)).toEqual([])
      await answerDialogs(studio.app, 'save')
      await saveWarm.click()
      const [warm] = await waitForDownloads(studio, 1)
      expect(savedNames(studio)[0]).toMatch(/^imagii-variant-warm-\d+\.png$/)
      expect(
        pngSize(warm as Buffer),
        'T-46: a saved variant is the document, not the window'
      ).toEqual({ w: t.doc.width, h: t.doc.height })

      // ── T-46: reopening an UNTOUCHED canvas keeps the work it just did ──
      await window.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await variantsButton.click()
      await expect(tiles).toHaveCount(4)
      expect(await tileUrls(), 'nothing changed, so nothing was thrown away').toEqual(urls)
      await expect(generate).toHaveCount(0)

      // ── …but a canvas that CHANGED underneath gets the Generate button back.
      //    T-25 finding BUG-VARIANTS-STALE, fixed in T-46: the previews used to
      //    be plain component state that only early-returned on `!open`, so the
      //    user reopened onto four renders of a canvas that no longer existed
      //    with no Generate button in sight. They now belong to the document
      //    they were rendered from. ──
      await window.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await layerRow(window, 'Accent bar').getByTitle('Show/hide').click()
      await expectShapeCount(window, 3)
      await variantsButton.click()
      await expect(tiles).toHaveCount(0)
      await expect(generate).toBeVisible()
      await expect(dialog).toContainText('Generate three color-graded variants')

      // ── generating now really re-reads the canvas ──
      await generate.click()
      await expect(tiles).toHaveCount(4, { timeout: 30_000 })
      const withHidden = await tileUrls()
      expect(withHidden[0]).not.toBe(urls[0])

      // ── Regenerate: previews are current, so re-rendering the same canvas
      //    must reproduce it byte for byte. That it re-READS the canvas is the
      //    step above — Regenerate and Generate are literally the same handler,
      //    pinned in tests/unit/interactionWiring.test.ts. ──
      await dialog.getByRole('button', { name: 'Regenerate' }).click()
      await expect(tiles).toHaveCount(4, { timeout: 30_000 })
      await expect.poll(() => tileUrls(), { timeout: 30_000 }).toEqual(withHidden)

      // …and the hidden layer is the reason the render changed: put it back,
      // generate again, and the original returns byte for byte.
      await window.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await layerRow(window, 'Accent bar').getByTitle('Show/hide').click()
      await expectShapeCount(window, 4)
      await variantsButton.click()
      await expect(generate).toBeVisible()
      await generate.click()
      await expect
        .poll(async () => (await tileUrls())[0], { timeout: 30_000 })
        .toBe(urls[0])

      // ── save all four: ONE folder dialog, and the toast comes after ──
      clearDownloads(studio)
      const before = await saveCalls(studio.app)
      const saveAll = dialog.getByRole('button', { name: 'Save all (3 + original)' })
      await expect(saveAll).toBeVisible()
      // Canceled first: no files, no toast, and the picker was really asked.
      await answerDialogs(studio.app, 'cancel')
      await saveAll.click()
      await expect
        .poll(async () => (await saveCalls(studio.app)).open.length)
        .toBe(before.open.length + 1)
      expect(await toastsAfterSettling(studio)).toEqual([])
      expect(savedNames(studio)).toEqual([])
      // Then saved.
      await answerDialogs(studio.app, 'save')
      await saveAll.click()
      await expect
        .poll(() => readToastLog(window), { timeout: 15_000, intervals: [200] })
        .toContain('Saved 4 thumbnails')
      // The old "Saving 4 variants…" promise, made before anything was saved.
      expect(await readToastLog(window)).not.toContain('Saving 4 variants…')
      const all = await waitForDownloads(studio, 4)
      const calls = await saveCalls(studio.app)
      expect(calls.open).toHaveLength(before.open.length + 2)
      expect(calls.open.at(-1)?.title).toBe('Choose a folder for the thumbnail variants')
      expect(savedNames(studio).map((n) => n.replace(/\d{10,}/, 'STAMP'))).toEqual([
        'imagii-variant-cool-STAMP.png',
        'imagii-variant-original-STAMP.png',
        'imagii-variant-punchy-STAMP.png',
        'imagii-variant-warm-STAMP.png'
      ])
      for (const buf of all) {
        expect(pngSize(buf as Buffer)).toEqual({ w: t.doc.width, h: t.doc.height })
      }

      // ── the dialog's own Close ──
      await dialog.getByRole('button', { name: 'Close' }).click()
      await expect(dialog).toHaveCount(0)
    } finally {
      await closeStudio(studio)
    }
  })
})

test.describe('Image Studio — a success toast follows a real save (T-91)', () => {
  test('a canceled Save dialog writes nothing and says nothing; a saved one says so after the file exists', async () => {
    test.setTimeout(150_000)
    const studio = await openStudio('save-cancel')
    const { window } = studio
    try {
      const t = templateById('yt-thumb-clean')
      await templateCard(window, t).click()
      await expectTemplateApplied(window, t)
      const exportPanel = window.locator(EXPORT)
      const exportButton = exportPanel.getByRole('button', { name: /^Export( anyway)?$/ })

      // ── canceled: the dialog opened, the user said no ──
      // This is the state the old `<a download>` could not be put in from a
      // test, and the one it got wrong: the toast was raised on the click,
      // before any dialog had answered.
      await answerDialogs(studio.app, 'cancel')
      await exportButton.click()
      await expect.poll(async () => (await saveCalls(studio.app)).save.length).toBe(1)
      await expect(exportButton).toBeEnabled({ timeout: 15_000 })
      const toasts = await toastsAfterSettling(studio)
      expect(toasts, 'a canceled save is neither a success nor an error').toEqual([])
      expect(savedNames(studio)).toEqual([])

      // ── saved: the toast arrives, and the file is already there ──
      await answerDialogs(studio.app, 'save')
      await exportButton.click()
      await expect
        .poll(() => readToastLog(window), { timeout: 15_000, intervals: [100] })
        .toContain('PNG saved')
      expect(savedNames(studio), 'the toast came after the write').toHaveLength(1)
      expect(pngSize(readFileSync(path.join(studio.downloadDir, savedNames(studio)[0] as string)))).toEqual({
        w: t.doc.width * 1,
        h: t.doc.height * 1
      })
    } finally {
      await closeStudio(studio)
    }
  })

  test('a save that fails says so in plain words, and is never reported as saved', async () => {
    test.setTimeout(150_000)
    const studio = await openStudio('save-fail')
    const { window } = studio
    try {
      await templateCard(window, templateById('yt-thumb-clean')).click()
      const exportButton = window.locator(EXPORT).getByRole('button', { name: /^Export( anyway)?$/ })
      await answerDialogs(studio.app, 'unwritable')
      await exportButton.click()
      const FAILED =
        "Export failed. A file imagii needs isn't there. It may have been moved or deleted."
      await expect
        .poll(() => readToastLog(window), { timeout: 15_000, intervals: [200] })
        .toContain(FAILED)
      const toasts = await readToastLog(window)
      expect(toasts.join(' | ')).not.toMatch(/saved|Error invoking remote method|image:save|ENOENT/)
      await expect(exportButton).toBeEnabled({ timeout: 15_000 })
    } finally {
      await closeStudio(studio)
    }
  })
})

test.describe('Image Studio — hint layers stay on the canvas and out of the file (T-91)', () => {
  test('the face guide shows on the canvas and in the Layers panel, and is not in the exported pixels', async () => {
    test.setTimeout(180_000)
    const studio = await openStudio('hint-export')
    const { window } = studio
    try {
      const t = templateById('yt-thumb-bold')
      const bg = hexRgb(t.doc.background)
      await templateCard(window, t).click()
      await expectTemplateApplied(window, t)
      const exportPanel = window.locator(EXPORT)
      await exportPanel.getByLabel('Scale').selectOption('1')

      const guide = t.doc.layers.find((l) => l.name === 'Face placeholder')
      if (!guide || guide.type !== 'rect') throw new Error('yt-thumb-bold lost its face guide')
      // A point well inside the guide and clear of every other layer, from the
      // template itself. The guide draws a translucent red over the background
      // there, so a leak is a pixel that is NOT the background.
      const px = guide.x + 40
      const py = guide.y + 400
      for (const l of t.doc.layers) {
        if (l === guide) continue
        if (l.type === 'rect') {
          expect(
            px >= l.x && px < l.x + l.width && py >= l.y && py < l.y + l.height,
            `probe must miss "${l.name}"`
          ).toBe(false)
        } else if (l.type === 'text') {
          // Text draws right and down from its origin; a generous line box.
          const lines = l.text.split('\n').length
          expect(
            px < l.x || py < l.y || py > l.y + lines * l.fontSize * 1.5,
            `probe must miss "${l.name}"`
          ).toBe(true)
        }
      }

      // The guide is on the canvas for the person editing…
      expect((await stageShapes(window)).map((sh) => sh.cls)).toEqual(
        t.doc.layers.map((l) => KONVA_CLASS[l.type])
      )
      // …and says in the Layers panel, in words, that it will not export.
      await expect(layerRow(window, 'Face placeholder')).toContainText("hint — won't export")
      await expect(layerRow(window, 'Face hint')).toContainText("hint — won't export")
      await expect(layerRow(window, 'Title')).not.toContainText("won't export")
      await expect(layerRow(window, 'Accent bar')).not.toContainText("won't export")

      await exportPanel.getByRole('button', { name: /^Export( anyway)?$/ }).click()
      const [png] = await waitForDownloads(studio, 1)
      expect(pngSize(png as Buffer)).toEqual({ w: t.doc.width, h: t.doc.height })
      expect(
        await samplePixel(studio, png as Buffer, 'png', px, py),
        'T-91: the face guide is not in the file — this is the plain background'
      ).toEqual({ ...bg, a: 255 })

      // Positive control: layers that are NOT hints are in the same file. The
      // accent bar's red is there, so "background at the probe" is a claim
      // about the guide and not about an export that came out empty.
      const bar = t.doc.layers.find((l) => l.name === 'Accent bar')
      if (!bar || bar.type !== 'rect') throw new Error('yt-thumb-bold lost its accent bar')
      expect(await samplePixel(studio, png as Buffer, 'png', bar.x + 600, bar.y + 90)).toEqual({
        ...hexRgb(bar.fill),
        a: 255
      })

      // Exporting hid the nodes for the capture only: every one is drawing again.
      expect(
        await window.evaluate(() => {
          const stage = (window as unknown as { __imagiiStage: { find(s: string): Array<{ visible(): boolean }> } })
            .__imagiiStage
          const hints = stage.find('.hint')
          return { count: hints.length, allVisible: hints.every((n) => n.visible()) }
        })
      ).toEqual({ count: 2, allVisible: true })
    } finally {
      await closeStudio(studio)
    }
  })

  test('an overlay exports transparent where the facecam hole was, and keeps the design around it', async () => {
    test.setTimeout(180_000)
    const studio = await openStudio('hint-overlay')
    const { window } = studio
    try {
      const t = templateById('tw-overlay-streamer')
      expect(t.doc.background).toBe('transparent')
      await templateCard(window, t).click()
      await expectTemplateApplied(window, t)
      const exportPanel = window.locator(EXPORT)
      await exportPanel.getByLabel('Scale').selectOption('1')
      // Not a thumbnail: no YouTube note on a transparent overlay.
      await expect(exportPanel.getByTestId('export-output-size')).toHaveText('Output: 1920x1080')
      await expect(exportPanel).not.toContainText("Bigger than YouTube's")

      // Layers panel: the hole, its label and both placeholders are tagged;
      // the lower-third plate (design) is not.
      for (const name of ['Facecam hole', 'Facecam hint', 'Handle', 'Now playing']) {
        await expect(layerRow(window, name)).toContainText("hint — won't export")
      }
      await expect(layerRow(window, 'Lower third')).not.toContainText("won't export")

      await exportPanel.getByRole('button', { name: 'Export', exact: true }).click()
      const [png] = await waitForDownloads(studio, 1)
      const hole = t.doc.layers.find((l) => l.name === 'Facecam hole')
      const plate = t.doc.layers.find((l) => l.name === 'Lower third')
      if (hole?.type !== 'rect' || plate?.type !== 'rect') throw new Error('overlay lost its hole or plate')
      // Inside the hole: nothing at all — alpha 0, not a 10% red tint.
      expect((await samplePixel(studio, png as Buffer, 'png', hole.x + 30, hole.y + 30)).a).toBe(0)
      // On the plate's border-free interior: the design is there, opaque-ish.
      expect((await samplePixel(studio, png as Buffer, 'png', plate.x + 650, plate.y + 40)).a).toBeGreaterThan(200)
    } finally {
      await closeStudio(studio)
    }
  })

  test('typing your own words over a placeholder makes them part of the export', async () => {
    test.setTimeout(180_000)
    const studio = await openStudio('hint-retype')
    const { window } = studio
    try {
      const t = templateById('tw-overlay-minimal')
      await templateCard(window, t).click()
      await expectTemplateApplied(window, t)
      const exportPanel = window.locator(EXPORT)
      await exportPanel.getByLabel('Scale').selectOption('1')
      const exportButton = exportPanel.getByRole('button', { name: 'Export', exact: true })

      const handle = layerRow(window, 'Handle corner')
      await expect(handle).toContainText("hint — won't export")
      await exportButton.click()
      const [placeholderExport] = await waitForDownloads(studio, 1)

      // The user types their own handle over "@yourhandle".
      await handle.click()
      await field(window, 'Text').fill('@makenah')
      // It is theirs now: the tag is gone…
      await expect(handle).not.toContainText("won't export")
      clearDownloads(studio)
      await exportButton.click()
      const [typedExport] = await waitForDownloads(studio, 1)
      // …and the export is no longer the one with the placeholder stripped:
      // their handle is in the pixels.
      expect(
        typedExport?.equals(placeholderExport as Buffer),
        'the typed handle must reach the file'
      ).toBe(false)
    } finally {
      await closeStudio(studio)
    }
  })
})

test.describe('Image Studio — sample text and Include in export (T-103)', () => {
  test('a fresh template says which sample text is still there, and retyping clears it', async () => {
    test.setTimeout(180_000)
    const studio = await openStudio('sample-notice')
    const { window } = studio
    try {
      const t = templateById('yt-thumb-bold')
      await templateCard(window, t).click()
      await expectTemplateApplied(window, t)
      const exportPanel = window.locator(EXPORT)
      const anyway = exportPanel.getByRole('button', { name: 'Export anyway', exact: true })
      const plain = exportPanel.getByRole('button', { name: 'Export', exact: true })
      const notice = exportPanel.getByText("Title still has the template's sample text.")

      await expect(notice).toBeVisible()
      await expect(anyway).toBeEnabled()
      await expect(plain).toHaveCount(0)
      // It is a heads-up, not a gate: the file is still written.
      await anyway.click()
      await waitForDownloads(studio, 1)

      // The thumbnail variants are files too, so they say the same thing.
      await exportPanel.getByRole('button', { name: 'Variants' }).click()
      const dialog = window.getByRole('dialog')
      await expect(dialog).toContainText("Title still has the template's sample text.")
      await dialog.getByRole('button', { name: 'Close' }).click()

      await layerRow(window, 'Title').click()
      await field(window, 'Text').fill('BOSS FIGHT')
      await expect(exportPanel).not.toContainText('sample text')
      await expect(plain).toBeVisible()
      await expect(anyway).toHaveCount(0)

      // Three stand-ins are named together.
      const clean = templateById('yt-thumb-clean')
      await window.locator(IMPORT).getByRole('button', { name: 'Templates' }).click()
      await templateCard(window, clean).click()
      await expect(exportPanel).toContainText(
        "Eyebrow, Title and Subtitle still have the template's sample text."
      )
    } finally {
      await closeStudio(studio)
    }
  })

  test('unchecking Include in export leaves an ordinary layer out of the file', async () => {
    test.setTimeout(180_000)
    const studio = await openStudio('include-off')
    const { window } = studio
    try {
      const t = templateById('yt-thumb-bold')
      await templateCard(window, t).click()
      await expectTemplateApplied(window, t)
      const exportPanel = window.locator(EXPORT)
      await exportPanel.getByLabel('Scale').selectOption('1')
      const bar = t.doc.layers.find((l) => l.name === 'Accent bar')
      if (bar?.type !== 'rect') throw new Error('yt-thumb-bold lost its accent bar')

      const row = layerRow(window, 'Accent bar')
      await row.click()
      const include = propsCard(window).getByRole('checkbox', { name: 'Include in export' })
      await expect(include).toBeChecked()
      await include.uncheck({ timeout: 10_000 })
      // T-103: the person excluded it, so the tag is the fact alone, not "hint".
      await expect(row).toContainText("won't export")
      await expect(row).not.toContainText('hint')

      await exportPanel.getByRole('button', { name: /^Export( anyway)?$/ }).click()
      const [png] = await waitForDownloads(studio, 1)
      expect(await samplePixel(studio, png as Buffer, 'png', bar.x + 600, bar.y + 90)).toEqual({
        ...hexRgb(t.doc.background),
        a: 255
      })
    } finally {
      await closeStudio(studio)
    }
  })

  test('checking Include in export keeps a hint layer in the file', async () => {
    test.setTimeout(180_000)
    const studio = await openStudio('include-on')
    const { window } = studio
    try {
      const t = templateById('yt-thumb-bold')
      await templateCard(window, t).click()
      await expectTemplateApplied(window, t)
      const exportPanel = window.locator(EXPORT)
      await exportPanel.getByLabel('Scale').selectOption('1')
      const guide = t.doc.layers.find((l) => l.name === 'Face placeholder')
      if (guide?.type !== 'rect') throw new Error('yt-thumb-bold lost its face guide')

      const row = layerRow(window, 'Face placeholder')
      await row.click()
      const include = propsCard(window).getByRole('checkbox', { name: 'Include in export' })
      await expect(include).not.toBeChecked({ timeout: 10_000 })
      await include.check()
      await expect(row).not.toContainText("won't export")

      await exportPanel.getByRole('button', { name: /^Export( anyway)?$/ }).click()
      const [png] = await waitForDownloads(studio, 1)
      // Same probe the T-91 test reads as plain background when the guide is out.
      const got = await samplePixel(studio, png as Buffer, 'png', guide.x + 40, guide.y + 400)
      expect(got.r, 'the translucent red guide is in the file').toBeGreaterThan(
        hexRgb(t.doc.background).r + 20
      )

      // A hidden layer is out either way, and the panel says so.
      await expect(propsCard(window)).not.toContainText('This layer is hidden')
      await row.getByRole('button', { name: /hide/i }).click()
      await expect(propsCard(window)).toContainText(
        "This layer is hidden, so it won't export either way."
      )
    } finally {
      await closeStudio(studio)
    }
  })
})

test.describe('Image Studio — history', () => {
  test('undo and redo cross a draw and a delete, by button and by hotkey', async () => {
    test.setTimeout(120_000)
    const studio = await openStudio('undo')
    const { window } = studio
    try {
      await startBlank(window)
      const undo = window.getByRole('button', { name: 'Undo' })
      const redo = window.getByRole('button', { name: 'Redo' })
      await expect(redo).toBeDisabled()

      await window.locator(TOOLBAR).getByRole('button', { name: 'Rectangle' }).click()
      await dragOnStage(window, { x: 250, y: 250 }, { x: 550, y: 450 })
      await expectLayerCount(window, 2)
      await expect(undo).toBeEnabled()

      await layerRow(window, 'Text').getByRole('button', { name: 'Remove layer' }).click()
      await expectLayerCount(window, 1)
      expect(await layerNames(window)).toEqual(['Rectangle'])

      // ── buttons walk back through delete, then through the draw ──
      await undo.click()
      await expectLayerCount(window, 2)
      expect(await layerNames(window)).toEqual(['Rectangle', 'Text'])
      await undo.click()
      await expectLayerCount(window, 1)
      expect(await layerNames(window)).toEqual(['Text'])
      await expect(redo).toBeEnabled()

      // ── Ctrl+Y walks forward again ──
      await window.keyboard.press('Control+y')
      await expectLayerCount(window, 2)
      expect((await lastShape(window)).cls).toBe('Rect')
      await window.keyboard.press('Control+y')
      await expectLayerCount(window, 1)
      expect(await layerNames(window)).toEqual(['Rectangle'])
      await expect(redo).toBeDisabled()

      // ── Ctrl+Z back, and Ctrl+Shift+Z forward ──
      await window.keyboard.press('Control+z')
      await expectLayerCount(window, 2)
      await window.keyboard.press('Control+Shift+z')
      await expectLayerCount(window, 1)

      // A new action after an undo drops the redo branch (canvasStore.ts:70).
      await window.keyboard.press('Control+z')
      await expectLayerCount(window, 2)
      await layerRow(window, 'Rectangle').getByRole('button', { name: 'Duplicate layer' }).click()
      await expectLayerCount(window, 3)
      await expect(redo).toBeDisabled()

      // Ctrl+Z inside a field is the FIELD's undo, never the canvas's
      // (useUndoRedoHotkeys' INPUT/TEXTAREA guard). The layer the duplicate
      // added must still be there afterwards.
      const name = field(window, 'Name')
      await name.fill('Renamed')
      expect(await layerNames(window)).toContain('Renamed')
      await name.press('Control+z')
      await expectLayerCount(window, 3)
      expect(await layerNames(window)).toEqual(
        expect.arrayContaining(['Rectangle', 'Text'])
      )
    } finally {
      await closeStudio(studio)
    }
  })
})

// ── T-114: handles, readable text, a blank canvas, and a layout that fits ──

function transformerInfo(window: Page): Promise<{ classes: string[]; border: string; anchor: string }> {
  return window.evaluate(() => {
    const stage = (window as unknown as { __imagiiStage?: unknown }).__imagiiStage as {
      findOne(sel: string):
        | { nodes(): Array<{ getClassName(): string }>; borderStroke(): string; anchorStroke(): string }
        | undefined
    }
    const tr = stage.findOne('Transformer')
    return {
      classes: tr ? tr.nodes().map((n) => n.getClassName()) : [],
      border: tr?.borderStroke() ?? '',
      anchor: tr?.anchorStroke() ?? ''
    }
  })
}

async function lastShapeOfClass(window: Page, cls: string): Promise<ShapeInfo | undefined> {
  return (await stageShapes(window)).filter((s) => s.cls === cls).pop()
}

test.describe('Image Studio — T-114', () => {
  test('an imported image has handles the moment it lands, keeps them across tools, and resizes', async () => {
    test.setTimeout(120_000)
    const studio = await openStudio('t114-image')
    const { window } = studio
    try {
      await startBlank(window)
      // A shape is selected first: the handles must MOVE to the picture.
      await window.locator(TOOLBAR).getByRole('button', { name: 'Rectangle' }).click()
      await dragOnStage(window, { x: 500, y: 500 }, { x: 800, y: 700 })
      await window.locator(TOOLBAR).getByRole('button', { name: 'Select' }).click()
      // Drawn with another tool, back to Select: the handles are still there.
      await expect
        .poll(async () => (await transformerInfo(window)).classes, { timeout: 10_000 })
        .toEqual(['Rect'])
      await dropPng(window, readFileSync(studio.fixturePng).toString('base64'), 'grab-me.png')
      await expect
        .poll(async () => (await transformerInfo(window)).classes, { timeout: 10_000 })
        .toEqual(['Image'])
      const info = await transformerInfo(window)
      expect(info.border).toBe(ACCENT)
      expect(info.anchor).toBe(ACCENT)

      await window.keyboard.press('r')
      await window.keyboard.press('v')
      await expect
        .poll(async () => (await transformerInfo(window)).classes, { timeout: 10_000 })
        .toEqual(['Image'])

      const before = await lastShape(window)
      const g = await stageGeom(window)
      const anchor = await anchorPoint(window, 'bottom-right')
      await dragTo(
        window,
        anchor,
        { x: anchor.x + 128 * g.scale, y: anchor.y + 96 * g.scale },
        {
          extent: {
            label: 'image resize',
            read: async () => {
              const s = await lastShape(window)
              return (s.width ?? 0) * s.scaleX
            },
            settled: (w) => w > FIXTURE_PNG_W * 2
          }
        }
      )
      await expect
        .poll(async () => (await lastShape(window)).width, { timeout: 10_000 })
        .toBeGreaterThan(before.width! * 2)
      const after = await lastShape(window)
      // Corner drag keeps the picture's shape.
      expect(after.width! / after.height!).toBeCloseTo(before.width! / before.height!, 1)
      await expect(field(window, 'W')).toHaveValue(String(Math.round(after.width!)))

      await field(window, 'W').fill('300')
      await field(window, 'H').fill('150')
      await expect.poll(async () => (await lastShape(window)).width, { timeout: 10_000 }).toBe(300)
      expect((await lastShape(window)).height).toBe(150)
    } finally {
      await closeStudio(studio)
    }
  })

  test('new text is readable on a dark template and on a white blank canvas', async () => {
    test.setTimeout(120_000)
    const studio = await openStudio('t114-ink')
    const { window } = studio
    try {
      await templateCard(window, templateById('yt-thumb-clean')).click()
      await window.locator(IMPORT).getByRole('button', { name: '+ Add text' }).click()
      await expect.poll(async () => (await lastShape(window)).text, { timeout: 10_000 }).toBe('Text')
      expect((await lastShape(window)).fill).toBe(INK_BASE)

      await window.locator(IMPORT).getByRole('button', { name: 'Blank canvas' }).click()
      await window.getByRole('dialog').getByRole('button', { name: /YouTube thumbnail/ }).click()
      await window.locator(IMPORT).getByRole('button', { name: '+ Add text' }).click()
      await expect.poll(async () => (await lastShape(window)).text, { timeout: 10_000 }).toBe('Text')
      expect((await lastShape(window)).fill).toBe(BG_BASE)
    } finally {
      await closeStudio(studio)
    }
  })

  test('blank canvas: preset and custom sizes; removing the last layer keeps the tools', async () => {
    test.setTimeout(120_000)
    const studio = await openStudio('t114-blank')
    const { window } = studio
    try {
      const dialog = window.getByRole('dialog')
      await window.getByRole('button', { name: 'Blank canvas' }).click()
      for (const size of BLANK_SIZES) {
        await expect(
          dialog.getByRole('button', { name: `${size.label} ${size.width} × ${size.height}` })
        ).toBeVisible()
      }
      await dialog.getByRole('button', { name: /^Emote/ }).click()
      await expect(dialog).toHaveCount(0)
      await expect(window.getByText('112 × 112')).toBeVisible()
      await expect(window.locator(TOOLBAR)).toBeVisible()
      await expectLayerCount(window, 0)

      await window.locator(IMPORT).getByRole('button', { name: '+ Add text' }).click()
      await layerRow(window, 'Text').getByRole('button', { name: 'Remove layer' }).click()
      await expectLayerCount(window, 0)
      await expect(window.locator(TOOLBAR)).toBeVisible()
      await expect(window.getByText('112 × 112')).toBeVisible()
      await expect(window.getByText('Pick a template to start')).toHaveCount(0)

      await window.locator(IMPORT).getByRole('button', { name: 'Blank canvas' }).click()
      await dialog.getByLabel('Width').fill('5')
      await expect(dialog.getByRole('button', { name: 'Create' })).toBeDisabled()
      await expect(dialog).toContainText('Width and height must be 16 to 8192 pixels.')
      await dialog.getByLabel('Width').fill('640')
      await dialog.getByLabel('Height').fill('200')
      await dialog.getByLabel('See-through background').check()
      await dialog.getByRole('button', { name: 'Create' }).click()
      await expect(window.getByText('640 × 200')).toBeVisible()
      // See-through: no background fill, so the export keeps its alpha.
      expect(
        await window.evaluate(() => {
          const stage = (window as unknown as { __imagiiStage?: unknown }).__imagiiStage as {
            findOne(s: string): { fill(): string }
          }
          return stage.findOne('.background').fill()
        })
      ).toBe('transparent')
      await window.locator(IMPORT).getByRole('button', { name: 'Blank canvas' }).click()
      await dialog.getByRole('button', { name: 'Close', exact: true }).click()
      await expect(dialog).toHaveCount(0)
      await expect(window.getByText('640 × 200')).toBeVisible()
      await window.getByRole('button', { name: 'Undo' }).click()
      await expect(window.getByText('112 × 112')).toBeVisible()
    } finally {
      await closeStudio(studio)
    }
  })

  test('layer rows select by keyboard, and line and pencil strokes can be edited', async () => {
    test.setTimeout(120_000)
    const studio = await openStudio('t114-keys')
    const { window } = studio
    try {
      await startBlank(window)
      await window.locator(TOOLBAR).getByRole('button', { name: '+ More' }).click()
      for (const [tool, from, to] of [
        ['Line', { x: 200, y: 600 }, { x: 500, y: 700 }],
        ['Pencil', { x: 600, y: 600 }, { x: 800, y: 700 }]
      ] as const) {
        await window.locator(TOOLBAR).getByRole('button', { name: tool }).click()
        await dragOnStage(window, from, to, {
          expectPreview: false,
          via: [{ x: (from.x + to.x) / 2, y: from.y }]
        })
        await field(window, 'Stroke').fill('#123456')
        await field(window, 'Stroke px').fill('9')
        await expect.poll(async () => (await lastShape(window)).stroke, { timeout: 10_000 }).toBe('#123456')
        expect((await lastShape(window)).strokeWidth).toBe(9)
      }

      const row = window.locator(LAYERS).getByRole('button', { name: 'Text', exact: true })
      await expect(row).toHaveAttribute('aria-pressed', 'false')
      await row.focus()
      await window.keyboard.press('Enter')
      await expect(row).toHaveAttribute('aria-pressed', 'true')
      await expect(field(window, 'Name')).toHaveValue('Text')

      // A text layer's W is its wrapping box; blank until one is set.
      await expect(field(window, 'W')).toHaveValue('')
      await field(window, 'W').fill('250')
      await expect.poll(async () => (await lastShapeOfClass(window, 'Text'))?.width, { timeout: 10_000 }).toBe(250)
    } finally {
      await closeStudio(studio)
    }
  })

  // 1024 is exactly `lg` (two columns, short); 1008 is what a 1024px Windows
  // window leaves inside its frame, which is below it (one column).
  for (const width of [1024, 1008]) test(`a ${width}x640 window: nothing paints over the panels and Export can be scrolled to`, async () => {
    test.setTimeout(120_000)
    const studio = await openStudio(`t114-small-${width}`)
    const { app, window } = studio
    try {
      await templateCard(window, templateById('yt-thumb-bold')).click()
      // The app's minimum is 1024 of OUTER size; lift it to stand in for the frame.
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setMinimumSize(0, 0))
      await setWindowSize(app, width, 640)
      await expect.poll(() => window.evaluate(() => innerWidth), { timeout: 10_000 }).toBeLessThanOrEqual(width)
      const canvas = window.locator('canvas').first()
      const exportButton = window.locator(EXPORT).getByRole('button', { name: /^Export( anyway)?$/ })
      await expect
        .poll(async () => {
          const c = (await canvas.boundingBox())!
          const l = (await window.locator(LAYERS).boundingBox())!
          const e = (await window.locator(EXPORT).boundingBox())!
          const hit = (a: typeof c, b: typeof c): boolean =>
            a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
          return hit(c, l) || hit(c, e)
        }, { timeout: 10_000 })
        .toBe(false)
      expect((await canvas.boundingBox())!.height).toBeGreaterThan(100)
      // The wheel, as a user would: programmatic scrolling would reach into
      // an overflow-hidden root and pass against the very defect.
      await window.mouse.move(8, 300)
      await expect
        .poll(async () => {
          await window.mouse.wheel(0, 600)
          const box = (await exportButton.boundingBox())!
          return box.y + box.height <= (await window.evaluate(() => innerHeight))
        }, { timeout: 10_000 })
        .toBe(true)
      await window.screenshot({ path: path.join(SCREENSHOTS, `image-12-small-${width}.png`) })

      await setWindowSize(app, 1280, 800)
      await window.screenshot({ path: path.join(SCREENSHOTS, 'image-13-1280.png') })
    } finally {
      await closeStudio(studio)
    }
  })
})
