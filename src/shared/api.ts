import type {
  Clip,
  CompileSegment,
  CropRect,
  ExportJobSpec,
  ExportProgress,
  ExportResult,
  WatermarkSpec
} from './clip'
import type {
  AudioProbe,
  AudioExportSpec,
  AudioJobProgress,
  AudioJobResult,
  AudioMuxSpec,
  AudioPreviewSpec,
  AudioPreviewResult,
  ChainSpec
} from './audio'
import type { SearchResponse, MoodBoardCollection, SearchResult } from './search'
import type {
  CaptionsInstallStatus,
  CaptionsProgress,
  ModelInstallProgress,
  TranscribeRequest,
  TranscribeResult,
  BurnInRequest
} from './captions'
import type {
  ImagiiProject,
  ChainPreset,
  RecordingSource,
  RecordingFile,
  RecordingSaveCancelled,
  RecordingFinalizeSpec,
  RecordingHotkeys,
  RecordingResult
} from './workspace'
import type { CustomPreset } from './customPresets'
import type { ImageSaveManyRequest, ImageSaveRequest } from './canvas'

export type SettingsKey =
  | 'theme'
  | 'welcomeSeen'
  | 'tutorialSeen.video'
  | 'tutorialSeen.audio'
  | 'tutorialSeen.image'
  | 'tutorialSeen.ai'
  | 'streamerHandle'
  // T-49: the corner the handle is drawn in. Remembered with the handle —
  // the two halves of one watermark are one preference.
  | 'watermarkPosition'
  | 'filenameTemplate'
  | 'recentFiles.video'
  | 'recentFiles.audio'
  | 'recentFiles.image'
  | 'record.webcamCorner'
  // T-43: the MP4-vs-WebM choice, the last Record preference that used to
  // reset on every visit.
  | 'record.convertToMp4'
  // T-130: where Stop saves recordings. Unset means Videos/imagii.
  | 'recordings.outputDir'
  // T-132: global keys held while recording. Unset means the defaults.
  | 'hotkeys.stopRecording'
  | 'hotkeys.marker'
  // INIT-E (round 15): persist the last-used output folders so a user
  // exporting many clips doesn't have to re-pick on every batch.
  | 'export.lastOutputDir'
  // T-131: the Even volume box, once the user has set it themselves.
  | 'export.evenVolume'
  | 'clipKit.lastOutputDir'
  // T-47: the window's own geometry, written by main on move/resize/close
  // and validated against the connected displays on the next launch.
  | 'windowBounds'
  // T-20 (round 23): the posting diary used to live in renderer
  // localStorage, so it died with the Chromium profile and never reached a
  // project file. Settings store keeps it with the rest of the app state.
  | 'postingDiary'

export interface VideoProbe {
  duration: number
  width: number
  height: number
  fps: number
  videoCodec: string
  audioCodec: string | null
  bitrate: number
  sizeBytes: number
}

export type Unsubscribe = () => void

export interface ImagiiApi {
  settings: {
    get<T = unknown>(key: SettingsKey): Promise<T | undefined>
    set<T = unknown>(key: SettingsKey, value: T): Promise<void>
  }
  app: {
    quit(): void
    getVersion(): Promise<string>
  }
  video: {
    probe(filePath: string): Promise<VideoProbe>
    pickFile(): Promise<string | null>
    /** Round 20: transcode a non-native container to an mp4 working copy. */
    convertForImport(filePath: string, jobId?: string): Promise<string>
    cancelConvert(jobId: string): Promise<boolean>
    /** `percent` is absent when the source's length is unknown. */
    onConvertProgress(handler: (p: { jobId: string; percent?: number }) => void): Unsubscribe
    pickOutputDir(title?: string): Promise<string | null>
    fileUrl(filePath: string): string
    exportBatch(jobs: ExportJobSpec[], batchId?: string): Promise<ExportResult[]>
    /** Stop one batch (its running job, its thumbnails and all not yet started). */
    cancelBatch(batchId: string): Promise<void>
    cancel(jobId: string): Promise<boolean>
    cancelAll(): Promise<void>
    revealInFolder(filePath: string): Promise<void>
    onProgress(handler: (p: ExportProgress) => void): Unsubscribe
    onJobComplete(handler: (info: { jobId: string; outputPath: string }) => void): Unsubscribe
    reframe(params: {
      jobId?: string
      sourcePath: string
      outDir: string
      position: 'left' | 'center' | 'right'
      /** T-129: 'stacked' puts the `facecam` box over the `gameplay` box. */
      layout?: 'strip' | 'stacked'
      facecam?: CropRect
      gameplay?: CropRect
      /** The clip itself (T-120): its recipe and its name go into the file. */
      clip: Clip
      watermark?: WatermarkSpec | null
      targetWidth: number
      targetHeight: number
      /** T-140: bring the audio to -14 LUFS. */
      evenVolume?: boolean
    }): Promise<{ outputPath: string }>
    // Round 17 B1-B5: per-job cancel buttons in each long-running panel.
    cancelReframe(jobId: string): Promise<boolean>
    cancelGif(jobId: string): Promise<boolean>
    cancelConcat(jobId: string): Promise<boolean>
    cancelPip(jobId: string): Promise<boolean>
    cancelHighlight(): Promise<boolean>
    onReframeProgress(
      handler: (p: { jobId: string; phase: string; percent: number }) => void
    ): Unsubscribe
    findHighlights(sourcePath: string): Promise<
      Array<{ startSec: number; endSec: number; peakDb: number; reason: string }>
    >
    analyzeClipHook(params: {
      sourcePath: string
      startSec: number
      durationSec?: number
    }): Promise<{ audioEnergyDb: number }>
    extractFrame(params: {
      sourcePath: string
      timeSec: number
      outputPath: string
      batchId?: string
      cropRect?: CropRect | null
      width?: number
      height?: number
    }): Promise<{ outputPath: string }>
    makeKitDir(params: { parentDir: string; clipName: string }): Promise<string>
    onHighlightProgress(
      handler: (p: { jobId: string; phase: string; percent: number }) => void
    ): Unsubscribe
    exportGif(params: {
      jobId?: string
      sourcePath: string
      outDir: string
      /** The clip as it is (T-124): crop, grade, text, effects. */
      clip: Clip
      watermark?: WatermarkSpec | null
      width: number
      fps: number
      /** Replaces the clip's own speed. */
      speed: number
    }): Promise<{ outputPath: string }>
    listCustomPresets(): Promise<CustomPreset[]>
    saveCustomPreset(preset: Omit<CustomPreset, 'id'>): Promise<CustomPreset>
    deleteCustomPreset(id: string): Promise<void>
    concat(params: {
      jobId?: string
      sourcePath: string
      outDir: string
      /** The clips as they are (T-120): crop, speed, grade, text, effects. */
      segments: CompileSegment[]
      watermark?: WatermarkSpec | null
      fadeMs: number
      width: number
      height: number
      /** T-131: bring every clip to -14 LUFS. */
      evenVolume?: boolean
    }): Promise<{ outputPath: string }>
    pipComposite(params: {
      jobId?: string
      basePath: string
      overlayPath: string
      outDir: string
      overlayWidth: number
      position: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
      margin: number
    }): Promise<{ outputPath: string }>
  }
  audio: {
    probe(filePath: string): Promise<AudioProbe>
    pickFile(): Promise<string | null>
    pickOutputFile(options: { defaultName?: string; format: string }): Promise<string | null>
    extractFromVideo(videoPath: string): Promise<string>
    export(spec: AudioExportSpec): Promise<AudioJobResult>
    mux(spec: AudioMuxSpec): Promise<AudioJobResult>
    /** T-145: render the 15 seconds at the playhead; main names the file. */
    preview(spec: AudioPreviewSpec): Promise<AudioPreviewResult>
    discardPreview(): Promise<void>
    cancel(jobId: string): Promise<boolean>
    revealInFolder(filePath: string): Promise<void>
    suggestOutputName(sourcePath: string, format: string): Promise<string>
    onProgress(handler: (p: AudioJobProgress) => void): Unsubscribe
    listPresets(): Promise<ChainPreset[]>
    savePreset(name: string, chain: ChainSpec): Promise<ChainPreset>
    deletePreset(id: string): Promise<void>
  }
  /**
   * T-91: Stream Graphics saves through main's native dialogs, so the renderer
   * learns whether a file was really written. (It used to click a hidden
   * `<a download>` and toast "saved" in the same breath, whether or not the
   * Save dialog was then canceled.)
   */
  image: {
    /** The path written, or `null` when the user canceled the dialog. */
    save(req: ImageSaveRequest): Promise<string | null>
    /** One folder picker, then every file in it. `null` when canceled. */
    saveMany(req: ImageSaveManyRequest): Promise<{ dir: string; count: number } | null>
    /** Store a large imported picture as a file; resolves to its path. */
    storeAsset(req: { dataUrl: string }): Promise<string>
  }
  search: {
    images(query: string): Promise<SearchResponse>
  }
  captions: {
    status(): Promise<CaptionsInstallStatus>
    transcribe(req: TranscribeRequest): Promise<TranscribeResult>
    /** `captioned` is false when a ranged burn had no cue inside its range (T-81/T-89). */
    burnIn(req: BurnInRequest): Promise<{ outputPath: string; captioned: boolean }>
    saveSrt(srtPath: string, defaultName: string): Promise<string | null>
    copySrtTo(params: {
      srcPath: string
      destPath: string
      /** T-122: re-time the copy to this clip of the source, at its speed. */
      range?: { startSec: number; endSec: number; speed?: number }
    }): Promise<{ ok: true } | { ok: false; reason: string }>
    pickBurnInOutput(defaultName: string): Promise<string | null>
    openBinFolder(): Promise<void>
    openModelsFolder(): Promise<void>
    // Round 17 B6
    cancelTranscribe(jobId: string): Promise<boolean>
    cancelBurnIn(): Promise<boolean>
    onProgress(handler: (p: CaptionsProgress) => void): Unsubscribe
    installModel(): Promise<{ ok: true; path: string } | { ok: false; reason: string }>
    cancelInstall(): Promise<boolean>
    onModelProgress(handler: (p: ModelInstallProgress) => void): Unsubscribe
  }
  moodboard: {
    list(): Promise<MoodBoardCollection[]>
    create(name: string): Promise<MoodBoardCollection>
    delete(id: string): Promise<void>
    rename(id: string, name: string): Promise<MoodBoardCollection | null>
    /** `added` is false when the picture was already on the board (T-76). */
    addItem(
      collectionId: string,
      result: SearchResult
    ): Promise<{ collection: MoodBoardCollection; added: boolean } | null>
    removeItem(collectionId: string, itemId: string): Promise<MoodBoardCollection | null>
    /** T-110 — fetch again any of a board's thumbnails that left the cache. */
    refreshThumbs(id: string): Promise<MoodBoardCollection | null>
    /** T-58 — make the boards on disk match this list exactly. The inverse
     *  the references undo history steps through; see restoreCollections. */
    restore(collections: MoodBoardCollection[]): Promise<void>
    /** T-29 — empty the on-disk thumbnail cache outright. T-79: the one
     *  deliberate delete on this cache; launch only reclaims orphans, and a
     *  tile whose file goes falls back to `item.thumbnail`. */
    clearThumbs(): Promise<void>
  }
  project: {
    save(project: ImagiiProject, defaultName?: string): Promise<string | null>
    load(): Promise<
      | { ok: true; project: ImagiiProject; filePath: string }
      | { ok: false; reason: string }
      | null
    >
  }
  autosave: {
    write(
      project: ImagiiProject
    ): Promise<{ ok: true; sizeBytes: number } | { ok: false; reason: string }>
    read(): Promise<{
      ok: boolean
      reason?: string
      project?: ImagiiProject
      info?: { exists: boolean; filePath: string; savedAt?: number; ageMs?: number; sizeBytes?: number }
    }>
    info(): Promise<{
      exists: boolean
      filePath: string
      savedAt?: number
      ageMs?: number
      sizeBytes?: number
    }>
    clear(): Promise<void>
    /**
     * T-47: register the provider main calls for a final snapshot on quit.
     * Return null to save nothing (a restore in flight, or an empty
     * session). Fire-and-forget by design — the reply carries a project,
     * never an outcome, so no IPC error text can reach a quitting UI.
     */
    onQuitFlush(provider: () => ImagiiProject | null): Unsubscribe
  }
  recording: {
    listSources(): Promise<RecordingSource[]>
    // Round 18 H1: streaming save protocol. begin opens a temp-file write
    // stream in main; appendChunk streams each MediaRecorder chunk as it
    // arrives (call order = byte order); finalize closes the stream and
    // runs the save dialog + convert/remux. T-108: a failed or cancelled save
    // keeps the take (finalize can be called again); abandon is the Discard.
    begin(): Promise<{ id: string; path: string; hotkeys: RecordingHotkeys }>
    /** T-132: the recorder has stopped; main gives the global keys back. */
    ended(id: string): Promise<void>
    /** T-132: marker times saved beside a recording; empty when none. */
    markers(filePath: string): Promise<number[]>
    onHotkeyStop(handler: () => void): Unsubscribe
    onMarkerAdded(handler: (count: number) => void): Unsubscribe
    appendChunk(id: string, chunk: ArrayBuffer): Promise<void>
    finalize(
      id: string,
      spec: RecordingFinalizeSpec
    ): Promise<RecordingResult | RecordingSaveCancelled | null>
    abandon(id: string): Promise<boolean>
    /** T-130: the folder Stop saves into. */
    outputDir(): Promise<string>
    /** `preferred` if it is still there, else the folder's newest, else null. */
    latest(preferred?: string): Promise<RecordingFile | null>
    /** Resolves to the new path. */
    rename(filePath: string, name: string): Promise<string>
    /** "Save as…": move a saved file. Null when the dialog was closed. */
    saveAs(filePath: string): Promise<string | null>
    // M6 fix (round 15): expose conversion progress + cancel to the renderer.
    cancelSave(): Promise<boolean>
    onProgress(
      handler: (info: { percent: number; message?: string }) => void
    ): Unsubscribe
  }
}

declare global {
  interface Window {
    api: ImagiiApi
  }
}
