import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { CustomPreset } from '@shared/customPresets'
import { computeCropBox, shortFormPlatforms, type CropBox } from '@shared/safeZone'
import { isStacked, reframeBoxes } from '@shared/reframeLayout'
import { formatFps } from '@shared/units'
import { playableDuration, useVideoStore } from './store/videoStore'
import { CropControls, CropOverlay, ReframeBoxesOverlay, type AspectMode } from './CropOverlay'
import { SafeZoneOverlay } from './SafeZoneOverlay'
import { customPresetInfo, PLATFORM_INFO } from './presets'
import { Icon } from '../../components/Icon'

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00.00'
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  const cs = Math.floor((seconds - Math.floor(seconds)) * 100)
  return `${m}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`
}

/**
 * Where the PICTURE is inside the player box, in CSS pixels.
 *
 * Two offsets stack up, and anchoring an overlay to the box ignored both
 * (T-39). The element is centered in a box that is wider than it, and the
 * UA's own `object-fit: contain` letterboxes the picture INSIDE the element
 * whenever the element's box and the media's intrinsic aspect disagree — so
 * the crop rectangle and the safe-zone guides were drawn across black bars.
 * The contain fit is `computeCropBox`: the centered rect of a given aspect
 * inside a frame is the same shape whether the frame is a source image or an
 * on-screen box.
 *
 * The container is observed as well as the video. A window resize moves a
 * centered `w-auto` video WITHOUT changing its size, and a ResizeObserver on
 * the element alone never hears about that.
 */
function useVideoContentRect(
  video: HTMLVideoElement | null,
  container: HTMLElement | null
): CropBox | null {
  const [rect, setRect] = useState<CropBox | null>(null)

  useEffect(() => {
    if (!video || !container) return
    const v = video
    const base = container
    function measure(): void {
      const box = v.getBoundingClientRect()
      const outer = base.getBoundingClientRect()
      if (box.width <= 0 || box.height <= 0) {
        setRect(null)
        return
      }
      // Before metadata there is no intrinsic size to fit to; the element's
      // own box is both the best answer available and what it is painting.
      const fitted =
        v.videoWidth > 0 && v.videoHeight > 0
          ? computeCropBox(box.width, box.height, v.videoWidth / v.videoHeight)
          : { x: 0, y: 0, w: box.width, h: box.height }
      const next: CropBox = {
        x: box.left - outer.left + fitted.x,
        y: box.top - outer.top + fitted.y,
        w: fitted.w,
        h: fitted.h
      }
      setRect((prev) =>
        prev && prev.x === next.x && prev.y === next.y && prev.w === next.w && prev.h === next.h
          ? prev
          : next
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(v)
    observer.observe(base)
    v.addEventListener('loadedmetadata', measure)
    return () => {
      observer.disconnect()
      v.removeEventListener('loadedmetadata', measure)
    }
  }, [video, container])

  return rect
}

/* The transport actions, shared by the Player's buttons and the studio-wide
 * keys (VideoStudio), so a key and its button cannot do different things. */

export function togglePlayback(v: HTMLVideoElement): void {
  if (v.paused) void v.play()
  else v.pause()
}

/** Move the playhead, held inside the file. */
export function nudgeVideo(v: HTMLVideoElement, deltaSec: number): void {
  // T-52: the media element's own duration is the ceiling, not ffprobe's.
  // They are not the same number — the fixture probes at 2.000 s and decodes
  // 2.020136 s — and clamping to the probe stopped every tail nudge ~20 ms
  // short of the real end of the file.
  const state = useVideoStore.getState()
  const limit =
    Number.isFinite(v.duration) && v.duration > 0
      ? v.duration
      : playableDuration(state.source, state.mediaDuration)
  v.currentTime = Math.min(Math.max(0, v.currentTime + deltaSec), limit)
}

export function stepFrames(v: HTMLVideoElement, frames: number): void {
  const fps = useVideoStore.getState().source?.probe.fps ?? 0
  nudgeVideo(v, frames / (fps > 0 ? fps : 30))
}

export function setMarkerAt(v: HTMLVideoElement, which: 'in' | 'out'): void {
  const state = useVideoStore.getState()
  const id = state.selectedClipId
  if (!id || !state.clips.some((c) => c.id === id)) return
  if (which === 'in') state.setClipStart(id, v.currentTime)
  else state.setClipEnd(id, v.currentTime)
  // T-40: a keypress is the whole gesture. Both markers coalesce (they share
  // setClipRange's machinery with the timeline drags), so without this a
  // second I at a different playhead vanished into the first one's undo step.
  state.endGesture()
}

interface PlayerProps {
  /** Publishes the <video> as it attaches and detaches. T-38: the output
   *  preview used to read it off a global during a render that happens
   *  before the element exists, so it stayed blank until something unrelated
   *  re-rendered the studio. */
  onVideoElement: (el: HTMLVideoElement | null) => void
}

export function Player({ onVideoElement }: PlayerProps): JSX.Element | null {
  const source = useVideoStore((s) => s.source)
  const setCurrentTime = useVideoStore((s) => s.setCurrentTime)
  const setMediaDuration = useVideoStore((s) => s.setMediaDuration)
  const playable = useVideoStore((s) => playableDuration(s.source, s.mediaDuration))
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const selectedClip = useVideoStore((s) => s.clips.find((c) => c.id === s.selectedClipId))
  const hasClip = selectedClip !== undefined
  const customIds = selectedClip?.customPresetIds
  const [customPresets, setCustomPresets] = useState<CustomPreset[]>([])
  // The clip "Play clip" is playing; null for ordinary playback.
  const playingClipRef = useRef<string | null>(null)
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null)
  const [frameEl, setFrameEl] = useState<HTMLDivElement | null>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [showSafeZones, setShowSafeZones] = useState(false)
  const [cropEnabled, setCropEnabled] = useState(false)
  const [cropAspect, setCropAspect] = useState<AspectMode>('free')
  const pictureRect = useVideoContentRect(videoEl, frameEl)

  // T-133: a custom preset built on TikTok is a TikTok upload too.
  useEffect(() => {
    if (showSafeZones && customIds?.length) {
      void window.api.video.listCustomPresets().then(setCustomPresets)
    }
  }, [showSafeZones, customIds])

  // Stable, so React attaches it once on mount instead of detaching and
  // reattaching on every render — an inline arrow is a new ref each render,
  // and each swap published null and then the element again to everything
  // downstream.
  const attachVideo = useCallback(
    (el: HTMLVideoElement | null) => {
      videoRef.current = el
      setVideoEl(el)
      // Kept as the E2E suite's handle on the media element.
      ;(window as unknown as { __imagiiVideoEl?: HTMLVideoElement | null }).__imagiiVideoEl = el
      onVideoElement(el)
    },
    [onVideoElement]
  )

  // T-52: a genuinely different FILE resets the transport readout and the
  // shared playhead. Keyed on the path, not the `imagii-file://` url derived
  // from it — the url is a projection of the path, and re-deriving one must
  // never rewind a user's playhead. The media element is not touched: setting
  // `src` already rewinds it, and this effect writing `currentTime = 0` is
  // exactly how a re-run would move a playhead the user placed.
  // The store's currentTime is reset here too. It has to be: this runs on
  // mount as well, and a remounted Player attaches a NEW <video> that starts
  // at 0 while the store still holds the position from before the studio was
  // left — the Timeline would draw a playhead the video is nowhere near.
  //
  // T-47 is the one exception: an UNCONSUMED seek request means somebody
  // asked for a position while no Player existed to serve it — a session
  // restore parks the playhead and then navigates here. Rewinding that to 0
  // would throw away the position the user closed the app at. Seeks made
  // while a Player is mounted are consumed as they land (below), so a stale
  // one can never reach this branch.
  useEffect(() => {
    setPlaying(false)
    const parked = useVideoStore.getState().seekRequest
    if (parked) {
      useVideoStore.setState({ seekRequest: null, currentTime: parked.seconds })
      setTime(parked.seconds)
      // At HAVE_NOTHING the element stores this as its default playback
      // start position and seeks there once metadata arrives.
      const v = videoRef.current
      if (v) v.currentTime = parked.seconds
      return
    }
    setTime(0)
    setCurrentTime(0)
  }, [source?.filePath, setCurrentTime])

  // The Timeline scrubs by asking the store; the Player owns the <video>, so
  // it is the one that applies the request. Subscribed imperatively rather
  // than read as state: a seek is an effect on the media element, not
  // something the render depends on. Object identity is the signal, so two
  // requests for the same second both land (see videoStore.seekRequest).
  useEffect(
    () =>
      useVideoStore.subscribe((state, prev) => {
        const request = state.seekRequest
        if (request === null || request === prev.seekRequest) return
        const v = videoRef.current
        // Scrubbing somewhere else ends a "Play clip" run.
        playingClipRef.current = null
        // The element clamps to its own duration, which is the authority —
        // see `nudge` below for why that is not the probe's number.
        if (v) v.currentTime = request.seconds
        // Emptied as it lands (T-47): the request is a mailbox with one
        // reader, and leaving a served request in it would make the next
        // mount think it was parked for a restore.
        useVideoStore.setState({ seekRequest: null })
      }),
    []
  )

  if (!source) return null

  const fps = source.probe.fps > 0 ? source.probe.fps : 30
  // The readout says what the transport can reach, so it is the same number
  // the Timeline's track is scaled to (T-56): the element's own duration once
  // it has published one, the probe's until then. A readout that topped out
  // 20 ms below where the playhead can go is the same lie in words.
  const duration = playable
  // T-142: a stacked clip's vertical files are made from the two boxes.
  const stackedBoxes =
    selectedClip && isStacked(selectedClip)
      ? reframeBoxes(selectedClip, source.probe.width, source.probe.height)
      : null

  function togglePlay(): void {
    if (videoRef.current) togglePlayback(videoRef.current)
  }

  function step(frames: number): void {
    if (videoRef.current) stepFrames(videoRef.current, frames)
  }

  /** Pause on the Out point of the clip being played, read fresh so a trim
   *  made during playback is honoured. */
  function stopAtClipOut(): void {
    const v = videoRef.current
    const id = playingClipRef.current
    if (!v || !id) return
    const clip = useVideoStore.getState().clips.find((c) => c.id === id)
    if (clip && v.currentTime < clip.endSec) return
    playingClipRef.current = null
    v.pause()
    if (clip) v.currentTime = clip.endSec
  }

  function playClip(): void {
    const v = videoRef.current
    const state = useVideoStore.getState()
    const clip = state.clips.find((c) => c.id === state.selectedClipId)
    if (!v || !clip) return
    playingClipRef.current = clip.id
    v.currentTime = clip.startSec
    void v.play()
    // `timeupdate` fires about four times a second; watching each presented
    // frame stops on the Out point rather than a quarter second past it.
    const watch = (): void => {
      stopAtClipOut()
      if (playingClipRef.current) v.requestVideoFrameCallback(watch)
    }
    v.requestVideoFrameCallback(watch)
  }

  // Space, I, O and the frame keys are studio-wide (VideoStudio). The arrows
  // stay here: elsewhere on the page they move sliders and menus.
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>): void {
    const tag = (e.target as HTMLElement).tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA') return
    switch (e.key) {
      case 'ArrowLeft':
        e.preventDefault()
        if (videoRef.current) nudgeVideo(videoRef.current, -0.1)
        break
      case 'ArrowRight':
        e.preventDefault()
        if (videoRef.current) nudgeVideo(videoRef.current, 0.1)
        break
      default:
    }
  }

  return (
    <div
      className="flex flex-col gap-3"
      role="group"
      aria-label="Video preview"
      tabIndex={0}
      onKeyDown={onKeyDown}
    >
      <CropControls
        enabled={cropEnabled}
        onEnabledChange={setCropEnabled}
        aspect={cropAspect}
        onAspectChange={setCropAspect}
      />

      <div
        ref={setFrameEl}
        className="relative bg-bg-base rounded-xl overflow-hidden flex items-center justify-center"
      >
        <video
          ref={attachVideo}
          src={source.url}
          className="max-h-[60vh] w-auto"
          // T-56: the decoder is the only thing that knows how long the file
          // really is. Chromium reports the container's rounded duration at
          // metadata time and refines it once it has parsed the file, firing
          // this again — so the Timeline's coordinate space follows the
          // refinement instead of freezing on the probe's number.
          onDurationChange={(e) => setMediaDuration(e.currentTarget.duration)}
          onTimeUpdate={(e) => {
            const t = e.currentTarget.currentTime
            setTime(t)
            setCurrentTime(t)
            stopAtClipOut()
          }}
          onPlay={() => setPlaying(true)}
          onPause={() => {
            setPlaying(false)
            playingClipRef.current = null
          }}
          onEnded={() => setPlaying(false)}
          controls={false}
        />
        {cropEnabled ? <CropOverlay rect={pictureRect} aspect={cropAspect} /> : null}
        <ReframeBoxesOverlay rect={pictureRect} />
        <SafeZoneOverlay
          rect={pictureRect}
          show={showSafeZones}
          ratios={['9:16', '1:1', '4:5']}
          crop={selectedClip?.cropRect}
          stackedBoxes={stackedBoxes}
          platforms={shortFormPlatforms([
            ...(selectedClip?.selectedPresets ?? []).map((id) => PLATFORM_INFO[id]),
            ...customPresets.filter((p) => customIds?.includes(p.id)).map(customPresetInfo)
          ])}
        />
      </div>

      {showSafeZones && stackedBoxes ? (
        <p className="text-xs text-ink-muted">Guides follow the Facecam over gameplay layout</p>
      ) : null}

      <div className="flex items-center gap-3 text-sm">
        <button
          className="btn-ghost px-3 py-2"
          onClick={togglePlay}
          title={playing ? 'Pause (Space)' : 'Play (Space)'}
          aria-label={playing ? 'Pause' : 'Play'}
        >
          <Icon name={playing ? 'pause' : 'play'} size={16} />
        </button>
        <button
          className="btn-ghost px-3 py-2 inline-flex items-center gap-1.5"
          onClick={(e) => {
            // After a mouse click, hand Space back to play/pause; left
            // focused, the button would take it and restart the clip.
            if (e.detail > 0) e.currentTarget.blur()
            playClip()
          }}
          disabled={!hasClip}
          title="Play the selected clip from In to Out"
        >
          <Icon name="play" size={15} /> Play clip
        </button>
        <button
          className="btn-ghost px-3 py-2 inline-flex items-center gap-1.5"
          onClick={() => step(-1)}
          title="Previous frame (,)"
        >
          <Icon name="step-back" size={15} /> Frame
        </button>
        <button
          className="btn-ghost px-3 py-2 inline-flex items-center gap-1.5"
          onClick={() => step(1)}
          title="Next frame (.)"
        >
          Frame <Icon name="step-forward" size={15} />
        </button>
        <div className="ml-2 font-mono text-ink-muted">
          {formatTime(time)} / {formatTime(duration)}
        </div>
        <label className="ml-auto flex items-center gap-1.5 text-xs text-ink-muted cursor-pointer">
          <input
            type="checkbox"
            checked={showSafeZones}
            onChange={(e) => setShowSafeZones(e.target.checked)}
          />
          Crop guides
        </label>
        <div className="text-xs text-ink-dim">
          {source.probe.width}×{source.probe.height} · {formatFps(fps)} · video{' '}
          {source.probe.videoCodec}
          {source.probe.audioCodec ? ` · audio ${source.probe.audioCodec}` : ' · no audio'}
        </div>
      </div>

      <p className="text-xs text-ink-dim">
        <kbd className="px-1 bg-bg-hover rounded">Space</kbd> play/pause ·{' '}
        <kbd className="px-1 bg-bg-hover rounded">←</kbd>/<kbd className="px-1 bg-bg-hover rounded">→</kbd>{' '}
        nudge 0.1 s · <kbd className="px-1 bg-bg-hover rounded">,</kbd>/<kbd className="px-1 bg-bg-hover rounded">.</kbd>{' '}
        frame step · <kbd className="px-1 bg-bg-hover rounded">I</kbd>/
        <kbd className="px-1 bg-bg-hover rounded">O</kbd> set in/out
      </p>
    </div>
  )
}
