import useDebouncedValue from '../../lib/useDebouncedValue'
import { normalizeGmailEmail, GMAIL_REQUIRED_MESSAGE } from '../../../../server/shared/accountEmail.mjs'
import { useEffect, useState, useCallback, useRef } from 'react'
import { createPortal } from 'react-dom'
import { LoaderCircle, Search, ChevronLeft, ChevronRight, Shield, User, Crown, Ban, CheckCircle, PauseCircle, MoreVertical, X, Gift, UserPlus, Mail, Lock, Eye, EyeOff, KeyRound } from 'lucide-react'
import { adminGetUsers, adminUpdateUserStatus, adminUpdateUserPlan, adminGrantTrial, adminGrantTrialAll, adminGetSettings, adminCreateUser, adminUpdateUserPassword } from '../../api'
import { useToast } from '../../components/ToastProvider'
import { hydrateTrialForm } from '../../utils/trialSettingsAdmin'

const fmtDate = (d) => d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'

const ROLE_CFG = {
  user: { label: 'User', icon: <User size={11} />, color: '#8e8e93', bg: 'rgba(142,142,147,0.12)' },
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
  free: { label: 'Free', color: '#8e8e93', bg: 'rgba(142,142,147,0.10)' },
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
  <span className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold" style={{ color: cfg.color, background: cfg.bg }}>
    {cfg.icon && cfg.icon}{cfg.label}
  </span>
)

const CreateField = ({ icon: Icon, label, type, ...props }) => {
  const [showPassword, setShowPassword] = useState(false)
  const isPassword = type === 'password'
  return (
    <div className="space-y-1.5">
      <label className="text-[11px] font-bold text-[#666] uppercase tracking-wide">{label}</label>
      <div className="flex items-center gap-2 rounded-xl px-3 py-2.5" style={{ background: '#0a0a0a', border: '1px solid #2c2c2e' }}>
        <Icon size={14} className="text-[#555] flex-shrink-0" />
        <input
          {...props}
          type={isPassword && showPassword ? 'text' : type}
          className="bg-transparent text-sm outline-none w-full text-text-primary placeholder:text-[#444]"
        />
        {isPassword && (
          <button
            type="button"
            onClick={() => setShowPassword(v => !v)}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            className="text-[#8e8e93] hover:text-white flex-shrink-0 p-0.5"
          >
            {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        )}
      </div>
    </div>
  )
}

const ActionMenuItem = ({ onClick, disabled, color, icon, label, loading }) => (
  <button onClick={onClick} disabled={disabled || loading}
    className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all hover:bg-white/5 disabled:opacity-40"
    style={{ color }}>
    <div className="flex items-center gap-2.5">
      {icon} <span>{label}</span>
    </div>
    {loading && <LoaderCircle size={14} className="animate-spin text-primary" />}
  </button>
)

export default function AdminUsers({ isSuperAdmin }) {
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
  const [trialEnabled, setTrialEnabled] = useState(true)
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
    adminGetSettings()
      .then((res) => {
        const cfg = hydrateTrialForm(res.data)
        setTrialEnabled(cfg.enabled)
        const mins = Math.max(1, Math.round(cfg.value * (TRIAL_UNIT_MINUTES[cfg.unit] || 1)))
        setDefaultTrialMinutes(mins)
      })
      .catch(() => {})
  }, [])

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

  const filterSelect = "px-3 py-2 rounded-xl text-xs font-semibold outline-none text-text-secondary"
  const filterStyle = { background: '#1a1a1a', border: '1px solid #2c2c2e', color: '#ebebf5' }

  return (
    <div className="space-y-4">

      {/* ── Filters ── */}
      <div className="flex flex-wrap gap-2">
        <div className="flex items-center gap-2 flex-1 min-w-48 rounded-xl px-3 py-2" style={{ background: '#1a1a1a', border: '1px solid #2c2c2e' }}>
          <Search size={13} className="text-text-muted flex-shrink-0" />
          <input value={search} onChange={e => { setSearch(e.target.value); setPage(1) }}
            placeholder="Search name or email…"
            className="bg-transparent text-sm outline-none w-full text-text-primary placeholder:text-[#555]" />
        </div>
        <select value={role} onChange={e => { setRole(e.target.value); setPage(1) }} className={filterSelect} style={filterStyle}>
          <option value="">All Roles</option>
          <option value="user">User</option>
          <option value="admin">Admin</option>
          <option value="superadmin">Superadmin</option>
        </select>
        <select value={status} onChange={e => { setStatus(e.target.value); setPage(1) }} className={filterSelect} style={filterStyle}>
          <option value="">All Status</option>
          <option value="active">Active</option>
          <option value="banned">Banned</option>
          <option value="suspended">Suspended</option>
        </select>
        {isSuperAdmin && (
          <button onClick={() => setShowCreate(true)}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-white"
            style={{ background: 'linear-gradient(135deg,#6366f1,#8b5cf6)' }}>
            <UserPlus size={13} /> Create User
          </button>
        )}
        {trialEnabled && (
          <button onClick={grantTrialAll} disabled={bulkGranting}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-white disabled:opacity-50"
            style={{ background: 'linear-gradient(135deg,#059669,#10b981)' }}>
            {bulkGranting ? <LoaderCircle size={13} className="animate-spin" /> : <Gift size={13} />}
            Grant Trial to All
          </button>
        )}
      </div>

      {showCreate && createPortal(
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4"
          style={{ background: 'rgba(0,0,0,0.72)' }}
          onClick={() => !creating && setShowCreate(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Create user"
        >
          <div
            className="w-full max-w-md rounded-2xl p-5 shadow-2xl"
            style={{ background: 'rgba(20,20,20,0.95)', border: '1px solid #2c2c2e', boxShadow: '0 20px 40px rgba(0,0,0,0.5)' }}
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <UserPlus size={18} className="text-[#8b5cf6]" />
                <h3 className="font-black text-sm text-text-primary">Create User Account</h3>
              </div>
              <button type="button" onClick={() => !creating && setShowCreate(false)} disabled={creating}
                className="p-1.5 rounded-xl hover:bg-white/10 disabled:opacity-40">
                <X size={16} className="text-text-muted" />
              </button>
            </div>
            <form onSubmit={createUser} className="space-y-3">
              <CreateField icon={User} label="Full Name" required placeholder="Rahul Sharma"
                value={createForm.name} onChange={e => setCreateForm(f => ({ ...f, name: e.target.value }))} />
              <CreateField icon={Mail} label="Gmail Address" required type="email" placeholder="user@gmail.com"
                value={createForm.email} onChange={e => setCreateForm(f => ({ ...f, email: e.target.value }))} />
              <CreateField icon={Lock} label="Password" required type="password" minLength={6} placeholder="Minimum 6 characters"
                value={createForm.password} onChange={e => setCreateForm(f => ({ ...f, password: e.target.value }))} />
              <button type="submit" disabled={creating}
                className="w-full py-3 rounded-xl text-sm font-black text-white disabled:opacity-50 transition-all active:scale-[0.98] mt-2"
                style={{ background: 'linear-gradient(135deg,#6366f1,#8b5cf6)', boxShadow: '0 4px 16px rgba(99,102,241,0.25)' }}>
                {creating ? (
                  <span className="flex items-center justify-center gap-2"><LoaderCircle size={16} className="animate-spin" /> Creating…</span>
                ) : (
                  <span className="flex items-center justify-center gap-2"><UserPlus size={16} /> Create User</span>
                )}
              </button>
            </form>
          </div>
        </div>,
        document.body
      )}

      {passwordUser && createPortal(
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4"
          style={{ background: 'rgba(0,0,0,0.72)' }}
          onClick={closePassword}
          role="dialog"
          aria-modal="true"
          aria-label="Change password"
        >
          <div
            className="w-full max-w-md rounded-2xl p-5 shadow-2xl"
            style={{ background: 'rgba(20,20,20,0.95)', border: '1px solid #2c2c2e', boxShadow: '0 20px 40px rgba(0,0,0,0.5)' }}
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <KeyRound size={18} className="text-[#8b5cf6]" />
                <h3 className="font-black text-sm text-text-primary">Change Password</h3>
              </div>
              <button type="button" onClick={closePassword} disabled={savingPassword}
                className="p-1.5 rounded-xl hover:bg-white/10 disabled:opacity-40">
                <X size={16} className="text-text-muted" />
              </button>
            </div>
            <p className="text-xs text-[#888] mb-3 truncate">{passwordUser.name} · {passwordUser.email}</p>
            <form onSubmit={changePassword} className="space-y-3">
              <CreateField icon={Lock} label="New Password" required type="password" minLength={6} placeholder="Minimum 6 characters"
                value={passwordValue} onChange={e => setPasswordValue(e.target.value)} autoComplete="new-password" />
              <button type="submit" disabled={savingPassword}
                className="w-full py-3 rounded-xl text-sm font-black text-white disabled:opacity-50 transition-all active:scale-[0.98] mt-2"
                style={{ background: 'linear-gradient(135deg,#6366f1,#8b5cf6)', boxShadow: '0 4px 16px rgba(99,102,241,0.25)' }}>
                {savingPassword ? (
                  <span className="flex items-center justify-center gap-2"><LoaderCircle size={16} className="animate-spin" /> Saving…</span>
                ) : (
                  <span className="flex items-center justify-center gap-2"><KeyRound size={16} /> Save Password</span>
                )}
              </button>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* ── Stats row ── */}
      {!loading && pagination.total > 0 && (
        <div className="flex items-center gap-3 text-xs text-text-muted px-1">
          <span className="font-bold text-text-primary text-sm">{pagination.total}</span> total users
          <span className="text-[#2c2c2e]">·</span>
          page <span className="font-semibold text-text-primary">{pagination.page}</span> of <span className="font-semibold text-text-primary">{pagination.pages}</span>
        </div>
      )}

      {/* ── User Cards ── */}
      {loading ? (
        <div className="flex justify-center py-16"><LoaderCircle className="animate-spin text-primary" /></div>
      ) : (
        <div className="space-y-2 relative">
          {users.map(u => {
            const roleCfg = ROLE_CFG[u.role] || ROLE_CFG.user
            const statusCfg = STATUS_CFG[u.status || 'active']
            const isOpen = expanded === u.id
            const isActing = acting === u.id
            const isExpired = u.subExpiresAt && new Date(u.subExpiresAt) <= new Date()
            const effectivePlan = (PAID_PLANS.includes(u.subPlanSlug) || u.subPlanSlug === 'trial') && isExpired ? 'free' : u.subPlanSlug
            const planCfg = PLAN_CFG[effectivePlan] || PLAN_CFG.free

            return (
              <div key={u.id} className={`relative rounded-2xl ${isOpen ? 'z-50' : 'z-0'}`} style={{ background: '#111', border: '1px solid #1e1e1e' }}>

                {/* ── Card header ── */}
                <div className="flex items-center gap-3 px-4 py-3">
                  {/* Avatar */}
                  <div className="w-9 h-9 rounded-full flex items-center justify-center text-white text-sm font-black flex-shrink-0"
                    style={{ background: `linear-gradient(135deg, ${roleCfg.color}55, ${roleCfg.color}22)`, border: `1.5px solid ${roleCfg.color}44` }}>
                    {u.name?.[0]?.toUpperCase() || '?'}
                  </div>

                  {/* Info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-text-primary text-sm truncate">{u.name}</span>
                      <Chip cfg={roleCfg} />
                    </div>
                    <div className="text-xs text-[#555] truncate mt-0.5">{u.email}</div>
                  </div>

                  {/* Right badges + toggle */}
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <Chip cfg={planCfg} />
                    <Chip cfg={statusCfg} />
                    <button onClick={() => setExpanded(isOpen ? null : u.id)}
                      className="p-1.5 rounded-xl transition-all hover:bg-white/10 active:scale-95"
                      style={{ background: isOpen ? 'rgba(255,255,255,0.1)' : 'transparent' }}>
                      <MoreVertical size={16} className="text-text-muted" />
                    </button>
                  </div>
                </div>

                {/* ── Joined date strip ── */}
                <div className="px-4 pb-3 flex items-center gap-4 text-[11px] text-[#555]">
                  <span>Joined {fmtDate(u.createdAt)}</span>
                  {u.subExpiresAt && <span>· {u.subPlanSlug === 'trial' ? 'Trial until' : 'Plan until'} {fmtDate(u.subExpiresAt)}</span>}
                </div>

                {/* ── Floating Popover Menu ── */}
                {isOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setExpanded(null)}></div>
                    <div className="absolute right-4 top-14 z-50 w-56 max-w-[calc(100vw-2rem)] rounded-2xl border border-[#2c2c2e] p-1 shadow-2xl backdrop-blur-2xl animate-in fade-in zoom-in-95 duration-200"
                      style={{ background: 'rgba(20,20,20,0.85)', boxShadow: '0 20px 40px rgba(0,0,0,0.5)' }}>

                      <div className="px-3 py-2 text-[10px] font-bold tracking-wider uppercase text-[#555] border-b border-[#2c2c2e] mb-1">
                        Manage User
                      </div>

                      {isSuperAdmin && u.role !== 'superadmin' && u.authProvider !== 'google' && (
                        <ActionMenuItem disabled={isActing} color="#a855f7" icon={<KeyRound size={14} />} label="Change Password"
                          onClick={() => openPassword(u)} />
                      )}

                      {/* Status actions */}
                      {(u.role === 'user' || (isSuperAdmin && u.role === 'admin')) && (<>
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

                      {/* Plan actions */}
                      {u.role === 'user' && (<>
                        <div className="h-px bg-[#2c2c2e] my-1"></div>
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
                              <div className="text-[11px] text-[#888] font-semibold mb-1.5 px-1">Plan & duration</div>
                              <div className="flex items-center gap-1.5 mb-1.5">
                                <select
                                  aria-label="Subscription plan"
                                  value={selectedPlan}
                                  onChange={e => setPlanGrants(p => ({ ...p, [u.id]: e.target.value }))}
                                  className="flex-1 min-w-0 bg-[#1a1a1a] border border-[#333] rounded-lg px-2 py-1 text-[11px] outline-none text-[#ebebf5]">
                                  {PLAN_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                                </select>
                                {isTrialSelected ? (
                                  <select
                                    aria-label="Trial duration"
                                    value={selectedTrialMins}
                                    onChange={e => setTrialMinutes(p => ({ ...p, [u.id]: +e.target.value }))}
                                    className="shrink-0 bg-[#1a1a1a] border border-[#333] rounded-lg px-2 py-1 text-[11px] outline-none text-[#ebebf5]">
                                    {trialOptions.map(opt => <option key={opt.minutes} value={opt.minutes}>{opt.label}</option>)}
                                  </select>
                                ) : (
                                  <select
                                    aria-label="Plan duration"
                                    value={selectedMonths}
                                    onChange={e => setProMonths(p => ({ ...p, [u.id]: +e.target.value }))}
                                    className="shrink-0 bg-[#1a1a1a] border border-[#333] rounded-lg px-2 py-1 text-[11px] outline-none text-[#ebebf5]">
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
                          <ActionMenuItem disabled={isActing} loading={isActing} color="#8e8e93" icon={<X size={14} />}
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
        <div className="flex items-center justify-between pt-1">
          <span className="text-xs text-text-muted">{pagination.total} users</span>
          <div className="flex items-center gap-1">
            <button disabled={page <= 1} onClick={() => setPage(p => p - 1)}
              className="p-2 rounded-xl disabled:opacity-30 transition-opacity"
              style={{ background: '#1a1a1a', border: '1px solid #2c2c2e' }}>
              <ChevronLeft size={14} className="text-text-secondary" />
            </button>
            <span className="px-3 py-1.5 rounded-xl text-xs font-bold text-text-primary" style={{ background: '#1a1a1a', border: '1px solid #2c2c2e' }}>
              {page} / {pagination.pages}
            </span>
            <button disabled={page >= pagination.pages} onClick={() => setPage(p => p + 1)}
              className="p-2 rounded-xl disabled:opacity-30 transition-opacity"
              style={{ background: '#1a1a1a', border: '1px solid #2c2c2e' }}>
              <ChevronRight size={14} className="text-text-secondary" />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
