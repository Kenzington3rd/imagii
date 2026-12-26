import { ipcMain, dialog, BrowserWindow, shell } from 'electron'
import path from 'node:path'
import { probeAudio } from '../audio/probe'
import { AUDIO_EXTENSIONS, VIDEO_EXTENSIONS } from '../../shared/mediaFormats'
import { extractAudioFromVideo } from '../audio/extract'
import {
  runAudioExport,
  runAudioReattach,
  runAudioPreview,
  discardAudioPreview,
  cancelAudioJob
} from '../audio/process'
import {
  listPresets as listChainPresets,
  savePreset as saveChainPreset,
  deletePreset as deleteChainPreset
} from '../audio/presets'
import type {
  AudioExportSpec,
  AudioMuxSpec,
  AudioPreviewSpec,
  ChainSpec
} from '../../shared/audio'
import { AUDIO_SAVE_FORMATS, audioFileExtension, clampLufs } from '../../shared/audio'
import {
  assertNonEmptyString,
  assertEnum,
  assertPlainObject,
  assertRange
} from '../../shared/validators'
import { assert } from '../../shared/assert'
import { assertSafeAbsolutePath } from '../../shared/pathSafety'

const AUDIO_FORMATS = ['mp3', 'wav', 'flac', 'aac'] as const

function validateChainSpec(chain: unknown): asserts chain is ChainSpec {
  assertPlainObject(chain, 'chain')
  // T-111: clamped, not refused — ffmpeg only levels to -70..-5.
  assert(Number.isFinite(chain.loudnormTargetLufs), 'chain.loudnormTargetLufs must be a number')
  chain.loudnormTargetLufs = clampLufs(chain.loudnormTargetLufs as number)
  assertRange(chain.gainDb, -60, 60, 'chain.gainDb')
  // T-90: the mains choice is one of two numbers or absent (older projects).
  assert(
    chain.humHz === undefined || chain.humHz === 50 || chain.humHz === 60,
    'chain.humHz must be 50 or 60'
  )
  assert(Array.isArray(chain.cutRegions), 'chain.cutRegions must be an array')
  // secondaryTrack.filePath reaches `ffmpeg -i`; a traversal path would
  // mix an arbitrary file into the export. Optional/null for back-compat.
  const secondary = chain.secondaryTrack
  if (secondary !== undefined && secondary !== null) {
    assertPlainObject(secondary, 'chain.secondaryTrack')
    assertSafeAbsolutePath(secondary.filePath, 'chain.secondaryTrack.filePath')
  }
}

export function registerAudioIpc(): void {
  ipcMain.handle('audio:probe', async (_e, filePath: string) => {
    // B6 fix (round 16): tighten path validators on every audio IPC handler
    // so a traversal path can't reach ffmpeg -i or shell.showItemInFolder.
    // Mirrors the video IPC pass from round 15.
    assertSafeAbsolutePath(filePath, 'audio:probe filePath')
    return probeAudio(filePath)
  })

  ipcMain.handle('audio:pickFile', async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    if (!win) return null
    const result = await dialog.showOpenDialog(win, {
      title: 'Choose an audio file',
      properties: ['openFile'],
      filters: [
        {
          name: 'Audio',
          extensions: [...AUDIO_EXTENSIONS]
        },
        { name: 'Video (extract audio)', extensions: [...VIDEO_EXTENSIONS] },
        { name: 'All files', extensions: ['*'] }
      ]
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  ipcMain.handle(
    'audio:pickOutputFile',
    async (_e, options: { defaultName?: string; format: string } | undefined) => {
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      if (!win) return null
      const format = options?.format ?? 'mp3'
      // The Export panel asks for 'mp4' when it re-attaches the sound to a
      // video; that is a save format as much as 'mp3' is, and the validator
      // used to be the four audio ones only (T-90).
      assertEnum(format, AUDIO_SAVE_FORMATS, 'audio:pickOutputFile format')
      // AAC is saved as .m4a (T-90): a bare .aac is a raw stream most players
      // and editors do not treat as a normal audio file.
      const ext = audioFileExtension(format)
      const result = await dialog.showSaveDialog(win, {
        title: format === 'mp4' ? 'Save video with cleaned audio' : 'Save cleaned audio',
        defaultPath: options?.defaultName ?? `cleaned.${ext}`,
        filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
      })
      if (result.canceled || !result.filePath) return null
      return result.filePath
    }
  )

  ipcMain.handle('audio:extractFromVideo', async (_e, videoPath: string) => {
    assertSafeAbsolutePath(videoPath, 'audio:extractFromVideo videoPath')
    const result = await extractAudioFromVideo(videoPath)
    return result.wavPath
  })

  ipcMain.handle('audio:export', async (e, spec: AudioExportSpec) => {
    assertPlainObject(spec, 'audio:export spec')
    assertNonEmptyString(spec.jobId, 'spec.jobId')
    assertSafeAbsolutePath(spec.sourcePath, 'spec.sourcePath')
    assertSafeAbsolutePath(spec.outputPath, 'spec.outputPath')
    assertEnum(spec.format, AUDIO_FORMATS, 'spec.format')
    validateChainSpec(spec.chain)
    return runAudioExport(spec, (p) => e.sender.send('audio:progress', p))
  })

  ipcMain.handle('audio:mux', async (e, spec: AudioMuxSpec) => {
    assertPlainObject(spec, 'audio:mux spec')
    assertNonEmptyString(spec.jobId, 'spec.jobId')
    assertSafeAbsolutePath(spec.videoPath, 'spec.videoPath')
    assertSafeAbsolutePath(spec.sourcePath, 'spec.sourcePath')
    assertSafeAbsolutePath(spec.outputPath, 'spec.outputPath')
    validateChainSpec(spec.chain)
    return runAudioReattach(spec, (p) => e.sender.send('audio:progress', p))
  })

  ipcMain.handle('audio:preview', async (e, spec: AudioPreviewSpec) => {
    assertPlainObject(spec, 'audio:preview spec')
    assertNonEmptyString(spec.jobId, 'spec.jobId')
    assertSafeAbsolutePath(spec.sourcePath, 'spec.sourcePath')
    assertRange(spec.startSec, 0, Number.MAX_SAFE_INTEGER, 'spec.startSec')
    validateChainSpec(spec.chain)
    return runAudioPreview(spec, (p) => e.sender.send('audio:progress', p))
  })

  ipcMain.handle('audio:discardPreview', () => discardAudioPreview())

  ipcMain.handle('audio:cancel', (_e, jobId: string) => {
    assertNonEmptyString(jobId, 'audio:cancel jobId')
    return cancelAudioJob(jobId)
  })

  ipcMain.handle('audio:revealInFolder', (_e, filePath: string) => {
    assertSafeAbsolutePath(filePath, 'audio:revealInFolder filePath')
    shell.showItemInFolder(filePath)
  })

  ipcMain.handle(
    'audio:suggestOutputName',
    (_e, sourcePath: string, format: string) => {
      assertSafeAbsolutePath(sourcePath, 'sourcePath')
      assertEnum(format, AUDIO_SAVE_FORMATS, 'format')
      const base = path.parse(sourcePath).name
      return `${base}-cleaned.${audioFileExtension(format)}`
    }
  )

  ipcMain.handle('audio:listPresets', () => listChainPresets())
  ipcMain.handle('audio:savePreset', (_e, name: string, chain: ChainSpec) => {
    assertNonEmptyString(name, 'preset name')
    validateChainSpec(chain)
    return saveChainPreset(name, chain)
  })
  ipcMain.handle('audio:deletePreset', (_e, id: string) => {
    assertNonEmptyString(id, 'preset id')
    return deleteChainPreset(id)
  })
}
