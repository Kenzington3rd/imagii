import { contextBridge, ipcRenderer } from 'electron'
import { pathToImagiiFileUrl } from '../shared/fileUrl'
import type { ImagiiApi, SettingsKey } from '../shared/api'
import type { ExportJobSpec, ExportProgress } from '../shared/clip'
import type {
  AudioExportSpec,
  AudioJobProgress,
  AudioMuxSpec,
  AudioPreviewSpec,
  ChainSpec
} from '../shared/audio'
import type { ImageSaveManyRequest, ImageSaveRequest } from '../shared/canvas'
import type { MoodBoardCollection, SearchResult } from '../shared/search'
import type {
  CaptionsProgress,
  ModelInstallProgress,
  TranscribeRequest,
  BurnInRequest
} from '../shared/captions'
import type {
  ImagiiProject,
  RecordingFinalizeSpec
} from '../shared/workspace'

const api: ImagiiApi = {
  settings: {
    get: (key: SettingsKey) => ipcRenderer.invoke('settings:get', key),
    set: (key: SettingsKey, value: unknown) => ipcRenderer.invoke('settings:set', key, value)
  },
  app: {
    quit: () => ipcRenderer.send('app:quit'),
    getVersion: () => ipcRenderer.invoke('app:getVersion')
  },
  video: {
    probe: (filePath: string) => ipcRenderer.invoke('video:probe', filePath),
    pickFile: () => ipcRenderer.invoke('video:pickFile'),
    convertForImport: (filePath: string, jobId?: string) =>
      ipcRenderer.invoke('video:convertForImport', { filePath, jobId }),
    cancelConvert: (jobId: string) => ipcRenderer.invoke('video:cancelConvert', jobId),
    onConvertProgress: (handler) => {
      const listener = (_e: unknown, p: Parameters<typeof handler>[0]): void => handler(p)
      ipcRenderer.on('video:convertProgress', listener)
      return () => ipcRenderer.removeListener('video:convertProgress', listener)
    },
    pickOutputDir: (title?: string) => ipcRenderer.invoke('video:pickOutputDir', title),
    // Bug-fix (2026-08-14): must be the SAME builder the protocol
    // handler's parser mirrors. The old inline copy here disagreed with
    // the handler and no media ever loaded — see src/shared/fileUrl.ts.
    fileUrl: (filePath: string) => pathToImagiiFileUrl(filePath),
    exportBatch: (jobs: ExportJobSpec[], batchId?: string) =>
      ipcRenderer.invoke('video:exportBatch', jobs, batchId),
    cancelBatch: (batchId: string) => ipcRenderer.invoke('video:cancelBatch', batchId),
    cancel: (jobId: string) => ipcRenderer.invoke('video:cancel', jobId),
    cancelAll: () => ipcRenderer.invoke('video:cancelAll'),
    revealInFolder: (filePath: string) => ipcRenderer.invoke('video:revealInFolder', filePath),
    onProgress: (handler: (p: ExportProgress) => void) => {
      const listener = (_e: unknown, p: ExportProgress): void => handler(p)
      ipcRenderer.on('video:progress', listener)
      return () => ipcRenderer.removeListener('video:progress', listener)
    },
    onJobComplete: (handler) => {
      const listener = (_e: unknown, info: { jobId: string; outputPath: string }): void =>
        handler(info)
      ipcRenderer.on('video:jobComplete', listener)
      return () => ipcRenderer.removeListener('video:jobComplete', listener)
    },
    reframe: (params) => ipcRenderer.invoke('video:reframe', params),
    // Round 17 B1-B5: per-job cancel buttons. The renderer mints the jobId
    // (via nanoid), passes it into the kick-off call, and uses the same id
    // for cancel. cancelHighlight is single-slot so no id is needed.
    cancelReframe: (jobId: string) =>
      ipcRenderer.invoke('video:cancelReframe', jobId),
    cancelGif: (jobId: string) => ipcRenderer.invoke('video:cancelGif', jobId),
    cancelConcat: (jobId: string) =>
      ipcRenderer.invoke('video:cancelConcat', jobId),
    cancelPip: (jobId: string) => ipcRenderer.invoke('video:cancelPip', jobId),
    cancelHighlight: () => ipcRenderer.invoke('video:cancelHighlight'),
    onReframeProgress: (handler) => {
      const listener = (
        _e: unknown,
        p: { jobId: string; phase: string; percent: number }
      ): void => handler(p)
      ipcRenderer.on('video:reframeProgress', listener)
      return () => ipcRenderer.removeListener('video:reframeProgress', listener)
    },
    findHighlights: (sourcePath: string) =>
      ipcRenderer.invoke('video:findHighlights', sourcePath),
    analyzeClipHook: (params) => ipcRenderer.invoke('video:analyzeClipHook', params),
    extractFrame: (params) => ipcRenderer.invoke('video:extractFrame', params),
    makeKitDir: (params) => ipcRenderer.invoke('video:makeKitDir', params),
    onHighlightProgress: (handler) => {
      const listener = (
        _e: unknown,
        p: { jobId: string; phase: string; percent: number }
      ): void => handler(p)
      ipcRenderer.on('video:highlightProgress', listener)
      return () => ipcRenderer.removeListener('video:highlightProgress', listener)
    },
    exportGif: (params) => ipcRenderer.invoke('video:exportGif', params),
    listCustomPresets: () => ipcRenderer.invoke('video:listCustomPresets'),
    saveCustomPreset: (preset) => ipcRenderer.invoke('video:saveCustomPreset', preset),
    deleteCustomPreset: (id: string) => ipcRenderer.invoke('video:deleteCustomPreset', id),
    concat: (params) => ipcRenderer.invoke('video:concat', params),
    pipComposite: (params) => ipcRenderer.invoke('video:pipComposite', params)
  },
  audio: {
    probe: (filePath: string) => ipcRenderer.invoke('audio:probe', filePath),
    pickFile: () => ipcRenderer.invoke('audio:pickFile'),
    pickOutputFile: (options) => ipcRenderer.invoke('audio:pickOutputFile', options),
    extractFromVideo: (videoPath: string) =>
      ipcRenderer.invoke('audio:extractFromVideo', videoPath),
    export: (spec: AudioExportSpec) => ipcRenderer.invoke('audio:export', spec),
    mux: (spec: AudioMuxSpec) => ipcRenderer.invoke('audio:mux', spec),
    cancel: (jobId: string) => ipcRenderer.invoke('audio:cancel', jobId),
    preview: (spec: AudioPreviewSpec) => ipcRenderer.invoke('audio:preview', spec),
    discardPreview: () => ipcRenderer.invoke('audio:discardPreview'),
    revealInFolder: (filePath: string) => ipcRenderer.invoke('audio:revealInFolder', filePath),
    suggestOutputName: (sourcePath: string, format: string) =>
      ipcRenderer.invoke('audio:suggestOutputName', sourcePath, format),
    onProgress: (handler: (p: AudioJobProgress) => void) => {
      const listener = (_e: unknown, p: AudioJobProgress): void => handler(p)
      ipcRenderer.on('audio:progress', listener)
      return () => ipcRenderer.removeListener('audio:progress', listener)
    },
    listPresets: () => ipcRenderer.invoke('audio:listPresets'),
    savePreset: (name: string, chain: ChainSpec) =>
      ipcRenderer.invoke('audio:savePreset', name, chain),
    deletePreset: (id: string) => ipcRenderer.invoke('audio:deletePreset', id)
  },
  image: {
    save: (req: ImageSaveRequest) => ipcRenderer.invoke('image:save', req),
    saveMany: (req: ImageSaveManyRequest) => ipcRenderer.invoke('image:saveMany', req),
    storeAsset: (req: { dataUrl: string }) => ipcRenderer.invoke('image:storeAsset', req)
  },
  search: {
    images: (query: string) => ipcRenderer.invoke('search:images', query)
  },
  captions: {
    status: () => ipcRenderer.invoke('captions:status'),
    transcribe: (req: TranscribeRequest) => ipcRenderer.invoke('captions:transcribe', req),
    burnIn: (req: BurnInRequest) => ipcRenderer.invoke('captions:burnIn', req),
    saveSrt: (srtPath: string, defaultName: string) =>
      ipcRenderer.invoke('captions:saveSrt', srtPath, defaultName),
    copySrtTo: (params) => ipcRenderer.invoke('captions:copySrtTo', params),
    pickBurnInOutput: (defaultName: string) =>
      ipcRenderer.invoke('captions:pickBurnInOutput', defaultName),
    openBinFolder: () => ipcRenderer.invoke('captions:openBinFolder'),
    openModelsFolder: () => ipcRenderer.invoke('captions:openModelsFolder'),
    // Round 17 B6: cancel an in-flight caption burn-in from the panel.
    cancelBurnIn: () => ipcRenderer.invoke('captions:cancelBurnIn'),
    cancelTranscribe: (jobId: string) => ipcRenderer.invoke('captions:cancelTranscribe', jobId),
    onProgress: (handler: (p: CaptionsProgress) => void) => {
      const listener = (_e: unknown, p: CaptionsProgress): void => handler(p)
      ipcRenderer.on('captions:progress', listener)
      return () => ipcRenderer.removeListener('captions:progress', listener)
    },
    installModel: () => ipcRenderer.invoke('captions:installModel'),
    cancelInstall: () => ipcRenderer.invoke('captions:cancelInstall'),
    onModelProgress: (handler: (p: ModelInstallProgress) => void) => {
      const listener = (_e: unknown, p: ModelInstallProgress): void => handler(p)
      ipcRenderer.on('captions:modelProgress', listener)
      return () => ipcRenderer.removeListener('captions:modelProgress', listener)
    }
  },
  moodboard: {
    list: () => ipcRenderer.invoke('moodboard:list'),
    create: (name: string) => ipcRenderer.invoke('moodboard:create', name),
    delete: (id: string) => ipcRenderer.invoke('moodboard:delete', id),
    rename: (id: string, name: string) => ipcRenderer.invoke('moodboard:rename', id, name),
    addItem: (collectionId: string, result: SearchResult) =>
      ipcRenderer.invoke('moodboard:addItem', collectionId, result),
    removeItem: (collectionId: string, itemId: string) =>
      ipcRenderer.invoke('moodboard:removeItem', collectionId, itemId),
    restore: (collections: MoodBoardCollection[]) =>
      ipcRenderer.invoke('moodboard:restore', collections),
    refreshThumbs: (id: string) => ipcRenderer.invoke('moodboard:refreshThumbs', id),
    clearThumbs: () => ipcRenderer.invoke('moodboard:clearThumbs')
  },
  project: {
    save: (project: ImagiiProject, defaultName?: string) =>
      ipcRenderer.invoke('project:save', project, defaultName),
    load: () => ipcRenderer.invoke('project:load')
  },
  autosave: {
    write: (project: ImagiiProject) => ipcRenderer.invoke('autosave:write', project),
    read: () => ipcRenderer.invoke('autosave:read'),
    info: () => ipcRenderer.invoke('autosave:info'),
    clear: () => ipcRenderer.invoke('autosave:clear'),
    // T-47: main asks for one last snapshot as the app goes down, so the
    // file on disk is the LAST state and not the last debounce tick. The
    // reply is one-way — main never reports back, because a quitting UI
    // cannot show an error anyway (T-44's rule about raw IPC text).
    onQuitFlush: (provider: () => ImagiiProject | null) => {
      const listener = (): void => {
        let project: ImagiiProject | null = null
        try {
          project = provider()
        } catch {
          project = null
        }
        ipcRenderer.send('autosave:quitSnapshot', project)
      }
      ipcRenderer.on('autosave:requestQuitSnapshot', listener)
      return () => ipcRenderer.removeListener('autosave:requestQuitSnapshot', listener)
    }
  },
  recording: {
    listSources: () => ipcRenderer.invoke('recording:listSources'),
    // Round 18 H1: streaming save protocol — chunks cross the bridge one
    // at a time instead of as one recording-sized ArrayBuffer.
    begin: () => ipcRenderer.invoke('recording:begin'),
    ended: (id: string) => ipcRenderer.invoke('recording:ended', id),
    markers: (filePath: string) => ipcRenderer.invoke('recording:markers', filePath),
    onHotkeyStop: (handler: () => void) => {
      const listener = (): void => handler()
      ipcRenderer.on('recording:hotkeyStop', listener)
      return () => ipcRenderer.removeListener('recording:hotkeyStop', listener)
    },
    onMarkerAdded: (handler: (count: number) => void) => {
      const listener = (_e: unknown, count: number): void => handler(count)
      ipcRenderer.on('recording:markerAdded', listener)
      return () => ipcRenderer.removeListener('recording:markerAdded', listener)
    },
    appendChunk: (id: string, chunk: ArrayBuffer) =>
      ipcRenderer.invoke('recording:appendChunk', id, chunk),
    finalize: (id: string, spec: RecordingFinalizeSpec) =>
      ipcRenderer.invoke('recording:finalize', id, spec),
    abandon: (id: string) => ipcRenderer.invoke('recording:abandon', id),
    outputDir: () => ipcRenderer.invoke('recording:outputDir'),
    latest: (preferred?: string) => ipcRenderer.invoke('recording:latest', preferred),
    rename: (filePath: string, name: string) =>
      ipcRenderer.invoke('recording:rename', filePath, name),
    saveAs: (filePath: string) => ipcRenderer.invoke('recording:saveAs', filePath),
    // M6 fix (round 15): renderer can show conversion progress and abort.
    cancelSave: () => ipcRenderer.invoke('recording:cancelSave'),
    onProgress: (handler: (info: { percent: number; message?: string }) => void) => {
      const listener = (
        _e: unknown,
        info: { percent: number; message?: string }
      ): void => handler(info)
      ipcRenderer.on('recording:progress', listener)
      return () => ipcRenderer.removeListener('recording:progress', listener)
    }
  }
}

contextBridge.exposeInMainWorld('api', api)
