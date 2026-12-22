/**
 * T-88: what the "Finishing up" card after Stop says and offers, per state.
 *
 * The card used to be one sentence for every case — "converting and writing
 * to disk…" even with Convert to MP4 off, where nothing converts — with a
 * progress bar that sat at its 2% floor (nothing reports progress for a plain
 * WebM save) and a "Discard recording" button that, in that same case, called a
 * cancel with nothing behind it and did nothing at all. What can actually be
 * stopped is the ffmpeg convert; a WebM save is a stream copy, over in a
 * moment. The card says which one is happening and offers Discard only while
 * there is something for it to stop.
 */

export interface SaveCard {
  /** The status line. */
  status: string
  /** A progress bar only exists for the convert, the one step that reports progress. */
  showProgress: boolean
  /** True while "Discard recording" has a running convert to kill. */
  canDiscard: boolean
  /** A line under the button explaining why it is off, or null. */
  note: string | null
}

export function saveCard(convertToMp4: boolean, discarding: boolean): SaveCard {
  if (!convertToMp4) {
    return {
      status: 'Finishing up — saving to disk…',
      showProgress: false,
      canDiscard: false,
      note: 'Saving a WebM only takes a moment, so there is nothing to stop.'
    }
  }
  if (discarding) {
    return {
      status: 'Discarding the recording…',
      showProgress: false,
      canDiscard: false,
      note: null
    }
  }
  return {
    status: 'Finishing up — converting to MP4…',
    showProgress: true,
    canDiscard: true,
    note: null
  }
}

/**
 * T-108: the card for a take that is recorded but not on disk where the user
 * wants it — the dialog was closed, or the save failed. It always offers Save
 * (or Retry) and Discard, so it is never a dead end.
 */
export interface KeptCard {
  status: string
  note: string
  saveLabel: string
  /** A failed save also offers the kept file itself. */
  showReveal: boolean
}

export function keptCard(error: string | null): KeptCard {
  if (error === null) {
    return {
      status: "Your recording isn't saved yet.",
      note: 'Save it to a file, or discard it if you do not want it.',
      saveLabel: 'Save recording',
      showReveal: false
    }
  }
  return {
    status: "Your recording isn't saved yet.",
    note: error,
    saveLabel: 'Retry',
    showReveal: true
  }
}
