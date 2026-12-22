import toast from 'react-hot-toast'

/**
 * T-92: a success toast that carries the ONLY way to do something next.
 *
 * react-hot-toast's success toast lasts 2 s. Four panels put a bare "Show"
 * button on one (GIF, picture-in-picture, reframe, compilation) and Record put
 * "Show" and "Edit in Video Studio" on another, so a person who looked away
 * for three seconds lost the button. T-116: any timer at all loses it for
 * someone working the keyboard, so an action toast now stays until it is
 * dismissed, and says how: a "Dismiss" button after its actions.
 *
 * One helper, so the duration and the words cannot drift apart by panel
 * (docs/BRANDING_GUIDE.md, "Toasts"). `tests/unit/copyConventions.test.ts`
 * fails on a toast that renders a bare "Show".
 */

/** The label every reveal-the-file button carries. */
export const SHOW_IN_FOLDER = 'Show in folder'

export interface ToastAction {
  label: string
  onClick: () => void
  /** True when pressing it takes the person elsewhere, so the toast is done. */
  dismisses?: boolean
}

/** The toast card is click-through (AppToaster's TOAST_STYLE), so a button
 *  opts back in: these are the only parts of a toast that take a click. */
const BUTTON = 'underline pointer-events-auto'

/**
 * A success toast with buttons after the sentence. `message` is the
 * completion sentence with no trailing period ("Saved the GIF"); the buttons
 * are the actions the person can take on the result.
 */
export function toastWithActions(message: string, actions: ReadonlyArray<ToastAction>): void {
  const id: string = toast.success(
    <span>
      {message}
      {actions.map((action) => (
        <span key={action.label}>
          {' '}
          <button
            className={BUTTON}
            onClick={() => {
              action.onClick()
              if (action.dismisses) toast.dismiss(id)
            }}
          >
            {action.label}
          </button>
        </span>
      ))}{' '}
      <button className={`${BUTTON} text-ink-muted ml-1`} onClick={() => toast.dismiss(id)}>
        Dismiss
      </button>
    </span>,
    { duration: Infinity }
  )
}

/**
 * "Saved the GIF  Show in folder": a finished file and the way to it, plus any
 * `extra` action (Record's "Edit in Video Studio").
 */
export function toastSaved(message: string, outputPath: string, extra?: ToastAction): void {
  toastWithActions(message, [
    {
      label: SHOW_IN_FOLDER,
      onClick: () => {
        void window.api.video.revealInFolder(outputPath)
      }
    },
    ...(extra ? [extra] : [])
  ])
}
