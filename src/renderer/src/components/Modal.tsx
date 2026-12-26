import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useFocusTrap } from '../hooks/useFocusTrap'

interface ModalProps {
  open: boolean
  onClose: () => void
  title?: string
  /** Optional aria-label for AT when there is no visible title. */
  ariaLabel?: string
  /** Pass `false` to disable the Escape-to-close behavior (rare). */
  closeOnEscape?: boolean
  /** Pass `false` to disable the scrim-click-to-close behavior. */
  closeOnScrimClick?: boolean
  /** Extra class names for the inner content card. */
  className?: string
  children: ReactNode
}

/**
 * M12 fix (round 15): shared dialog helper used by TemplatesDialog,
 * CustomPresetManager, ThumbnailVariants, SafeZoneWarningModal, FixWizard,
 * HotkeyOverlay, NameDialog, ClipKitButton, and the video-studio
 * ExportPanel. Centralizes:
 *   - role="dialog" + aria-modal="true"
 *   - aria-labelledby (or aria-label when no visible title)
 *   - first-focusable-on-mount + Tab trapping + focus restore on unmount
 *     (all three from `useFocusTrap`, which the tutorial coachmark shares
 *     since T-64 — one trap, two dialogs)
 *   - Escape-to-close, but only for the TOPMOST dialog (T-73)
 *   - Scrim-click-to-close (and stopPropagation on the inner card)
 *
 * Body scroll lock is NOT added here — every previous modal positioned itself
 * over a fixed-height app shell so the renderer doesn't scroll in the first
 * place. If a future host adds long-scroll content we'll layer that on then.
 */

/**
 * How many Modals are open. Counted for the `?` overlay (T-72), which must
 * not stack over someone else's dialog but has to stay live over the tutorial
 * coachmark, which is not a Modal. Studio hotkeys ask `hasDialogClaim` in
 * `hooks/useFocusTrap.ts` instead, which counts the coachmark too (T-75).
 */
let openModals = 0

/**
 * How many `<Modal>`s are open right now.
 *
 * T-72: a count rather than a boolean because HotkeyOverlay is BOTH a
 * window-level key handler and a Modal. "Is any modal open" is the wrong
 * question for it — once it is up, one of the open modals is its own, and a
 * blanket guard would leave `?` unable to close the overlay it opened. The
 * count lets a handler subtract its own claim and ask the real question:
 * "is a modal that isn't mine open?"
 */
export function openModalCount(): number {
  return openModals
}

export function Modal({
  open,
  onClose,
  title,
  ariaLabel,
  closeOnEscape = true,
  closeOnScrimClick = true,
  className = '',
  children
}: ModalProps): JSX.Element | null {
  const contentRef = useRef<HTMLDivElement | null>(null)
  // B7 fix (round 16): React 18 useId() so two titled Modals mounted at once
  // anywhere in the tree don't collide on a shared aria-labelledby target.
  const generatedTitleId = useId()
  const isTopmost = useFocusTrap(open, contentRef)

  useEffect(() => {
    if (!open) return
    openModals++
    return () => {
      openModals--
    }
  }, [open])

  useEffect(() => {
    if (!open || !closeOnEscape) return
    function onKey(e: KeyboardEvent): void {
      if (e.key !== 'Escape') return
      // T-73: one Escape closes ONE dialog. Every open dialog — Modal or the
      // tutorial coachmark — has a listener on this same event, so without
      // the claim the `?` shortcuts overlay raised over a coachmark took the
      // coachmark down with it.
      if (!isTopmost()) return
      e.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, closeOnEscape, onClose, isTopmost])

  if (!open) return null

  const titleId = title ? generatedTitleId : undefined
  const labelProps = titleId
    ? { 'aria-labelledby': titleId }
    : ariaLabel
      ? { 'aria-label': ariaLabel }
      : {}

  // T-73: z-[1200] sits above the tutorial coachmark's z-[1000]. A Modal can
  // only ever open OVER a coachmark (the scrim eats every click that would
  // open one the other way round), so the dialog that owns Escape is also the
  // dialog on top of the screen — the shortcuts overlay `?` raises over a
  // coachmark is clickable rather than dimmed underneath it.
  // T-77: portaled out of #root, which is inert while a dialog is open.
  return createPortal(
    <div
      className="fixed inset-0 z-[1200] bg-bg-base/70 flex items-center justify-center p-6"
      onClick={() => {
        if (closeOnScrimClick) onClose()
      }}
    >
      <div
        ref={contentRef}
        role="dialog"
        aria-modal="true"
        {...labelProps}
        className={`bg-bg-elevated border border-ink-dim/40 rounded-xl shadow-2xl outline-none ${className}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* T-116: the dialog's ONE heading. Content that shows the title to
            the eye marks that copy aria-hidden instead of adding a second. */}
        {title ? (
          <h2 id={titleId} className="sr-only">
            {title}
          </h2>
        ) : null}
        {children}
      </div>
    </div>,
    document.body
  )
}
