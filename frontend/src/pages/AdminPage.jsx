import { useCallback, useEffect } from 'react'
import { useNavigate, useOutletContext, useSearchParams } from 'react-router-dom'
import { Shield, LayoutDashboard, Users, CreditCard, Tag, Settings, ScrollText, LoaderCircle, Crown, UserMinus, Receipt, ShieldCheck, QrCode, Sparkles } from 'lucide-react'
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
  { id: 'users',     label: 'Users',     icon: Users },
  { id: 'pro_users',   label: 'Subscribers',    icon: Crown },
  { id: 'lapsed_users', label: 'Expired Plans', icon: UserMinus },
  { id: 'sub_logs',    label: 'Sub Logs',   icon: Receipt },
  { id: 'admins',    label: 'Admins',    icon: ShieldCheck, superadminOnly: true },
  { id: 'plans',     label: 'Plans',     icon: CreditCard, superadminOnly: true },
  { id: 'payments',  label: 'UPI Payments', icon: QrCode, superadminOnly: true },
  { id: 'coupons',   label: 'Coupons',   icon: Tag, superadminOnly: true },
  { id: 'settings',  label: 'Settings',  icon: Settings, superadminOnly: true },
  { id: 'audit',     label: 'Audit Logs',icon: ScrollText },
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
  const tab = ALL_TABS.some(item => item.id === requestedTab) ? requestedTab : 'dashboard'
  const setTab = useCallback(value => setSearchParams(previous => { const next = new URLSearchParams(previous); next.set('tab', value); return next }, { replace: true }), [setSearchParams])
  const isSuperAdmin = user?.role === 'superadmin'
  const tabs = ALL_TABS.filter(t => isSuperAdmin || !t.superadminOnly)
  const activeTabMeta = tabs.find(item => item.id === tab) || tabs[0]
  const ActiveIcon = activeTabMeta?.icon || LayoutDashboard

  useEffect(() => {
    if (!isLoggedIn || (user && !['admin', 'superadmin'].includes(user.role))) {
      navigate('/')
    }
  }, [isLoggedIn, user, navigate])

  useEffect(() => {
    if (!isSuperAdmin && ['admins', 'plans', 'payments', 'coupons', 'settings'].includes(tab)) {
      setTab('dashboard')
    }
  }, [tab, isSuperAdmin, setTab])

  if (!user) return (
    <div className="flex h-[80vh] items-center justify-center">
      <LoaderCircle className="h-8 w-8 animate-spin text-primary" />
    </div>
  )

  if (!['admin', 'superadmin'].includes(user.role)) return null

  return (
    <div className="admin-workspace fade-in">
      {/* 21st.dev Bento Command Header */}
      <header className="admin-workspace-heading">
        <div className="admin-heading-left">
          <div className="admin-heading-icon">
            <Shield size={20} />
          </div>
          <div>
            <div className="admin-eyebrow-row">
              <span className="admin-eyebrow-pill">
                <Sparkles size={10} />
                Workspace
              </span>
              <span className={`admin-role-pill ${isSuperAdmin ? 'is-superadmin' : 'is-admin'}`}>
                {user?.role}
              </span>
            </div>
            <h1>Administration</h1>
            <p className="admin-heading-email">{user?.email}</p>
          </div>
        </div>
        <div className="admin-heading-meta">
          <div className="admin-section-badge">
            <ActiveIcon size={14} />
            <span>{activeTabMeta?.label}</span>
          </div>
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
          <div className="admin-section-heading">
            <span className="admin-breadcrumb-root">Admin workspace</span>
            <span className="admin-breadcrumb-sep">/</span>
            <strong className="admin-breadcrumb-current">
              <ActiveIcon size={13} />
              <span>{activeTabMeta?.label}</span>
            </strong>
          </div>

          <div key={tab} className="admin-tab-stage">
            {tab === 'dashboard'    && <AdminDashboard isSuperAdmin={isSuperAdmin} />}
            {tab === 'users'        && <AdminUsers isSuperAdmin={isSuperAdmin} />}
            {tab === 'pro_users'    && <AdminProUsers isSuperAdmin={isSuperAdmin} />}
            {tab === 'lapsed_users' && <AdminLapsedUsers isSuperAdmin={isSuperAdmin} />}
            {tab === 'sub_logs'     && <AdminSubscriptionLogs />}
            {tab === 'admins'       && isSuperAdmin && <AdminAdmins />}
            {tab === 'plans'        && <AdminPlans isSuperAdmin={isSuperAdmin} />}
            {tab === 'payments'     && isSuperAdmin && <AdminPaymentRequests />}
            {tab === 'coupons'      && <AdminCoupons />}
            {tab === 'settings'     && <AdminSettings isSuperAdmin={isSuperAdmin} />}
            {tab === 'audit'        && <AdminAuditLogs />}
          </div>
        </section>
      </div>
    </div>
  )
}
