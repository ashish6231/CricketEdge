import MemberName from '../../components/MemberName'
import { formatJoinedAt } from './formatJoinedAt'
import { normalizeGmailEmail, GMAIL_REQUIRED_MESSAGE } from '../../../../server/shared/accountEmail.mjs'
import { useEffect, useState, useCallback } from 'react'
import {
  LoaderCircle, Shield, ShieldCheck, UserPlus, ArrowDownCircle,
  Mail, Lock, User, Search, Crown, Sparkles, Users, Eye, EyeOff,
} from 'lucide-react'
import { adminUpdateRights, adminGetAdmins, adminCreateAdmin, adminGetUsers, adminUpdateUserRole } from '../../api'
import { useToast } from '../../components/ToastProvider'

const fmtDate = (d) => d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'

const ROLE_CFG = {
  admin:      { label: 'Admin',      color: '#3b82f6', bg: 'rgba(59,130,246,0.12)', gradient: 'linear-gradient(135deg,#3b82f644,#3b82f618)' },
  superadmin: { label: 'Superadmin', color: '#a855f7', bg: 'rgba(168,85,247,0.12)', gradient: 'linear-gradient(135deg,#a855f744,#a855f718)' },
}

const STATUS_CFG = {
  active:    { label: 'Active',    color: '#10b981', bg: 'rgba(16,185,129,0.12)' },
  banned:    { label: 'Banned',    color: '#ef4444', bg: 'rgba(239,68,68,0.12)' },
  suspended: { label: 'Suspended', color: '#f59e0b', bg: 'rgba(245,158,11,0.12)' },
}

const Chip = ({ cfg }) => (
  <span className="admin-pill" style={{ color: cfg.color, background: cfg.bg }}>
    {cfg.label}
  </span>
)

const StatPill = ({ icon: Icon, label, value, color }) => (
  <div className="admin-stat-card flex flex-row items-center gap-3.5">
    <div className="admin-stat-icon shrink-0" style={{ background: `${color}1a`, borderColor: `${color}33`, color }}>
      <Icon size={18} />
    </div>
    <div>
      <div className="admin-stat-value text-2xl leading-none">{value}</div>
      <div className="admin-stat-label mt-1">{label}</div>
    </div>
  </div>
)

const Field = ({ icon: Icon, label, type, ...props }) => {
  const [showPassword, setShowPassword] = useState(false)
  const isPassword = type === 'password'
  return (
    <div className="space-y-1.5">
      <label className="admin-field-label">{label}</label>
      <div className="admin-input-shell">
        <Icon size={14} className="text-text-muted shrink-0" />
        <input
          aria-label={label}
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

function RightsEditor({ admin, matrix, onSaved }) {
  const toast = useToast()
  const [draft, setDraft] = useState(null)
  const [saving, setSaving] = useState(false)
  const requiresUsers = ['moderate', 'grants', 'history']
  const toggle = key => {
    const next = new Set(draft)
    if (next.delete(key)) {
      if (key === 'users') requiresUsers.forEach(k => next.delete(k))
    } else {
      next.add(key)
      if (requiresUsers.includes(key)) next.add('users')
    }
    setDraft([...next])
  }
  const save = async () => {
    setSaving(true)
    try {
      const { data } = await adminUpdateRights(admin.id, draft)
      onSaved(data.rights)
      setDraft(null)
      toast.success('Permissions saved')
    } catch (err) {
      toast.error(err.detail || 'Could not save permissions')
    } finally {
      setSaving(false)
    }
  }
  if (!draft) return <button className="admin-btn-secondary" onClick={() => setDraft(admin.rights)}>
    <ShieldCheck size={14} /> Manage access · {admin.rights.length}
  </button>
  return <div className="ce-rights">
    <div className="ce-row"><h3>Permissions for <MemberName user={admin} /></h3>
      <button className="ce-control" disabled={saving} onClick={() => setDraft([])}>Dashboard only</button>
    </div>
    <p>All admins can see dashboard counts. Account actions and payment history require user access.</p>
    <div className="ce-checks">{matrix.map(({ key, feature }) =>
      <label key={key}><input type="checkbox" checked={draft.includes(key)} disabled={saving} onChange={() => toggle(key)} />{feature}</label>
    )}</div>
    <div className="ce-tools">
      <button className="admin-btn-primary" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save permissions'}</button>
      <button className="admin-btn-secondary" disabled={saving} onClick={() => setDraft(null)}>Cancel</button>
    </div>
  </div>
}

export default function AdminAdmins({ matrix }) {
  const toast = useToast()
  const [admins, setAdmins]           = useState([])
  const [loading, setLoading]         = useState(true)
  const [acting, setActing]           = useState(null)
  const [creating, setCreating]       = useState(false)
  const [form, setForm]               = useState({ name: '', email: '', password: '' })
  const [promoteEmail, setPromoteEmail]       = useState('')
  const [promoteResults, setPromoteResults]   = useState([])
  const [promoteSearching, setPromoteSearching] = useState(false)
  const [promoteSearchError, setPromoteSearchError] = useState('')
  const [actionTab, setActionTab]     = useState('create')

  const load = useCallback(() => {
    setLoading(true)
    adminGetAdmins()
      .then(adminRes => {
        setAdmins(adminRes.data || [])
      })
      .catch(e => toast.error(e.detail || 'Failed to load'))
      .finally(() => setLoading(false))
  }, [toast])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    const q = promoteEmail.trim()
    if (q.length < 2) {
      setPromoteResults([])
      setPromoteSearchError('')
      setPromoteSearching(false)
      return
    }

    setPromoteSearching(true)
    const timer = setTimeout(() => {
      adminGetUsers({ search: q, limit: 8, role: 'user' })
        .then(res => {
          const users = res.data || []
          setPromoteResults(users)
          setPromoteSearchError(users.length ? '' : 'No users found matching this search')
        })
        .catch(err => {
          setPromoteResults([])
          setPromoteSearchError(err.detail || 'Search failed')
        })
        .finally(() => setPromoteSearching(false))
    }, 350)

    return () => clearTimeout(timer)
  }, [promoteEmail])

  const createAdmin = async (e) => {
    e.preventDefault()
    if (!normalizeGmailEmail(form.email)) { toast.error(GMAIL_REQUIRED_MESSAGE); return }
    setCreating(true)
    try {
      await adminCreateAdmin(form)
      setForm({ name: '', email: '', password: '' })
      toast.success('Admin account created successfully')
      load()
    } catch (err) {
      toast.error(err.detail || 'Failed to create admin')
    } finally {
      setCreating(false)
    }
  }

  const promote = async (userId) => {
    if (!window.confirm('Promote this user with dashboard counts only? You can then assign permissions in Roles & access.')) return
    setActing(userId)
    try {
      await adminUpdateUserRole(userId, 'admin')
      setPromoteEmail('')
      setPromoteResults([])
      toast.success('User promoted to Admin')
      load()
    } catch (err) {
      toast.error(err.detail || 'Promotion failed')
    } finally {
      setActing(null)
    }
  }

  const demote = async (userId, email) => {
    if (!window.confirm(`Remove admin access from ${email}? Their Pro subscription stays unchanged.`)) return
    setActing(userId)
    try {
      await adminUpdateUserRole(userId, 'user')
      toast.success('Admin demoted to regular user')
      load()
    } catch (err) {
      toast.error(err.detail || 'Demotion failed')
    } finally {
      setActing(null)
    }
  }

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-20 gap-3">
        <LoaderCircle className="animate-spin text-primary" size={28} />
        <span className="text-xs text-text-muted">Loading admin data…</span>
      </div>
    )
  }

  const superCount = admins.filter(a => a.role === 'superadmin').length
  const adminCount = admins.filter(a => a.role === 'admin').length

  return (
    <div className="space-y-5">

      <details className="ce-panel ce-access-note">
        <summary>How permissions work</summary>
        <p>New admins can see dashboard counts. Use Manage access to assign permissions. Changes take effect on the next request and appear in Audit logs.</p>
        <p>Only superadmins can approve payments, manage roles, set passwords, create accounts, grant trials in bulk or edit plans, coupons and site settings.</p>
      </details>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-3 ce-role-counts">
        <StatPill icon={Users} label="Total admins" value={admins.length} color="#6366f1" />
        <StatPill icon={Shield} label="Admins" value={adminCount} color="#3b82f6" />
        <StatPill icon={Sparkles} label="Superadmins" value={superCount} color="#a855f7" />
      </div>

      {/* Admin roster */}
      <div className="admin-card overflow-hidden">
        <div className="admin-card-head">
          <span className="admin-card-title">Admin team</span>
          <span className="admin-pill" style={{ color: '#6366f1', background: 'rgba(99,102,241,0.12)' }}>
            {admins.length} members
          </span>
        </div>

        {admins.length === 0 ? (
          <div className="flex flex-col items-center py-14 text-text-muted gap-2">
            <Shield size={36} className="opacity-20" />
            <p className="text-sm">No admins found</p>
          </div>
        ) : (
          <div className="p-3 space-y-2.5">
            {admins.map(a => {
              const cfg = ROLE_CFG[a.role] || ROLE_CFG.admin
              const statusCfg = STATUS_CFG[a.status || 'active']
              const isActing = acting === a.id

              return (
                <div key={a.id} className="admin-sub-box px-4 py-3.5 flex flex-wrap items-center gap-3 ce-member">
                  <div
                    className="admin-avatar w-11 h-11"
                    style={{ background: cfg.gradient, borderColor: `${cfg.color}44`, color: cfg.color }}
                  >
                    {a.name?.[0]?.toUpperCase() || '?'}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-sm text-text-primary truncate"><MemberName user={a} /></span>
                      <Chip cfg={cfg} />
                      <Chip cfg={statusCfg} />
                    </div>
                    <div className="text-xs text-text-muted truncate mt-0.5">{a.email}</div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-text-muted mt-1">
                      <span>Joined {formatJoinedAt(a.createdAt)}</span>
                      {a.lastLoginAt && <span>Last login {fmtDate(a.lastLoginAt)}</span>}
                      {a.subPlanSlug === 'pro' && (
                        <span className="flex items-center gap-1 text-amber-500 font-semibold">
                          <Crown size={10} /> Pro till {fmtDate(a.subExpiresAt)}
                        </span>
                      )}
                    </div>
                  </div>

                  {a.role === 'admin' ? (<>
                    <RightsEditor admin={a} matrix={matrix} onSaved={rights => setAdmins(list => list.map(member => member.id === a.id ? { ...member, rights } : member))} />
                    <button
                      type="button"
                      onClick={() => demote(a.id, a.email)}
                      disabled={isActing}
                      className="admin-btn-danger shrink-0"
                    >
                      {isActing ? <LoaderCircle size={13} className="animate-spin" /> : <ArrowDownCircle size={13} />}
                      Demote
                    </button>
                  </>
                  ) : (
                    <span className="admin-pill shrink-0" style={{ color: '#a855f7', background: 'rgba(168,85,247,0.12)' }}>
                      Protected
                    </span>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Actions panel */}
      <div className="admin-card overflow-hidden">
        <div className="p-3">
          <div className="admin-segmented-tabs">
            {[
              { id: 'create', label: 'Create Admin', icon: UserPlus },
              { id: 'promote', label: 'Promote User', icon: Shield },
            ].map(t => {
              const Icon = t.icon
              const active = actionTab === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setActionTab(t.id)}
                  className={`admin-segmented-tab ${active ? 'is-active' : ''}`}
                >
                  <Icon size={13} /> {t.label}
                </button>
              )
            })}
          </div>
        </div>

        <div className="px-4 pb-5">
          {actionTab === 'create' ? (
            <form onSubmit={createAdmin} className="space-y-4 max-w-md">
              <Field icon={User} label="Full Name" required placeholder="Rahul Sharma"
                value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
              <Field icon={Mail} label="Gmail Address" required type="email" placeholder="admin@gmail.com"
                value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} />
              <Field icon={Lock} label="Password" required type="password" minLength={6} placeholder="Minimum 6 characters"
                value={form.password} onChange={e => setForm(f => ({ ...f, password: e.target.value }))} />
              <button type="submit" disabled={creating} className="admin-btn-primary w-full py-2.5">
                {creating ? (
                  <span className="flex items-center justify-center gap-2"><LoaderCircle size={15} className="animate-spin" /> Creating…</span>
                ) : (
                  <span className="flex items-center justify-center gap-2"><UserPlus size={15} /> Create Admin Account</span>
                )}
              </button>
            </form>
          ) : (
            <div className="space-y-3 max-w-lg">
              <div className="space-y-1.5">
                <label className="admin-field-label">Find User by Email or Name</label>
                <div className="admin-input-shell">
                  {promoteSearching
                    ? <LoaderCircle size={14} className="text-primary animate-spin shrink-0" />
                    : <Search size={14} className="text-text-muted shrink-0" />
                  }
                  <input
                    value={promoteEmail}
                    onChange={e => setPromoteEmail(e.target.value)}
                    placeholder="Type email or name…"
                    className="admin-bare-input"
                  />
                </div>
                {promoteEmail.trim().length > 0 && promoteEmail.trim().length < 2 && (
                  <p className="text-[11px] text-text-muted mt-1.5 px-1">At least 2 characters to search</p>
                )}
              </div>

              {promoteSearchError && promoteEmail.trim().length >= 2 && !promoteSearching && (
                <div className="admin-sub-box text-xs text-text-muted px-3 py-2.5 text-center">
                  {promoteSearchError}
                </div>
              )}

              {promoteResults.length > 0 && (
                <div className="admin-sub-box overflow-hidden">
                  <div className="px-3.5 py-2 text-[10px] font-bold text-text-muted uppercase tracking-wider border-b border-border/60">
                    {promoteResults.length} result{promoteResults.length !== 1 ? 's' : ''}
                  </div>
                  <div className="admin-list-divide">
                    {promoteResults.map(u => (
                      <div key={u.id} className="p-3 flex items-center gap-3">
                        <div
                          className="admin-avatar w-10 h-10"
                          style={{ background: 'linear-gradient(135deg,#3b82f633,#3b82f614)', borderColor: '#3b82f644', color: '#3b82f6' }}
                        >
                          {u.name?.[0]?.toUpperCase()}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="font-bold text-sm text-text-primary truncate"><MemberName user={u} /></div>
                          <div className="text-xs text-text-muted truncate">{u.email}</div>
                          <div className="text-[10px] text-text-muted mt-0.5 capitalize">{u.subPlanSlug || 'free'} · {u.status || 'active'}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => promote(u.id)}
                          disabled={acting === u.id}
                          className="admin-btn-primary shrink-0 px-3 py-2 text-xs"
                        >
                          {acting === u.id ? <LoaderCircle size={14} className="animate-spin" /> : <Shield size={14} />}
                          Promote
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

    </div>
  )
}
