import { useEffect } from 'react'
import { NON_TEXT_INPUT_TYPES } from '@shared/undoHistory'
import { hasDialogClaim } from './useFocusTrap'

/** The subset of a KeyboardEvent the undo/redo decision needs. */
export interface UndoRedoKey {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  /** `event.target`'s tagName — typing must never trigger studio undo. */
  tagName: string
  /** An INPUT's `type`; missing reads as a text field. */
  inputType?: string
  /** Is a dialog or coachmark open? Either is a claim over the window (T-68, T-75). */
  modalOpen: boolean
}

/**
 * T-15: Audio Studio (round 15) and Stream Graphics each carried their own copy
 * of this branch, and Video Studio — the studio with the most undoable
 * actions — carried none, so Ctrl+Z did nothing there. Third copy is where
 * the STYLE_GUIDE says to extract, and a pure decision function is the only
 * part of a window keydown listener a node-env unit test can drive.
 */
export function undoRedoIntent(e: UndoRedoKey): 'undo' | 'redo' | null {
  // T-78: a slider or tick box keeps focus after use and has no undo of its
  // own, so Ctrl+Z right after a drag is the studio's.
  // The guards first: a text field owns its own undo stack, and Ctrl+Z while
  // renaming a clip must not roll back the timeline. T-68 adds the other
  // owner of a keystroke — an open dialog. Undoing behind a scrim rewrites
  // the document the dialog is showing, with the change hidden until it
  // closes; the same hole let Delete remove a layer behind the Variants
  // dialog. Both are the window-level handler answering for a window it no
  // longer owns.
  if (e.tagName === 'TEXTAREA') return null
  if (e.tagName === 'INPUT' && !NON_TEXT_INPUT_TYPES.has(e.inputType ?? 'text')) return null
  if (e.modalOpen) return null
  const ctrl = e.ctrlKey || e.metaKey
  if (!ctrl) return null
  const key = e.key.toLowerCase()
  if (key === 'z' && !e.shiftKey) return 'undo'
  if (key === 'y' || (key === 'z' && e.shiftKey)) return 'redo'
  return null
}

/**
 * Window-level Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z for a studio's own history.
 * Used by Video Studio, Audio Studio, and Stream Graphics.
 */
export function useUndoRedoHotkeys(undo: () => void, redo: () => void): void {
  useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      const intent = undoRedoIntent({
        key: e.key,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey,
        tagName: (e.target as HTMLElement | null)?.tagName ?? '',
        inputType: (e.target as HTMLInputElement | null)?.type,
        modalOpen: hasDialogClaim()
      })
      if (!intent) return
      e.preventDefault()
      if (intent === 'undo') undo()
      else redo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo, redo])
}
