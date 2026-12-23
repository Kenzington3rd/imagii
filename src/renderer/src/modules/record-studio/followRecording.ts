import { useAudioStore } from '../audio-studio/state/audioStore'
import { useVideoJobs, useVideoStore } from '../video-studio/store/videoStore'

/**
 * T-130: a recording that is renamed or moved while a studio has it open must
 * stay open, not turn into a missing file at the next export.
 */

const nameOf = (p: string): string => p.split(/[\\/]/).pop() ?? p

/** True while a Video Studio job is still reading this file. */
export function inUseByJob(path: string): boolean {
  if (useVideoStore.getState().source?.filePath !== path) return false
  const { export: exp, clipKit, highlights, captions, reframe, gif, compile, pip } =
    useVideoJobs.getState()
  return [exp, clipKit, highlights, captions, reframe, gif, compile, pip].some((j) => j.running)
}

export async function followRecording(from: string, to: string): Promise<void> {
  const url = window.api.video.fileUrl(to)
  const fileName = nameOf(to)
  const video = useVideoStore.getState().source
  if (video?.filePath === from) {
    useVideoStore.setState({ source: { ...video, filePath: to, fileName, url } })
  }
  // A transcript belongs to a video by its path.
  if (useVideoJobs.getState().captions.forPath === from) {
    useVideoJobs.getState().patch('captions', { forPath: to })
  }
  const audio = useAudioStore.getState().source
  if (audio?.filePath === from) {
    useAudioStore.setState({ source: { ...audio, filePath: to, fileName, url } })
  } else if (audio?.fromVideo?.videoPath === from) {
    useAudioStore.setState({ source: { ...audio, fromVideo: { videoPath: to } } })
  }
  const recent = (await window.api.settings.get<string[]>('recentFiles.video')) ?? []
  if (recent.includes(from)) {
    await window.api.settings.set(
      'recentFiles.video',
      recent.map((p) => (p === from ? to : p))
    )
  }
}
