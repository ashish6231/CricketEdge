import { useEffect, useState } from 'react'

const STORAGE_KEY = 'color-scheme'
const THEME_EVENT = 'cricedge-theme-change'

export function getSystemScheme() {
  if (typeof window === 'undefined' || !window.matchMedia) return 'light'
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function getStoredScheme() {
  try {
    const value = localStorage.getItem(STORAGE_KEY)
    return value === 'dark' || value === 'light' ? value : null
  } catch {
    return null
  }
}

export function getEffectiveTheme() {
  return getStoredScheme() || getSystemScheme()
}

export function applyTheme(stored = getStoredScheme()) {
  if (typeof document === 'undefined') return 'light'
  const meta = document.querySelector('meta[name="color-scheme"]')
  if (meta) {
    meta.setAttribute('content', stored === 'dark' || stored === 'light' ? stored : 'light dark')
  }
  const effective = stored || getSystemScheme()
  document.documentElement.setAttribute('data-theme', effective)
  const favicon = document.getElementById('theme-favicon')
  const faviconPath = effective === 'dark' ? '/favicon-dark.svg' : '/favicon.svg'
  if (favicon && favicon.getAttribute('href') !== faviconPath) favicon.setAttribute('href', faviconPath)
  const themeColorMeta = document.querySelector('meta[name="theme-color"]')
  if (themeColorMeta) {
    themeColorMeta.setAttribute('content', effective === 'dark' ? '#070b14' : '#ffffff')
  }
  return effective
}

export function toggleColorScheme() {
  const current = getEffectiveTheme()
  const target = current === 'dark' ? 'light' : 'dark'
  const system = getSystemScheme()
  let nextStored = null
  try {
    if (target !== system) {
      localStorage.setItem(STORAGE_KEY, target)
      nextStored = target
    } else {
      localStorage.removeItem(STORAGE_KEY)
      nextStored = null
    }
  } catch {
    nextStored = target
  }
  const effective = applyTheme(nextStored)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: { theme: effective } }))
  }
  return effective
}

export function useColorTheme() {
  const [theme, setTheme] = useState(getEffectiveTheme)

  useEffect(() => {
    setTheme(applyTheme())
    const sync = () => setTheme(applyTheme())
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
    mq?.addEventListener?.('change', sync)
    window.addEventListener('storage', sync)
    window.addEventListener(THEME_EVENT, sync)
    return () => {
      mq?.removeEventListener?.('change', sync)
      window.removeEventListener('storage', sync)
      window.removeEventListener(THEME_EVENT, sync)
    }
  }, [])

  return {
    theme,
    isDark: theme === 'dark',
    toggleTheme: () => setTheme(toggleColorScheme()),
  }
}
