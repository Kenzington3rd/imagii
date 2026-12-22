import { PROJECT_TOO_BIG_PREFIX } from '@shared/projectValidation'

/** When to write the next autosave. No React, so the timing is testable. */
export const AUTOSAVE_DEBOUNCE_MS = 5000
/** T-115: edits that never pause still reach disk this often. */
export const AUTOSAVE_MAX_WAIT_MS = 30_000

export function createSaveScheduler(save: () => void): { poke: () => void; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null
  /** When the oldest unsaved edit happened; null when nothing is pending. */
  let since: number | null = null
  function clear(): void {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }
  return {
    poke: () => {
      clear()
      since ??= Date.now()
      const wait = Math.min(AUTOSAVE_DEBOUNCE_MS, since + AUTOSAVE_MAX_WAIT_MS - Date.now())
      timer = setTimeout(() => {
        timer = null
        since = null
        save()
      }, Math.max(0, wait))
    },
    cancel: () => {
      clear()
      since = null
    }
  }
}

/**
 * The store fields that are the user's work or their place in it. Playheads,
 * loading flags and view settings are deliberately absent: playback updates
 * them many times a second, and the quit flush captures the playhead anyway.
 */
const SAVED_FIELDS = [
  'source',
  'clips',
  'selectedClipId',
  'srtPath',
  'chain',
  'doc',
  'selectedLayerId'
] as const

interface Subscribable {
  subscribe: (listener: (state: object, prev: object) => void) => () => void
}

/** Call `onChange` when a studio's saved work changes. Returns the unsubscriber. */
export function watchStudios(stores: Subscribable[], onChange: () => void): () => void {
  const unsubs = stores.map((s) =>
    s.subscribe((state, prev) => {
      const a = state as Record<string, unknown>
      const b = prev as Record<string, unknown>
      if (SAVED_FIELDS.some((key) => a[key] !== b[key])) onChange()
    })
  )
  return () => unsubs.forEach((u) => u())
}

/**
 * T-115: an autosave refused for size is told to the user once per session —
 * it used to stop with only a console warning. Returns true when it was the
 * size refusal (told now or already).
 */
export function createTooBigNotice(notify: (message: string) => void): (reason: string) => boolean {
  let told = false
  return (reason) => {
    if (!reason.startsWith(PROJECT_TOO_BIG_PREFIX)) return false
    if (!told) notify(`${reason} Autosave can't back it up until then.`)
    told = true
    return true
  }
}
