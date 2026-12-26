import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useOutletContext, useSearchParams } from 'react-router-dom'
import { LoaderCircle, Menu, X, Shield } from 'lucide-react'
import { adminNavigation, sectionSearch } from './admin/adminNavigation'
import { adminGetPermissions } from '../api'
import './admin/workspace.css'
import AdminDashboard from './admin/AdminDashboard'
import AdminUsers from './admin/AdminUsers'
import AdminProUsers from './admin/AdminProUsers'
import AdminLapsedUsers from './admin/AdminLapsedUsers'
import AdminSubscriptionLogs from './admin/AdminSubscriptionLogs'
import AdminAdmins from './admin/AdminAdmins'
import AdminPlans from './admin/AdminPlans'
import AdminCoupons from './admin/AdminCoupons'
import AdminSettings from './admin/AdminSettings'
import AdminAuditLogs from './admin/AdminAuditLogs'
import AdminPaymentRequests from './admin/AdminPaymentRequests'

function AdminNavigation({ groups, tab, searchParams, user, onClose }) {
  return (
    <div className="ce-rail">
      <div className="ce-rail-brand">
        <span><Shield size={18} /></span>Administration
        {onClose && <button type="button" aria-label="Close navigation" onClick={onClose}><X size={20} /></button>}
      </div>
      <nav aria-label="Administration">
        {groups.map(({ label: group, items }) => (
          <div className="ce-nav-group" key={group}>
            <p>{group}</p>
            {items.map(({ id, label, icon: Icon }) => (
              <Link
                key={id}
                to={sectionSearch(searchParams, id)}
                aria-current={tab === id ? 'page' : undefined}
                onClick={event => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                  if (tab === id) event.preventDefault()
                  onClose?.()
                }}
              >
                <Icon size={17} aria-hidden="true" />{label}
              </Link>
            ))}
          </div>
        ))}
      </nav>
      <div className="ce-rail-user">
        <span aria-hidden="true">{(user.name || user.email || 'A').slice(0, 1).toUpperCase()}</span>
        <div><strong title={user.email}>{user.email}</strong><small>{user.role === 'superadmin' ? 'Superadmin' : 'Admin'}</small></div>
      </div>
    </div>
  )
}

export default function AdminPage() {
  const navigate = useNavigate()
  const { isLoggedIn, user } = useOutletContext()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedTab = searchParams.get('tab') || 'dashboard'
  const [access, setAccess] = useState(null)
  const [retry, setRetry] = useState(0)
  const identity = user ? JSON.stringify([user.id, user.email, user.role]) : null
  const policy = access?.identity === identity ? access : null
  const rights = policy?.rights || []
  const drawer = useRef(null)
  const setTab = useCallback((value, paidMonth, replace = false) => {
    setSearchParams(sectionSearch(searchParams, value, paidMonth), { replace })
  }, [searchParams, setSearchParams])
  const isSuperAdmin = user?.role === 'superadmin'
  const { groups, active } = adminNavigation(isSuperAdmin, rights, requestedTab)
  const tab = active.id

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 901px)')
    const close = () => drawer.current?.close()
    desktop.addEventListener('change', close)
    return () => desktop.removeEventListener('change', close)
  }, [])

  useEffect(() => { drawer.current?.close() }, [tab])

  useEffect(() => {
    if (!isLoggedIn || (user && !['admin', 'superadmin'].includes(user.role))) {
      navigate('/')
    }
  }, [isLoggedIn, user, navigate])

  useEffect(() => {
    if (!identity || !isLoggedIn) return
    let version = 0
    const refresh = async () => {
      const id = ++version
      try {
        const { data } = await adminGetPermissions()
        if (id === version) setAccess(Array.isArray(data?.rights) ? { ...data, identity } : { identity, error: true })
      } catch {
        if (id === version) setAccess({ identity, error: true })
      }
    }
    refresh()
    window.addEventListener('focus', refresh)
    const visibleRefresh = () => { if (!document.hidden) refresh() }
    const timer = setInterval(visibleRefresh, 60000)
    return () => { version++; clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [identity, isLoggedIn, retry])

  useEffect(() => {
    if (policy?.rights && requestedTab !== tab) setTab(tab, null, true)
  }, [policy, requestedTab, tab, setTab])

  if (policy?.error || (policy && policy.role !== user?.role)) return (
    <div role="alert" className="p-8 text-center text-text-secondary">
      Could not verify admin access. <button className="admin-btn-secondary" onClick={() => setRetry(n => n + 1)}>Retry</button>
    </div>
  )
  if (!user || !policy?.rights) return (
    <div className="flex h-[80vh] items-center justify-center">
      <LoaderCircle className="h-8 w-8 animate-spin text-primary" />
    </div>
  )

  if (!['admin', 'superadmin'].includes(user.role)) return null

  const openDataFeed = () => {
    const next = new URLSearchParams(sectionSearch(searchParams, 'settings'))
    next.set('section', 'feed')
    setSearchParams(next)
  }
  const navigation = { groups, tab, searchParams, user }
  return (
    <div className="ce-console">
      <aside className="ce-desktop-rail">
        <AdminNavigation {...navigation} />
      </aside>
      <dialog className="ce-drawer" ref={drawer} aria-label="Admin navigation"
        onClick={event => { if (event.target === event.currentTarget) drawer.current.close() }}>
        <AdminNavigation {...navigation} onClose={() => drawer.current.close()} />
      </dialog>
      <div className="ce-main">
        <header className="ce-heading">
          <button type="button" className="ce-open-menu" aria-label="Open admin navigation"
            aria-haspopup="dialog" onClick={() => {
              drawer.current.showModal()
              drawer.current.querySelector('[aria-current]')?.focus()
            }}>
            <Menu size={20} />
          </button>
          <div>
            <h1 id="ce-page-title" aria-live="polite">{active.label}</h1>
            <p>{active.description}</p>
          </div>
        </header>
        <section key={JSON.stringify([tab, identity, [...rights].sort(), searchParams.get('paidMonth')])}
          className="admin-content" tabIndex={0} aria-labelledby="ce-page-title">
          <div className="ce-stage">
            {tab === 'dashboard'    && <AdminDashboard openDataFeed={openDataFeed} isSuperAdmin={isSuperAdmin} setTab={setTab} access={policy} />}
            {tab === 'users'        && <AdminUsers rights={rights} isSuperAdmin={isSuperAdmin} />}
            {tab === 'pro_users'    && <AdminProUsers rights={rights} isSuperAdmin={isSuperAdmin} />}
            {tab === 'lapsed_users' && <AdminLapsedUsers rights={rights} isSuperAdmin={isSuperAdmin} />}
            {tab === 'sub_logs'     && <AdminSubscriptionLogs paidMonth={searchParams.get('paidMonth')} />}
            {tab === 'admins'       && isSuperAdmin && <AdminAdmins matrix={policy.matrix} />}
            {tab === 'plans'        && <AdminPlans isSuperAdmin={isSuperAdmin} />}
            {tab === 'payments'     && isSuperAdmin && <AdminPaymentRequests />}
            {tab === 'coupons'      && <AdminCoupons canEdit={isSuperAdmin} />}
            {tab === 'settings'     && <AdminSettings isSuperAdmin={isSuperAdmin} initialSection={searchParams.get('section') === 'feed' ? 'feed' : 'access'} />}
            {tab === 'audit'        && <AdminAuditLogs />}
          </div>
        </section>
      </div>
    </div>
  )
}
