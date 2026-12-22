import { describe, it, expect, beforeEach } from 'vitest'
import { useVideoJobs, useVideoStore, type VideoSource } from './videoStore'
import { captureProject } from '../../project/ProjectIO'
import { srtNotBundledMessage } from '../ClipKitButton'
import { reframePhaseLabel } from '../ReframePanel'
import {
  audioOverallPercent,
  useAudioJob
} from '../../audio-studio/state/audioStore'

const source = (filePath: string): VideoSource => ({
  filePath,
  fileName: filePath.slice(1),
  url: '',
  probe: {
    duration: 60,
    width: 1920,
    height: 1080,
    fps: 30,
    videoCodec: 'h264',
    audioCodec: 'aac',
    bitrate: 0,
    sizeBytes: 0
  }
})
const result = { srtPath: '/captions/a.srt', segments: [{ startSec: 0, endSec: 1, text: 'hi' }] }

beforeEach(() => {
  useVideoStore.getState().clearSource()
  useVideoStore.setState({ source: source('/a.mp4') })
})

describe('a finished transcription (T-112)', () => {
  it('attaches to the video it was made for', () => {
    expect(useVideoJobs.getState().applyTranscript('/a.mp4', result)).toBe(true)
    expect(useVideoStore.getState().srtPath).toBe('/captions/a.srt')
    expect(useVideoJobs.getState().captions.segments).toEqual(result.segments)
  })

  it('is dropped when another video was loaded meanwhile', () => {
    useVideoStore.setState({ source: source('/b.mp4') })
    expect(useVideoJobs.getState().applyTranscript('/a.mp4', result)).toBe(false)
    expect(useVideoStore.getState().srtPath).toBeNull()
    expect(useVideoJobs.getState().captions.segments).toBeNull()
  })
})

describe('job state', () => {
  it('a new video drops finished results, keeps running jobs and typed text', () => {
    const { patch } = useVideoJobs.getState()
    patch('export', { running: true, batchId: 'b' })
    patch('highlights', { candidates: [], chatText: 'my log' })
    patch('chatSpikes', { chatText: 'my other log', peaks: [] })
    useVideoStore.getState().clearSource()
    const jobs = useVideoJobs.getState()
    expect(jobs.export).toMatchObject({ running: true, batchId: 'b' })
    expect(jobs.highlights).toMatchObject({ candidates: null, chatText: 'my log' })
    expect(jobs.chatSpikes).toMatchObject({ peaks: null, chatText: 'my other log' })
    patch('export', { running: false, batchId: null })
  })

  it('never reaches a project file', () => {
    useVideoJobs.getState().patch('highlights', { chatText: 'secret-job-text' })
    expect(JSON.stringify(captureProject())).not.toContain('secret-job-text')
  })
})

describe('the audio export bar (T-100)', () => {
  const plan = { measure: true, mux: false }

  it('is one bar: measuring is the first 30%, rendering the rest', () => {
    expect(audioOverallPercent('measure', 100, plan)).toBe(30)
    expect(audioOverallPercent('render', 0, plan)).toBe(30)
    expect(audioOverallPercent('render', 100, plan)).toBe(100)
    expect(audioOverallPercent('render', 50, { measure: false, mux: false })).toBe(50)
    expect(audioOverallPercent('mux', 0, { measure: true, mux: true })).toBe(60)
  })

  it('never moves backwards when the next pass starts at zero', () => {
    useAudioJob.getState().start({ jobId: 'x', pass: 'measure', plan, percent: 0 })
    useAudioJob.getState().progress({ jobId: 'x', pass: 'measure', percent: 100 })
    useAudioJob.getState().progress({ jobId: 'x', pass: 'render', percent: 0 })
    expect(useAudioJob.getState().job?.percent).toBe(30)
    useAudioJob.getState().finish({})
  })
})

describe('plain words in place of raw fragments (T-100)', () => {
  it('names why the captions file was left out', () => {
    expect(srtNotBundledMessage('source SRT not found')).toBe(
      "The captions file wasn't added to your Clip Kit. It has been moved or deleted. " +
        'Transcribe again, then make the kit again.'
    )
    expect(srtNotBundledMessage("ENOSPC: no space left on device, copyfile 'a' -> 'b'")).toBe(
      "The captions file wasn't added to your Clip Kit. Your disk is full. Free up some space and try again."
    )
  })

  it('says a clip with nothing said in it got no captions file (T-122)', () => {
    expect(srtNotBundledMessage('no cue in range')).toBe(
      'No captions fall inside this clip, so no captions file was added to your Clip Kit.'
    )
  })

  it('names the reframe phases', () => {
    expect(['starting', 'analyzing', 'rendering', 'done'].map(reframePhaseLabel)).toEqual([
      'Starting…',
      'Checking the video…',
      'Rendering…',
      'Done'
    ])
  })
})

describe('the picture-in-picture job (T-100)', () => {
  it('outlives the panel and a change of video: same job, same picks, same Cancel target', () => {
    expect(useVideoJobs.getState().pip).toEqual({
      running: false,
      jobId: null,
      basePath: null,
      overlayPath: null,
      outDir: null
    })
    const { patch } = useVideoJobs.getState()
    patch('pip', { running: true, jobId: 'p1', basePath: '/base.mp4', overlayPath: '/cam.mp4' })
    useVideoStore.getState().clearSource()
    expect(useVideoJobs.getState().pip).toMatchObject({
      running: true,
      jobId: 'p1',
      basePath: '/base.mp4',
      overlayPath: '/cam.mp4'
    })
    patch('pip', { running: false, jobId: null })
  })
})
