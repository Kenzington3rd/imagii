import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { useNavigate } from 'react-router-dom'
import { countOf } from '@shared/plural'
import { HomeLink } from '../../components/HomeLink'
import { Icon } from '../../components/Icon'
import { useVideoStore } from './store/videoStore'
import { useAudioStore } from '../audio-studio/state/audioStore'
import { Importer } from './Importer'
import { Player, setMarkerAt, stepFrames, togglePlayback } from './Player'
import { Timeline } from './Timeline'
import { ClipList } from './ClipList'
import { ExportPanel } from './ExportPanel'
import { TextOverlayEditor } from './TextOverlayEditor'
import { ReframePanel } from './ReframePanel'
import { HighlightPanel } from './HighlightPanel'
import { CaptionsPanel } from './CaptionsPanel'
import { GifPanel } from './GifPanel'
import { OutputPreview } from './OutputPreview'
import { ColorGradePanel } from './ColorGradePanel'
import { PostChecklist } from './PostChecklist'
import { CompilationPanel } from './CompilationPanel'
import { PipPanel } from './PipPanel'
import { ChatHighlightPanel } from './ChatHighlightPanel'
import { Tutorial } from '../../components/Tutorial'
import { TutorialButton } from '../../components/TutorialButton'
import { useTutorial } from '../../hooks/useTutorial'
import { useUndoRedoHotkeys } from '../../hooks/useUndoRedoHotkeys'
import { reportFailure } from '../../lib/reportFailure'
import { confirmReplaceWork } from '../../lib/replaceWork'
import { isModalOpen } from '../../components/Modal'
import { videoTutorial } from '../../tutorials/videoTutorial'

type TransportAction = 'toggle' | 'in' | 'out' | 'back' | 'forward'

/** Input types that take no typed text, so letter keys mean nothing to them. */
const NON_TEXT_INPUTS = new Set(['checkbox', 'radio', 'range', 'button', 'color', 'file'])

/**
 * T-113 — which transport action a keypress anywhere in the studio means, or
 * null when it belongs to someone else: a field being typed in, a menu, a
 * dialog, a browser shortcut, or (for Space) the button or checkbox that Space
 * already presses (T-63).
 */
export function transportIntent(e: {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  repeat: boolean
  tagName: string
  inputType: string | null
  isContentEditable: boolean
  blocked: boolean
}): TransportAction | null {
  if (e.blocked || e.ctrlKey || e.metaKey || e.altKey || e.isContentEditable) return null
  const tag = e.tagName.toUpperCase()
  if (tag === 'TEXTAREA' || tag === 'SELECT') return null
  if (tag === 'INPUT' && !NON_TEXT_INPUTS.has(e.inputType ?? 'text')) return null
  switch (e.key) {
    case ' ':
      if (e.repeat || tag === 'BUTTON' || tag === 'INPUT' || tag === 'A') return null
      return 'toggle'
    case 'i':
    case 'I':
      return 'in'
    case 'o':
    case 'O':
      return 'out'
    case ',':
      return 'back'
    case '.':
      return 'forward'
    default:
      return null
  }
}

/** Space, I, O, `,` and `.` for the loaded video, wherever focus is. */
function useTransportKeys(video: HTMLVideoElement | null, tourOpen: boolean): void {
  useEffect(() => {
    if (!video) return
    const v = video
    function onKey(e: KeyboardEvent): void {
      const target = e.target instanceof HTMLElement ? e.target : null
      const action = transportIntent({
        key: e.key,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        repeat: e.repeat,
        tagName: target?.tagName ?? '',
        inputType: target instanceof HTMLInputElement ? target.type : null,
        isContentEditable: target?.isContentEditable ?? false,
        blocked: tourOpen || isModalOpen()
      })
      if (!action) return
      e.preventDefault()
      if (action === 'toggle') togglePlayback(v)
      else if (action === 'back') stepFrames(v, -1)
      else if (action === 'forward') stepFrames(v, 1)
      else setMarkerAt(v, action)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [video, tourOpen])
}

export function VideoStudio(): JSX.Element {
  const source = useVideoStore((s) => s.source)
  const clipCount = useVideoStore((s) => s.clips.length)
  const clearSource = useVideoStore((s) => s.clearSource)
  const undo = useVideoStore((s) => s.undo)
  const redo = useVideoStore((s) => s.redo)
  const canUndo = useVideoStore((s) => s.canUndo())
  const canRedo = useVideoStore((s) => s.canRedo())
  const loadAudioSource = useAudioStore((s) => s.loadSource)
  const navigate = useNavigate()
  const [extractingAudio, setExtractingAudio] = useState(false)
  // T-38: the Player publishes its <video> here as it attaches, so the output
  // preview has the element on the very next render. It used to be read off a
  // global during the render that MOUNTS the Player — always null, and the
  // studio re-renders only on source / clip-count / undo-availability, never
  // on playback, so the preview stayed a blank 300x150 canvas until the first
  // undoable edit.
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null)
  // T-86: the first-visit tour waits for a video — an empty studio is only the
  // importer, and a coachmark over it points at trim handles that are not there.
  const tutorial = useTutorial(videoTutorial, source !== null)

  // T-15: videoStore has had full history since round 18, but the studio
  // exposed no way to reach it — trims, clip removal, and color grades were
  // un-undoable in place. Same binding as Audio Studio and Stream Graphics.
  useUndoRedoHotkeys(undo, redo)
  useTransportKeys(videoEl, tutorial.active)

  function handleClose(): void {
    // UX round 18: clearSource() silently wiped every clip and its edits.
    // Confirm first whenever there is anything to lose (source load always
    // creates at least one clip, and clearSource also drops undo history,
    // so this is unrecoverable).
    if (clipCount > 0) {
      const ok = confirm(
        `Close this video? ${countOf(clipCount, 'clip')} and their edits will be discarded.`
      )
      if (!ok) return
    }
    clearSource()
  }

  async function cleanAudioFlow(): Promise<void> {
    if (!source) return
    // T-115: this video's audio already in Audio Studio — go back to that
    // work rather than re-extracting over it. Anything else is asked about.
    if (useAudioStore.getState().source?.fromVideo?.videoPath === source.filePath) {
      navigate('/audio')
      return
    }
    if (!(await confirmReplaceWork(['audio']))) return
    setExtractingAudio(true)
    toast.loading('Extracting audio…', { id: 'extract-audio' })
    try {
      const wavPath = await window.api.audio.extractFromVideo(source.filePath)
      await loadAudioSource(wavPath, source.filePath)
      toast.dismiss('extract-audio')
      toast.success('Opening Audio Studio')
      navigate('/audio')
    } catch (err) {
      toast.dismiss('extract-audio')
      reportFailure(err, { failed: "Couldn't extract the audio." })
    } finally {
      setExtractingAudio(false)
    }
  }

  return (
    <main className="h-full overflow-auto px-8 py-6 flex flex-col gap-5">
      <header className="flex items-center justify-between">
        <div>
          <HomeLink />
          <h1 tabIndex={-1} className="text-2xl font-semibold mt-1">Video Studio</h1>
        </div>
        <div className="flex items-center gap-3 text-sm text-ink-muted">
          {source ? (
            <>
              <button
                className="btn-ghost px-3 py-1.5 disabled:opacity-50 inline-flex items-center gap-1.5"
                disabled={!canUndo}
                onClick={undo}
                title="Undo (Ctrl+Z)"
              >
                <Icon name="undo" size={15} /> Undo
              </button>
              <button
                className="btn-ghost px-3 py-1.5 disabled:opacity-50 inline-flex items-center gap-1.5"
                disabled={!canRedo}
                onClick={redo}
                title="Redo (Ctrl+Y)"
              >
                <Icon name="redo" size={15} /> Redo
              </button>
              <button
                className="btn-ghost px-3 py-1.5 disabled:opacity-50 inline-flex items-center gap-1.5"
                onClick={cleanAudioFlow}
                disabled={extractingAudio}
                title="Extract this video's audio and open it in Audio Studio"
              >
                <Icon name="audio" size={15} /> Clean audio
              </button>
              <span className="truncate max-w-[40ch]">{source.fileName}</span>
              <button className="btn-ghost px-3 py-1.5" onClick={handleClose}>
                Close
              </button>
            </>
          ) : null}
          <TutorialButton onClick={tutorial.start} />
        </div>
      </header>

      {source ? (
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_clamp(300px,18%,460px)] gap-5">
          {/* T-116: the preview stays in view while the side panels scroll. The
              column is never taller than the window and scrolls on its own, so
              the Export panel under the preview is always reachable. */}
          <div className="flex flex-col gap-4 min-w-0 self-start lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto lg:p-1 lg:-m-1">
            <div data-tutorial="video-player"><Player onVideoElement={setVideoEl} /></div>
            <div data-tutorial="video-timeline"><Timeline /></div>
            <ExportPanel />
          </div>
          <div className="flex flex-col gap-4">
            <ClipList />
            <OutputPreview videoElement={videoEl} />
            <ColorGradePanel />
            <HighlightPanel />
            <ChatHighlightPanel />
            <ReframePanel />
            <GifPanel />
            <CompilationPanel />
            <PipPanel />
            <CaptionsPanel />
            <TextOverlayEditor />
            <PostChecklist />
          </div>
        </div>
      ) : (
        <div data-tutorial="video-import"><Importer /></div>
      )}

      {tutorial.active ? (
        <Tutorial def={tutorial.def} onClose={tutorial.stop} />
      ) : null}
    </main>
  )
}
