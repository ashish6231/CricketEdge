import useDebouncedValue from '../../lib/useDebouncedValue'
import { useEffect, useState, useCallback, useRef } from 'react'
import { LoaderCircle, Search, ChevronLeft, ChevronRight, Crown, Ban, CheckCircle, PauseCircle, Clock, MoreVertical, X } from 'lucide-react'
import { adminGetUsers, adminUpdateUserStatus, adminUpdateUserPlan } from '../../api'
import { useToast } from '../../components/ToastProvider'

const getRemainingTime = (dateStr) => {
  if (!dateStr) return 'Expired'
  const diff = new Date(dateStr) - new Date()
  if (diff <= 0) return 'Expired'
  const days = Math.floor(diff / (1000 * 60 * 60 * 24))
  const hours = Math.floor((diff / (1000 * 60 * 60)) % 24)
  if (days > 0) return `${days}d ${hours}h left`
  return `${hours}h left`
}

const STATUS_CFG = {
  active:    { label: 'Active',    color: '#10b981', bg: 'rgba(16,185,129,0.12)' },
  banned:    { label: 'Banned',    color: '#ef4444', bg: 'rgba(239,68,68,0.12)' },
  suspended: { label: 'Suspended', color: '#f59e0b', bg: 'rgba(245,158,11,0.12)' },
}
const PLAN_CFG = {
  pro:   { label: 'CricEdge Pro',  color: '#f59e0b', bg: 'rgba(245,158,11,0.12)' },
  lite:  { label: 'CricEdge Lite', color: '#0f766e', bg: 'rgba(15,118,110,0.12)' },
  trial: { label: 'Trial',   color: '#10b981', bg: 'rgba(16,185,129,0.12)' },
  free:  { label: 'Free',    color: '#64748b', bg: 'rgba(100,116,139,0.10)' },
}

const Chip = ({ cfg }) => (
  <span className="admin-pill" style={{ color: cfg.color, background: cfg.bg }}>
    {cfg.icon && cfg.icon}{cfg.label}
  </span>
)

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

export default function AdminProUsers({ isSuperAdmin }) {
  const toast = useToast()
  const [users, setUsers]         = useState([])
  const [pagination, setPagination] = useState({})
  const [loading, setLoading]     = useState(true)
  const [search, setSearch]       = useState('')
  const debouncedSearch = useDebouncedValue(search)
  const loadVersion = useRef(0)
  const [status, setStatus]       = useState('')
  const [page, setPage]           = useState(1)
  const [acting, setActing]       = useState(null)
  const [expanded, setExpanded]   = useState(null)
  const [, setTick]               = useState(0)

  const load = useCallback(() => {
    const version = ++loadVersion.current
    setLoading(true)
    adminGetUsers({ page, limit: 20, search: debouncedSearch, status, plan: 'paid' })
      .then(res => { if (version !== loadVersion.current) return; setUsers(res.data); setPagination(res.pagination) })
      .catch(e => version === loadVersion.current && toast.error(e.detail || 'Failed to load'))
      .finally(() => { if (version === loadVersion.current) setLoading(false) })
  }, [page, debouncedSearch, status, toast])

  useEffect(() => { load(); return () => { loadVersion.current++ } }, [load])

  useEffect(() => {
    const timer = setInterval(() => setTick(t => t + 1), 60000)
    return () => clearInterval(timer)
  }, [])

  const act = async (userId, fn, ...args) => {
    setActing(userId)
    try { await fn(...args); load(); setExpanded(null) }
    catch (e) { toast.error(e.detail || 'Action failed') }
    finally { setActing(null) }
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
            placeholder="Search subscribers…"
          />
        </div>
        <select value={status} onChange={e => { setStatus(e.target.value); setPage(1) }} className="admin-select">
          <option value="">All Status</option>
          <option value="active">Active</option>
          <option value="banned">Banned</option>
          <option value="suspended">Suspended</option>
        </select>
      </div>

      {/* ── Stats row ── */}
      {!loading && pagination.total > 0 && (
        <div className="admin-count-bar">
          <span className="font-bold text-amber-500 text-sm">{pagination.total}</span> subscribers
          <span>·</span>
          page <span className="font-semibold text-text-primary">{pagination.page}</span> of <span className="font-semibold text-text-primary">{pagination.pages}</span>
        </div>
      )}

      {/* ── User Cards ── */}
      {loading ? (
        <div className="flex justify-center py-16"><LoaderCircle className="animate-spin text-amber-500" /></div>
      ) : users.length === 0 ? (
        <div className="admin-empty-box">
          <Crown size={32} className="opacity-25" />
          <p className="text-sm">No subscribers found.</p>
        </div>
      ) : (
        <div className="space-y-2.5 relative">
          {users.map(u => {
            const statusCfg = STATUS_CFG[u.status || 'active']
            const planCfg   = PLAN_CFG[u.subPlanSlug] || PLAN_CFG.free
            const isOpen    = expanded === u.id
            const isActing  = acting === u.id
            const remaining = getRemainingTime(u.subExpiresAt)
            const isExpired = remaining === 'Expired'

            return (
              <div key={u.id} className={`admin-user-card ${isOpen ? 'is-menu-open' : ''}`}>
                <div className="flex items-center gap-3 px-4 py-3">
                  <div
                    className="admin-avatar w-9 h-9"
                    style={{ background: 'linear-gradient(135deg, #f59e0b38, #f59e0b16)', borderColor: '#f59e0b44', color: '#f59e0b' }}
                  >
                    {u.name?.[0]?.toUpperCase() || '?'}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-text-primary text-sm truncate">{u.name}</span>
                      <span
                        className="admin-pill"
                        style={{
                          color: isExpired ? '#ef4444' : '#10b981',
                          background: isExpired ? 'rgba(239,68,68,0.12)' : 'rgba(16,185,129,0.12)',
                        }}
                      >
                        <Clock size={11} /> {remaining}
                      </span>
                    </div>
                    <div className="text-xs text-text-muted truncate mt-0.5">{u.email}</div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                    <Chip cfg={planCfg} />
                    <Chip cfg={statusCfg} />
                    <button
                      type="button"
                      onClick={() => setExpanded(isOpen ? null : u.id)}
                      aria-label={`Manage ${u.name}`}
                      className={`admin-icon-btn ${isOpen ? 'is-active' : ''}`}
                    >
                      <MoreVertical size={16} />
                    </button>
                  </div>
                </div>

                {isOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setExpanded(null)} />
                    <div className="admin-popover-menu">
                      <div className="admin-popover-title">Manage User</div>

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

                      {u.role === 'user' && (
                        <>
                          <div className="admin-popover-divider" />
                          <ActionMenuItem disabled={isActing} loading={isActing} color="#64748b" icon={<X size={14} />} label="Revoke subscription"
                            onClick={() => act(u.id, adminUpdateUserPlan, u.id, 'free', 'Admin revoke')} />
                        </>
                      )}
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
          <span className="text-xs text-text-muted">{pagination.total} subscribers</span>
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
