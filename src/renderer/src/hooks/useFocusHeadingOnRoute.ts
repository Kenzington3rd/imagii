import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'

/**
 * T-116: after moving to another page, focus its `<h1>` so a screen reader says
 * where you are and Tab starts from the top of it, not from nowhere.
 *
 * Not on the app's first page (including the "/" to "/home" redirect), and not
 * over an open dialog, which owns the keyboard.
 */
export function useFocusHeadingOnRoute(): void {
  const { pathname } = useLocation()
  const previous = useRef(pathname)
  useEffect(() => {
    const from = previous.current
    previous.current = pathname
    if (from === pathname || from === '/') return
    if (document.querySelector('[role="dialog"]')) return
    document.querySelector<HTMLElement>('main h1')?.focus({ preventScroll: true })
  }, [pathname])
}
