import { BrowserRouter, Routes, Route, Navigate, useOutletContext, useLocation } from 'react-router-dom'
import { lazy, useEffect } from 'react'
import MainLayout from './components/MainLayout'
import { ToastProvider } from './components/ToastProvider'
import PageLoading from './components/PageLoading'
import { routeLoaders } from './lib/routePrefetch'

const CricketPage = lazy(routeLoaders['/cricket'])
const SessionPage = lazy(routeLoaders['/session'])
const TossPage = lazy(routeLoaders['/toss'])
const TennisPage = lazy(routeLoaders['/tennis'])
const PolymarketPage = lazy(routeLoaders['/markets'])
const AdminPage = lazy(routeLoaders['/admin'])
const ProfilePage = lazy(routeLoaders['/profile'])
const SubscriptionPage = lazy(routeLoaders['/subscription'])

function AppShell() {
  return <MainLayout />
}

function RedirectWithQuery({ to = '/' }) {
  const location = useLocation()
  return <Navigate to={{ pathname: to, search: location.search, hash: location.hash }} replace />
}

function LoginRedirect() {
  const location = useLocation()
  useEffect(() => {
    sessionStorage.setItem('open_login_modal', '1')
    window.dispatchEvent(new CustomEvent('open-login-modal'))
  }, [])
  return <Navigate to={`/${location.search}${location.hash}`} replace />
}

function RequireAuth({ children }) {
  const { isLoggedIn, authReady } = useOutletContext()
  useEffect(() => {
    if (authReady && !isLoggedIn) {
      window.dispatchEvent(new CustomEvent('open-login-modal'))
    }
  }, [authReady, isLoggedIn])
  if (!authReady) return <PageLoading label="Loading your account" />
  if (!isLoggedIn) return <Navigate to="/cricket" replace />
  return children
}

function AdminRoute({ children }) {
  const { user, isLoggedIn } = useOutletContext()
  if (!isLoggedIn || !user) return <PageLoading label="Loading your workspace" />
  if (!['admin', 'superadmin'].includes(user.role)) return <Navigate to="/cricket" replace />
  return children
}

function App() {
  return (
    <ToastProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/" element={<CricketPage />} />
            <Route path="/login" element={<LoginRedirect />} />
            <Route path="/cricket" element={<RedirectWithQuery />} />
            <Route path="/cricket/match/:matchId" element={<CricketPage />} />
            <Route path="/session" element={<SessionPage />} />
            <Route path="/session/match/:matchId" element={<SessionPage />} />
            <Route path="/tennis" element={<TennisPage />} />
            <Route path="/tennis/match/:matchId" element={<TennisPage />} />
            <Route path="/markets" element={<PolymarketPage />} />
            <Route path="/polymarket" element={<RedirectWithQuery to="/markets" />} />
            <Route path="/toss" element={<TossPage />} />
            <Route path="/toss/match/:matchId" element={<TossPage />} />
            <Route path="/admin" element={<RequireAuth><AdminRoute><AdminPage /></AdminRoute></RequireAuth>} />
            <Route path="/profile" element={<RequireAuth><ProfilePage /></RequireAuth>} />
            <Route path="/subscription" element={<SubscriptionPage />} />
            <Route path="*" element={<RedirectWithQuery />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  )
}

export default App
