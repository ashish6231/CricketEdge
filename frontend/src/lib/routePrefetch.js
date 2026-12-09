const routeLoaders = {
  '/cricket': () => import('../pages/CricketPage'),
  '/toss': () => import('../pages/TossPage'),
  '/tennis': () => import('../pages/TennisPage'),
  '/session': () => import('../pages/SessionPage'),
  '/admin': () => import('../pages/AdminPage'),
  '/profile': () => import('../pages/ProfilePage'),
  '/subscription': () => import('../pages/SubscriptionPage'),
  '/studio': () => import('../studio/StudioPage'),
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

export { routeLoaders }
