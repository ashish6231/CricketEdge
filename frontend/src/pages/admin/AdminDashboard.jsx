import { useEffect, useState } from 'react'
import { LoaderCircle, Users, Crown, UserCheck, Ban, TrendingUp, UserMinus, Gift, Clock, ShieldCheck } from 'lucide-react'
import { adminDashboard, adminGetUsers, adminGetPermissions, adminGetScraperStatus } from '../../api'
import { useToast } from '../../components/ToastProvider'

const fmtDate = (d) => d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'

const ROLE_CFG = {
  user:       { color: '#64748b', bg: 'rgba(100,116,139,0.12)' },
  admin:      { color: '#3b82f6', bg: 'rgba(59,130,246,0.12)'  },
  superadmin: { color: '#a855f7', bg: 'rgba(168,85,247,0.12)'  },
}
const STATUS_CFG = {
  active:    { color: '#10b981', bg: 'rgba(16,185,129,0.12)'  },
  banned:    { color: '#ef4444', bg: 'rgba(239,68,68,0.12)'   },
  suspended: { color: '#f59e0b', bg: 'rgba(245,158,11,0.12)'  },
}
const PLAN_CFG = {
  pro:   { color: '#f59e0b', bg: 'rgba(245,158,11,0.12)', label: 'Pro'  },
  lite:  { color: '#0f766e', bg: 'rgba(15,118,110,0.12)', label: 'Lite' },
  trial: { color: '#7c3aed', bg: 'rgba(124,58,237,0.12)', label: 'Trial' },
  free:  { color: '#64748b', bg: 'rgba(100,116,139,0.12)', label: 'Free' },
}

const StatCard = ({ icon: Icon, label, value, color, sub, livePulse = false }) => (
  <div className="admin-stat-card">
    <div className="flex items-center justify-between gap-2">
      <div className="admin-stat-icon" style={{ background: `${color}1a`, borderColor: `${color}33`, color }}>
        <Icon size={16} />
      </div>
      {sub != null && (
        <span className="admin-stat-sub" style={{ color, background: `${color}16`, borderColor: `${color}2e` }}>
          {livePulse && <span className="admin-live-dot" style={{ background: color }} />}
          {sub}
        </span>
      )}
    </div>
    <div className="mt-3">
      <div className="admin-stat-value">{value ?? '—'}</div>
      <div className="admin-stat-label">{label}</div>
    </div>
  </div>
)

export default function AdminDashboard({ isSuperAdmin }) {
  const toast = useToast()
  const [data, setData]         = useState(null)
  const [recentUsers, setRecentUsers] = useState([])
  const [permissions, setPermissions] = useState(null)
  const [scraperStatus, setScraperStatus] = useState(null)
  const [loading, setLoading]   = useState(true)

  useEffect(() => {
    Promise.all([
      adminDashboard(),
      adminGetUsers({ page: 1, limit: 10, sort: 'newest' }),
      adminGetPermissions(),
      adminGetScraperStatus().catch(() => null),
    ])
      .then(([dash, users, perm, scraper]) => {
        setData(dash.data)
        setRecentUsers(users.data || [])
        setPermissions(perm.data)
        if (scraper?.data) setScraperStatus(scraper.data)
      })
      .catch(e => toast.error(e.detail || 'Failed to load'))
      .finally(() => setLoading(false))
  }, [toast])

  if (loading) return <div className="flex justify-center py-16"><LoaderCircle className="animate-spin text-primary" /></div>
  if (!data) return <div className="text-center text-text-muted py-8 text-sm">Unable to load dashboard</div>

  const { stats } = data
  const proRatio = stats.totalUsers ? Math.round((stats.proSubscribers / stats.totalUsers) * 100) : 0

  return (
    <div className="space-y-5">

      {!isSuperAdmin && permissions?.capabilities?.length > 0 && (
        <div className="admin-card p-4">
          <div className="flex items-center gap-2 text-xs font-bold text-primary mb-2.5 uppercase tracking-wider">
            <ShieldCheck size={14} />
            <span>Your Admin Access</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {permissions.capabilities.map(c => (
              <span key={c} className="admin-chip">{c}</span>
            ))}
          </div>
          <p className="admin-muted-note mt-2.5">
            Granting a plan does not make a user an admin. Admin management is superadmin only.
          </p>
        </div>
      )}

      {/* ── Bento Stat Cards ── */}
      <div className="admin-stat-grid">
        <StatCard icon={Users}      label="Total Users"      value={stats.totalUsers}     color="#6366f1" />
        <StatCard icon={Crown}      label="Paid Subscribers" value={stats.proSubscribers} color="#f59e0b" sub={`${proRatio}%`} />
        <StatCard
          icon={Clock}
          label="Cookie Expiry"
          value={scraperStatus && scraperStatus.hoursLeft !== 'Unknown' ? `${scraperStatus.hoursLeft}h` : '—'}
          color={scraperStatus?.isConnected ? '#10b981' : '#ef4444'}
          sub={scraperStatus?.isConnected ? 'Session loaded' : scraperStatus?.sessionState === 'rejected' ? 'Upstream rejected' : scraperStatus?.sessionState === 'expired' ? 'Expired' : 'Unavailable'}
          livePulse={Boolean(scraperStatus?.isConnected)}
        />
        <StatCard icon={Gift}       label="Trial Users"      value={stats.trialUsers}     color="#7c3aed" />
        <StatCard icon={UserMinus}  label="Expired Plans"    value={stats.lapsedProUsers} color="#a855f7" />
        <StatCard icon={UserCheck}  label="Free Users"       value={stats.freeUsers}      color="#64748b" />
        <StatCard icon={TrendingUp} label="Active"           value={stats.activeUsers}    color="#0ea5e9" />
        <StatCard icon={Ban}        label="Banned"           value={stats.bannedUsers}    color="#ef4444" />
      </div>

      {/* ── Pro Conversion Bar ── */}
      <div className="admin-card p-4">
        <div className="flex items-center justify-between mb-2.5">
          <span className="text-xs font-semibold text-text-secondary">Paid Conversion</span>
          <span className="admin-mono-badge" style={{ color: '#d97706', background: 'rgba(245,158,11,0.12)' }}>
            {proRatio}%
          </span>
        </div>
        <div className="admin-progress-track">
          <div
            className="admin-progress-fill"
            style={{ width: `${proRatio}%` }}
          />
        </div>
        <div className="flex flex-wrap justify-between gap-2 mt-2.5 text-[11px] text-text-muted">
          <span><strong className="text-text-primary">{stats.proSubscribers}</strong> paid</span>
          <span><strong className="text-text-primary">{stats.trialUsers}</strong> trial</span>
          <span><strong className="text-text-primary">{stats.freeUsers}</strong> free</span>
        </div>
      </div>

      {/* ── Recent Signups ── */}
      <div className="admin-card overflow-hidden">
        <div className="admin-card-head">
          <span className="admin-card-title">Recent Signups</span>
          <span className="admin-chip">Last 10 users</span>
        </div>

        <div className="admin-list-divide">
          {recentUsers.map((u, i) => {
            const roleCfg   = ROLE_CFG[u.role]   || ROLE_CFG.user
            const statusCfg = STATUS_CFG[u.status || 'active'] || STATUS_CFG.active
            const planCfg   = PLAN_CFG[u.subPlanSlug] || PLAN_CFG.free
            return (
              <div key={u.id} className="admin-list-row">
                <span className={`admin-rank-num ${i < 3 ? 'is-top' : ''}`}>
                  {i + 1}
                </span>

                <div
                  className="admin-avatar"
                  style={{
                    background: `linear-gradient(135deg, ${roleCfg.color}40, ${roleCfg.color}18)`,
                    borderColor: `${roleCfg.color}55`,
                    color: roleCfg.color,
                  }}
                >
                  {u.name?.[0]?.toUpperCase() || '?'}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-text-primary truncate">{u.name}</div>
                  <div className="text-[11px] text-text-muted truncate">{u.email}</div>
                </div>

                <div className="hidden sm:flex items-center gap-1.5 shrink-0">
                  <span className="admin-pill" style={{ color: planCfg.color, background: planCfg.bg }}>
                    {planCfg.label}
                  </span>
                  <span className="admin-pill" style={{ color: statusCfg.color, background: statusCfg.bg }}>
                    {u.status || 'active'}
                  </span>
                </div>

                <span className="admin-mono-date hidden md:block">{fmtDate(u.createdAt)}</span>
              </div>
            )
          })}
        </div>
      </div>

    </div>
  )
}
