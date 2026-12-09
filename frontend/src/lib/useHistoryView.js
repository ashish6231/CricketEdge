import { useCallback, useLayoutEffect, useState } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'

const storageKey = 'cricedge:history-views'
const scrollSelector = '[data-history-scroll]'
const loadingSelector = '[data-history-loading]'

let entries
function historyEntries() {
  if (!entries) {
    try { entries = new Map(JSON.parse(sessionStorage.getItem(storageKey) || '[]')) }
    catch { entries = new Map() }
  }
  return entries
}

function writeEntry(key, field, value) {
  const views = historyEntries()
  const updated = { ...views.get(key), [field]: value }
  views.delete(key)
  views.set(key, updated)
  if (views.size > 80) views.delete(views.keys().next().value)
  try { sessionStorage.setItem(storageKey, JSON.stringify([...views])) } catch { /* In-memory restoration stays available. */ }
}

function entryKey(location) {
  return location.key === 'default' ? location.pathname + location.search + location.hash : location.key
}

export function useHistoryViewState(name, initialValue) {
  const location = useLocation()
  const action = useNavigationType()
  const key = entryKey(location)
  const path = location.pathname + location.search
  const field = 'view:' + name
  const loadValue = () => historyEntries().get(key)?.[field] ??
    (typeof initialValue === 'function' ? initialValue() : initialValue)
  const [record, setRecord] = useState(() => ({ key, path, field, value: loadValue() }))

  let value = record.value
  if (record.key !== key || record.field !== field) {
    value = action === 'REPLACE' && record.path === path && record.field === field ? record.value : loadValue()
    setRecord({ key, path, field, value })
  }

  useLayoutEffect(() => {
    writeEntry(key, field, value)
  }, [key, field, value])

  const setValue = useCallback(next => {
    setRecord(current => {
      if (current.key !== key || current.field !== field) return current
      const resolved = typeof next === 'function' ? next(current.value) : next
      return Object.is(resolved, current.value) ? current : { ...current, value: resolved }
    })
  }, [key, field])

  return [value, setValue]
}

export function useHasHistoryScroll(name) {
  const key = entryKey(useLocation())
  return useNavigationType() === 'POP' && Boolean(historyEntries().get(key)?.scroll?.[name])
}

function positionsFor(root) {
  return [['main', root], ...Array.from(root.querySelectorAll(scrollSelector), node => [node.dataset.historyScroll, node])]
}

export function useHistoryScroll(rootRef) {
  const location = useLocation()
  const action = useNavigationType()
  const key = entryKey(location)
  const path = location.pathname + location.search

  useLayoutEffect(() => {
    const previous = window.history.scrollRestoration
    window.history.scrollRestoration = 'manual'
    return () => { window.history.scrollRestoration = previous }
  }, [])

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return

    const previousPath = root.dataset.historyPath
    root.dataset.historyPath = path
    const keepCurrent = action === 'REPLACE' && previousPath === path
    const saved = keepCurrent
      ? Object.fromEntries(positionsFor(root).map(([name, node]) => [name, [node.scrollTop, node.scrollLeft]]))
      : { ...(action === 'POP' ? historyEntries().get(key)?.scroll : null) }
    const pending = new Map(keepCurrent ? [] : Object.entries(saved))

    if (!keepCurrent) {
      for (const [name, node] of positionsFor(root)) {
        node.scrollTop = 0
        node.scrollLeft = 0
        saved[name] ??= [0, 0]
      }
    }

    let resize
    let mutations
    let frame
    let restoreTimeout
    let anchorTimeout
    const resetAnchoring = () => {
      clearTimeout(anchorTimeout)
      delete root.dataset.historyRestoring
    }
    const observe = new Set()
    const stopRestoring = () => {
      resize?.disconnect()
      mutations?.disconnect()
      cancelAnimationFrame(frame)
      clearTimeout(restoreTimeout)
    }
    const finishRestoring = () => {
      pending.clear()
      stopRestoring()
      resetAnchoring()
    }
    const tryRestore = (allowClamp = false) => {
      const containers = positionsFor(root)
      const loading = !allowClamp && Array.from(root.querySelectorAll(loadingSelector)).some(node => node.getClientRects().length)
      for (const [name, node] of containers) {
        const target = pending.get(name)
        if (!target || node.clientHeight === 0) continue
        const [top, left] = target
        if ((top || left) && loading) continue
        const maxTop = node.scrollHeight - node.clientHeight
        const maxLeft = node.scrollWidth - node.clientWidth
        if (!allowClamp && (top > maxTop + 1 || left > maxLeft + 1)) continue
        node.scrollTop = top
        node.scrollLeft = left
        saved[name] = [node.scrollTop, node.scrollLeft]
        pending.delete(name)
      }
      if (!pending.size) {
        stopRestoring()
        // Avoid automatic scroll anchoring while the restored content settles.
        anchorTimeout = setTimeout(resetAnchoring, 1000)
        return
      }
      for (const [, node] of containers) {
        // An overflow container stays the same height as its contents load.
        for (const child of [node, ...node.children]) {
          if (observe.has(child)) continue
          observe.add(child)
          resize?.observe(child)
        }
      }
    }

    if (pending.size) {
      root.dataset.historyRestoring = ''
      const scheduleRestore = () => {
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(() => tryRestore())
      }
      resize = new ResizeObserver(scheduleRestore)
      mutations = new MutationObserver(scheduleRestore)
      mutations.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-history-loading'] })
      restoreTimeout = setTimeout(() => {
        tryRestore(true)
        finishRestoring()
      }, 20000)
      tryRestore()
    }

    const save = () => writeEntry(key, 'scroll', saved)
    const onScroll = event => {
      const node = event.target
      const name = node === root ? 'main' : node.dataset?.historyScroll
      if (!name || pending.has(name)) return
      saved[name] = [Math.max(0, node.scrollTop), Math.max(0, node.scrollLeft)]
    }
    const stopOnScrollKey = event => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key) &&
        !event.target?.closest?.('input, textarea, select, button, [contenteditable]')) finishRestoring()
    }
    root.addEventListener('scroll', onScroll, true)
    root.addEventListener('wheel', finishRestoring, { passive: true })
    root.addEventListener('touchmove', finishRestoring, { passive: true })
    window.addEventListener('keydown', stopOnScrollKey)
    window.addEventListener('pagehide', save)

    return () => {
      stopRestoring()
      resetAnchoring()
      save()
      root.removeEventListener('scroll', onScroll, true)
      root.removeEventListener('wheel', finishRestoring)
      root.removeEventListener('touchmove', finishRestoring)
      window.removeEventListener('keydown', stopOnScrollKey)
      window.removeEventListener('pagehide', save)
    }
  }, [key, action, path, rootRef])
}
