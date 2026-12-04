const routeLoaders = {
  '/cricket': () => import('../pages/CricketPage'),
  '/toss': () => import('../pages/TossPage'),
  '/tennis': () => import('../pages/TennisPage'),
  '/session': () => import('../pages/SessionPage'),
  '/admin': () => import('../pages/AdminPage'),
  '/profile': () => import('../pages/ProfilePage'),
  '/subscription': () => import('../pages/SubscriptionPage'),
  '/login': () => import('../pages/LoginPage'),
  detail: () => import('../pages/MatchDetail'),
  tossDetail: () => import('../pages/TossDetail'),
  sessionDetail: () => import('../pages/SessionDetail'),
}

const prefetched = new Set()

export function prefetchRoute(key) {
  if (!key || prefetched.has(key)) return
  const normalized = key.startsWith('/') ? `/${key.slice(1).split('/')[0]}` : key
  const loader = routeLoaders[normalized]
  if (!loader || prefetched.has(normalized)) return
  prefetched.add(normalized)
  Promise.resolve().then(() => loader()).catch(() => prefetched.delete(normalized))
}

export function warmCoreRoutes() {
  if (typeof window === 'undefined') return () => {}
  const keys = ['/cricket', '/toss', '/tennis', '/session', 'detail', 'tossDetail', 'sessionDetail']
  const run = () => keys.forEach(prefetchRoute)
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run, { timeout: 1200 })
    return () => window.cancelIdleCallback?.(id)
  }
  const timer = window.setTimeout(run, 350)
  return () => window.clearTimeout(timer)
}

export { routeLoaders }
