import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { recordingBitrate } from '../../src/shared/recordingBitrate'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { ffprobePath } from '../../src/main/ffmpeg/paths'
import { installToastLog, readToastLog } from './toastLog'
import { readRevealCalls, stubShellReveal } from './shellReveal'

// ESM-friendly __dirname (Playwright loads specs as ESM under our setup).
const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

/**
 * T-27: Record Studio — everything the ledger marked headless-limited,
 * driven for real.
 *
 * The ledger's Record row (17 elements, 13 HL) assumed desktopCapturer,
 * MediaRecorder and the media devices are all absent headless. A probe run
 * before this spec was written found that only ONE of those three is true
 * on this Linux/xvfb Electron 31 box:
 *
 *   - `desktopCapturer.getSources()` returns a real "Entire screen" source
 *     with a non-empty thumbnail.
 *   - `getUserMedia({ chromeMediaSource: 'desktop' })` returns a live
 *     1280x1024@30 video track for that source id.
 *   - `MediaRecorder` exists and produces real vp9/vp8 webm bytes from a
 *     canvas captureStream.
 *   - `enumerateDevices()` returns NOTHING — there is no microphone and no
 *     camera in the container, and Chromium's
 *     `--use-fake-device-for-media-capture` switch does not take through
 *     Electron's command line (probed both before and after the app path).
 *
 * So the screen-capture half of the pipeline is covered here end to end —
 * sources grid, selection, Start, elapsed timer, Stop, Esc, the native
 * save dialog (stubbed in MAIN, not in the renderer), the ffmpeg convert,
 * the bytes on disk, the toast and both of its actions. The mic/webcam
 * half stays a Windows hand-test (see the T-27 report's HAND-TEST block),
 * and its zero-device UI branches are pinned here because that IS the
 * state a user with no mic/cam plugged in sees.
 *
 * House patterns are export.spec's and home-chrome.spec's: a hermetic
 * per-test userData dir seeded on disk BEFORE launch, a MutationObserver
 * toast log installed before the action that raises the toast, and
 * assertions that land on the FILE the interaction wrote (config.json, the
 * saved recording, userData/recordings) rather than on renderer state
 * alone.
 *
 * Product defects found while writing this spec. None is fixed here (T-27
 * is a coverage ticket and touches no `src/`); each is asserted at the
 * boundary where it actually bites and carries a `T-27 FINDING` comment
 * at that assertion:
 *   A. Zero sources was indistinguishable from never-searched. When
 *      desktopCapturer returned [], `chooseSource` set phase 'choosing'
 *      but the idle and choosing branches rendered identically, so the user
 *      got the same "Pick a screen or window" button back with no "no
 *      screens found" message, no error toast, and no spinner. Clicking
 *      Refresh sources on a box with nothing to capture looked like a dead
 *      button.
 *      FIXED 2026-08-17 by T-41, and this spec's zero-sources test is now
 *      the positive: the ambiguous 'choosing' phase is gone, replaced by a
 *      three-state `sourceSearch` ('never' | 'searching' | 'done') whose
 *      renders differ — the invitation, "Looking for screens and windows…"
 *      with the button disabled, and the amber "No screens or windows
 *      found." twin of the mic/camera warnings. The rejected-IPC branch
 *      (capture blocked outright, rather than empty) is driven too, so the
 *      wait can never stick on screen.
 *   B. "Include webcam in recording" had no zero-camera hint. The Audio
 *      card renders "No microphone found." when `mics` is empty; the
 *      Webcam card rendered nothing at all when `cams` is empty — the
 *      checkbox stayed ticked, the Corner select appeared, and recording
 *      then silently produced screen-only video because
 *      `effectiveCamId` is null and the compositor branch was skipped
 *      without a toast.
 *      FIXED 2026-08-16 by T-42, and this spec's webcam tests are now the
 *      positives: the zero-camera branch renders the mic warning's twin,
 *      the Corner picker is gated on there being a camera to put in a
 *      corner, and starting a take with the box ticked raises the existing
 *      webcam-failure toast rather than proceeding in silence. The
 *      WITH-a-camera half is driven by stubbing `enumerateDevices` in the
 *      renderer (see `stubCameras`), which also lifts the Webcam `<select>`
 *      out of the HL block it sat in.
 *   C. The MP4 checkbox was the only Record preference that did not
 *      persist. `record.webcamCorner` was written to config.json on every
 *      change; `convertToMp4` was component-local `useState(true)`, so a
 *      user who wanted WebM re-ticked it on every single visit to the
 *      route — including after a mid-session trip to Home.
 *      FIXED 2026-08-17 by T-43 together with D: `record.convertToMp4` is
 *      a settings key like the corner, and the MP4 test below is now the
 *      positive (written on change, restored by a second launch).
 *   E. "Discard recording" reported as a crash and stranded a broken file.
 *      FIXED 2026-08-15 by T-44, and this spec's discard test is now the
 *      positive: cancelConverts('recording') marks the child as
 *      user-cancelled, so convertToMp4 rejects with
 *      ConvertCancelledError instead of an exit-signal error,
 *      promoteTempWebm reaps the half-written .mp4 at the user's chosen
 *      path, and finalize resolves null — the same "nothing was saved"
 *      answer the cancelled save dialog gives, which the renderer already
 *      renders as the calm "Recording discarded". A real convert failure
 *      still rejects; since T-59 it reaps its partial too and rejects in
 *      the studio's own words, driven by the crash test below.
 *   D. Visiting /record wrote to config.json with no user action. The
 *      corner-persist effect had no "did the user touch it" guard, so
 *      mounting the route stamped `record.webcamCorner: "bottom-right"`
 *      over an absent key. Harmless in value (it equalled the default) but
 *      it meant the settings file was written by navigation alone.
 *      FIXED 2026-08-17 by T-43: there is no persist effect at all now.
 *      Each control writes its own choice in its `onChange`, so a write is
 *      a user action by construction, and the mount effect only reads. Both
 *      persistence tests below assert the file is byte-identical after an
 *      untouched visit.
 */

const SCREENSHOTS = path.join(__dirname, 'screenshots')

/** All four tutorial flags — the seed that keeps a coachmark off the page. */
const ALL_TUTORIALS_SEEN = { video: true, audio: true, image: true, ai: true }

interface SeedConfig {
  welcomeSeen?: boolean
  tutorialSeen?: Partial<Record<'video' | 'audio' | 'image' | 'ai', boolean>>
  record?: { webcamCorner?: string }
  recordings?: { outputDir?: string }
  recentFiles?: Partial<Record<'video' | 'audio' | 'image', string[]>>
}

interface StoredConfig {
  welcomeSeen?: boolean
  record?: { webcamCorner?: string; convertToMp4?: boolean }
  recentFiles?: Record<string, string[]>
}

/**
 * electron-store nests dotted keys (accessPropertiesByDotNotation defaults to
 * true), so `record.webcamCorner` lands on disk as `{ record: { webcamCorner } }`
 * — the same shape smoke.spec, export.spec and home-chrome.spec write.
 */
function seedUserData(userDataDir: string, config: SeedConfig): void {
  mkdirSync(userDataDir, { recursive: true })
  // T-130: Stop writes into the recordings folder, so every run gets its own
  // and nothing ever lands in the real Videos folder.
  writeFileSync(
    path.join(userDataDir, 'config.json'),
    JSON.stringify({ recordings: { outputDir: libraryDir(userDataDir) }, ...config }, null, 2),
    'utf8'
  )
}

/** The settings file exactly as the next launch would read it. */
function readConfig(userDataDir: string): StoredConfig {
  const file = path.join(userDataDir, 'config.json')
  if (!existsSync(file)) return {}
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as StoredConfig
  } catch {
    // A read landing mid-write reads as "not yet" rather than throwing; every
    // caller is inside expect.poll or a settled-state assertion.
    return {}
  }
}

/** T-130: where this run's recordings are saved. */
function libraryDir(userDataDir: string): string {
  return path.join(userDataDir, '..', 'library')
}

function savedRecordings(userDataDir: string): string[] {
  const dir = libraryDir(userDataDir)
  return existsSync(dir) ? readdirSync(dir).sort() : []
}

/**
 * T-130: a recordings folder that cannot be made (a file is in the way), so the
 * auto-save fails and the take is kept. `unblock` clears the way.
 */
function seedBlockedFolder(root: string, userDataDir: string): { folder: string; unblock: () => void } {
  const blocker = path.join(root, 'blocked')
  const folder = path.join(blocker, 'clips')
  mkdirSync(root, { recursive: true })
  writeFileSync(blocker, 'a file where the folder should be')
  seedUserData(userDataDir, { ...SEED, recordings: { outputDir: folder } })
  return { folder, unblock: () => rmSync(blocker) }
}

/** The one recording in this run's folder. */
function onlyRecording(userDataDir: string): string {
  const files = savedRecordings(userDataDir)
  expect(files).toHaveLength(1)
  return path.resolve(libraryDir(userDataDir), files[0] as string)
}

/** The main-process temp dir every streaming session writes its .webm into. */
function recordingsDir(userDataDir: string): string {
  return path.join(userDataDir, 'recordings')
}

/** Partial .webm files left behind by begin/appendChunk with no finalize. */
function leftoverTemps(userDataDir: string): string[] {
  const dir = recordingsDir(userDataDir)
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter((f) => f.endsWith('.webm'))
}

function runBinary(bin: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args)
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (b) => (stdout += String(b)))
    child.stderr.on('data', (b) => (stderr += String(b)))
    child.on('error', reject)
    child.on('close', (code) => resolve({ code: code ?? -1, stdout, stderr }))
  })
}

interface ProbeStream {
  codec_type: string
  codec_name?: string
  width?: number
  height?: number
}

interface ProbeJson {
  streams?: ProbeStream[]
  format?: { format_name?: string; duration?: string }
}

/** Read the saved recording back with the repo's own bundled ffprobe. */
async function probeFile(filePath: string): Promise<ProbeJson> {
  const result = await runBinary(ffprobePath, [
    '-v',
    'error',
    '-print_format',
    'json',
    '-show_streams',
    '-show_format',
    filePath
  ])
  if (result.code !== 0) {
    throw new Error(`ffprobe exit ${result.code}: ${result.stderr.slice(-800)}`)
  }
  return JSON.parse(result.stdout) as ProbeJson
}

async function launchApp(userDataDir: string): Promise<ElectronApplication> {
  const mainEntry = path.resolve(__dirname, '../../out/main/index.js')
  if (!existsSync(mainEntry)) {
    throw new Error(
      `out/main/index.js missing. Run \`npm run build\` before \`npm run test:e2e\`. Checked: ${mainEntry}`
    )
  }
  return electron.launch({
    args: [mainEntry, `--user-data-dir=${userDataDir}`],
    env: { ...process.env, ELECTRON_DISABLE_SANDBOX: '1' }
  })
}

/**
 * Replace `dialog.showSaveDialog` in the MAIN process. The renderer half is
 * untouchable (contextBridge objects are frozen), and the save dialog is the
 * one thing standing between `recording:finalize` and a real file, so it is
 * stubbed exactly where Electron owns it. `filePath: null` stubs the Cancel
 * branch. Every other byte of the save path — the write stream, the
 * temp-file promotion, the ffmpeg convert, the stat — runs for real.
 */
async function stubSaveDialog(
  app: ElectronApplication,
  filePath: string | null,
  delayMs = 0
): Promise<void> {
  await app.evaluate(
    async ({ dialog }, { chosen, delay }) => {
      const g = globalThis as unknown as { __saveDialogOptions: Array<{ title?: string }> }
      g.__saveDialogOptions = []
      const target = dialog as unknown as {
        showSaveDialog: unknown
        showMessageBoxSync: unknown
      }
      // T-108: a test that ends with an unsaved take must not hang app.close()
      // behind the native quit confirm.
      target.showMessageBoxSync = () => 0
      // T-88: the options the OS dialog would have been opened with are
      // recorded (its title is what tells the user Cancel discards the take),
      // and `delay` holds the "dialog" open the way a person reading it does —
      // the saving card is on screen for exactly that long, which makes its
      // per-state copy assertable without racing a copy that takes ms.
      target.showSaveDialog = async (_win: unknown, options: { title?: string }) => {
        g.__saveDialogOptions.push(options)
        if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay))
        return chosen === null
          ? { canceled: true, filePath: undefined }
          : { canceled: false, filePath: chosen }
      }
    },
    { chosen: filePath, delay: delayMs }
  )
}

/** T-108: the copy of the post-Stop card for a take that is not on disk yet. */
const NOT_SAVED = "Your recording isn't saved yet."

/** Answer every renderer confirm the same way and keep what each one asked. */
function answerConfirms(window: Page, accept: boolean[]): string[] {
  const asked: string[] = []
  window.on('dialog', (d) => {
    const yes = accept[Math.min(asked.length, accept.length - 1)]
    asked.push(d.message())
    void (yes ? d.accept() : d.dismiss())
  })
  return asked
}

/** Pick the box's screen and start a mic-less take, waiting for a real second. */
async function startScreenTake(window: Page): Promise<void> {
  await window.getByRole('checkbox').nth(0).uncheck()
  await window.getByRole('button', { name: 'Refresh sources' }).click()
  await expect(window.locator('img[alt]').first()).toBeVisible({ timeout: 20_000 })
  await window.getByRole('button', { name: /Start recording/ }).click()
  await expect(window.getByRole('button', { name: 'Stop' })).toBeVisible({ timeout: 30_000 })
  await expect(window.getByText(/REC 00:0[1-9]/)).toBeVisible({ timeout: 10_000 })
}

/** The titles every stubbed save dialog was opened with, in order (T-88). */
function readSaveDialogTitles(app: ElectronApplication): Promise<Array<string | undefined>> {
  return app.evaluate(() =>
    (
      (globalThis as unknown as { __saveDialogOptions?: Array<{ title?: string }> })
        .__saveDialogOptions ?? []
    ).map((o) => o.title)
  )
}

/**
 * Force `desktopCapturer.getSources` to return an empty list. The xvfb box
 * always has exactly one screen, so the zero-sources branch — a real state on
 * a locked workstation or a permissions-denied macOS/Wayland session — can
 * only be reached by making main answer the way those systems answer.
 *
 * `delayMs` holds the answer back so the in-flight state T-41 added is a
 * state a test can see: a real `getSources` call with thumbnails takes long
 * enough to be worth saying "Looking for…" about, and an instant stub does
 * not.
 */
async function stubEmptySources(app: ElectronApplication, delayMs: number): Promise<void> {
  await app.evaluate(async ({ desktopCapturer }, ms) => {
    const target = desktopCapturer as unknown as { getSources: unknown }
    target.getSources = async () => {
      await new Promise((resolve) => setTimeout(resolve, ms))
      return []
    }
  }, delayMs)
}

/**
 * Answer `desktopCapturer.getSources` with a named list instead of the box's
 * own screen. T-69 is about what a refresh does to a selection the user
 * already made, which needs a SECOND, DIFFERENT list — and xvfb has exactly
 * one screen to offer. The ids are the only fabricated part that matters
 * (they are what `selectedSourceId` holds and what the reconcile compares);
 * the thumbnail is a real 1x1 PNG so the cards render like any other.
 */
const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

async function stubSourceList(app: ElectronApplication, names: string[]): Promise<void> {
  await app.evaluate(
    async ({ desktopCapturer, nativeImage }, { wanted, png }) => {
      const thumbnail = nativeImage.createFromDataURL(png)
      const target = desktopCapturer as unknown as { getSources: unknown }
      target.getSources = async () =>
        wanted.map((name, i) => ({ id: `window:t69-${i}:0`, name, thumbnail }))
    },
    { wanted: names, png: TINY_PNG }
  )
}

/**
 * Make `desktopCapturer.getSources` throw, the way a blocked capture answers
 * on a system that refuses outright instead of returning nothing. The
 * rejection crosses the IPC bridge wrapped in Electron's
 * "Error invoking remote method …" envelope, which is what makes this the
 * test of both halves: the studio must strip the envelope (T-30/T-59) AND
 * leave the in-flight state.
 */
async function stubFailingSources(app: ElectronApplication, message: string): Promise<void> {
  await app.evaluate(async ({ desktopCapturer }, msg) => {
    const target = desktopCapturer as unknown as { getSources: unknown }
    target.getSources = async () => {
      throw new Error(msg)
    }
  }, message)
}

/**
 * Give the renderer some cameras. `enumerateDevices()` returns nothing in
 * this container and Chromium's fake-device switch does not survive
 * Electron's command line (see the header), so the WITH-a-camera half of the
 * Webcam card — the device `<select>` and the Corner picker T-42 gates on it
 * — is otherwise unreachable headless.
 *
 * Only the two `mediaDevices` calls `refreshDevices` makes are replaced, and
 * `getUserMedia` delegates to the real implementation for anything that is
 * not that function's own permission probe, so desktop capture still runs
 * for real if a test that installs this later records. Install it BEFORE
 * navigating to /record: `refreshDevices` runs on mount.
 */
async function stubCameras(window: Page): Promise<void> {
  await window.evaluate(() => {
    const md = navigator.mediaDevices as unknown as {
      getUserMedia: (c?: MediaStreamConstraints) => Promise<MediaStream>
      enumerateDevices: () => Promise<unknown[]>
    }
    const w = window as unknown as { __realMediaDevices?: typeof md }
    // Keep the real implementations once, so unstubDevices can put them back.
    w.__realMediaDevices ??= {
      getUserMedia: md.getUserMedia.bind(navigator.mediaDevices),
      enumerateDevices: md.enumerateDevices.bind(navigator.mediaDevices)
    }
    const realGetUserMedia = w.__realMediaDevices.getUserMedia
    md.getUserMedia = async (c?: MediaStreamConstraints) => {
      // refreshDevices' CAMERA probe: `{ video: true }` and nothing else. T-88
      // split the old combined `{ audio: true, video: true }` probe in two, so
      // the microphone probe (`{ audio: true }`) goes to the real API — which,
      // with no microphone in this container, rejects. That is the point: a
      // camera that is there must be listed even though the mic is not.
      // Anything else (the desktop-capture constraints, a specific deviceId)
      // also goes to the real API.
      if (c && c.video === true && !c.audio) return new MediaStream()
      return realGetUserMedia(c)
    }
    md.enumerateDevices = async () => [
      { deviceId: 'fake-cam-1', kind: 'videoinput', label: 'Fake Cam A', groupId: 'g1' },
      { deviceId: 'fake-cam-2', kind: 'videoinput', label: 'Fake Cam B', groupId: 'g1' }
    ]
  })
}

/**
 * The mirror of `stubCameras` (T-88): one microphone and NO camera, which is
 * the commonest streamer setup that is not "everything plugged in". The
 * `{ video: true }` probe goes to the real API, which rejects here — the case
 * the combined probe turned into "No microphone found".
 */
async function stubMicrophones(window: Page): Promise<void> {
  await window.evaluate(() => {
    const md = navigator.mediaDevices as unknown as {
      getUserMedia: (c?: MediaStreamConstraints) => Promise<MediaStream>
      enumerateDevices: () => Promise<unknown[]>
    }
    const w = window as unknown as { __realMediaDevices?: typeof md }
    w.__realMediaDevices ??= {
      getUserMedia: md.getUserMedia.bind(navigator.mediaDevices),
      enumerateDevices: md.enumerateDevices.bind(navigator.mediaDevices)
    }
    const realGetUserMedia = w.__realMediaDevices.getUserMedia
    md.getUserMedia = async (c?: MediaStreamConstraints) => {
      if (c && c.audio === true && !c.video) return new MediaStream()
      return realGetUserMedia(c)
    }
    md.enumerateDevices = async () => [
      { deviceId: 'fake-mic-1', kind: 'audioinput', label: 'Fake Mic A', groupId: 'g2' },
      { deviceId: 'fake-mic-2', kind: 'audioinput', label: 'Fake Mic B', groupId: 'g2' }
    ]
  })
}

/** Put the real `mediaDevices` back: the device was unplugged (T-88). */
async function unstubDevices(window: Page): Promise<void> {
  await window.evaluate(() => {
    const md = navigator.mediaDevices as unknown as Record<string, unknown>
    const real = (window as unknown as { __realMediaDevices?: Record<string, unknown> })
      .__realMediaDevices
    if (!real) throw new Error('no stub was installed')
    md.getUserMedia = real.getUserMedia
    md.enumerateDevices = real.enumerateDevices
  })
}

/**
 * Count every device-scan call the renderer makes, delegating to whatever
 * implementation is installed (real, or a stub installed LATER replaces this
 * wrapper — install the spy last, or read counts from a spy-only test). T-88's
 * Refresh test asks the one question the DOM cannot answer directly: did the
 * click re-run the device scan? `gum` holds the constraints of each
 * `getUserMedia` call as JSON; `enumerations` counts `enumerateDevices` calls.
 */
async function spyOnDeviceScans(window: Page): Promise<void> {
  await window.evaluate(() => {
    const md = navigator.mediaDevices
    const g = window as unknown as { __deviceScans: { gum: string[]; enumerations: number } }
    g.__deviceScans = { gum: [], enumerations: 0 }
    const realGum = md.getUserMedia.bind(md)
    const realEnum = md.enumerateDevices.bind(md)
    md.getUserMedia = (c?: MediaStreamConstraints) => {
      g.__deviceScans.gum.push(JSON.stringify(c ?? {}))
      return realGum(c)
    }
    md.enumerateDevices = () => {
      g.__deviceScans.enumerations += 1
      return realEnum()
    }
  })
}

function readDeviceScans(window: Page): Promise<{ gum: string[]; enumerations: number }> {
  return window.evaluate(
    () =>
      (window as unknown as { __deviceScans: { gum: string[]; enumerations: number } })
        .__deviceScans
  )
}

/**
 * T-132: Playwright cannot press a global shortcut, so keep the callbacks main
 * hands to `globalShortcut.register` and call them. The registration itself is
 * the real one.
 */
async function captureHotkeys(app: ElectronApplication, taken: string[] = []): Promise<void> {
  await app.evaluate(({ globalShortcut }, held) => {
    const g = globalThis as unknown as { __hotkeys: Record<string, () => void> }
    g.__hotkeys = {}
    const real = globalShortcut.register.bind(globalShortcut)
    globalShortcut.register = (key, action) => {
      g.__hotkeys[key] = action
      // A key another app holds: register answers false.
      return held.includes(key) ? false : real(key, action)
    }
  }, taken)
}

function pressHotkey(app: ElectronApplication, key: string): Promise<void> {
  return app.evaluate((_electron, k) => {
    ;(globalThis as unknown as { __hotkeys: Record<string, () => void> }).__hotkeys[k]?.()
  }, key)
}

function heldHotkeys(app: ElectronApplication): Promise<boolean[]> {
  return app.evaluate(({ globalShortcut }) =>
    ['Ctrl+Shift+F9', 'Ctrl+Shift+F8'].map((k) => globalShortcut.isRegistered(k))
  )
}

/** Attached, playing and showing real frames. A preview with no stream is a black hole (T-143). */
function previewState(window: Page, testId: string): Promise<unknown> {
  return window.getByTestId(testId).evaluate((el) => {
    const v = el as HTMLVideoElement
    return { attached: v.srcObject !== null, sized: v.videoWidth > 0, playing: !v.paused }
  })
}

const LIVE = { attached: true, sized: true, playing: true }

/**
 * Whether the magenta stand-in webcam is in the preview's top-left and
 * bottom-right corner boxes, sampled at the centre of where the compositor
 * puts it (a fifth of the width, 16:9, 1% margin).
 */
function webcamCorners(window: Page): Promise<unknown> {
  return window.getByTestId('record-preview').evaluate((el) => {
    const v = el as HTMLVideoElement
    const canvas = document.createElement('canvas')
    canvas.width = v.videoWidth
    canvas.height = v.videoHeight
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D
    ctx.drawImage(v, 0, 0)
    const w = Math.round(canvas.width * 0.2)
    const h = Math.round(w * (9 / 16))
    const margin = Math.max(16, Math.round(canvas.width * 0.01))
    const magenta = (x: number, y: number): boolean => {
      const [r, g, b] = ctx.getImageData(x, y, 1, 1).data
      return r! > 200 && g! < 60 && b! > 200
    }
    const dx = margin + Math.round(w / 2)
    const dy = margin + Math.round(h / 2)
    return { topLeft: magenta(dx, dy), bottomRight: magenta(canvas.width - dx, canvas.height - dy) }
  })
}

async function waitForHome(window: Page): Promise<void> {
  await window.waitForLoadState('domcontentloaded')
  await expect(window.locator('h1', { hasText: 'imagii' })).toBeVisible({ timeout: 30_000 })
}

/** Home -> Record through the NavCard the user actually clicks. */
async function gotoRecordFromHome(window: Page): Promise<void> {
  await waitForHome(window)
  await window.getByRole('link', { name: /Record/ }).first().click()
  await expect(window.locator('h1', { hasText: 'Record' })).toBeVisible({ timeout: 15_000 })
}

/** Per-test scratch root; every test owns its own userData directory. */
function makeRoot(label: string): string {
  return path.join(os.tmpdir(), `imagii-e2e-rec-${label}-${Date.now().toString(36)}`)
}

function cleanup(root: string): void {
  try {
    rmSync(root, { recursive: true, force: true })
  } catch {
    /* ignore */
  }
}

function ensureScreenshots(): void {
  if (!existsSync(SCREENSHOTS)) mkdirSync(SCREENSHOTS, { recursive: true })
}

const SAVED = 'Recording saved'
const SEED: SeedConfig = { welcomeSeen: true, tutorialSeen: ALL_TUTORIALS_SEEN }

test.describe('T-27 Record Studio', () => {
  // ------------------------------------------------------------------
  // 1. Route + option wiring (no capture involved)
  // ------------------------------------------------------------------

  test('Home NavCard opens Record and the option cards render their defaults', async () => {
    test.setTimeout(120_000)
    ensureScreenshots()
    const root = makeRoot('route')
    const userDataDir = path.join(root, 'userData')
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      await gotoRecordFromHome(window)

      // The route's own copy, so a silent swap of the NavCard target fails here.
      await expect(
        window.getByText('Capture a screen or window, with optional webcam and mic — saved locally as MP4 (or WebM).')
      ).toBeVisible()
      // All four panels of the idle layout.
      await expect(window.getByText('What to record')).toBeVisible()
      await expect(window.getByText('Audio', { exact: true })).toBeVisible()
      await expect(window.getByText('Webcam', { exact: true })).toBeVisible()
      await expect(window.getByText('Output', { exact: true })).toBeVisible()

      // Defaults: mic on, webcam off, MP4 on.
      await expect(window.getByRole('checkbox').nth(0)).toBeChecked()
      await expect(window.getByRole('checkbox').nth(1)).not.toBeChecked()
      await expect(window.getByRole('checkbox').nth(2)).toBeChecked()

      // Start is disabled until a source is chosen — nothing is selected yet.
      await expect(window.getByRole('button', { name: /Start recording/ })).toBeDisabled()
      // T-116 follow-up: a disabled control says why in words.
      await expect(
        window.getByText('Pick a screen or window above, then Start recording turns on.')
      ).toBeVisible()
      // Idle shows neither the REC header nor the saving card.
      await expect(window.getByRole('button', { name: 'Stop' })).toHaveCount(0)
      await expect(window.getByText(/Finishing up/)).toHaveCount(0)

      await window.screenshot({ path: path.join(SCREENSHOTS, 'record-01-idle.png') })
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  // T-88: the hints name the two real recoveries (plug one in, or allow access
  // in Windows privacy settings) and the button that re-checks.
  const CAM_WARNING =
    'No camera found. Plug one in, or allow camera access in Windows privacy settings, then click Refresh sources.'
  const MIC_WARNING =
    'No microphone found. Plug one in, or allow microphone access in Windows privacy settings, then click Refresh sources.'

  test('mic checkbox toggles the microphone row; with no device it is the warning, not a select', async () => {
    test.setTimeout(120_000)
    const root = makeRoot('mic')
    const userDataDir = path.join(root, 'userData')
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      await gotoRecordFromHome(window)

      const micBox = window.getByRole('checkbox').nth(0)
      const micWarning = window.getByText(MIC_WARNING)
      const micSelect = window.locator('select[aria-label="Microphone"]')

      // Checked by default -> the mic row is revealed. There is no audio input
      // device in this container, so the revealed row is the warning branch.
      // A machine WITH a mic gets the <select> instead; that fork is the
      // Windows hand-test's first step.
      await expect(micBox).toBeChecked()
      await expect(micWarning).toBeVisible()
      await expect(micSelect).toHaveCount(0)

      // Unchecking hides the whole row — both branches are gated on includeMic.
      await micBox.uncheck()
      await expect(micBox).not.toBeChecked()
      await expect(micWarning).toHaveCount(0)
      await expect(micSelect).toHaveCount(0)

      // And re-checking brings it back, so this is a live toggle rather than
      // a one-way reveal.
      await micBox.check()
      await expect(micWarning).toBeVisible()
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  test('webcam checkbox with no camera warns exactly like the mic, and offers no Corner (T-42)', async () => {
    test.setTimeout(120_000)
    const root = makeRoot('cam')
    const userDataDir = path.join(root, 'userData')
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      await gotoRecordFromHome(window)

      const camBox = window.getByRole('checkbox').nth(1)
      const camSelect = window.locator('select[aria-label="Webcam"]')
      const cornerRow = window.getByText('Corner', { exact: true })
      const camWarning = window.getByText(CAM_WARNING)

      // Off by default: no select, no Corner row, and no warning either —
      // an unticked box makes no promise, so it needs no correction.
      await expect(camBox).not.toBeChecked()
      await expect(camSelect).toHaveCount(0)
      await expect(cornerRow).toHaveCount(0)
      await expect(camWarning).toHaveCount(0)

      await camBox.check()

      // T-42 (was T-27 FINDING B): the ticked-with-no-camera state now
      // mirrors the Audio card's, in the same place the device <select>
      // would have been. Both warnings are on screen at once here, which is
      // what makes "mirrors" checkable rather than a claim.
      await expect(camWarning).toBeVisible()
      await expect(camWarning).toHaveClass(/text-warn/)
      await expect(window.getByText(MIC_WARNING)).toBeVisible()

      // No device select, and — the other half of the fix — no Corner picker
      // for a corner nothing can be put in. The old build showed one, which
      // is what made the ticked box read as a promise.
      await expect(camSelect).toHaveCount(0)
      await expect(cornerRow).toHaveCount(0)

      // A live toggle in both directions, not a one-way reveal.
      await camBox.uncheck()
      await expect(camWarning).toHaveCount(0)
      await camBox.check()
      await expect(camWarning).toBeVisible()
      await window.screenshot({ path: path.join(SCREENSHOTS, 'record-09-nocamera.png') })
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  test('with a camera attached the webcam select and the Corner picker both appear (T-42)', async () => {
    test.setTimeout(120_000)
    ensureScreenshots()
    const root = makeRoot('camyes')
    const userDataDir = path.join(root, 'userData')
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      await waitForHome(window)
      await stubCameras(window)
      await window.getByRole('link', { name: /Record/ }).first().click()
      await expect(window.locator('h1', { hasText: 'Record' })).toBeVisible({ timeout: 15_000 })

      const camBox = window.getByRole('checkbox').nth(1)
      const camSelect = window.locator('select[aria-label="Webcam"]')

      // Still gated on the checkbox: devices alone reveal nothing.
      await expect(camSelect).toHaveCount(0)
      await expect(window.getByText(CAM_WARNING)).toHaveCount(0)

      await camBox.check()

      // The device select — the row the ledger carried as headless-limited
      // because no videoinput exists in a container. Both devices are listed
      // by their real labels, and the first is the value the select shows
      // (which is the `selectedCamId ?? cams[0]` fallback startRecording
      // uses, so what is displayed is what would be recorded).
      await expect(camSelect).toBeVisible()
      await expect(camSelect.locator('option')).toHaveText(['Fake Cam A', 'Fake Cam B'])
      await expect(camSelect).toHaveValue('fake-cam-1')
      await camSelect.selectOption('fake-cam-2')
      await expect(camSelect).toHaveValue('fake-cam-2')

      // No warning, because there IS a camera.
      await expect(window.getByText(CAM_WARNING)).toHaveCount(0)

      // T-88: and the microphone that is NOT there says so on its own card —
      // the camera is listed anyway. The old combined `{ audio, video }`
      // probe rejected for the missing mic and blanked this select too.
      await expect(window.getByText(MIC_WARNING)).toBeVisible()

      // ...and now the Corner picker, with its four exact labels. A renamed
      // option is a user-visible change and fails here.
      const corner = window.locator('select').filter({ hasText: 'Bottom-right' })
      await expect(corner).toBeVisible()
      await expect(corner.locator('option')).toHaveText([
        'Top-left',
        'Top-right',
        'Bottom-left',
        'Bottom-right'
      ])
      await window.screenshot({ path: path.join(SCREENSHOTS, 'record-10-camera.png') })

      // Unchecking takes both rows away again.
      await camBox.uncheck()
      await expect(camSelect).toHaveCount(0)
      await expect(window.getByText('Corner', { exact: true })).toHaveCount(0)
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  test('Start with the webcam ticked and no camera says so, instead of silently recording screen-only (T-42)', async () => {
    test.setTimeout(180_000)
    const root = makeRoot('nocam')
    const userDataDir = path.join(root, 'userData')
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      await gotoRecordFromHome(window)
      await installToastLog(window)

      // Mic off — there is no microphone either, and its failure would abort
      // the whole start before the webcam branch is reached.
      await window.getByRole('checkbox').nth(0).uncheck()
      await window.getByRole('checkbox').nth(1).check()
      await expect(window.getByRole('checkbox').nth(1)).toBeChecked()
      await expect(window.getByText(CAM_WARNING)).toBeVisible()

      await window.getByRole('button', { name: 'Refresh sources' }).click()
      await expect(window.locator('img[alt]').first()).toBeVisible({ timeout: 20_000 })
      await window.getByRole('button', { name: /Start recording/ }).click()

      // T-42: the existing webcam-failure toast, raised for the case that
      // used to raise nothing. It names the fault AND what the recording
      // will be instead, so the ticked box and the file agree.
      await expect
        .poll(async () => (await readToastLog(window)).join(' | '), {
          timeout: 30_000,
          intervals: [200]
        })
        .toContain('No camera found. Recording screen only.')

      // And it is a warning, not an abort: the screen half of the take is
      // still what the user asked for, so it runs.
      await expect(window.getByRole('button', { name: 'Stop' })).toBeVisible({ timeout: 30_000 })
      await expect(window.getByText(/REC 00:00/)).toBeVisible()
      // T-143: the screen is shown, and no empty box stands in for the webcam.
      await expect.poll(() => previewState(window, 'record-preview'), { timeout: 15_000 }).toEqual(LIVE)
      await expect(window.locator('main video')).toHaveCount(1)
      // Let a real second of chunks land — stopping at 00:00 finalizes an
      // empty session, which is a different (already-covered) path.
      await expect(window.getByText(/REC 00:0[1-9]/)).toBeVisible({ timeout: 15_000 })

      await window.getByRole('button', { name: 'Stop' }).click()
      await expect(window.getByRole('heading', { name: SAVED })).toBeVisible({ timeout: 60_000 })
      expect(leftoverTemps(userDataDir)).toEqual([])
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  // ------------------------------------------------------------------
  // T-88: the device hints point at a button that has to work
  // ------------------------------------------------------------------

  test('Refresh sources re-scans the microphone and camera, not just the screens (T-88)', async () => {
    test.setTimeout(150_000)
    const root = makeRoot('rescan')
    const userDataDir = path.join(root, 'userData')
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      await waitForHome(window)
      // Installed BEFORE the route mounts, so the mount scan is counted too.
      await spyOnDeviceScans(window)
      await window.getByRole('link', { name: /Record/ }).first().click()
      await expect(window.locator('h1', { hasText: 'Record' })).toBeVisible({ timeout: 15_000 })

      // The scan the route runs on arrival. An enumeration is the LAST thing a
      // scan does, so once it has happened the scan is over and the click
      // below cannot overlap it.
      await expect.poll(async () => (await readDeviceScans(window)).enumerations).toBe(1)
      const mount = await readDeviceScans(window)
      // Two probes, one per kind of device — never one call that needs both.
      expect([...mount.gum].sort()).toEqual(['{"audio":true}', '{"video":true}'])

      // The container has no microphone and no camera, so this is the state the
      // hints exist for. Both name the real recovery and the button.
      await window.getByRole('checkbox').nth(1).check()
      await expect(window.getByText(MIC_WARNING)).toBeVisible()
      await expect(window.getByText(CAM_WARNING)).toBeVisible()

      // ── the click re-runs the scan (red against a Refresh that only re-lists
      //    screens and windows: nothing here would move) ──
      await window.getByRole('button', { name: 'Refresh sources' }).click()
      await expect.poll(async () => (await readDeviceScans(window)).enumerations).toBe(2)
      const after = await readDeviceScans(window)
      expect([...after.gum.slice(mount.gum.length)].sort()).toEqual([
        '{"audio":true}',
        '{"video":true}'
      ])
      // ...and it still re-lists the screens, which is what it always did.
      await expect(window.locator('img[alt]').first()).toBeVisible({ timeout: 20_000 })

      // ── plug a camera in, click Refresh: it is listed, and the mic that is
      //    still missing still says so ──
      await stubCameras(window)
      const camSelect = window.locator('select[aria-label="Webcam"]')
      await expect(camSelect).toHaveCount(0)
      await window.getByRole('button', { name: 'Refresh sources' }).click()
      await expect(camSelect).toBeVisible({ timeout: 15_000 })
      await expect(camSelect.locator('option')).toHaveText(['Fake Cam A', 'Fake Cam B'])
      await expect(window.getByText(CAM_WARNING)).toHaveCount(0)
      await expect(window.getByText(MIC_WARNING)).toBeVisible()

      // ── unplug it: Refresh takes the stale list away rather than keeping it ──
      await camSelect.selectOption('fake-cam-2')
      await unstubDevices(window)
      await window.getByRole('button', { name: 'Refresh sources' }).click()
      await expect(window.getByText(CAM_WARNING)).toBeVisible({ timeout: 15_000 })
      await expect(camSelect).toHaveCount(0)
      await window.screenshot({ path: path.join(SCREENSHOTS, 'record-11-rescan.png') })
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  test('a microphone and NO camera: the mic is listed and only the camera warns (T-88)', async () => {
    test.setTimeout(120_000)
    const root = makeRoot('micnocam')
    const userDataDir = path.join(root, 'userData')
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      await waitForHome(window)
      await stubMicrophones(window)
      await window.getByRole('link', { name: /Record/ }).first().click()
      await expect(window.locator('h1', { hasText: 'Record' })).toBeVisible({ timeout: 15_000 })

      // The headline case of the ticket. The old build probed both kinds in
      // one call; with no camera that call rejected, the rejection was
      // swallowed, and a streamer with a perfectly good microphone read
      // "No microphone found".
      const micSelect = window.locator('select[aria-label="Microphone"]')
      await expect(micSelect).toBeVisible({ timeout: 15_000 })
      await expect(micSelect.locator('option')).toHaveText(['Fake Mic A', 'Fake Mic B'])
      await expect(window.getByText(MIC_WARNING)).toHaveCount(0)

      // The camera is genuinely absent, and the Webcam card says so.
      await window.getByRole('checkbox').nth(1).check()
      await expect(window.getByText(CAM_WARNING)).toBeVisible()
      await expect(window.locator('select[aria-label="Webcam"]')).toHaveCount(0)
      await window.screenshot({ path: path.join(SCREENSHOTS, 'record-12-micnocam.png') })
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  test('Corner select writes record.webcamCorner to config.json and a relaunch restores it', async () => {
    test.setTimeout(150_000)
    ensureScreenshots()
    const root = makeRoot('corner')
    const userDataDir = path.join(root, 'userData')
    // Deliberately seeded WITHOUT record.webcamCorner so the first write is
    // observable as a key appearing on disk.
    seedUserData(userDataDir, SEED)
    expect(readConfig(userDataDir).record).toBeUndefined()

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      // T-42 gated the Corner picker on there being a camera to put in a
      // corner, so this test — which is about the corner's PERSISTENCE —
      // stubs one in rather than losing the element's coverage.
      await waitForHome(window)
      await stubCameras(window)
      await window.getByRole('link', { name: /Record/ }).first().click()
      await expect(window.locator('h1', { hasText: 'Record' })).toBeVisible({ timeout: 15_000 })

      // T-43 (was T-27 FINDING D): arriving on /record writes NOTHING. The
      // old persist effect ran on mount with no user-touched guard and
      // stamped the default corner over an absent key, which made navigation
      // alone a settings write; the effect is gone and the select writes its
      // own choice instead. The settle wait is longer than the write ever
      // took (it was observable inside 200 ms).
      await window.waitForTimeout(2000)
      expect(readConfig(userDataDir).record).toBeUndefined()

      await window.getByRole('checkbox').nth(1).check()
      const corner = window.locator('select').filter({ hasText: 'Bottom-right' })
      await corner.selectOption('top-left')
      await expect(corner).toHaveValue('top-left')

      // The choice is on DISK, not just in React state.
      await expect
        .poll(() => readConfig(userDataDir).record?.webcamCorner, { timeout: 15_000, intervals: [200] })
        .toBe('top-left')
      await window.screenshot({ path: path.join(SCREENSHOTS, 'record-02-corner.png') })
    } finally {
      await app.close()
    }

    // Second launch on the SAME userData: the restore effect reads the stored
    // key back and the select comes up on the user's corner, not the default.
    const app2 = await launchApp(userDataDir)
    try {
      const window = await app2.firstWindow()
      await waitForHome(window)
      await stubCameras(window)
      await window.getByRole('link', { name: /Record/ }).first().click()
      await expect(window.locator('h1', { hasText: 'Record' })).toBeVisible({ timeout: 15_000 })
      await window.getByRole('checkbox').nth(1).check()
      const corner = window.locator('select').filter({ hasText: 'Bottom-right' })
      await expect(corner).toHaveValue('top-left')
      // Restoring must not rewrite a different value over the stored one.
      expect(readConfig(userDataDir).record?.webcamCorner).toBe('top-left')
    } finally {
      await app2.close()
      cleanup(root)
    }
  })

  test('MP4 checkbox persists like the corner, and an untouched visit writes nothing (T-43)', async () => {
    test.setTimeout(150_000)
    const root = makeRoot('mp4')
    const userDataDir = path.join(root, 'userData')
    seedUserData(userDataDir, SEED)
    const configFile = path.join(userDataDir, 'config.json')

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      // Snapshot AFTER the app has settled on Home: electron-store stamps its
      // own `theme` default at construction, so the file is legitimately
      // rewritten once per launch. What must not happen is a write caused by
      // walking into a route.
      await waitForHome(window)
      await window.waitForTimeout(1000)
      const bytesBefore = readFileSync(configFile, 'utf8')
      const mtimeBefore = statSync(configFile).mtimeMs

      await window.getByRole('link', { name: /Record/ }).first().click()
      await expect(window.locator('h1', { hasText: 'Record' })).toBeVisible({ timeout: 15_000 })
      await window.waitForTimeout(2000)

      // T-43 (was T-27 FINDING D), the sharp version: mounting the route and
      // touching nothing leaves config.json byte-identical, down to its mtime.
      // The old build's mount-write landed within 200 ms of arrival.
      expect(readFileSync(configFile, 'utf8')).toBe(bytesBefore)
      expect(statSync(configFile).mtimeMs).toBe(mtimeBefore)
      expect(readConfig(userDataDir).record).toBeUndefined()

      const mp4Box = window.getByRole('checkbox').nth(2)
      await expect(mp4Box).toBeChecked()
      await expect(
        window.getByText("Off = save as WebM (instant, but some apps don't accept WebM).")
      ).toBeVisible()

      // T-43 (was T-27 FINDING C): the choice is a setting now, written the
      // moment it is made — the same mechanism as the corner select, which is
      // what the finding said it should have been all along.
      await mp4Box.uncheck()
      await expect(mp4Box).not.toBeChecked()
      await expect
        .poll(() => readConfig(userDataDir).record?.convertToMp4, {
          timeout: 15_000,
          intervals: [200]
        })
        .toBe(false)

      // A round trip to Home and back keeps it: the remount reads the stored
      // value instead of springing back to its `useState(true)` default.
      await window.getByRole('link', { name: 'Home' }).click()
      await expect(window.locator('h1', { hasText: 'imagii' })).toBeVisible({ timeout: 15_000 })
      await window.getByRole('link', { name: /Record/ }).first().click()
      await expect(window.locator('h1', { hasText: 'Record' })).toBeVisible({ timeout: 15_000 })
      await expect(window.getByRole('checkbox').nth(2)).not.toBeChecked()
    } finally {
      await app.close()
    }

    // Second launch on the SAME userData — the relaunch the finding was
    // written about: a user who wants WebM used to re-tick this on every
    // single visit.
    const app2 = await launchApp(userDataDir)
    try {
      const window = await app2.firstWindow()
      await gotoRecordFromHome(window)
      await expect(window.getByRole('checkbox').nth(2)).not.toBeChecked()
      // And restoring does not rewrite a different value over the stored one.
      expect(readConfig(userDataDir).record?.convertToMp4).toBe(false)

      // Re-ticking goes back to disk as true, so the setting is a live
      // two-way binding rather than a one-shot opt-out.
      await window.getByRole('checkbox').nth(2).check()
      await expect
        .poll(() => readConfig(userDataDir).record?.convertToMp4, {
          timeout: 15_000,
          intervals: [200]
        })
        .toBe(true)
    } finally {
      await app2.close()
      cleanup(root)
    }
  })

  // ------------------------------------------------------------------
  // 2. Source discovery — the empty branch and the real one
  // ------------------------------------------------------------------

  /** T-41's empty-state copy, the twin of the mic and camera warnings. */
  const NO_SOURCES_WARNING =
    'No screens or windows found. Click "Refresh sources" after granting screen-recording permission.'
  const SEARCHING_COPY = 'Looking for screens and windows…'

  test('zero capture sources says so: never-searched, searching and found-nothing all render differently (T-41)', async () => {
    test.setTimeout(120_000)
    ensureScreenshots()
    const root = makeRoot('nosources')
    const userDataDir = path.join(root, 'userData')
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      // Held back by 1.5 s so the in-flight state is observable — see
      // stubEmptySources. Every other byte of the path is real: the click,
      // the IPC round trip, main's own handler.
      await stubEmptySources(app, 1500)
      await gotoRecordFromHome(window)
      await installToastLog(window)

      const pick = window.getByRole('button', { name: 'Pick a screen or window' })
      const warning = window.getByText(NO_SOURCES_WARNING)
      const searching = window.getByText(SEARCHING_COPY)

      // ── state 1, never searched: the invitation and nothing else. An
      //    untouched panel makes no claim about what is out there. ──
      await expect(pick).toBeEnabled()
      await expect(searching).toHaveCount(0)
      await expect(warning).toHaveCount(0)

      await pick.click()

      // ── state 2, in flight: the card says it is looking, and the button
      //    it was clicked with cannot be clicked again. ──
      await expect(searching).toBeVisible()
      await expect(pick).toBeDisabled()
      await expect(warning).toHaveCount(0)

      // ── state 3, the answer: T-41 (was T-27 FINDING A). The search really
      //    ran and really came back empty — and now says so, in the Audio
      //    card's own words, naming the control that retries and the
      //    permission that is usually the cause. The old build put the
      //    placeholder button back verbatim, so a user on a blocked system
      //    (Wayland without a portal, macOS screen recording denied) saw a
      //    button that appeared to do nothing at all. ──
      await expect(warning).toBeVisible({ timeout: 20_000 })
      await expect(warning).toHaveClass(/text-warn/)
      await expect(searching).toHaveCount(0)
      await expect(pick).toBeEnabled()
      await expect(window.locator('img[alt]')).toHaveCount(0)
      // Nothing was found, but nothing went wrong either: an empty answer is
      // reported in the card, not as an error toast. (`[role="status"]` is
      // react-hot-toast's own aria wrapper — this route renders no other.)
      await expect(window.locator('[role="status"]')).toHaveCount(0)
      // The page is intact and Start is still correctly refused: no source
      // id was ever set.
      await expect(window.locator('h1', { hasText: 'Record' })).toBeVisible()
      await expect(window.getByRole('button', { name: /Start recording/ })).toBeDisabled()
      await window.screenshot({ path: path.join(SCREENSHOTS, 'record-03-no-sources.png') })

      // ── Refresh sources takes the same path and lands in the same state,
      //    rather than dropping back to the never-searched invitation. ──
      await window.getByRole('button', { name: 'Refresh sources' }).click()
      await expect(searching).toBeVisible()
      await expect(warning).toBeVisible({ timeout: 20_000 })
      await expect(window.locator('[role="status"]')).toHaveCount(0)

      // ── the other way capture fails: refused outright, not empty. The
      //    studio names the fault (envelope stripped, T-59) and leaves the
      //    in-flight state instead of waiting forever. ──
      await stubFailingSources(app, 'Screen recording permission denied')
      await window.getByRole('button', { name: 'Refresh sources' }).click()
      await expect
        .poll(async () => (await readToastLog(window)).join(' | '), {
          timeout: 30_000,
          intervals: [200]
        })
        .toMatch(/Screen recording permission denied/)
      expect((await readToastLog(window)).join(' | ')).not.toContain('Error invoking remote method')
      await expect(searching).toHaveCount(0)
      await expect(warning).toBeVisible()
      await expect(pick).toBeEnabled()
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  test('Refresh sources lists the real screen, auto-selects the first, and enables Start', async () => {
    test.setTimeout(120_000)
    ensureScreenshots()
    const root = makeRoot('sources')
    const userDataDir = path.join(root, 'userData')
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      await gotoRecordFromHome(window)

      await expect(window.getByRole('button', { name: /Start recording/ })).toBeDisabled()
      await window.getByRole('button', { name: 'Refresh sources' }).click()

      // A real desktopCapturer source, with a real thumbnail: the grid
      // replaces the placeholder and the card carries the source's own name
      // and type straight from main.
      const cards = window.locator('img[alt]')
      await expect(cards.first()).toBeVisible({ timeout: 20_000 })
      const alt = await cards.first().getAttribute('alt')
      expect(alt && alt.length > 0).toBe(true)
      const src = await cards.first().getAttribute('src')
      expect(src?.startsWith('data:image/png;base64,')).toBe(true)
      // A non-empty thumbnail, not a 1-px placeholder.
      expect((src ?? '').length).toBeGreaterThan(500)
      await expect(window.getByText('screen', { exact: true }).first()).toBeVisible()

      // chooseSource auto-selects the first entry when nothing is selected,
      // which is what un-disables Start.
      const sourceButton = window.locator('button.card').filter({ has: cards.first() })
      await expect(sourceButton).toHaveClass(/border-accent/)
      await expect(window.getByRole('button', { name: /Start recording/ })).toBeEnabled()

      // Clicking the thumbnail keeps it selected (the selection handler is
      // the only thing that writes selectedSourceId after the auto-pick).
      await sourceButton.click()
      await expect(sourceButton).toHaveClass(/ring-accent/)
      await expect(window.getByRole('button', { name: /Start recording/ })).toBeEnabled()
      await window.screenshot({ path: path.join(SCREENSHOTS, 'record-04-sources.png') })
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  test('T-69: a refresh reconciles the selection — dropped when the list empties, moved when it changes', async () => {
    test.setTimeout(120_000)
    const root = makeRoot('stale-source')
    const userDataDir = path.join(root, 'userData')
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      await gotoRecordFromHome(window)
      await installToastLog(window)
      const start = window.getByRole('button', { name: /Start recording/ })
      const refresh = window.getByRole('button', { name: 'Refresh sources' })
      const cards = window.locator('img[alt]')
      const warning = window.getByText(NO_SOURCES_WARNING)

      // ── a real selection first: the box's own screen, auto-picked ──
      await refresh.click()
      await expect(cards.first()).toBeVisible({ timeout: 20_000 })
      await expect(start).toBeEnabled()

      // ── refresh into nothing. The selection is the id of a source that no
      //    longer exists, so keeping it leaves Start inviting a capture that
      //    can only fail at getUserMedia — with the card underneath saying
      //    there is nothing to record. ──
      await stubEmptySources(app, 0)
      await refresh.click()
      await expect(warning).toBeVisible({ timeout: 20_000 })
      await expect(cards).toHaveCount(0)
      await expect(start).toBeDisabled()

      // ── a list with something in it selects the first again ──
      await stubSourceList(app, ['Fake Window A', 'Fake Window B'])
      await refresh.click()
      await expect(cards).toHaveCount(2, { timeout: 20_000 })
      await expect(warning).toHaveCount(0)
      const cardA = window.locator('button.card').filter({ has: window.locator('img[alt="Fake Window A"]') })
      const cardB = window.locator('button.card').filter({ has: window.locator('img[alt="Fake Window B"]') })
      await expect(cardA).toHaveClass(/border-accent/)
      await expect(start).toBeEnabled()

      // ── the changed-list case: pick B, then refresh into a list that no
      //    longer has it. Start stays enabled, but pointing at a source that
      //    IS in the new list — the selection moves rather than lingering on
      //    a window the user closed. ──
      await cardB.click()
      await expect(cardB).toHaveClass(/ring-accent/)
      await stubSourceList(app, ['Fake Window A'])
      await refresh.click()
      await expect(cards).toHaveCount(1, { timeout: 20_000 })
      await expect(cardA).toHaveClass(/border-accent/)
      await expect(start).toBeEnabled()

      // ── and the other way a refresh comes back with nothing usable: a
      //    refusal. Same reconcile — the list is empty, so the selection is
      //    too, and the error is named rather than swallowed (T-59). ──
      await stubFailingSources(app, 'Screen recording permission denied')
      await refresh.click()
      await expect
        .poll(async () => (await readToastLog(window)).join(' | '), {
          timeout: 30_000,
          intervals: [200]
        })
        .toMatch(/Screen recording permission denied/)
      await expect(cards).toHaveCount(0)
      await expect(start).toBeDisabled()
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  // ------------------------------------------------------------------
  // 3. Negative: Start with a microphone that is not there
  // ------------------------------------------------------------------

  test('Start with mic enabled and no microphone refuses, names the fault, and leaves no temp file', async () => {
    test.setTimeout(120_000)
    const root = makeRoot('nomic')
    const userDataDir = path.join(root, 'userData')
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      await gotoRecordFromHome(window)
      await installToastLog(window)

      await window.getByRole('button', { name: 'Refresh sources' }).click()
      await expect(window.locator('img[alt]').first()).toBeVisible({ timeout: 20_000 })

      // Mic checkbox stays ON. The screen grab succeeds; the mic getUserMedia
      // is what throws.
      await expect(window.getByRole('checkbox').nth(0)).toBeChecked()
      await window.getByRole('button', { name: /Start recording/ }).click()

      // The fault is named — which device class, and what to do — in the
      // app's words. T-84: the browser's own "Requested device not found" /
      // "NotFoundError" is for the console; the user reads a sentence, and
      // the context line ("Couldn't start recording.") leads it so the toast
      // still says what failed.
      await expect
        .poll(async () => (await readToastLog(window)).join(' | '), {
          timeout: 20_000,
          intervals: [200]
        })
        .toContain(
          "Couldn't start recording. That device wasn't found. Check it's plugged in, then try again."
        )
      expect((await readToastLog(window)).join(' | ')).not.toMatch(
        /Requested device not found|NotFoundError/
      )

      // And the app stayed idle: no REC header, no Stop button, the option
      // cards are still on screen.
      await expect(window.getByRole('button', { name: 'Stop' })).toHaveCount(0)
      await expect(window.getByText(/REC \d\d:\d\d/)).toHaveCount(0)
      await expect(window.getByRole('button', { name: /Start recording/ })).toBeVisible()

      // stopAllStreams + abandon ran on the failure path, so no partial
      // session file is orphaned under userData/recordings. (This failure
      // happens before recording:begin, so the directory is not even created;
      // either way the assertion is "nothing left behind".)
      expect(leftoverTemps(userDataDir)).toEqual([])
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  // ------------------------------------------------------------------
  // 4. The full capture loop
  // ------------------------------------------------------------------

  test('with the webcam on, one preview shows the picture being recorded, webcam in its corner (T-143, T-144)', async () => {
    test.setTimeout(180_000)
    ensureScreenshots()
    const root = makeRoot('preview')
    const userDataDir = path.join(root, 'userData')
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      // A failure mid-take must not hang app.close() behind the quit confirm.
      await stubSaveDialog(app, null)
      await waitForHome(window)
      await stubCameras(window)
      // There is no camera here: asked for the fake one by id, hand back a
      // canvas that keeps drawing solid magenta, which is a real video track.
      await window.evaluate(() => {
        const md = navigator.mediaDevices
        const next = md.getUserMedia.bind(md)
        md.getUserMedia = (c?: MediaStreamConstraints) => {
          const video = c?.video as { deviceId?: { exact?: string } } | undefined
          if (video?.deviceId?.exact !== 'fake-cam-1') return next(c)
          const canvas = document.createElement('canvas')
          canvas.width = 320
          canvas.height = 180
          const ctx = canvas.getContext('2d') as CanvasRenderingContext2D
          window.setInterval(() => {
            ctx.fillStyle = 'rgb(255, 0, 255)'
            ctx.fillRect(0, 0, 320, 180)
          }, 33)
          const stream = canvas.captureStream(30)
          ;(window as unknown as { __camTrack: MediaStreamTrack }).__camTrack = stream.getTracks()[0]!
          return Promise.resolve(stream)
        }
      })
      await window.getByRole('link', { name: /Record/ }).first().click()
      await expect(window.locator('h1', { hasText: 'Record' })).toBeVisible({ timeout: 15_000 })

      await window.getByRole('checkbox').nth(0).uncheck()
      await window.getByRole('checkbox').nth(1).check()
      await window.getByRole('checkbox').nth(2).uncheck()
      // Not the default corner, so the pixels prove the chosen one.
      await window.getByRole('combobox', { name: /corner/i }).selectOption('top-left')
      await window.getByRole('button', { name: 'Refresh sources' }).click()
      await expect(window.locator('img[alt]').first()).toBeVisible({ timeout: 20_000 })

      // Twice: the preview element is new on the second take and must be fed again.
      for (let take = 0; take < 2; take++) {
        await window.getByRole('button', { name: /Start recording/ }).click()
        await expect(window.getByRole('button', { name: 'Stop' })).toBeVisible({ timeout: 30_000 })
        await expect.poll(() => previewState(window, 'record-preview'), { timeout: 15_000 }).toEqual(LIVE)
        // T-144: one picture in the recording view, and the webcam is in it.
        await expect(window.locator('main video')).toHaveCount(1)
        await expect
          .poll(() => webcamCorners(window), { timeout: 15_000 })
          .toEqual({ topLeft: true, bottomRight: false })
        await expect(window.getByText(/REC 00:0[1-9]/)).toBeVisible({ timeout: 15_000 })
        if (take === 0) {
          await window.screenshot({ path: path.join(SCREENSHOTS, 'record-11-preview.png') })
        }
        await window.getByRole('button', { name: 'Stop' }).click()
        await expect(window.getByRole('button', { name: /Start recording/ })).toBeVisible({ timeout: 60_000 })
        // Stop releases the camera.
        expect(
          await window.evaluate(
            () => (window as unknown as { __camTrack: MediaStreamTrack }).__camTrack.readyState
          )
        ).toBe('ended')
      }
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  test('a webcam that cannot join the take is switched off and left out of the preview (T-143)', async () => {
    test.setTimeout(180_000)
    const root = makeRoot('camfail')
    const userDataDir = path.join(root, 'userData')
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      await waitForHome(window)
      await installToastLog(window)
      await stubCameras(window)
      // A camera that opens but never sends a picture: the compositor gives up.
      await window.evaluate(() => {
        const md = navigator.mediaDevices
        const next = md.getUserMedia.bind(md)
        md.getUserMedia = (c?: MediaStreamConstraints) => {
          const video = c?.video as { deviceId?: { exact?: string } } | undefined
          if (video?.deviceId?.exact !== 'fake-cam-1') return next(c)
          const stream = new AudioContext().createMediaStreamDestination().stream
          ;(window as unknown as { __camTrack: MediaStreamTrack }).__camTrack = stream.getTracks()[0]!
          return Promise.resolve(stream)
        }
      })
      await window.getByRole('link', { name: /Record/ }).first().click()
      await window.getByRole('checkbox').nth(0).uncheck()
      await window.getByRole('checkbox').nth(1).check()
      await window.getByRole('checkbox').nth(2).uncheck()
      await window.getByRole('button', { name: 'Refresh sources' }).click()
      await expect(window.locator('img[alt]').first()).toBeVisible({ timeout: 20_000 })
      await window.getByRole('button', { name: /Start recording/ }).click()

      await expect(window.getByRole('button', { name: 'Stop' })).toBeVisible({ timeout: 45_000 })
      expect((await readToastLog(window)).join(' | ')).toContain('Recording screen only.')
      await expect.poll(() => previewState(window, 'record-preview'), { timeout: 15_000 }).toEqual(LIVE)
      await expect(window.locator('main video')).toHaveCount(1)
      const camState = await window.evaluate(
        () => (window as unknown as { __camTrack: MediaStreamTrack }).__camTrack.readyState
      )
      expect(camState).toBe('ended')

      await expect(window.getByText(/REC 00:0[1-9]/)).toBeVisible({ timeout: 15_000 })
      await window.getByRole('button', { name: 'Stop' }).click()
      await expect(window.getByRole('button', { name: /Start recording/ })).toBeVisible({ timeout: 60_000 })
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  test('record -> Stop -> save as WebM writes real bytes, shows the card, and joins recent videos', async () => {
    test.setTimeout(180_000)
    ensureScreenshots()
    const root = makeRoot('webm')
    const userDataDir = path.join(root, 'userData')
    mkdirSync(root, { recursive: true })
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      await stubShellReveal(app)
      await gotoRecordFromHome(window)
      await installToastLog(window)

      // Screen-only: no mic in this container, and WebM so the assertion
      // lands on the recorder's own output rather than on ffmpeg's.
      await window.getByRole('checkbox').nth(0).uncheck()
      await window.getByRole('checkbox').nth(2).uncheck()
      await window.getByRole('button', { name: 'Refresh sources' }).click()
      await expect(window.locator('img[alt]').first()).toBeVisible({ timeout: 20_000 })
      await window.getByRole('button', { name: /Start recording/ }).click()

      // Recording phase: the header swaps in, the elapsed clock runs, and the
      // live preview element is mounted.
      await expect(window.getByRole('button', { name: 'Stop' })).toBeVisible({ timeout: 30_000 })
      await expect(window.getByText(/REC 00:00/)).toBeVisible()
      await expect(window.locator('video')).toHaveCount(1)
      // T-143: and it shows the capture, not an empty area.
      await expect.poll(() => previewState(window, 'record-preview'), { timeout: 15_000 }).toEqual(LIVE)
      // The option cards are gone — the layout really switched phase.
      await expect(window.getByRole('button', { name: /Start recording/ })).toHaveCount(0)
      // The clock is driven by a real interval, not a static render.
      await expect(window.getByText(/REC 00:0[1-9]/)).toBeVisible({ timeout: 10_000 })
      await window.screenshot({ path: path.join(SCREENSHOTS, 'record-05-recording.png') })

      // A session temp file exists WHILE recording — the streaming save path
      // is writing chunks as they arrive rather than buffering in the renderer.
      expect(leftoverTemps(userDataDir).length).toBe(1)

      await window.getByRole('button', { name: 'Stop' }).click()

      // The saved file is the end state.
      await expect(window.getByRole('heading', { name: SAVED })).toBeVisible({ timeout: 60_000 })
      const outPath = onlyRecording(userDataDir)
      expect(outPath).toMatch(/recording_.*\.webm$/)
      expect(statSync(outPath).size).toBeGreaterThan(1000)

      const probe = await probeFile(outPath)
      expect(probe.format?.format_name).toContain('webm')
      const video = probe.streams?.find((s) => s.codec_type === 'video')
      expect(video).toBeDefined()
      expect(video?.width).toBeGreaterThan(0)
      // Screen-only was requested, so there must be no audio stream.
      expect(probe.streams?.some((s) => s.codec_type === 'audio')).toBe(false)

      // The card says it, so no toast repeats it on this page.
      expect((await readToastLog(window)).join(' | ')).not.toMatch(/Saved/)

      // The Show action reaches the shell with the file that was just written.
      await window.getByRole('button', { name: 'Show in folder', exact: true }).click()
      await expect.poll(() => readRevealCalls(app), { timeout: 15_000, intervals: [200] }).toEqual([outPath])

      // Back to idle, and the recording is in the same recent-videos bucket
      // the Video Studio importer reads.
      await expect(window.getByRole('button', { name: /Start recording/ })).toBeVisible({ timeout: 20_000 })
      await expect
        .poll(() => readConfig(userDataDir).recentFiles?.video ?? [], {
          timeout: 15_000,
          intervals: [200]
        })
        .toContain(outPath)

      // The streaming session's temp file was reaped by finalize.
      expect(leftoverTemps(userDataDir)).toEqual([])
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  test('record -> Esc -> save as MP4 runs the real convert and "Open in Video Studio" hands the file over', async () => {
    test.setTimeout(240_000)
    ensureScreenshots()
    const root = makeRoot('mp4save')
    const userDataDir = path.join(root, 'userData')
    mkdirSync(root, { recursive: true })
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      await gotoRecordFromHome(window)
      await installToastLog(window)

      await window.getByRole('checkbox').nth(0).uncheck()
      // MP4 stays checked — this run exercises the ffmpeg conversion branch.
      await expect(window.getByRole('checkbox').nth(2)).toBeChecked()
      await window.getByRole('button', { name: 'Refresh sources' }).click()
      await expect(window.locator('img[alt]').first()).toBeVisible({ timeout: 20_000 })
      await window.getByRole('button', { name: /Start recording/ }).click()
      await expect(window.getByRole('button', { name: 'Stop' })).toBeVisible({ timeout: 30_000 })
      await expect(window.getByText(/REC 00:0[1-9]/)).toBeVisible({ timeout: 10_000 })

      // T-72 rider: Escape-to-stop is a window-level binding and so is the
      // app-wide HotkeyOverlay's `?` — and /record's own shortcut table
      // advertises BOTH. Opening the overlay mid-take and pressing Escape
      // must dismiss the overlay only; on the unguarded build the same
      // keypress also ended the recording, so a user who opened the
      // shortcut list to check something lost the take to closing it.
      await window.keyboard.press('?')
      await expect(window.getByText('Press Esc or ? to close.')).toBeVisible({ timeout: 10_000 })
      await window.keyboard.press('Escape')
      await expect(window.getByRole('dialog')).toHaveCount(0)
      // Still recording: the phase never changed.
      await expect(window.getByRole('button', { name: 'Stop' })).toBeVisible()
      await expect(window.getByText(/Finishing up/)).toHaveCount(0)

      // Round 18 C's Esc binding — the only way the documented "Esc: Stop
      // recording" hotkey is proven to be wired.
      await window.keyboard.press('Escape')

      // The saving card is the conversion's own UI: progress bar + abort.
      await expect(window.getByText('Finishing up — converting to MP4…')).toBeVisible({
        timeout: 20_000
      })
      // T-88: Convert to MP4 is on, so the convert is the thing that can be
      // stopped — Discard is a live button here (and not in the WebM take).
      await expect(window.getByRole('button', { name: 'Discard recording' })).toBeEnabled()
      await window.screenshot({ path: path.join(SCREENSHOTS, 'record-06-saving.png') })

      await expect(window.getByRole('heading', { name: SAVED })).toBeVisible({ timeout: 120_000 })
      const outPath = onlyRecording(userDataDir)

      // ffmpeg really ran: h264 in an mp4 container, not a renamed webm.
      const probe = await probeFile(outPath)
      expect(probe.format?.format_name).toContain('mp4')
      const video = probe.streams?.find((s) => s.codec_type === 'video')
      expect(video?.codec_name).toBe('h264')

      // Open in Video Studio: load into the video store, then navigate. The
      // record -> clip handoff is the whole point of the button.
      await window.getByRole('button', { name: 'Open in Video Studio' }).click()
      await expect(window.locator('h1', { hasText: 'Video Studio' })).toBeVisible({ timeout: 30_000 })
      await expect(window.getByText(path.basename(outPath)).first()).toBeVisible({ timeout: 20_000 })
      await window.screenshot({ path: path.join(SCREENSHOTS, 'record-07-handoff.png') })

      expect(leftoverTemps(userDataDir)).toEqual([])
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  test('"Discard recording" kills the running convert, says so calmly, and leaves no file behind', async () => {
    test.setTimeout(240_000)
    ensureScreenshots()
    const root = makeRoot('abortsave')
    const userDataDir = path.join(root, 'userData')
    mkdirSync(root, { recursive: true })
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      await gotoRecordFromHome(window)
      await installToastLog(window)

      await window.getByRole('checkbox').nth(0).uncheck()
      await window.getByRole('button', { name: 'Refresh sources' }).click()
      await expect(window.locator('img[alt]').first()).toBeVisible({ timeout: 20_000 })
      await window.getByRole('button', { name: /Start recording/ }).click()
      await expect(window.getByRole('button', { name: 'Stop' })).toBeVisible({ timeout: 30_000 })

      // Long enough that the h264 encode of it is still running when the
      // Discard click lands. A 1 s take converts faster than Playwright can
      // click, which would make this test a coin flip.
      await expect(window.getByText(/REC 00:0[89]/)).toBeVisible({ timeout: 30_000 })
      await window.getByRole('button', { name: 'Stop' }).click()

      const bar = window.locator('div.bg-accent').first()
      await expect(window.getByText('Finishing up — converting to MP4…')).toBeVisible({
        timeout: 20_000
      })

      // Wait for the progress bar to leave its 2% floor. ffmpeg only emits
      // `out_time` while it is actually encoding, so a moving bar is proof
      // the child process is alive and there is something to cancel — that
      // is what makes the click deterministic rather than a race.
      await expect
        .poll(
          async () => {
            const style = (await bar.getAttribute('style')) ?? ''
            const m = /width:\s*(\d+)%/.exec(style)
            return m?.[1] ? Number(m[1]) : 0
          },
          { timeout: 60_000, intervals: [100] }
        )
        .toBeGreaterThan(2)
      await window.screenshot({ path: path.join(SCREENSHOTS, 'record-08-discard.png') })

      // T-108: a deliberate two-step. Dismissing the confirm leaves the
      // convert running.
      const asked = answerConfirms(window, [false, true])
      await window.getByRole('button', { name: 'Discard recording' }).click()
      await expect.poll(() => asked).toEqual(['Discard this recording?'])
      await expect(window.getByText('Finishing up — converting to MP4…')).toBeVisible()
      await window.getByRole('button', { name: 'Discard recording' }).click()

      // T-44: the calm copy, and the trash icon that proves it came through
      // the neutral `toast(...)` branch rather than `toast.error` — the
      // error variant renders react-hot-toast's own <div> icon, never this
      // path. Asserted live, before the toast auto-dismisses.
      await expect(
        window
          .locator('div:has(> [role="status"])')
          .filter({ hasText: 'Recording discarded' })
          .locator('path[d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"]')
      ).toBeVisible({ timeout: 60_000 })

      // The convert really died: the phase returns to idle, the streaming
      // temp file is reaped, and nothing joins recents.
      await expect(window.getByRole('button', { name: /Start recording/ })).toBeVisible({
        timeout: 60_000
      })
      expect(leftoverTemps(userDataDir)).toEqual([])
      expect(readConfig(userDataDir).recentFiles?.video ?? []).toEqual([])

      // T-44: the half-written mp4 ffmpeg was killed midway through is GONE
      // from the recordings folder. It was never
      // playable — the kill lands long before the moov atom — so leaving it
      // there handed the user a file with their chosen name that no player
      // could open.
      expect(savedRecordings(userDataDir)).toEqual([])

      // And the message is the discard branch's own copy, with none of the
      // raw IPC / ffmpeg vocabulary the rejected invoke used to leak
      // ("Error invoking remote method 'recording:finalize': ...
      // convert-to-mp4 exit signal SIGKILL: <stderr tail>"). A deliberate
      // cancel is not a crash, and it must not read like one.
      const toasts = (await readToastLog(window)).join(' | ')
      expect(toasts).toContain('Recording discarded')
      expect(toasts).not.toMatch(/Error invoking remote method|convert-to-mp4 exit|SIGKILL/)
      expect(toasts).not.toMatch(/Save failed/)
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  test('a failed auto-save keeps the take: Retry, "Save as…" or Discard, even after leaving the page (T-108, T-130)', async () => {
    test.setTimeout(180_000)
    ensureScreenshots()
    const root = makeRoot('cancel')
    const userDataDir = path.join(root, 'userData')
    const outPath = path.join(root, 'second-try.webm')
    const { folder } = seedBlockedFolder(root, userDataDir)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      await stubSaveDialog(app, null)
      await gotoRecordFromHome(window)
      await installToastLog(window)

      await window.getByRole('checkbox').nth(2).uncheck()
      await startScreenTake(window)
      await window.keyboard.press('Escape')

      await expect(window.getByText(NOT_SAVED)).toBeVisible({ timeout: 60_000 })
      // The double-Esc that used to delete the take: the dialog closed, and a
      // further Esc on the card does nothing to it.
      await window.keyboard.press('Escape')
      expect(leftoverTemps(userDataDir)).toHaveLength(1)
      // Stop asked nothing.
      expect(await readSaveDialogTitles(app)).toEqual([])
      expect(existsSync(folder)).toBe(false)
      expect((await readToastLog(window)).join(' | ')).not.toContain('Recording discarded')
      await expect(window.getByRole('button', { name: /Start recording/ })).toHaveCount(0)
      await window.screenshot({ path: path.join(SCREENSHOTS, 'record-14-kept.png') })

      // Closing "Save as…" is "not now": the card stays, with its reason.
      await window.getByRole('button', { name: 'Save as…' }).click()
      await expect.poll(() => readSaveDialogTitles(app)).toEqual(['Save recording'])
      await expect(window.getByRole('button', { name: 'Retry' })).toBeVisible()
      expect(leftoverTemps(userDataDir)).toHaveLength(1)

      // Discard asks first, and "Cancel" keeps the take.
      const asked = answerConfirms(window, [false])
      await window.getByRole('button', { name: 'Discard recording' }).click()
      await expect.poll(() => asked).toEqual(['Discard this recording?'])
      await expect(window.getByText(NOT_SAVED)).toBeVisible()
      expect(leftoverTemps(userDataDir)).toHaveLength(1)

      // Leaving the page does not orphan it.
      await window.getByRole('link', { name: 'Home' }).click()
      await expect(window.locator('h1', { hasText: 'imagii' })).toBeVisible({ timeout: 15_000 })
      await window.getByRole('link', { name: /Record/ }).first().click()
      await expect(window.getByText(NOT_SAVED)).toBeVisible({ timeout: 15_000 })

      await stubSaveDialog(app, outPath)
      await window.getByRole('button', { name: 'Save as…' }).click()
      await expect
        .poll(() => (existsSync(outPath) ? statSync(outPath).size : 0), {
          timeout: 60_000,
          intervals: [250]
        })
        .toBeGreaterThan(1000)
      await expect(window.getByRole('button', { name: /Start recording/ })).toBeVisible({
        timeout: 20_000
      })
      expect(leftoverTemps(userDataDir)).toEqual([])
      // T-108: the remux wrote a duration, so Video Studio can open the file.
      expect(Number((await probeFile(outPath)).format?.duration)).toBeGreaterThan(0.5)
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  test('a WebM take: the card says "saving", has nothing to stop, and Discard is off (T-88)', async () => {
    test.setTimeout(180_000)
    ensureScreenshots()
    const root = makeRoot('webmcard')
    const userDataDir = path.join(root, 'userData')
    mkdirSync(root, { recursive: true })
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      // Hold the save for 6 s so the saving card can be read.
      await app.evaluate(({ ipcMain }) => {
        type Handler = (...args: unknown[]) => unknown
        const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })
          ._invokeHandlers
        const real = handlers.get('recording:finalize') as Handler
        handlers.set('recording:finalize', async (...args) => {
          await new Promise((r) => setTimeout(r, 6_000))
          return real(...args)
        })
      })
      await gotoRecordFromHome(window)
      await installToastLog(window)

      await window.getByRole('checkbox').nth(0).uncheck()
      await window.getByRole('checkbox').nth(2).uncheck() // WebM: nothing converts
      await window.getByRole('button', { name: 'Refresh sources' }).click()
      await expect(window.locator('img[alt]').first()).toBeVisible({ timeout: 20_000 })
      await window.getByRole('button', { name: /Start recording/ }).click()
      await expect(window.getByRole('button', { name: 'Stop' })).toBeVisible({ timeout: 30_000 })
      await expect(window.getByText(/REC 00:0[1-9]/)).toBeVisible({ timeout: 10_000 })
      await window.getByRole('button', { name: 'Stop' }).click()

      const card = window.locator('div.card', { hasText: 'Finishing up' })
      // It says what is happening — saving — and never "converting": with
      // Convert to MP4 off nothing converts (the old line said "converting and
      // writing to disk…" regardless).
      await expect(card.getByText('Finishing up — saving to disk…')).toBeVisible({ timeout: 20_000 })
      await expect(window.getByText(/convert/i)).toHaveCount(0)
      // The one step that reports progress is the convert, so there is no bar
      // to sit on its 2% floor.
      await expect(card.locator('div.bg-accent')).toHaveCount(0)
      // "Discard recording" used to be live here and do nothing at all. It is
      // off, with the reason on screen.
      await expect(card.getByRole('button', { name: 'Discard recording' })).toBeDisabled()
      await expect(
        card.getByText('Saving a WebM only takes a moment, so there is nothing to stop.')
      ).toBeVisible()
      await window.screenshot({ path: path.join(SCREENSHOTS, 'record-13-webm-saving.png') })

      // And the save still completes: the file lands.
      await expect(window.getByRole('heading', { name: SAVED })).toBeVisible({ timeout: 60_000 })
      expect(statSync(onlyRecording(userDataDir)).size).toBeGreaterThan(1000)
      await expect(window.getByRole('button', { name: /Start recording/ })).toBeVisible({
        timeout: 20_000
      })
      expect(leftoverTemps(userDataDir)).toEqual([])
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  test('a save that comes back as the cancel sentinel is a discard, not "Save failed" (T-88)', async () => {
    test.setTimeout(180_000)
    const root = makeRoot('sentinel')
    const userDataDir = path.join(root, 'userData')
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      // Main answers a discard with null today (T-44), so the rejection form of
      // the same fact cannot be reached by clicking. Replace the handler IN
      // MAIN with one that rejects the way the runners do — the shared
      // sentinel message — and let the renderer's real catch decide. Electron
      // wraps the rejection in "Error invoking remote method …" on the way
      // across, exactly as it would for the real thing.
      await app.evaluate(({ ipcMain }) => {
        ipcMain.removeHandler('recording:finalize')
        ipcMain.handle('recording:finalize', async () => {
          throw new Error('imagii:cancelled')
        })
      })
      await gotoRecordFromHome(window)
      await installToastLog(window)

      await window.getByRole('checkbox').nth(0).uncheck()
      await window.getByRole('button', { name: 'Refresh sources' }).click()
      await expect(window.locator('img[alt]').first()).toBeVisible({ timeout: 20_000 })
      await window.getByRole('button', { name: /Start recording/ }).click()
      await expect(window.getByRole('button', { name: 'Stop' })).toBeVisible({ timeout: 30_000 })
      await expect(window.getByText(/REC 00:0[1-9]/)).toBeVisible({ timeout: 10_000 })
      await window.getByRole('button', { name: 'Stop' }).click()

      // The calm line, in the neutral kind (the trash icon is the discard
      // branch's own; a toast.error draws react-hot-toast's red cross instead).
      await expect(
        window
          .locator('div:has(> [role="status"])')
          .filter({ hasText: 'Recording discarded' })
          .locator('path[d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"]')
      ).toBeVisible({ timeout: 60_000 })
      const toasts = (await readToastLog(window)).join(' | ')
      expect(toasts).not.toMatch(/imagii:cancelled|Save failed|Error invoking remote method/)

      // Back to idle, and the session the stubbed handler never finalized was
      // abandoned by the catch, so nothing is stranded on disk.
      await expect(window.getByRole('button', { name: /Start recording/ })).toBeVisible({
        timeout: 20_000
      })
      await expect.poll(() => leftoverTemps(userDataDir), { timeout: 15_000 }).toEqual([])
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  test('a convert that really crashes says so in plain words and keeps the take to retry (T-108)', async () => {
    test.setTimeout(240_000)
    const root = makeRoot('convertcrash')
    const userDataDir = path.join(root, 'userData')
    // A folder that does not exist. ffmpeg cannot open the output, exits
    // non-zero, and the crash branch runs for real — no fault injection, no
    // mocked convert: the same rejection a corrupt take or a full disk
    // produces. (The half-written-file half of T-59 is driven at the unit
    // layer, in src/main/ipc/recordingCancel.test.ts, where the convert can
    // be made to write bytes and THEN fail.)
    const outPath = path.join(root, 'nope', 'crashed.mp4')
    const { folder, unblock } = seedBlockedFolder(root, userDataDir)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      await stubSaveDialog(app, outPath)
      await stubShellReveal(app)
      await gotoRecordFromHome(window)
      await installToastLog(window)

      await window.getByRole('checkbox').nth(0).uncheck()
      // MP4 stays ticked — the convert is the thing under test.
      await expect(window.getByRole('checkbox').nth(2)).toBeChecked()
      await window.getByRole('button', { name: 'Refresh sources' }).click()
      await expect(window.locator('img[alt]').first()).toBeVisible({ timeout: 20_000 })
      await window.getByRole('button', { name: /Start recording/ }).click()
      await expect(window.getByRole('button', { name: 'Stop' })).toBeVisible({ timeout: 30_000 })
      await expect(window.getByText(/REC 00:0[1-9]/)).toBeVisible({ timeout: 10_000 })
      await window.getByRole('button', { name: 'Stop' }).click()

      // T-108: the failure names the take's path and leaves the user holding
      // it, with Retry and Show in folder.
      await expect
        .poll(async () => (await readToastLog(window)).join(' | '), {
          timeout: 90_000,
          intervals: [200]
        })
        .toContain("Couldn't save the recording (that folder isn't there)")

      const temps = leftoverTemps(userDataDir)
      expect(temps).toHaveLength(1)
      const kept = path.join(recordingsDir(userDataDir), temps[0] as string)
      const toasts = (await readToastLog(window)).join(' | ')
      expect(toasts).toContain(`The take is safe at ${kept}.`)
      expect(toasts).not.toMatch(/Error invoking remote method/)
      expect(toasts).not.toMatch(/convert-to-mp4 exit/)
      expect(toasts).not.toMatch(/libx264|yuv420p|movflags|No such file or directory/)
      expect(toasts).not.toContain('Recording discarded')
      expect(toasts).not.toMatch(/Saved \d/)
      await expect(window.getByText(NOT_SAVED)).toBeVisible()
      expect(existsSync(folder)).toBe(false)
      expect(readConfig(userDataDir).recentFiles?.video ?? []).toEqual([])
      await window.screenshot({ path: path.join(SCREENSHOTS, 'record-15-failed.png') })

      await window.getByRole('button', { name: 'Show in folder', exact: true }).click()
      await expect.poll(() => readRevealCalls(app), { timeout: 15_000 }).toEqual([kept])

      // "Save as…" into a folder that does not exist: the convert itself dies.
      await window.getByRole('button', { name: 'Save as…' }).click()
      await expect
        .poll(async () => (await readSaveDialogTitles(app)).length, { timeout: 15_000 })
        .toBe(1)
      await expect(window.getByText(NOT_SAVED)).toBeVisible({ timeout: 90_000 })
      expect(existsSync(outPath)).toBe(false)

      // Retry, with the way to the recordings folder cleared.
      unblock()
      await window.getByRole('button', { name: 'Retry' }).click()
      await expect(window.getByRole('heading', { name: SAVED })).toBeVisible({ timeout: 90_000 })
      const good = path.join(folder, readdirSync(folder)[0] as string)
      expect((await probeFile(good)).format?.format_name).toContain('mp4')
      expect(leftoverTemps(userDataDir)).toEqual([])
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  // ------------------------------------------------------------------
  // 5. The capture-phase HomeLink intercept
  // ------------------------------------------------------------------

  test('leaving mid-recording is intercepted: dismissing the confirm keeps the take rolling', async () => {
    test.setTimeout(180_000)
    const root = makeRoot('homelink')
    const userDataDir = path.join(root, 'userData')
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      await gotoRecordFromHome(window)

      // Capture the confirm's own copy AND answer it. Playwright auto-dismisses
      // when no handler is registered, which is the "Cancel keeps recording"
      // branch — registering explicitly makes the copy assertable.
      const dialogMessages: string[] = []
      window.on('dialog', (d) => {
        dialogMessages.push(d.message())
        void d.dismiss()
      })

      await window.getByRole('checkbox').nth(0).uncheck()
      await window.getByRole('checkbox').nth(2).uncheck()
      await window.getByRole('button', { name: 'Refresh sources' }).click()
      await expect(window.locator('img[alt]').first()).toBeVisible({ timeout: 20_000 })
      await window.getByRole('button', { name: /Start recording/ }).click()
      await expect(window.getByRole('button', { name: 'Stop' })).toBeVisible({ timeout: 30_000 })

      // Click Home WHILE recording. The capture-phase handler must swallow the
      // router Link's click before it navigates.
      await window.getByRole('link', { name: 'Home' }).click()

      await expect
        .poll(() => dialogMessages.join(' | '), { timeout: 15_000, intervals: [200] })
        .toBe(
          'A recording is in progress. Stop and save it before leaving? (Cancel keeps recording.)'
        )

      // Dismissed -> still on /record, still recording, take intact.
      await expect(window.locator('h1', { hasText: 'Record' })).toBeVisible()
      await expect(window.getByRole('button', { name: 'Stop' })).toBeVisible()
      await expect(window.getByText(/REC \d\d:\d\d/)).toBeVisible()
      await expect(window.locator('h1', { hasText: 'imagii' })).toHaveCount(0)

      // Stop it properly. A real second first: a stop before the first chunk
      // records nothing.
      await expect(window.getByText(/REC 00:0[1-9]/)).toBeVisible({ timeout: 15_000 })
      await window.getByRole('button', { name: 'Stop' }).click()
      await expect(window.getByRole('heading', { name: SAVED })).toBeVisible({ timeout: 60_000 })

      // And the intercept is recording-phase only: back at idle the same link
      // navigates without a confirm.
      const before = dialogMessages.length
      await window.getByRole('link', { name: 'Home' }).click()
      await expect(window.locator('h1', { hasText: 'imagii' })).toBeVisible({ timeout: 15_000 })
      expect(dialogMessages.length).toBe(before)
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  // ------------------------------------------------------------------
  // 6. T-108: setup, the capture ending, and quitting
  // ------------------------------------------------------------------

  test('Start is off while setting up, asks for a gameplay bitrate, and a closed window stops the take (T-108)', async () => {
    test.setTimeout(180_000)
    const root = makeRoot('ended')
    const userDataDir = path.join(root, 'userData')
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      await gotoRecordFromHome(window)
      await installToastLog(window)
      // Slow the screen grab down, keep its stream, and record what each
      // MediaRecorder was asked for. The capture itself is real.
      await window.evaluate(() => {
        const g = window as unknown as {
          __screens: MediaStream[]
          __recorderOptions: MediaRecorderOptions[]
        }
        g.__screens = []
        g.__recorderOptions = []
        const md = navigator.mediaDevices
        const real = md.getUserMedia.bind(md)
        md.getUserMedia = async (c?: MediaStreamConstraints) => {
          await new Promise((r) => setTimeout(r, 1500))
          const stream = await real(c)
          g.__screens.push(stream)
          return stream
        }
        const Real = window.MediaRecorder
        window.MediaRecorder = class extends Real {
          constructor(stream: MediaStream, options?: MediaRecorderOptions) {
            super(stream, options)
            g.__recorderOptions.push(options ?? {})
          }
        }
      })

      await window.getByRole('checkbox').nth(0).uncheck()
      await window.getByRole('button', { name: 'Refresh sources' }).click()
      await expect(window.locator('img[alt]').first()).toBeVisible({ timeout: 20_000 })
      const start = window.getByRole('button', { name: /Start recording/ })
      await start.click()
      await expect(start).toBeDisabled({ timeout: 1000 })
      await expect(window.getByRole('button', { name: 'Stop' })).toBeVisible({ timeout: 30_000 })
      expect(leftoverTemps(userDataDir)).toHaveLength(1)

      const asked = await window.evaluate(() => {
        const g = window as unknown as {
          __screens: MediaStream[]
          __recorderOptions: MediaRecorderOptions[]
        }
        const { width, height, frameRate } = g.__screens[0]!.getVideoTracks()[0]!.getSettings()
        return { width, height, frameRate, bits: g.__recorderOptions[0]?.videoBitsPerSecond }
      })
      expect(asked.bits).toBe(recordingBitrate(asked.width, asked.height, asked.frameRate))

      await expect(window.getByText(/REC 00:0[1-9]/)).toBeVisible({ timeout: 10_000 })
      // What Chromium fires when the captured window goes away.
      await window.evaluate(() => {
        const g = window as unknown as { __screens: MediaStream[] }
        g.__screens[0]!.getVideoTracks()[0]!.dispatchEvent(new Event('ended'))
      })
      await expect
        .poll(async () => (await readToastLog(window)).join(' | '), { timeout: 15_000 })
        .toContain('The window you were recording closed — recording stopped')
      await expect(window.getByRole('heading', { name: SAVED })).toBeVisible({ timeout: 60_000 })
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  test('closing or quitting with an unsaved take asks first, and Keep recording keeps it (T-108)', async () => {
    test.setTimeout(180_000)
    const root = makeRoot('quit')
    const userDataDir = path.join(root, 'userData')
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    let closed = false
    try {
      const window = await app.firstWindow()
      await stubSaveDialog(app, null)
      await gotoRecordFromHome(window)
      await startScreenTake(window)

      // The native box is main's; it is answered "Keep recording" here.
      await app.evaluate(({ dialog }) => {
        const g = globalThis as unknown as { __quitAsks: string[] }
        g.__quitAsks = []
        ;(dialog as unknown as { showMessageBoxSync: unknown }).showMessageBoxSync = (
          ...args: unknown[]
        ) => {
          g.__quitAsks.push((args[args.length - 1] as { message: string }).message)
          return 1
        }
      })
      const asks = (): Promise<string[]> =>
        app.evaluate(() => (globalThis as unknown as { __quitAsks: string[] }).__quitAsks)
      const ASK = 'A recording is in progress. Quit and discard it?'

      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close())
      await expect.poll(asks).toEqual([ASK])
      await app.evaluate(({ app: electronApp }) => electronApp.quit())
      await expect.poll(asks).toEqual([ASK, ASK])

      // Still there, still recording.
      await expect(window.getByRole('button', { name: 'Stop' })).toBeVisible()
      expect(leftoverTemps(userDataDir)).toHaveLength(1)

      await app.evaluate(({ dialog }) => {
        ;(dialog as unknown as { showMessageBoxSync: unknown }).showMessageBoxSync = () => 0
      })
      const gone = app.waitForEvent('close')
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close())
      await gone
      closed = true
      expect(leftoverTemps(userDataDir)).toEqual([])
    } finally {
      if (!closed) await app.close()
      cleanup(root)
    }
  })

  test('a disk that fills mid-take stops the recording and keeps what was captured (T-108)', async () => {
    test.setTimeout(180_000)
    const root = makeRoot('midfail')
    const userDataDir = path.join(root, 'userData')
    mkdirSync(root, { recursive: true })
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      // The first two chunks reach the real handler; the third finds the disk full.
      await app.evaluate(({ ipcMain }) => {
        type Handler = (...args: unknown[]) => unknown
        const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })
          ._invokeHandlers
        const real = handlers.get('recording:appendChunk') as Handler
        let calls = 0
        handlers.set('recording:appendChunk', (...args) => {
          if (++calls > 2) throw new Error('ENOSPC: no space left on device, write')
          return real(...args)
        })
      })
      await gotoRecordFromHome(window)
      await window.getByRole('checkbox').nth(0).uncheck()
      await window.getByRole('checkbox').nth(2).uncheck()
      await window.getByRole('button', { name: 'Refresh sources' }).click()
      await expect(window.locator('img[alt]').first()).toBeVisible({ timeout: 20_000 })
      await window.getByRole('button', { name: /Start recording/ }).click()

      await expect(window.getByText(NOT_SAVED)).toBeVisible({ timeout: 60_000 })
      await expect(
        window.getByText(/Recording stopped early\. Your disk is full\..*What was captured is safe at/).first()
      ).toBeVisible()
      expect(leftoverTemps(userDataDir)).toHaveLength(1)

      await window.getByRole('button', { name: 'Retry' }).click()
      await expect(window.getByRole('heading', { name: SAVED })).toBeVisible({ timeout: 60_000 })
      expect((await probeFile(onlyRecording(userDataDir))).streams?.some((x) => x.codec_type === 'video')).toBe(true)
      expect(leftoverTemps(userDataDir)).toEqual([])
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  // ------------------------------------------------------------------
  // 7. T-130: recordings save themselves, and the card keeps them to hand
  // ------------------------------------------------------------------

  test('Stop saves straight into the recordings folder with no dialog, and the card carries it on (T-130)', async () => {
    test.setTimeout(240_000)
    ensureScreenshots()
    const root = makeRoot('autosave')
    const userDataDir = path.join(root, 'userData')
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      await stubSaveDialog(app, null)
      await stubShellReveal(app)
      await gotoRecordFromHome(window)
      // Nothing recorded yet: no card.
      await expect(window.getByRole('heading', { name: 'Last recording' })).toHaveCount(0)

      await startScreenTake(window)
      await window.getByRole('button', { name: 'Stop' }).click()

      await expect(window.getByRole('heading', { name: 'Recording saved' })).toBeVisible({
        timeout: 90_000
      })
      const files = savedRecordings(userDataDir)
      expect(files).toHaveLength(1)
      expect(files[0]).toMatch(/^recording_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}\.mp4$/)
      const saved = path.join(libraryDir(userDataDir), files[0] as string)
      expect((await probeFile(saved)).format?.format_name).toContain('mp4')
      expect(await readSaveDialogTitles(app)).toEqual([])
      const card = window.locator('div.card', { hasText: 'Recording saved' })
      await expect(card.getByText(path.resolve(saved), { exact: true })).toBeVisible()
      expect(leftoverTemps(userDataDir)).toEqual([])
      // On with the show: the next take is one click away.
      await expect(window.getByRole('button', { name: /Start recording/ })).toBeVisible()
      await window.screenshot({ path: path.join(SCREENSHOTS, 'record-16-saved.png') })

      await card.getByRole('button', { name: 'Show in folder' }).click()
      await expect.poll(() => readRevealCalls(app)).toEqual([path.resolve(saved)])

      // Rename: a taken name is refused and nothing is replaced.
      const other = path.join(libraryDir(userDataDir), 'keep-me.mp4')
      writeFileSync(other, 'not mine to overwrite')
      utimesSync(other, new Date(0), new Date(0))
      await card.getByRole('button', { name: 'Rename…' }).click()
      await window.getByRole('textbox', { name: 'New name' }).fill('keep-me')
      await window.getByRole('button', { name: 'Rename', exact: true }).click()
      await expect(
        window.getByText('There is already a recording called keep-me.mp4 there.', { exact: false })
      ).toBeVisible()
      expect(readFileSync(other, 'utf8')).toBe('not mine to overwrite')

      await card.getByRole('button', { name: 'Rename…' }).click()
      await window.getByRole('textbox', { name: 'New name' }).fill('clutch play')
      await window.getByRole('button', { name: 'Rename', exact: true }).click()
      let renamed = path.join(libraryDir(userDataDir), 'clutch play.mp4')
      await expect(card.getByText(path.resolve(renamed), { exact: true })).toBeVisible()
      expect(existsSync(renamed)).toBe(true)
      expect(existsSync(saved)).toBe(false)
      await expect
        .poll(() => readConfig(userDataDir).recentFiles?.video ?? [])
        .toEqual([path.resolve(renamed)])

      await card.getByRole('button', { name: 'Open in Video Studio' }).click()
      await expect(window.locator('h1', { hasText: 'Video Studio' })).toBeVisible({ timeout: 30_000 })
      await expect(window.getByText('clutch play.mp4').first()).toBeVisible({ timeout: 20_000 })

      // Back on Record it is the Last recording.
      await window.getByRole('link', { name: 'Home' }).click()
      await window.getByRole('link', { name: /Record/ }).first().click()
      const last = window.locator('div.card', { hasText: 'Last recording' })
      await expect(last.getByText('clutch play.mp4', { exact: true })).toBeVisible({ timeout: 15_000 })
      await expect(last.getByRole('button', { name: 'Save as…' })).toHaveCount(0)
      await stubShellReveal(app)
      await last.getByRole('button', { name: 'Show in folder' }).click()
      await expect.poll(() => readRevealCalls(app)).toEqual([path.resolve(renamed)])
      // A rename from here keeps it the Last recording, and Video Studio,
      // which has it open, follows the file.
      await last.getByRole('button', { name: 'Rename…' }).click()
      await window.getByRole('textbox', { name: 'New name' }).fill('ace')
      await window.getByRole('button', { name: 'Rename', exact: true }).click()
      await expect(last.getByText('ace.mp4', { exact: true })).toBeVisible()
      renamed = path.join(libraryDir(userDataDir), 'ace.mp4')
      await last.getByRole('button', { name: 'Open in Video Studio' }).click()
      await expect(window.getByText('ace.mp4').first()).toBeVisible({ timeout: 20_000 })
      await expect(window.getByRole('dialog')).toHaveCount(0)
      await window.getByRole('link', { name: 'Home' }).click()
      await window.getByRole('link', { name: /Record/ }).first().click()
      await expect(last).toBeVisible({ timeout: 15_000 })
      await window.screenshot({ path: path.join(SCREENSHOTS, 'record-17-last.png') })

      // Deleted outside imagii: coming back to the window notices.
      rmSync(renamed)
      rmSync(other)
      await window.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(window.getByRole('heading', { name: 'Last recording' })).toHaveCount(0)
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  test('"Change…" moves the recordings folder, and "Save as…" moves the saved file (T-130)', async () => {
    test.setTimeout(180_000)
    const root = makeRoot('folder')
    const userDataDir = path.join(root, 'userData')
    const picked = path.join(root, 'picked')
    const elsewhere = path.join(root, 'elsewhere', 'moved.webm')
    mkdirSync(picked, { recursive: true })
    mkdirSync(path.dirname(elsewhere), { recursive: true })
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      await app.evaluate(({ dialog }, dir) => {
        ;(dialog as unknown as { showOpenDialog: unknown }).showOpenDialog = async () => ({
          canceled: false,
          filePaths: [dir]
        })
      }, picked)
      await gotoRecordFromHome(window)
      await window.getByRole('button', { name: 'Change…' }).click()
      await expect(window.getByText(path.resolve(picked), { exact: true })).toBeVisible()
      await expect
        .poll(() => readConfig(userDataDir).recordings?.outputDir)
        .toBe(picked)

      await window.getByRole('checkbox').nth(2).uncheck()
      await startScreenTake(window)
      await window.getByRole('button', { name: 'Stop' }).click()
      const card = window.locator('div.card', { hasText: 'Recording saved' })
      await expect(card).toBeVisible({ timeout: 60_000 })
      expect(readdirSync(picked)).toHaveLength(1)

      // Closing the dialog leaves the file where it is.
      await stubSaveDialog(app, null)
      await card.getByRole('button', { name: 'Save as…' }).click()
      await expect.poll(() => readSaveDialogTitles(app)).toEqual(['Save recording as'])
      expect(readdirSync(picked)).toHaveLength(1)

      await stubSaveDialog(app, elsewhere)
      await card.getByRole('button', { name: 'Save as…' }).click()
      await expect(card.getByText(path.resolve(elsewhere), { exact: true })).toBeVisible()
      expect(readdirSync(picked)).toEqual([])
      expect((await probeFile(elsewhere)).streams?.some((x) => x.codec_type === 'video')).toBe(true)
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  test('a save that finishes after you left says so in a toast that opens the file (T-130)', async () => {
    test.setTimeout(180_000)
    const root = makeRoot('away')
    const userDataDir = path.join(root, 'userData')
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      await app.evaluate(({ ipcMain }) => {
        type Handler = (...args: unknown[]) => unknown
        const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })
          ._invokeHandlers
        const real = handlers.get('recording:finalize') as Handler
        handlers.set('recording:finalize', async (...args) => {
          await new Promise((r) => setTimeout(r, 4_000))
          return real(...args)
        })
      })
      await gotoRecordFromHome(window)
      await window.getByRole('checkbox').nth(2).uncheck()
      await startScreenTake(window)
      await window.getByRole('button', { name: 'Stop' }).click()
      await window.getByRole('link', { name: 'Home' }).click()

      await expect(window.getByText('Saved the recording')).toBeVisible({ timeout: 60_000 })
      const saved = onlyRecording(userDataDir)
      await window.getByRole('button', { name: 'Open in Video Studio' }).click()
      await expect(window.locator('h1', { hasText: 'Video Studio' })).toBeVisible({ timeout: 30_000 })
      await expect(window.getByText(path.basename(saved)).first()).toBeVisible({ timeout: 20_000 })
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  test('global keys drop markers and stop the take; Video Studio makes the clips (T-132)', async () => {
    test.setTimeout(240_000)
    ensureScreenshots()
    const root = makeRoot('hotkeys')
    const userDataDir = path.join(root, 'userData')
    seedUserData(userDataDir, SEED)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      await captureHotkeys(app)
      await gotoRecordFromHome(window)
      await expect(window.getByText(/Ctrl\+Shift\+F9 stops, Ctrl\+Shift\+F8 drops/)).toBeVisible()
      expect(await heldHotkeys(app)).toEqual([false, false])

      await startScreenTake(window)
      expect(await heldHotkeys(app)).toEqual([true, true])
      await expect(window.getByRole('alert')).toHaveCount(0)
      await pressHotkey(app, 'Ctrl+Shift+F8')
      await expect(window.getByText('1 marker so far.', { exact: false })).toBeVisible()
      // Far enough apart that the two clips do not overlap.
      await expect(window.getByText(/REC 00:23/)).toBeVisible({ timeout: 40_000 })
      await pressHotkey(app, 'Ctrl+Shift+F8')
      await expect(window.getByText('2 markers so far.', { exact: false })).toBeVisible()
      await window.screenshot({ path: path.join(SCREENSHOTS, 'record-19-markers.png') })
      await pressHotkey(app, 'Ctrl+Shift+F9')

      const card = window.locator('div.card', { hasText: 'Recording saved' })
      await expect(card).toBeVisible({ timeout: 120_000 })
      expect(await heldHotkeys(app)).toEqual([false, false])
      const files = savedRecordings(userDataDir)
      const video = files.find((f) => f.endsWith('.mp4')) as string
      expect(files).toEqual([video, `${video}.markers.json`])
      const sidecar = JSON.parse(
        readFileSync(path.join(libraryDir(userDataDir), `${video}.markers.json`), 'utf8')
      ) as { version: number; markers: number[] }
      expect(sidecar.version).toBe(1)
      expect(sidecar.markers).toHaveLength(2)
      expect((sidecar.markers[1] as number) - (sidecar.markers[0] as number)).toBeGreaterThan(20)

      await card.getByRole('button', { name: 'Open in Video Studio' }).click()
      const offer = window.getByRole('button', { name: 'Make clips from 2 markers' })
      await expect(offer).toBeVisible({ timeout: 30_000 })
      await window.screenshot({ path: path.join(SCREENSHOTS, 'record-20-offer.png') })
      await offer.click()
      await expect(window.getByRole('heading', { name: 'Clips (2)', exact: true })).toBeVisible()
      await expect(window.getByRole('textbox', { name: 'Rename clip Marker 1' })).toBeVisible()
      await expect(window.getByRole('textbox', { name: 'Rename clip Marker 2' })).toBeVisible()
      await expect(offer).toHaveCount(0)

      // One undo step takes both away and brings the offer back.
      await window.getByRole('button', { name: 'Undo' }).click()
      await expect(window.getByRole('heading', { name: 'Clips (1)', exact: true })).toBeVisible()
      await expect(window.getByRole('textbox', { name: 'Rename clip Clip 1' })).toBeVisible()
      await expect(offer).toBeVisible()
    } finally {
      await app.close()
      cleanup(root)
    }
  })

  test('a hotkey another app holds is named while recording, and the other is freed on Stop (T-132)', async () => {
    test.setTimeout(180_000)
    const root = makeRoot('taken')
    const userDataDir = path.join(root, 'userData')
    seedBlockedFolder(root, userDataDir)

    const app = await launchApp(userDataDir)
    try {
      const window = await app.firstWindow()
      // Ends with a kept take: this also answers the native quit confirm.
      await stubSaveDialog(app, null)
      await captureHotkeys(app, ['Ctrl+Shift+F9'])
      await gotoRecordFromHome(window)
      await startScreenTake(window)
      await expect(window.getByRole('alert')).toHaveText(
        'Ctrl+Shift+F9 is taken by another app, so the stop hotkey is off. Use the Stop button.'
      )
      expect(await heldHotkeys(app)).toEqual([false, true])
      await window.getByRole('button', { name: 'Stop' }).click()
      // The save fails here, so the take is kept, and the key is already free.
      await expect(window.getByText(NOT_SAVED)).toBeVisible({ timeout: 90_000 })
      expect(await heldHotkeys(app)).toEqual([false, false])
    } finally {
      await app.close()
      cleanup(root)
    }
  })
})
