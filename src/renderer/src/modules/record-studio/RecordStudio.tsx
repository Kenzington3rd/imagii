import { ProgressBar } from '../../components/ProgressBar'
import { useCallback, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { useNavigate } from 'react-router-dom'
import { create } from 'zustand'
import { HomeLink } from '../../components/HomeLink'
import { Icon } from '../../components/Icon'
import { OutputDirLabel } from '../../components/OutputDirLabel'
import { expandFilenameTemplate } from '@shared/filename'
import { hasDialogClaim } from '../../hooks/useFocusTrap'
import { PanelHeader } from '../../components/PanelHeader'
import { useRecentFiles } from '../../hooks/useRecentFiles'
import { confirmReplaceWork } from '../../lib/replaceWork'
import { useVideoStore } from '../video-studio/store/videoStore'
import type { RecordingHotkeys, RecordingSource } from '@shared/workspace'
import { DEFAULT_HOTKEYS } from '@shared/markers'
import { countOf } from '@shared/plural'
import { isCancelledError } from '@shared/cancel'
import { recordingBitrate } from '@shared/recordingBitrate'
import { ipcErrorMessage } from '@shared/ipcError'
import { ERROR_TOAST_MS, userFacingError } from '@shared/userFacingError'
import { reportFailure } from '../../lib/reportFailure'
import { toastSaved } from '../../lib/savedToast'
import { startCompositor, type CompositorHandle, type WebcamCorner } from './compositor'
import { noDeviceHint, reconcileDeviceId, scanDevices, type DeviceOption } from './devices'
import { keptCard, saveCard } from './saveCard'
import { formatElapsed, RecordingCard } from './RecordingCard'

type Phase = 'idle' | 'recording' | 'saving'

/**
 * T-108: a take that is recorded but not yet saved or discarded. It lives
 * outside the component so leaving /record (or a save finishing after you
 * left) never strands it: the card is there when you come back.
 */
interface PendingTake {
  sessionId: string
  /** Where main is holding it. */
  path: string
  durationMs: number
  saving: boolean
  /** Why the last save failed, or null. */
  error: string | null
}

// `saved` is the file written on this visit (T-130): the recording card shows it.
const useTakeStore = create<{ take: PendingTake | null; saved: string | null }>(() => ({
  take: null,
  saved: null
}))
const setTake = (take: PendingTake | null): void => useTakeStore.setState({ take })
const setSaved = (saved: string | null): void => useTakeStore.setState({ saved })

/**
 * T-41: what the source list knows about itself. There used to be a
 * 'choosing' phase that rendered exactly like 'idle', so a search that came
 * back with nothing was indistinguishable from a search that never ran — on
 * a Wayland session without a portal, or a macOS box with screen recording
 * denied, the button simply looked dead. These three states each render
 * differently: the invitation, the wait, and the answer.
 */
type SourceSearch = 'never' | 'searching' | 'done'

const WEBCAM_CORNERS: WebcamCorner[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right']
const WEBCAM_CORNER_LABELS: Record<WebcamCorner, string> = {
  'top-left': 'Top-left',
  'top-right': 'Top-right',
  'bottom-left': 'Bottom-left',
  'bottom-right': 'Bottom-right'
}

function playStream(el: HTMLVideoElement | null, stream: MediaStream | null): void {
  if (!el) return
  el.srcObject = stream
  // Rejects only if the element is removed mid-start; nothing to report.
  void el.play().catch(() => undefined)
}

export function RecordStudio(): JSX.Element {
  const [phase, setPhase] = useState<Phase>('idle')
  const [sources, setSources] = useState<RecordingSource[]>([])
  const [sourceSearch, setSourceSearch] = useState<SourceSearch>('never')
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null)
  const [includeMic, setIncludeMic] = useState(true)
  const [convertToMp4, setConvertToMp4] = useState(true)
  const [mics, setMics] = useState<DeviceOption[]>([])
  const [selectedMicId, setSelectedMicId] = useState<string | null>(null)
  const [cams, setCams] = useState<DeviceOption[]>([])
  const [selectedCamId, setSelectedCamId] = useState<string | null>(null)
  const [showCam, setShowCam] = useState(false)
  const [webcamCorner, setWebcamCorner] = useState<WebcamCorner>('bottom-right')
  const [elapsed, setElapsed] = useState(0)
  // T-108: the screen/mic/camera setup is in flight — a second click on Start
  // would open a second recorder.
  const [starting, setStarting] = useState(false)
  const take = useTakeStore((s) => s.take)
  const saved = useTakeStore((s) => s.saved)
  const [outputDir, setOutputDir] = useState('')
  const onPageRef = useRef(true)
  // T-132: the global keys as set, then as main could actually set them up.
  const [keys, setKeys] = useState<{ stop: string; marker: string }>(DEFAULT_HOTKEYS)
  const [hotkeys, setHotkeys] = useState<RecordingHotkeys | null>(null)
  const [markerCount, setMarkerCount] = useState(0)

  // M6 fix (round 15): surface webm→mp4 progress + give the user an abort button.
  const [savePercent, setSavePercent] = useState(0)
  // T-88: "Discard recording" has been pressed and the convert has not yet
  // rejected. Lets the card say so, and keeps the button from being clicked twice.
  const [discarding, setDiscarding] = useState(false)

  // Round 18 D: record → clip handoff. The saved file is pushed into the
  // shared recentFiles.video bucket (same one Video Studio's Importer
  // reads) and "Open in Video Studio" mirrors VideoStudio.cleanAudioFlow:
  // load into the studio's store, then navigate.
  const navigate = useNavigate()
  const loadVideoSource = useVideoStore((s) => s.loadSource)
  const { push: pushRecentVideo } = useRecentFiles('video')

  const recorderRef = useRef<MediaRecorder | null>(null)
  // Round 18 A: streaming save. `sessionIdRef` names the main-process
  // write-stream session; `appendQueueRef` is a strict promise chain that
  // serializes appendChunk sends so bytes land in capture order;
  // `streamErrorRef` latches the first append failure so we stop early
  // and abandon instead of recording minutes of data going nowhere.
  const sessionIdRef = useRef<string | null>(null)
  const keptPathRef = useRef('')
  /** True once a chunk has reached main: there is something worth keeping. */
  const capturedRef = useRef(false)
  const appendQueueRef = useRef<Promise<void>>(Promise.resolve())
  const streamErrorRef = useRef<Error | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const camStreamRef = useRef<MediaStream | null>(null)
  // Raw screen capture stream from desktopCapturer. Tracked separately
  // from `streamRef` because in the webcam-composited path, `streamRef`
  // holds the compositor's canvas-captureStream output — NOT the original
  // screen tracks. Stopping streamRef alone would leave the desktop
  // capture pipeline running indefinitely (visible as the OS "screen is
  // being shared" indicator hanging around after recording stops).
  const screenStreamRef = useRef<MediaStream | null>(null)
  // Composited stream backing the MediaRecorder when the user opts into
  // webcam-in-recording. Owns its own canvas + offscreen video elements
  // and must be stopped to release them.
  const compositorRef = useRef<CompositorHandle | null>(null)
  const startTimeRef = useRef<number>(0)
  const deviceScanRef = useRef(0)
  const elapsedTimerRef = useRef<number | null>(null)

  // T-43: restore the Record preferences, and READ ONLY. Each control writes
  // its own choice in its onChange (below), so arriving on /record — or
  // bouncing through it on the way somewhere else — never touches
  // config.json. The old persist effect fired on mount and stamped the
  // default corner over an absent key, which made navigation alone a
  // settings write.
  useEffect(() => {
    void refreshDevices()
    onPageRef.current = true
    let cancelled = false
    void Promise.all([
      window.api.settings.get<string>('hotkeys.stopRecording'),
      window.api.settings.get<string>('hotkeys.marker')
    ]).then(([stop, marker]) => {
      if (cancelled) return
      setKeys({ stop: stop || DEFAULT_HOTKEYS.stop, marker: marker || DEFAULT_HOTKEYS.marker })
    })
    void window.api.recording.outputDir().then((dir) => {
      if (!cancelled) setOutputDir(dir)
    })
    void window.api.settings.get<WebcamCorner>('record.webcamCorner').then((stored) => {
      if (cancelled || !stored) return
      if (WEBCAM_CORNERS.includes(stored)) setWebcamCorner(stored)
    })
    void window.api.settings.get<boolean>('record.convertToMp4').then((stored) => {
      if (cancelled || typeof stored !== 'boolean') return
      setConvertToMp4(stored)
    })
    return () => {
      cancelled = true
      // T-130: on the next visit the file is the "Last recording", not news.
      onPageRef.current = false
      setSaved(null)
      stopAllStreams()
    }
  }, [])

  // M6 fix (round 15): wire the main-side conversion progress channel.
  useEffect(() => {
    const off = window.api.recording.onProgress((info) => {
      setSavePercent(info.percent)
    })
    return off
  }, [])

  // T-132: the global keys reach us through main, from whatever has focus.
  useEffect(() => {
    const offStop = window.api.recording.onHotkeyStop(() => stopRecording())
    const offMarker = window.api.recording.onMarkerAdded(setMarkerCount)
    return () => {
      offStop()
      offMarker()
    }
  }, [])

  // Round 18 C: the `?` HotkeyOverlay has documented "Esc: Stop recording"
  // for /record since round 15 but nothing ever wired it. Listener exists
  // only while recording and is removed on phase change and unmount.
  //
  // T-72: and the same table advertises `?` on this route, which opens the
  // HotkeyOverlay — a Modal, reachable mid-take. Escape then reached BOTH
  // handlers: the overlay closed and the recording ended, so checking the
  // shortcut list cost the user their take. Escape belongs to the topmost
  // claim on the window, and any open dialog is that claim (T-68, T-75).
  useEffect(() => {
    if (phase !== 'recording') return
    function onKey(e: KeyboardEvent): void {
      if (e.key !== 'Escape') return
      if (hasDialogClaim()) return
      e.preventDefault()
      stopRecording()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [phase])

  /**
   * T-88: re-scan the microphones and cameras. Runs on mount AND whenever the
   * user clicks "Refresh sources" — the hint under an empty device list sends
   * them there, and the button used to re-list only screens and windows.
   * `scanDevices` probes the two kinds separately, so a machine with no
   * webcam still gets its microphone; the selections are reconciled against
   * the new lists the way T-69 reconciles the screen pick.
   */
  async function refreshDevices(): Promise<void> {
    // Two clicks in a row start two scans; only the newest may write, or a
    // slow older scan could put a stale list back over a fresh one.
    const mine = ++deviceScanRef.current
    const next = await scanDevices(navigator.mediaDevices)
    if (mine !== deviceScanRef.current) return
    setMics(next.mics)
    setCams(next.cams)
    setSelectedMicId((current) => reconcileDeviceId(current, next.mics))
    setSelectedCamId((current) => reconcileDeviceId(current, next.cams))
  }

  /** Everything "Refresh sources" re-checks: the screens and windows, and the devices. */
  function refreshAll(): void {
    void chooseSource()
    void refreshDevices()
  }

  /**
   * T-69: point the selection at something that is actually in `list`.
   *
   * A refresh is how a user says "the windows have changed" — they closed the
   * game, they opened OBS. `selectedSourceId` used to survive that
   * unconditionally, so a refresh into nothing left Start recording enabled
   * over the "No screens or windows found" card, aimed at a source id that no
   * longer existed; the refusal arrived much later, from getUserMedia, in the
   * app's least specific words. Keeping a still-listed choice is the same
   * rule as auto-selecting the first one — the selection always names a
   * source the user can see.
   */
  function reconcileSelection(list: RecordingSource[]): void {
    setSelectedSourceId((current) =>
      current && list.some((s) => s.id === current) ? current : (list[0]?.id ?? null)
    )
  }

  async function chooseSource(): Promise<void> {
    setSourceSearch('searching')
    try {
      const list = await window.api.recording.listSources()
      setSources(list)
      reconcileSelection(list)
    } catch (err) {
      // A refused capture permission comes back as a rejected IPC call, not
      // an empty list. Say what happened rather than leaving the wait on
      // screen forever — the empty state below then offers the retry.
      setSources([])
      reconcileSelection([])
      toast.error(ipcErrorMessage(err, 'Could not list screens or windows'))
    } finally {
      setSourceSearch('done')
    }
  }

  // T-143: the preview <video>s only exist while `phase` is 'recording', after
  // the streams are already open, so each one is fed as it mounts. Stable
  // callbacks: an inline ref would re-attach on every tick of the clock.
  const attachPreview = useCallback((el: HTMLVideoElement | null) => {
    playStream(el, streamRef.current)
  }, [])
  const attachCamPreview = useCallback((el: HTMLVideoElement | null) => {
    playStream(el, camStreamRef.current)
  }, [])

  function stopAllStreams(): void {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    camStreamRef.current?.getTracks().forEach((t) => t.stop())
    camStreamRef.current = null
    // Stop the RAW screen tracks. When the compositor path was used,
    // streamRef holds the canvas-captureStream output (not the screen
    // tracks themselves), so without this the desktop capture stays
    // open after recording stops.
    screenStreamRef.current?.getTracks().forEach((t) => t.stop())
    screenStreamRef.current = null
    // Tear down the composited canvas + offscreen videos if we ran them.
    compositorRef.current?.stop()
    compositorRef.current = null
    if (elapsedTimerRef.current !== null) {
      window.clearInterval(elapsedTimerRef.current)
      elapsedTimerRef.current = null
    }
  }

  async function startRecording(): Promise<void> {
    if (!selectedSourceId) {
      toast.error('Pick a screen / window first')
      return
    }
    setStarting(true)
    try {
      const screenConstraints = {
        audio: false,
        video: {
          mandatory: {
            chromeMediaSource: 'desktop',
            chromeMediaSourceId: selectedSourceId
          }
        }
      } as unknown as MediaStreamConstraints
      const screenStream = await navigator.mediaDevices.getUserMedia(screenConstraints)
      // Track the raw screen capture BEFORE we possibly hand it to the
      // compositor. stopAllStreams now releases this on every exit path,
      // including the failure paths where the compositor never started.
      screenStreamRef.current = screenStream

      let micStream: MediaStream | null = null
      if (includeMic) {
        const audioConstraint: MediaTrackConstraints = selectedMicId
          ? { deviceId: { exact: selectedMicId } }
          : {}
        micStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraint })
      }

      // If the user wants the webcam IN the recording (not just a preview),
      // grab the cam stream and run it through the compositor. The
      // compositor returns a synthetic MediaStream that contains a single
      // video track (screen + webcam corner drawn per frame) — we mix
      // mic audio into it for the recorder.
      let camStream: MediaStream | null = null
      let videoTrackSource: MediaStream = screenStream
      // Resolve the effective camera the same way the <select> displays
      // it: `selectedCamId` is null until the user actually opens the
      // dropdown, but the select shows cams[0] as its value. Without this
      // fallback, ticking "include webcam" and hitting record without
      // touching the dropdown silently recorded screen-only — the exact
      // UI-doesn't-match-output bug the webcam-preview fix set out to kill.
      const effectiveCamId = selectedCamId ?? cams[0]?.deviceId ?? null
      if (showCam) {
        try {
          // T-42: zero cameras used to fall out of this branch entirely —
          // `showCam && effectiveCamId` was false, so the compositor was
          // skipped and the take came out screen-only with no message at
          // all. Raise it through the SAME failure path a dead camera takes,
          // so a ticked box that cannot be honoured always says so.
          if (!effectiveCamId) throw new Error('No camera found.')
          camStream = await navigator.mediaDevices.getUserMedia({
            video: { deviceId: { exact: effectiveCamId } }
          })
          const compositor = await startCompositor({
            screenStream,
            webcamStream: camStream,
            webcamCorner,
            webcamScalePct: 0.2,
            fps: 30
          })
          compositorRef.current = compositor
          videoTrackSource = compositor.outputStream
          // Set only once the webcam is really in the take: it drives the preview.
          camStreamRef.current = camStream
        } catch (err) {
          // Not in the take, so turn the camera (and its light) off now.
          camStream?.getTracks().forEach((t) => t.stop())
          // T-84: the cause in plain words (the zero-camera case is our own
          // sentence above), then what the take will be instead — so the
          // ticked box and the file still agree (T-42).
          const { message } = userFacingError(err, 'Webcam failed.')
          toast.error(`${message} Recording screen only.`, { duration: ERROR_TOAST_MS })
          // Fall through with videoTrackSource still pointing at the raw screen
        }
      }

      const tracks = [
        ...videoTrackSource.getVideoTracks(),
        ...(micStream ? micStream.getAudioTracks() : [])
      ]
      const combined = new MediaStream(tracks)
      streamRef.current = combined

      const mimePref = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
      const mime = mimePref.find((m) => MediaRecorder.isTypeSupported(m)) ?? ''
      // T-108: ask for a gameplay bitrate; the default is 2.5 Mbps. The size
      // is the screen's (the compositor's canvas matches it).
      const screenTrack = screenStream.getVideoTracks()[0]
      const size = screenTrack?.getSettings()
      const recorder = new MediaRecorder(combined, {
        ...(mime ? { mimeType: mime } : {}),
        videoBitsPerSecond: recordingBitrate(
          size?.width,
          size?.height,
          compositorRef.current ? 30 : size?.frameRate
        )
      })

      // Round 18 A: open the main-process streaming session BEFORE the
      // recorder starts so the first chunk always has somewhere to go.
      // Chunks used to pile up in renderer memory (chunksRef) and cross
      // the IPC bridge as one recording-sized ArrayBuffer at stop time —
      // an OOM/freeze risk on long recordings. Now each ~1 s timeslice
      // chunk is appended to a temp .webm as it arrives.
      const begun = await window.api.recording.begin()
      const { id: sessionId, path: keptPath } = begun
      setHotkeys(begun.hotkeys)
      setMarkerCount(0)
      sessionIdRef.current = sessionId
      keptPathRef.current = keptPath
      capturedRef.current = false
      appendQueueRef.current = Promise.resolve()
      streamErrorRef.current = null

      recorder.ondataavailable = (e) => {
        if (!e.data || e.data.size === 0) return
        if (streamErrorRef.current) return
        // Strict promise chain: each link converts its blob and awaits its
        // appendChunk only after the previous link settled, so append order
        // (and therefore byte order in the temp file) matches capture order.
        appendQueueRef.current = appendQueueRef.current
          .then(async () => {
            if (streamErrorRef.current) return
            const buf = await e.data.arrayBuffer()
            await window.api.recording.appendChunk(sessionId, buf)
            capturedRef.current = true
          })
          .catch((err) => {
            if (streamErrorRef.current) return
            streamErrorRef.current =
              err instanceof Error ? err : new Error(String(err))
            // Stop immediately rather than let the user record minutes of
            // data going nowhere. onstop → finalizeRecording sees the
            // latched error and keeps what was captured (T-108).
            stopRecording()
          })
      }
      recorder.onstop = () => {
        void window.api.recording.ended(sessionId).catch(() => undefined)
        void finalizeRecording()
      }
      recorder.start(1000)
      setSaved(null)
      recorderRef.current = recorder
      startTimeRef.current = Date.now()
      elapsedTimerRef.current = window.setInterval(() => {
        setElapsed(Date.now() - startTimeRef.current)
      }, 200)
      setPhase('recording')
      // T-108: the captured window closing ends its track. Without this the
      // take rolls on over a frozen frame.
      if (screenTrack) {
        const onEnded = (): void => {
          toast('The window you were recording closed — recording stopped', {
            duration: ERROR_TOAST_MS
          })
          stopRecording()
        }
        screenTrack.onended = onEnded
        if (screenTrack.readyState === 'ended') onEnded()
      }
    } catch (err) {
      // By the time MediaRecorder construction / start() runs, the screen,
      // cam, compositor, and combined streams may all be assigned. If this
      // throws (e.g. NotSupportedError), those streams + the compositor rAF
      // loop would leak until navigation. Release everything before the
      // toast — every startRecording exit path must end ownership.
      stopAllStreams()
      // Round 18 A: if begin() succeeded but start() then threw, reap the
      // just-opened session's empty temp file. abandon is idempotent.
      const sid = sessionIdRef.current
      if (sid) {
        sessionIdRef.current = null
        void window.api.recording.abandon(sid).catch(() => undefined)
      }
      reportFailure(err, { failed: "Couldn't start recording." })
    } finally {
      setStarting(false)
    }
  }

  function stopRecording(): void {
    const recorder = recorderRef.current
    if (!recorder) return
    if (recorder.state === 'inactive') return
    recorder.stop()
    setPhase('saving')
  }

  // Round 18 D: mirror VideoStudio.cleanAudioFlow's cross-studio bridge —
  // load the path into the target studio's store first, then navigate.
  async function editInVideoStudio(outputPath: string): Promise<void> {
    try {
      // T-115: already open there means nothing to load; otherwise ask first.
      if (useVideoStore.getState().source?.filePath !== outputPath) {
        if (!(await confirmReplaceWork(['video']))) return
        await loadVideoSource(outputPath)
      }
      navigate('/video')
    } catch (err) {
      reportFailure(err, { failed: "Couldn't open the recording in Video Studio." })
    }
  }

  async function finalizeRecording(): Promise<void> {
    const sessionId = sessionIdRef.current
    sessionIdRef.current = null
    const durationMs = Date.now() - startTimeRef.current
    stopAllStreams()
    setElapsed(0)
    if (!sessionId) {
      setPhase('idle')
      return
    }
    const next: PendingTake = {
      sessionId,
      path: keptPathRef.current,
      durationMs,
      saving: true,
      error: null
    }
    setTake(next)
    setPhase('idle')
    // All chunks were queued by ondataavailable before onstop fired, so
    // awaiting the queue's tail awaits every pending appendChunk. Each link
    // routes its own failure into streamErrorRef (never rethrows), so this
    // await cannot itself reject.
    await appendQueueRef.current
    const streamError = streamErrorRef.current
    if (streamError && capturedRef.current) {
      // T-108: the disk filled (or similar) mid-take. What got through is
      // still a recording; say so and leave the user holding it.
      const { message } = userFacingError(streamError, 'Recording stopped early.')
      const error = `${message} What was captured is safe at ${next.path}.`
      toast.error(error, { duration: ERROR_TOAST_MS })
      setTake({ ...next, saving: false, error })
      return
    }
    if (!capturedRef.current) {
      setTake(null)
      void window.api.recording.abandon(sessionId).catch(() => undefined)
      if (streamError) reportFailure(streamError, { failed: "Couldn't record." })
      else toast.error('Nothing was recorded, so there is nothing to save.')
      return
    }
    await saveTake(next, 'auto')
  }

  /**
   * Write the take: into the recordings folder ('auto', Stop and Retry) or
   * wherever the save dialog says ("Save as…").
   */
  async function saveTake(pending: PendingTake, mode: 'auto' | 'saveAs'): Promise<void> {
    setSavePercent(0)
    setDiscarding(false)
    setTake({ ...pending, saving: true })
    try {
      const result = await window.api.recording.finalize(pending.sessionId, {
        filename: expandFilenameTemplate('{source}_{date}_{time}', {
          source: 'recording',
          ext: convertToMp4 ? 'mp4' : 'webm'
        }),
        durationMs: pending.durationMs,
        convertToMp4,
        mode
      })
      if (result === null) {
        setTake(null)
        announceDiscarded()
      } else if ('canceled' in result) {
        // Closing the dialog is "not now": back to the card as it was.
        setTake({ ...pending, saving: false })
      } else {
        setSaved(result.outputPath)
        setTake(null)
        if (result.lostMarkers) {
          const times = result.lostMarkers.map((s) => formatElapsed(s * 1000)).join(', ')
          toast.error(
            `Saved the recording, but couldn't save its markers. Note these times: ${times}.`,
            { duration: ERROR_TOAST_MS }
          )
        }
        // Round 18 D: recordings join the same recent-videos bucket the
        // Video Studio Importer reads, closing the record → clip loop.
        void pushRecentVideo(result.outputPath)
        // T-130: the card says it on this page; a toast says it anywhere else.
        if (!onPageRef.current) {
          toastSaved('Saved the recording', result.outputPath, {
            label: 'Open in Video Studio',
            dismisses: true,
            onClick: () => {
              void editInVideoStudio(result.outputPath)
            }
          })
        }
      }
    } catch (err) {
      if (isCancelledError(err)) {
        // T-88: a take the user threw away is not a failed save. Main answers
        // a discard with null (above); the shared sentinel is the same fact in
        // rejection form, so it gets the same calm line instead of a red toast
        // reading "imagii:cancelled".
        setTake(null)
        announceDiscarded()
        void window.api.recording.abandon(pending.sessionId).catch(() => undefined)
      } else {
        // T-59: main names the failure in the studio's own words; this side
        // strips the "Error invoking remote method 'recording:finalize':"
        // envelope Electron staples on. T-108: and keeps the card up.
        const error = ipcErrorMessage(err, 'Save failed')
        setTake({ ...pending, saving: false, error })
        toast.error(error, { duration: ERROR_TOAST_MS })
      }
    }
  }

  /** T-108: the only way a take is thrown away is through this question. */
  function confirmDiscard(): boolean {
    return window.confirm('Discard this recording?')
  }

  async function discardKeptTake(pending: PendingTake): Promise<void> {
    if (!confirmDiscard()) return
    try {
      await window.api.recording.abandon(pending.sessionId)
      setTake(null)
      announceDiscarded()
    } catch (err) {
      reportFailure(err, { failed: "Couldn't discard the recording." })
    }
  }

  function announceDiscarded(): void {
    toast('Recording discarded', { icon: <Icon name="trash" size={18} /> })
  }

  /**
   * T-88: "Discard recording" kills the running convert (the one thing in the
   * save that can be stopped); the convert's cancel comes back from main as a
   * discard, which `finalizeRecording` announces. If there was nothing to
   * kill — the click landed before the convert started or after it finished —
   * the button comes back instead of sitting on "Discarding…" forever.
   */
  function discardRecording(): void {
    if (!confirmDiscard()) return
    setDiscarding(true)
    window.api.recording
      .cancelSave()
      .then((hadConvert) => {
        if (!hadConvert) setDiscarding(false)
      })
      .catch((err) => {
        setDiscarding(false)
        reportFailure(err, { failed: "Couldn't discard the recording." })
      })
  }

  /** T-130: pick where Stop saves from now on. */
  async function changeOutputDir(): Promise<void> {
    try {
      const picked = await window.api.video.pickOutputDir('Choose where to save recordings')
      if (!picked) return
      await window.api.settings.set('recordings.outputDir', picked)
      setSaved(null)
      setOutputDir(await window.api.recording.outputDir())
    } catch (err) {
      reportFailure(err, { failed: "Couldn't change the recordings folder." })
    }
  }

  const save = saveCard(convertToMp4, discarding)
  const kept = keptCard(take?.error ?? '')
  const view = take ? (take.saving ? 'saving' : 'kept') : phase

  const mp4Checkbox = (
    <label className="flex items-center gap-2">
      <input
        type="checkbox"
        checked={convertToMp4}
        onChange={(e) => {
          const on = e.target.checked
          setConvertToMp4(on)
          void window.api.settings.set('record.convertToMp4', on)
        }}
      />
      <span>Convert to MP4 after recording (slower; better compatibility)</span>
    </label>
  )

  return (
    <main className="h-full overflow-auto px-8 py-6 flex flex-col gap-5">
      <header className="flex items-center justify-between">
        <div>
          {/* Round 18 B: leaving mid-recording used to silently kill the
              media tracks (unmount → stopAllStreams) and lose the take.
              Capture-phase intercept swallows the router Link's click
              before it can navigate; confirming stops the recorder and
              runs the NORMAL save flow right here, so
              the take is kept — the user can leave once it's saved.
              Wrapping locally keeps the shared HomeLink untouched for the
              other studios. */}
          <span
            onClickCapture={(e) => {
              if (phase !== 'recording') return
              e.preventDefault()
              e.stopPropagation()
              const stopFirst = window.confirm(
                'A recording is in progress. Stop and save it before leaving? ' +
                  '(Cancel keeps recording.)'
              )
              if (stopFirst) stopRecording()
            }}
          >
            <HomeLink />
          </span>
          <h1 tabIndex={-1} className="text-2xl font-semibold mt-1">Record</h1>
          <p className="text-xs text-ink-muted mt-1">
            Capture a screen or window, with optional webcam and mic — saved locally as MP4 (or WebM).
          </p>
        </div>
        {phase === 'recording' ? (
          <div className="flex items-center gap-3">
            <span className="font-mono text-danger inline-flex items-center gap-1.5">
              <Icon name="record" size={15} /> REC {formatElapsed(elapsed)}
            </span>
            <button className="btn-primary px-4 py-2" onClick={stopRecording}>
              Stop
            </button>
          </div>
        ) : null}
      </header>

      {view === 'idle' ? (
        <RecordingCard
          folder={outputDir}
          savedPath={saved}
          onSavedPath={setSaved}
          onOpenInVideoStudio={(path) => void editInVideoStudio(path)}
        />
      ) : null}

      {view === 'idle' ? (
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_clamp(320px,20%,520px)] gap-5">
          <div className="card p-4 flex flex-col gap-3">
            <PanelHeader
              icon="video"
              actions={
                <button
                  className="btn-ghost px-3 py-1 text-xs"
                  onClick={refreshAll}
                  title="Re-list screens and windows, and re-check your microphone and camera"
                >
                  Refresh sources
                </button>
              }
            >
              What to record
            </PanelHeader>
            {sources.length === 0 ? (
              // T-41: three states, three renders. Before a search there is
              // only the invitation; during one the wait says so and the
              // button cannot be clicked twice; after one that found nothing
              // the card says what happened and what to try, in the Audio
              // card's own words (see the mic/camera warnings above).
              <div className="bg-bg-hover rounded p-6 text-center text-sm text-ink-muted flex flex-col items-center gap-3">
                {sourceSearch === 'searching' ? (
                  <p className="text-xs">Looking for screens and windows…</p>
                ) : null}
                {sourceSearch === 'done' ? (
                  <p className="text-xs text-warn">
                    No screens or windows found. Click "Refresh sources" after granting
                    screen-recording permission.
                  </p>
                ) : null}
                <button
                  className="btn-ghost px-4 py-2 disabled:opacity-50"
                  onClick={chooseSource}
                  disabled={sourceSearch === 'searching'}
                >
                  Pick a screen or window
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-96 overflow-y-auto">
                {sources.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => setSelectedSourceId(s.id)}
                    aria-pressed={selectedSourceId === s.id}
                    className={`text-left card p-2 transition-colors ${
                      selectedSourceId === s.id ? 'border-accent ring-2 ring-accent/50' : ''
                    }`}
                  >
                    <img
                      src={s.thumbnailDataUrl}
                      alt={s.name}
                      className="w-full rounded mb-2"
                    />
                    <div className="text-xs font-medium truncate">{s.name}</div>
                    <div className="text-xs text-ink-dim">{s.type}</div>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="flex flex-col gap-3">
            <div className="card p-4 flex flex-col gap-3 text-sm">
              <PanelHeader icon="microphone">Audio</PanelHeader>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={includeMic}
                  onChange={(e) => setIncludeMic(e.target.checked)}
                />
                <span>Record microphone</span>
              </label>
              {includeMic && mics.length > 0 ? (
                <select
                  className="input px-2 py-1 text-sm"
                  aria-label="Microphone"
                  value={selectedMicId ?? mics[0]?.deviceId ?? ''}
                  onChange={(e) => setSelectedMicId(e.target.value)}
                >
                  {mics.map((m) => (
                    <option key={m.deviceId} value={m.deviceId}>
                      {m.label}
                    </option>
                  ))}
                </select>
              ) : null}
              {includeMic && mics.length === 0 ? (
                <p className="text-xs text-warn">{noDeviceHint('microphone')}</p>
              ) : null}
            </div>
            <div className="card p-4 flex flex-col gap-3 text-sm">
              <PanelHeader icon="record">Webcam</PanelHeader>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={showCam}
                  onChange={(e) => setShowCam(e.target.checked)}
                />
                <span>Include webcam in recording (picture-in-picture)</span>
              </label>
              {showCam && cams.length > 0 ? (
                <select
                  className="input px-2 py-1 text-sm"
                  aria-label="Webcam"
                  value={selectedCamId ?? cams[0]?.deviceId ?? ''}
                  onChange={(e) => setSelectedCamId(e.target.value)}
                >
                  {cams.map((c) => (
                    <option key={c.deviceId} value={c.deviceId}>
                      {c.label}
                    </option>
                  ))}
                </select>
              ) : null}
              {/* T-42: mirrors the Audio card's zero-device branch exactly —
                  same wording, same amber, same place the <select> would
                  have been. Without it a user with no camera ticked the box,
                  watched a Corner picker appear, and got a screen-only
                  recording that never mentioned the webcam. */}
              {showCam && cams.length === 0 ? (
                <p className="text-xs text-warn">{noDeviceHint('camera')}</p>
              ) : null}
              {/* The corner only means something once there is a camera to
                  put in it, so it is gated the same way the device select
                  is — the mic card shows a warning OR a control, never a
                  control for a device that is not there. */}
              {showCam && cams.length > 0 ? (
                <label className="flex items-center gap-2 text-xs">
                  <span className="text-ink-muted w-16">Corner</span>
                  <select
                    className="input px-2 py-1 text-sm flex-1"
                    value={webcamCorner}
                    onChange={(e) => {
                      const corner = e.target.value as WebcamCorner
                      setWebcamCorner(corner)
                      void window.api.settings.set('record.webcamCorner', corner)
                    }}
                  >
                    {WEBCAM_CORNERS.map((c) => (
                      <option key={c} value={c}>
                        {WEBCAM_CORNER_LABELS[c]}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <p className="text-xs text-ink-dim">
                Webcam is composited into the recording at the chosen corner. The
                preview overlay in the recording view shows the cam alongside the
                screen for monitoring.
              </p>
            </div>
            <div className="card p-4 flex flex-col gap-3 text-sm">
              <PanelHeader icon="folder">Output</PanelHeader>
              <div className="flex items-center justify-between gap-2">
                <OutputDirLabel outDir={outputDir} />
                <button
                  className="btn-ghost px-3 py-1 text-xs"
                  onClick={() => void changeOutputDir()}
                >
                  Change…
                </button>
              </div>
              <p className="text-xs text-ink-dim break-all">{outputDir}</p>
              <p className="text-xs text-ink-dim">Stop saves the recording here.</p>
              <p className="text-xs text-ink-dim">
                Hotkeys while recording, even from your game: {keys.stop} stops, {keys.marker}{' '}
                drops a marker to clip later.
              </p>
              {mp4Checkbox}
              <p className="text-xs text-ink-dim">
                Off = save as WebM (instant, but some apps don't accept WebM).
              </p>
            </div>
            <button
              className="btn-primary px-4 py-3 text-base disabled:opacity-50 inline-flex items-center justify-center gap-2"
              disabled={!selectedSourceId || starting}
              onClick={startRecording}
            >
              <Icon name="record" size={18} /> Start recording
            </button>
            {!selectedSourceId ? (
              <p className="text-xs text-ink-dim text-center">
                Pick a screen or window above, then Start recording turns on.
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      {phase === 'recording' && hotkeys ? (
        <div className="text-xs text-ink-muted flex flex-col gap-1">
          <p>
            Hotkeys, even from your game: {hotkeys.stop.key} stops, {hotkeys.marker.key} drops a
            marker.
            {markerCount > 0 ? ` ${countOf(markerCount, 'marker')} so far.` : ''}
          </p>
          {hotkeys.stop.ok ? null : (
            <p className="text-warn" role="alert">
              {hotkeys.stop.key} is taken by another app, so the stop hotkey is off. Use the Stop
              button.
            </p>
          )}
          {hotkeys.marker.ok ? null : (
            <p className="text-warn" role="alert">
              {hotkeys.marker.key} is taken by another app, so the marker hotkey is off. Close that
              app before your next recording.
            </p>
          )}
        </div>
      ) : null}

      {phase === 'recording' ? (
        // B11 fix (round 16): the cam preview is `absolute`, but without a
        // positioned ancestor it climbed to the page root, which on a tall
        // window made the thumbnail drift far below the main preview. Mark
        // this wrapper `relative` so the cam thumbnail anchors inside it.
        <div className="relative flex flex-col gap-4">
          <video
            ref={attachPreview}
            data-testid="record-preview"
            className="w-full max-h-[60vh] bg-bg-base rounded"
            muted
            playsInline
          />
          {showCam && camStreamRef.current ? (
            <video
              ref={attachCamPreview}
              data-testid="record-cam-preview"
              className="absolute bottom-8 right-8 w-48 rounded shadow-xl border-2 border-accent"
              muted
              playsInline
            />
          ) : null}
        </div>
      ) : null}

      {view === 'kept' && take ? (
        <div className="card p-6 text-center flex flex-col items-center gap-3">
          <div className="text-accent">
            <Icon name="save" size={28} />
          </div>
          <p className="text-sm">{kept.status}</p>
          <p className="text-xs text-ink-muted max-w-xl break-words">{kept.note}</p>
          <div className="text-sm">{mp4Checkbox}</div>
          <div className="flex flex-wrap justify-center gap-2">
            <button className="btn-primary px-4 py-2" onClick={() => void saveTake(take, 'auto')}>
              {kept.saveLabel}
            </button>
            <button
              className="btn-ghost px-3 py-1.5 text-sm"
              onClick={() => void saveTake(take, 'saveAs')}
            >
              Save as…
            </button>
            <button
              className="btn-ghost px-3 py-1.5 text-sm"
              onClick={() => {
                window.api.video
                  .revealInFolder(take.path)
                  .catch((err) => reportFailure(err, { failed: "Couldn't open that folder." }))
              }}
            >
              Show in folder
            </button>
            <button
              className="btn-ghost px-3 py-1.5 text-sm"
              onClick={() => void discardKeptTake(take)}
            >
              Discard recording
            </button>
          </div>
        </div>
      ) : null}

      {view === 'saving' ? (
        <div className="card p-6 text-center flex flex-col items-center gap-3">
          <div className="text-accent">
            <Icon name="save" size={28} />
          </div>
          <p className="text-sm">{save.status}</p>
          {/* M6 fix (round 15): coarse progress for the convert. T-88: only
              the convert reports progress, so only the convert gets a bar —
              a WebM save used to sit on this bar's 2% floor. */}
          {save.showProgress ? (
            <ProgressBar label="Saving recording" percent={savePercent} className="w-64" />
          ) : null}
          <button
            className="btn-ghost px-3 py-1.5 text-sm disabled:opacity-50"
            disabled={!save.canDiscard}
            onClick={discardRecording}
          >
            Discard recording
          </button>
          {save.note ? <p className="text-xs text-ink-dim">{save.note}</p> : null}
        </div>
      ) : null}
    </main>
  )
}
