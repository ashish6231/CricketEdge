import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useOutletContext, useSearchParams } from 'react-router-dom'
import { LayoutDashboard, Users, CreditCard, Tag, Settings, ScrollText, LoaderCircle, Crown, UserMinus, Receipt, ShieldCheck, QrCode } from 'lucide-react'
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

const ALL_TABS = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'users',     label: 'Users',     icon: Users, right: 'users' },
  { id: 'pro_users',   label: 'Active plans',    icon: Crown, right: 'users' },
  { id: 'lapsed_users', label: 'Expired Plans', icon: UserMinus, right: 'history' },
  { id: 'sub_logs',    label: 'Payment history',   icon: Receipt, right: 'history' },
  { id: 'admins',    label: 'Roles & access',    icon: ShieldCheck, superadminOnly: true },
  { id: 'plans',     label: 'Plans',     icon: CreditCard, superadminOnly: true },
  { id: 'payments',  label: 'UPI Payments', icon: QrCode, superadminOnly: true },
  { id: 'coupons',   label: 'Coupons',   icon: Tag, right: 'coupons' },
  { id: 'settings',  label: 'Settings',  icon: Settings, superadminOnly: true },
  { id: 'audit',     label: 'Audit Logs',icon: ScrollText, right: 'audit' },
]

const TAB_GROUPS = [
  { label: 'Overview', ids: ['dashboard'] },
  { label: 'People & access', ids: ['users', 'pro_users', 'lapsed_users', 'admins'] },
  { label: 'Billing', ids: ['payments', 'sub_logs', 'plans', 'coupons'] },
  { label: 'System', ids: ['settings', 'audit'] },
]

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
  const setTab = useCallback((value, paidMonth) => setSearchParams(previous => {
    const next = new URLSearchParams(previous)
    next.set('tab', value)
    if (paidMonth) next.set('paidMonth', paidMonth)
    else next.delete('paidMonth')
    return next
  }, { replace: true }), [setSearchParams])
  const isSuperAdmin = user?.role === 'superadmin'
  const tabs = ALL_TABS.filter(t => (!t.superadminOnly || isSuperAdmin) && (!t.right || rights.includes(t.right)))
  const tab = tabs.some(t => t.id === requestedTab) ? requestedTab : 'dashboard'
  const activeTabMeta = tabs.find(item => item.id === tab) || tabs[0]
  const ActiveIcon = activeTabMeta?.icon || LayoutDashboard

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
        if (id === version) setAccess(Array.isArray(data?.rights) ? { identity, ...data } : { identity, error: true })
      } catch {
        if (id === version) setAccess({ identity, error: true })
      }
    }
    refresh()
    window.addEventListener('focus', refresh)
    const timer = setInterval(refresh, 60000)
    return () => { version++; clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [identity, isLoggedIn, retry])

  useEffect(() => {
    if (policy?.rights && requestedTab !== tab) setTab(tab)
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

  return (
    <div className="admin-workspace fade-in">
      <header className="ce-admin-header">
        <div><span>Administration</span><h1><ActiveIcon size={22} /> {activeTabMeta.label}</h1></div>
        <div className="ce-admin-account"><span>{user.email}</span>
          <span className={`admin-role-pill ${isSuperAdmin ? 'is-superadmin' : 'is-admin'}`}>{user.role}</span>
        </div>
      </header>

      {/* Body */}
      <div className="admin-workspace-body">
        <label className="admin-mobile-navigation" htmlFor="admin-section-select">
          <span>Workspace section</span>
          <select id="admin-section-select" aria-label="Workspace section" value={tab} onChange={event => setTab(event.target.value)}>
            {TAB_GROUPS.map(group => (
              <optgroup key={group.label} label={group.label}>
                {group.ids.map(id => tabs.find(item => item.id === id)).filter(Boolean).map(item => (
                  <option key={item.id} value={item.id}>{item.label}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>

        <nav className="admin-navigation" aria-label="Administration">
          {TAB_GROUPS.map(group => {
            const items = group.ids.map(id => tabs.find(item => item.id === id)).filter(Boolean)
            return items.length > 0 && (
              <div className="admin-nav-group" key={group.label}>
                <p>{group.label}</p>
                {items.map(t => {
                  const Icon = t.icon
                  const active = tab === t.id
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTab(t.id)}
                      className={active ? 'is-active' : ''}
                      aria-current={active ? 'page' : undefined}
                    >
                      <span className="admin-nav-icon">
                        <Icon size={15} />
                      </span>
                      <span className="admin-nav-label">{t.label}</span>
                    </button>
                  )
                })}
              </div>
            )
          })}
        </nav>

        <section className="admin-content" aria-label={activeTabMeta?.label || 'Dashboard'}>
          <div key={JSON.stringify([tab, identity, rights])} className="admin-tab-stage">
            {tab === 'dashboard'    && <AdminDashboard isSuperAdmin={isSuperAdmin} setTab={setTab} access={policy} />}
            {tab === 'users'        && <AdminUsers rights={rights} isSuperAdmin={isSuperAdmin} />}
            {tab === 'pro_users'    && <AdminProUsers rights={rights} isSuperAdmin={isSuperAdmin} />}
            {tab === 'lapsed_users' && <AdminLapsedUsers rights={rights} isSuperAdmin={isSuperAdmin} />}
            {tab === 'sub_logs'     && <AdminSubscriptionLogs paidMonth={searchParams.get('paidMonth')} />}
            {tab === 'admins'       && isSuperAdmin && <AdminAdmins matrix={policy.matrix} />}
            {tab === 'plans'        && <AdminPlans isSuperAdmin={isSuperAdmin} />}
            {tab === 'payments'     && isSuperAdmin && <AdminPaymentRequests />}
            {tab === 'coupons'      && <AdminCoupons canEdit={isSuperAdmin} />}
            {tab === 'settings'     && <AdminSettings isSuperAdmin={isSuperAdmin} />}
            {tab === 'audit'        && <AdminAuditLogs />}
          </div>
        </section>
      </div>
    </div>
  )
}
