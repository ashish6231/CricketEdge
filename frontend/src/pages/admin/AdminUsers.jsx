import MemberName from '../../components/MemberName'
import useDebouncedValue from '../../lib/useDebouncedValue'
import { normalizeGmailEmail, GMAIL_REQUIRED_MESSAGE } from '../../../../server/shared/accountEmail.mjs'
import { useEffect, useState, useCallback, useRef } from 'react'
import { createPortal } from 'react-dom'
import { LoaderCircle, Search, ChevronLeft, ChevronRight, Shield, User, Crown, Ban, CheckCircle, PauseCircle, MoreVertical, X, Gift, UserPlus, Mail, Lock, Eye, EyeOff, KeyRound } from 'lucide-react'
import { adminGetUsers, adminUpdateUserStatus, adminUpdateUserPlan, adminGrantTrial, adminGrantTrialAll, adminGetTrialSettings, adminCreateUser, adminUpdateUserPassword } from '../../api'
import { useToast } from '../../components/ToastProvider'
import { hydrateTrialForm } from '../../utils/trialSettingsAdmin'

const fmtDate = (d) => d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'

const ROLE_CFG = {
  user: { label: 'User', icon: <User size={11} />, color: '#64748b', bg: 'rgba(100,116,139,0.12)' },
  admin: { label: 'Admin', icon: <Shield size={11} />, color: '#3b82f6', bg: 'rgba(59,130,246,0.12)' },
  superadmin: { label: 'Superadmin', icon: <Crown size={11} />, color: '#a855f7', bg: 'rgba(168,85,247,0.12)' },
}
const STATUS_CFG = {
  active: { label: 'Active', color: '#10b981', bg: 'rgba(16,185,129,0.12)' },
  banned: { label: 'Banned', color: '#ef4444', bg: 'rgba(239,68,68,0.12)' },
  suspended: { label: 'Suspended', color: '#f59e0b', bg: 'rgba(245,158,11,0.12)' },
}
const PLAN_CFG = {
  pro: { label: 'CricEdge Pro', color: '#f59e0b', bg: 'rgba(245,158,11,0.12)' },
  lite: { label: 'CricEdge Lite', color: '#0f766e', bg: 'rgba(15,118,110,0.12)' },
  trial: { label: 'Trial', color: '#10b981', bg: 'rgba(16,185,129,0.12)' },
  free: { label: 'Free', color: '#64748b', bg: 'rgba(100,116,139,0.10)' },
}
const PAID_PLANS = ['lite', 'pro']
const PLAN_OPTIONS = [
  ...PAID_PLANS.map(value => ({ value, label: PLAN_CFG[value].label.replace('⭐ ', '') })),
  { value: 'trial', label: PLAN_CFG.trial.label },
]
const TRIAL_UNIT_MINUTES = { minutes: 1, hours: 60, days: 1440 }
const BASE_TRIAL_DURATIONS = [
  { minutes: 30, label: '30m' },
  { minutes: 60, label: '1h' },
  { minutes: 120, label: '2h' },
  { minutes: 360, label: '6h' },
  { minutes: 720, label: '12h' },
  { minutes: 1440, label: '1d' },
  { minutes: 4320, label: '3d' },
  { minutes: 10080, label: '7d' },
  { minutes: 21600, label: '15d' },
  { minutes: 43200, label: '30d' },
]

function formatTrialMinutesOption(minutes) {
  if (minutes % 1440 === 0) return `${minutes / 1440}d`
  if (minutes % 60 === 0) return `${minutes / 60}h`
  return `${minutes}m`
}

const Chip = ({ cfg }) => (
  <span className="admin-pill" style={{ color: cfg.color, background: cfg.bg }}>
    {cfg.icon && cfg.icon}{cfg.label}
  </span>
)

const CreateField = ({ icon: Icon, label, type, ...props }) => {
  const [showPassword, setShowPassword] = useState(false)
  const isPassword = type === 'password'
  return (
    <div className="space-y-1.5">
      <label className="admin-field-label">{label}</label>
      <div className="admin-input-shell">
        <Icon size={14} className="text-text-muted shrink-0" />
        <input
          {...props}
          type={isPassword && showPassword ? 'text' : type}
          className="admin-bare-input"
        />
        {isPassword && (
          <button
            type="button"
            onClick={() => setShowPassword(v => !v)}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            className="admin-eye-btn"
          >
            {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        )}
      </div>
    </div>
  )
}

const ActionMenuItem = ({ onClick, disabled, color, icon, label, loading }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled || loading}
    className="admin-popover-item"
    style={{ color }}
  >
    <div className="flex items-center gap-2.5">
      {icon} <span>{label}</span>
    </div>
    {loading && <LoaderCircle size={14} className="animate-spin text-primary" />}
  </button>
)

export default function AdminUsers({ isSuperAdmin, rights }) {
  const canModerate = rights.includes('moderate')
  const canGrant = rights.includes('grants')
  const toast = useToast()
  const [users, setUsers] = useState([])
  const [pagination, setPagination] = useState({})
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search)
  const loadVersion = useRef(0)
  const [role, setRole] = useState('')
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)
  const [acting, setActing] = useState(null)
  const [expanded, setExpanded] = useState(null)
  const [proMonths, setProMonths] = useState({})
  const [trialMinutes, setTrialMinutes] = useState({})
  const [planGrants, setPlanGrants] = useState({})
  const [bulkGranting, setBulkGranting] = useState(false)
  const [trialEnabled, setTrialEnabled] = useState(false)
  const [defaultTrialMinutes, setDefaultTrialMinutes] = useState(30)
  const [showCreate, setShowCreate] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createForm, setCreateForm] = useState({ name: '', email: '', password: '' })
  const [passwordUser, setPasswordUser] = useState(null)
  const [passwordValue, setPasswordValue] = useState('')
  const [savingPassword, setSavingPassword] = useState(false)

  const load = useCallback(() => {
    const version = ++loadVersion.current
    setLoading(true)
    adminGetUsers({ page, limit: 20, search: debouncedSearch, role, status })
      .then(res => { if (version !== loadVersion.current) return; setUsers(res.data); setPagination(res.pagination) })
      .catch(e => version === loadVersion.current && toast.error(e.detail || 'Failed to load'))
      .finally(() => { if (version === loadVersion.current) setLoading(false) })
  }, [page, debouncedSearch, role, status, toast])

  useEffect(() => { load(); return () => { loadVersion.current++ } }, [load])

  useEffect(() => {
    if (!canGrant) return
    adminGetTrialSettings()
      .then((res) => {
        const cfg = hydrateTrialForm(res.data)
        setTrialEnabled(cfg.enabled)
        const mins = Math.max(1, Math.round(cfg.value * (TRIAL_UNIT_MINUTES[cfg.unit] || 1)))
        setDefaultTrialMinutes(mins)
      })
      .catch(() => {})
  }, [canGrant])

  const act = async (userId, fn, ...args) => {
    setActing(userId)
    try { await fn(...args); load(); setExpanded(null); return true }
    catch (e) { toast.error(e.detail || 'Action failed'); return false }
    finally { setActing(null) }
  }

  const grantTrial = async (userId, force = true) => {
    if (force && !window.confirm('Grant free trial to this user?')) return
    const ok = await act(userId, adminGrantTrial, userId, force)
    if (ok) toast.success('Free trial granted')
  }

  const createUser = async (e) => {
    e.preventDefault()
    if (!normalizeGmailEmail(createForm.email)) { toast.error(GMAIL_REQUIRED_MESSAGE); return }
    setCreating(true)
    try {
      await adminCreateUser(createForm)
      setCreateForm({ name: '', email: '', password: '' })
      setShowCreate(false)
      toast.success('User account created successfully')
      load()
    } catch (err) {
      toast.error(err.detail || 'Failed to create user')
    } finally {
      setCreating(false)
    }
  }

  const openPassword = (user) => {
    setExpanded(null)
    setPasswordUser(user)
    setPasswordValue('')
  }

  const closePassword = () => {
    if (savingPassword) return
    setPasswordUser(null)
    setPasswordValue('')
  }

  const changePassword = async (e) => {
    e.preventDefault()
    if (!passwordUser) return
    setSavingPassword(true)
    try {
      await adminUpdateUserPassword(passwordUser.id, passwordValue)
      setPasswordUser(null)
      setPasswordValue('')
      toast.success('Password updated. User must log in again.')
    } catch (err) {
      toast.error(err.detail || 'Failed to update password')
    } finally {
      setSavingPassword(false)
    }
  }

  const grantTrialAll = async () => {
    if (!window.confirm('Grant free trial to all eligible free users who never had trial?')) return
    setBulkGranting(true)
    try {
      const res = await adminGrantTrialAll()
      toast.success(res.message || 'Bulk trial grant complete')
      load()
    } catch (e) {
      toast.error(e.detail || 'Bulk grant failed')
    } finally {
      setBulkGranting(false)
    }
  }

  return (
    <div className="space-y-4">

      {/* ── Filters ── */}
      <div className="admin-toolbar">
        <div className="admin-search-box">
          <Search size={14} className="text-text-muted shrink-0" />
          <input
            value={search}
            onChange={e => { setSearch(e.target.value); setPage(1) }}
            placeholder="Search name or email…"
          />
        </div>
        <select value={role} onChange={e => { setRole(e.target.value); setPage(1) }} className="admin-select">
          <option value="">All Roles</option>
          <option value="user">User</option>
          <option value="admin">Admin</option>
          <option value="superadmin">Superadmin</option>
        </select>
        <select value={status} onChange={e => { setStatus(e.target.value); setPage(1) }} className="admin-select">
          <option value="">All Status</option>
          <option value="active">Active</option>
          <option value="banned">Banned</option>
          <option value="suspended">Suspended</option>
        </select>
        {isSuperAdmin && (
          <button type="button" onClick={() => setShowCreate(true)} className="admin-btn-primary">
            <UserPlus size={13} /> Create User
          </button>
        )}
        {isSuperAdmin && trialEnabled && (
          <button type="button" onClick={grantTrialAll} disabled={bulkGranting} className="admin-btn-emerald">
            {bulkGranting ? <LoaderCircle size={13} className="animate-spin" /> : <Gift size={13} />}
            Grant Trial to All
          </button>
        )}
      </div>

      {showCreate && createPortal(
        <div
          className="admin-modal-backdrop"
          onClick={() => !creating && setShowCreate(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Create user"
        >
          <div className="admin-modal-card" onClick={e => e.stopPropagation()}>
            <div className="admin-modal-head">
              <div className="flex items-center gap-2.5">
                <span className="admin-modal-icon is-indigo">
                  <UserPlus size={16} />
                </span>
                <h3 className="font-bold text-sm text-text-primary">Create User Account</h3>
              </div>
              <button
                type="button"
                onClick={() => !creating && setShowCreate(false)}
                disabled={creating}
                className="admin-icon-btn"
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={createUser} className="space-y-3.5">
              <CreateField icon={User} label="Full Name" required placeholder="Rahul Sharma"
                value={createForm.name} onChange={e => setCreateForm(f => ({ ...f, name: e.target.value }))} />
              <CreateField icon={Mail} label="Gmail Address" required type="email" placeholder="user@gmail.com"
                value={createForm.email} onChange={e => setCreateForm(f => ({ ...f, email: e.target.value }))} />
              <CreateField icon={Lock} label="Password" required type="password" minLength={6} placeholder="Minimum 6 characters"
                value={createForm.password} onChange={e => setCreateForm(f => ({ ...f, password: e.target.value }))} />
              <button type="submit" disabled={creating} className="admin-btn-primary w-full py-2.5 mt-2">
                {creating ? (
                  <span className="flex items-center justify-center gap-2"><LoaderCircle size={15} className="animate-spin" /> Creating…</span>
                ) : (
                  <span className="flex items-center justify-center gap-2"><UserPlus size={15} /> Create User</span>
                )}
              </button>
            </form>
          </div>
        </div>,
        document.body
      )}

      {passwordUser && createPortal(
        <div
          className="admin-modal-backdrop"
          onClick={closePassword}
          role="dialog"
          aria-modal="true"
          aria-label="Change password"
        >
          <div className="admin-modal-card" onClick={e => e.stopPropagation()}>
            <div className="admin-modal-head">
              <div className="flex items-center gap-2.5">
                <span className="admin-modal-icon is-purple">
                  <KeyRound size={16} />
                </span>
                <h3 className="font-bold text-sm text-text-primary">Change Password</h3>
              </div>
              <button type="button" onClick={closePassword} disabled={savingPassword} className="admin-icon-btn">
                <X size={16} />
              </button>
            </div>
            <p className="text-xs text-text-muted mb-3 truncate"><MemberName user={passwordUser} /> · {passwordUser.email}</p>
            <form onSubmit={changePassword} className="space-y-3.5">
              <CreateField icon={Lock} label="New Password" required type="password" minLength={6} placeholder="Minimum 6 characters"
                value={passwordValue} onChange={e => setPasswordValue(e.target.value)} autoComplete="new-password" />
              <button type="submit" disabled={savingPassword} className="admin-btn-primary w-full py-2.5 mt-2">
                {savingPassword ? (
                  <span className="flex items-center justify-center gap-2"><LoaderCircle size={15} className="animate-spin" /> Saving…</span>
                ) : (
                  <span className="flex items-center justify-center gap-2"><KeyRound size={15} /> Save Password</span>
                )}
              </button>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* ── Stats row ── */}
      {!loading && pagination.total > 0 && (
        <div className="admin-count-bar">
          <span className="font-bold text-text-primary text-sm">{pagination.total}</span> total users
          <span>·</span>
          page <span className="font-semibold text-text-primary">{pagination.page}</span> of <span className="font-semibold text-text-primary">{pagination.pages}</span>
        </div>
      )}

      {/* ── User Cards ── */}
      {loading ? (
        <div className="flex justify-center py-16"><LoaderCircle className="animate-spin text-primary" /></div>
      ) : (
        <div className="space-y-2.5 relative">
          {users.map(u => {
            const roleCfg = ROLE_CFG[u.role] || ROLE_CFG.user
            const statusCfg = STATUS_CFG[u.status || 'active']
            const canManage = (u.role === 'user' && (canGrant || canModerate)) || (isSuperAdmin && u.role === 'admin')
            const isOpen = expanded === u.id
            const isActing = acting === u.id
            const isExpired = u.subExpiresAt && new Date(u.subExpiresAt) <= new Date()
            const effectivePlan = (PAID_PLANS.includes(u.subPlanSlug) || u.subPlanSlug === 'trial') && isExpired ? 'free' : u.subPlanSlug
            const planCfg = PLAN_CFG[effectivePlan] || PLAN_CFG.free

            return (
              <div key={u.id} className={`admin-user-card ${isOpen ? 'is-menu-open' : ''}`}>
                <div className="flex items-center gap-3 px-4 py-3">
                  <div
                    className="admin-avatar w-9 h-9"
                    style={{
                      background: `linear-gradient(135deg, ${roleCfg.color}40, ${roleCfg.color}18)`,
                      borderColor: `${roleCfg.color}44`,
                      color: roleCfg.color,
                    }}
                  >
                    {u.name?.[0]?.toUpperCase() || '?'}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-text-primary text-sm truncate"><MemberName user={u} /></span>
                      <Chip cfg={roleCfg} />
                    </div>
                    <div className="text-xs text-text-muted truncate mt-0.5">{u.email}</div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                    {!PAID_PLANS.includes(effectivePlan) && <Chip cfg={planCfg} />}
                    <Chip cfg={statusCfg} />
                    {canManage && <button
                      type="button"
                      onClick={() => setExpanded(isOpen ? null : u.id)}
                      aria-label={`Manage ${u.name}`}
                      className={`admin-icon-btn ${isOpen ? 'is-active' : ''}`}
                    >
                      <MoreVertical size={16} />
                    </button>}
                  </div>
                </div>

                <div className="px-4 pb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-text-muted">
                  <span>Joined {fmtDate(u.createdAt)}</span>
                  {u.subExpiresAt && <span>· {u.subPlanSlug === 'trial' ? 'Trial until' : 'Plan until'} {fmtDate(u.subExpiresAt)}</span>}
                </div>

                {isOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setExpanded(null)} />
                    <div className="admin-popover-menu">
                      <div className="admin-popover-title">Manage User</div>

                      {isSuperAdmin && u.role !== 'superadmin' && u.authProvider !== 'google' && (
                        <ActionMenuItem disabled={isActing} color="#a855f7" icon={<KeyRound size={14} />} label="Change Password"
                          onClick={() => openPassword(u)} />
                      )}

                      {canModerate && (u.role === 'user' || (isSuperAdmin && u.role === 'admin')) && (<>
                        {u.status !== 'active' && (
                          <ActionMenuItem disabled={isActing} loading={isActing} color="#10b981" icon={<CheckCircle size={14} />} label="Activate"
                            onClick={() => act(u.id, adminUpdateUserStatus, u.id, 'active', 'Admin action')} />
                        )}
                        {u.status !== 'suspended' && (
                          <ActionMenuItem disabled={isActing} loading={isActing} color="#f59e0b" icon={<PauseCircle size={14} />} label="Suspend"
                            onClick={() => act(u.id, adminUpdateUserStatus, u.id, 'suspended', 'Admin action')} />
                        )}
                        {u.status !== 'banned' && (
                          <ActionMenuItem disabled={isActing} loading={isActing} color="#ef4444" icon={<Ban size={14} />} label="Ban User"
                            onClick={() => act(u.id, adminUpdateUserStatus, u.id, 'banned', 'Admin action')} />
                        )}
                      </>)}

                      {canGrant && u.role === 'user' && (<>
                        <div className="admin-popover-divider" />
                        {trialEnabled && !PAID_PLANS.includes(effectivePlan) && (
                          <ActionMenuItem disabled={isActing} loading={isActing} color="#10b981" icon={<Gift size={14} />} label="Grant Free Trial"
                            onClick={() => grantTrial(u.id, true)} />
                        )}
                        {(() => {
                          const defaultSelectedPlan = PAID_PLANS.includes(effectivePlan) || effectivePlan === 'trial' ? effectivePlan : 'lite'
                          const selectedPlan = planGrants[u.id] || defaultSelectedPlan
                          const isTrialSelected = selectedPlan === 'trial'
                          const trialOptions = BASE_TRIAL_DURATIONS.some(opt => opt.minutes === defaultTrialMinutes)
                            ? BASE_TRIAL_DURATIONS
                            : [...BASE_TRIAL_DURATIONS, { minutes: defaultTrialMinutes, label: formatTrialMinutesOption(defaultTrialMinutes) }]
                                .sort((a, b) => a.minutes - b.minutes)
                          const selectedTrialMins = trialMinutes[u.id] ?? defaultTrialMinutes
                          const selectedMonths = proMonths[u.id] || 1

                          return (
                            <div className="px-2 py-1.5">
                              <div className="text-[11px] text-text-muted font-semibold mb-1.5 px-1">Plan & duration</div>
                              <div className="flex items-center gap-1.5 mb-1.5">
                                <select
                                  aria-label="Subscription plan"
                                  value={selectedPlan}
                                  onChange={e => setPlanGrants(p => ({ ...p, [u.id]: e.target.value }))}
                                  className="admin-mini-select flex-1 min-w-0"
                                >
                                  {PLAN_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                                </select>
                                {isTrialSelected ? (
                                  <select
                                    aria-label="Trial duration"
                                    value={selectedTrialMins}
                                    onChange={e => setTrialMinutes(p => ({ ...p, [u.id]: +e.target.value }))}
                                    className="admin-mini-select shrink-0"
                                  >
                                    {trialOptions.map(opt => <option key={opt.minutes} value={opt.minutes}>{opt.label}</option>)}
                                  </select>
                                ) : (
                                  <select
                                    aria-label="Plan duration"
                                    value={selectedMonths}
                                    onChange={e => setProMonths(p => ({ ...p, [u.id]: +e.target.value }))}
                                    className="admin-mini-select shrink-0"
                                  >
                                    {[1, 2, 3, 6, 12].map(m => <option key={m} value={m}>{m}mo</option>)}
                                  </select>
                                )}
                              </div>
                              <ActionMenuItem
                                disabled={isActing}
                                loading={isActing}
                                color={isTrialSelected ? '#10b981' : '#f59e0b'}
                                icon={isTrialSelected ? <Gift size={14} /> : <Crown size={14} />}
                                label={
                                  isTrialSelected
                                    ? (effectivePlan === 'trial' ? 'Update trial' : 'Grant trial')
                                    : (PAID_PLANS.includes(effectivePlan) ? 'Change / extend plan' : 'Grant selected plan')
                                }
                                onClick={async () => {
                                  const ok = isTrialSelected
                                    ? await act(u.id, adminUpdateUserPlan, u.id, 'trial', 'Admin trial grant', undefined, selectedTrialMins)
                                    : await act(u.id, adminUpdateUserPlan, u.id, selectedPlan, 'Admin grant', selectedMonths)
                                  if (ok) toast.success(isTrialSelected ? 'Trial granted' : 'Plan updated')
                                }}
                              />
                            </div>
                          )
                        })()}
                        {(PAID_PLANS.includes(effectivePlan) || effectivePlan === 'trial') && (
                          <ActionMenuItem disabled={isActing} loading={isActing} color="#64748b" icon={<X size={14} />}
                            label={effectivePlan === 'trial' ? 'Revoke trial' : 'Revoke paid plan'}
                            onClick={() => act(u.id, adminUpdateUserPlan, u.id, 'free', 'Admin revoke')} />
                        )}
                      </>)}
                    </div>
                  </>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* ── Pagination ── */}
      {pagination.pages > 1 && (
        <div className="admin-pagination">
          <span className="text-xs text-text-muted">{pagination.total} users</span>
          <div className="admin-pagination-controls">
            <button type="button" disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="admin-page-btn">
              <ChevronLeft size={14} />
            </button>
            <span className="admin-page-indicator">{page} / {pagination.pages}</span>
            <button type="button" disabled={page >= pagination.pages} onClick={() => setPage(p => p + 1)} className="admin-page-btn">
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
