import { useCallback, useEffect, useState } from 'react'

export const MATCH_VIEW_MODES = {
  CLASSIC: 'classic',
  FLOW: 'flow',
}

const STORAGE_KEY = 'cricedge_match_view'
const VIEW_EVENT = 'cricedge-match-view-change'

export function readMatchViewMode() {
  if (typeof window === 'undefined') return MATCH_VIEW_MODES.CLASSIC
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    return saved === MATCH_VIEW_MODES.FLOW ? MATCH_VIEW_MODES.FLOW : MATCH_VIEW_MODES.CLASSIC
  } catch {
    return MATCH_VIEW_MODES.CLASSIC
  }
}

export function writeMatchViewMode(mode) {
  const next = mode === MATCH_VIEW_MODES.FLOW ? MATCH_VIEW_MODES.FLOW : MATCH_VIEW_MODES.CLASSIC
  try {
    localStorage.setItem(STORAGE_KEY, next)
  } catch { /* ignore storage restrictions */ }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(VIEW_EVENT, { detail: { mode: next } }))
  }
  return next
}

export function useMatchViewMode() {
  const [viewMode, setViewModeState] = useState(readMatchViewMode)

  useEffect(() => {
    const sync = () => setViewModeState(readMatchViewMode())
    window.addEventListener(VIEW_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(VIEW_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])

  const setViewMode = useCallback((nextMode) => {
    const apply = () => setViewModeState(writeMatchViewMode(nextMode))
    const prefersReduced = typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
    if (typeof document !== 'undefined' && typeof document.startViewTransition === 'function' && !prefersReduced) {
      document.startViewTransition(apply)
    } else {
      apply()
    }
  }, [])

  return [viewMode, setViewMode]
}
