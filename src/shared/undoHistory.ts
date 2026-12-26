/**
 * The undo history the three editing studios share: a capped stack of
 * pre-change snapshots, coalesced per gesture (T-40, T-78).
 */

export interface UndoHistory<T> {
  past: T[]
  future: T[]
}

export const HISTORY_LIMIT = 50

/**
 * The fields to spread into the store write that changes `prev`.
 *
 * `key` null = a discrete action: always one new step, and it closes any open
 * gesture. A non-null key marks a run of high-frequency changes (a slider
 * drag): only the first records `prev`, the rest return nothing. The store's
 * `endGesture` (see `endGestureFor`) sets `historyKey` back to null, so the
 * next drag of the same slider is a new step.
 */
export function recordStep<T>(
  state: { history: UndoHistory<T>; historyKey: string | null },
  key: string | null,
  prev: T
): { history?: UndoHistory<T>; historyKey?: string | null } {
  if (key !== null && key === state.historyKey) return {}
  return {
    history: { past: [...state.history.past, prev].slice(-HISTORY_LIMIT), future: [] },
    historyKey: key
  }
}

/**
 * The write that ends the open gesture, or null when there is nothing to end.
 *
 * A control that ends on leaving (blur, Enter) passes its own `key`: the next
 * slider fires its first `input` BEFORE the focused control's blur, so an
 * unscoped end there splits that drag in two (T-128). No `key` means "whatever
 * is open is over", which is what a pointer or key release means.
 */
export function endGestureFor(
  state: { historyKey: string | null },
  key?: string
): { historyKey: null } | null {
  if (state.historyKey === null || (key !== undefined && key !== state.historyKey)) return null
  return { historyKey: null }
}

/**
 * Input types with no typing in them: releasing one ends the gesture (T-80),
 * and Ctrl+Z on a focused one belongs to the studio (T-78). Anything else,
 * including a missing or unknown type, is a text field.
 */
export const NON_TEXT_INPUT_TYPES: ReadonlySet<string> = new Set([
  'range',
  'checkbox',
  'radio',
  'color',
  'button',
  'submit',
  'reset',
  'image',
  'file'
])
