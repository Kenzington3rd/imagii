import { create } from 'zustand'
import type { Clip } from '@shared/clip'
import { resolveEvenVolume } from './presets'

/**
 * The saved Even volume choice (unset until the user makes one), shared so the
 * Export box and Reframe's line change together.
 */
export const useEvenVolumeBox = create<{ saved?: boolean }>(() => ({}))

/**
 * Whether Clip Kit, Compile and Reframe level their sound. A saved choice wins.
 * Without one, a file that is only ever short-form is levelled (T-141), and the
 * rest follow the ticked platforms as the Export box does.
 */
export async function readEvenVolume(
  clips: readonly Clip[],
  { shortForm = false }: { shortForm?: boolean } = {}
): Promise<boolean> {
  const saved = await window.api.settings.get<boolean>('export.evenVolume')
  if (typeof saved === 'boolean') return saved
  return shortForm || resolveEvenVolume(saved, clips, await window.api.video.listCustomPresets())
}
