import MemberName from '../../components/MemberName'
import useDebouncedValue from '../../lib/useDebouncedValue'
import { useEffect, useState, useCallback, useRef } from 'react'
import { LoaderCircle, Search, ChevronLeft, ChevronRight, UserMinus, Ban, CheckCircle, PauseCircle, MoreVertical, Crown, History, ChevronDown, ChevronUp } from 'lucide-react'
import { adminGetLapsedUsers, adminGetUserSubscriptions, adminUpdateUserStatus, adminUpdateUserPlan } from '../../api'
import { useToast } from '../../components/ToastProvider'
import { SubscriptionLogTimeline } from './SubscriptionLogList'

const fmtDate = (d) => d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'

const getExpiredLabel = (dateStr) => {
  if (!dateStr) return 'Unknown'
  const diff = new Date() - new Date(dateStr)
  if (diff <= 0) return 'Recently expired'
  const days = Math.floor(diff / (1000 * 60 * 60 * 24))
  if (days === 0) return 'Expired today'
  if (days === 1) return 'Expired 1 day ago'
  if (days < 30) return `Expired ${days} days ago`
  const months = Math.floor(days / 30)
  if (months < 12) return `Expired ${months}mo ago`
  const years = Math.floor(months / 12)
  return `Expired ${years}y ago`
}

const fmtAmount = (amount) => amount > 0 ? `₹${amount}` : 'Admin grant'

const STATUS_CFG = {
  active:    { label: 'Active',    color: '#10b981', bg: 'rgba(16,185,129,0.12)' },
  banned:    { label: 'Banned',    color: '#ef4444', bg: 'rgba(239,68,68,0.12)' },
  suspended: { label: 'Suspended', color: '#f59e0b', bg: 'rgba(245,158,11,0.12)' },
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

export default function AdminLapsedUsers({ isSuperAdmin, rights }) {
  const canModerate = rights.includes('moderate')
  const canGrant = rights.includes('grants')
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
  const [historyOpen, setHistoryOpen] = useState(null)
  const [historyLogs, setHistoryLogs] = useState({})
  const [historyLoading, setHistoryLoading] = useState(null)
  const [proMonths, setProMonths] = useState({})
  const [planGrants, setPlanGrants] = useState({})

  const load = useCallback(() => {
    const version = ++loadVersion.current
    setLoading(true)
    adminGetLapsedUsers({ page, limit: 20, search: debouncedSearch, status })
      .then(res => { if (version !== loadVersion.current) return; setUsers(res.data); setPagination(res.pagination) })
      .catch(e => version === loadVersion.current && toast.error(e.detail || 'Failed to load'))
      .finally(() => { if (version === loadVersion.current) setLoading(false) })
  }, [page, debouncedSearch, status, toast])

  useEffect(() => { load(); return () => { loadVersion.current++ } }, [load])

  const act = async (userId, fn, ...args) => {
    setActing(userId)
    try { await fn(...args); load(); setExpanded(null) }
    catch (e) { toast.error(e.detail || 'Action failed') }
    finally { setActing(null) }
  }

  const toggleHistory = async (userId) => {
    if (historyOpen === userId) {
      setHistoryOpen(null)
      return
    }
    setHistoryOpen(userId)
    if (historyLogs[userId]) return
    setHistoryLoading(userId)
    try {
      const res = await adminGetUserSubscriptions(userId)
      setHistoryLogs(prev => ({ ...prev, [userId]: res.data.subscriptions || [] }))
    } catch (e) {
      toast.error(e.detail || 'Failed to load subscription logs')
      setHistoryOpen(null)
    } finally {
      setHistoryLoading(null)
    }
  }

  return (
    <div className="space-y-4">

      <div className="admin-notice-bar is-amber">
        Former Lite and Pro subscribers who no longer have an active subscription.
      </div>

      <div className="admin-toolbar">
        <div className="admin-search-box">
          <Search size={14} className="text-text-muted shrink-0" />
          <input
            value={search}
            onChange={e => { setSearch(e.target.value); setPage(1) }}
            placeholder="Search former subscribers…"
          />
        </div>
        <select value={status} onChange={e => { setStatus(e.target.value); setPage(1) }} className="admin-select">
          <option value="">All Status</option>
          <option value="active">Active</option>
          <option value="banned">Banned</option>
          <option value="suspended">Suspended</option>
        </select>
      </div>

      {!loading && pagination.total > 0 && (
        <div className="admin-count-bar">
          <span className="font-bold text-purple-500 text-sm">{pagination.total}</span> former subscribers
          <span>·</span>
          page <span className="font-semibold text-text-primary">{pagination.page}</span> of <span className="font-semibold text-text-primary">{pagination.pages}</span>
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-16"><LoaderCircle className="animate-spin text-purple-500" /></div>
      ) : users.length === 0 ? (
        <div className="admin-empty-box">
          <UserMinus size={32} className="opacity-25" />
          <p className="text-sm">No former subscribers found.</p>
        </div>
      ) : (
        <div className="space-y-2.5 relative">
          {users.map(u => {
            const statusCfg = STATUS_CFG[u.status || 'active']
            const canManage = (u.role === 'user' && (canGrant || canModerate)) || (isSuperAdmin && u.role === 'admin')
            const isOpen    = expanded === u.id
            const isActing  = acting === u.id
            const lastSub   = u.lastProSub
            const expiredAt = u.subExpiresAt || lastSub?.expiresAt
            const expiredLabel = getExpiredLabel(expiredAt)

            return (
              <div key={u.id} className={`admin-user-card ${isOpen ? 'is-menu-open' : ''}`}>

                <div className="flex items-center gap-3 px-4 py-3">
                  <div
                    className="admin-avatar w-9 h-9"
                    style={{ background: 'linear-gradient(135deg, #a855f738, #a855f716)', borderColor: '#a855f744', color: '#a855f7' }}
                  >
                    {u.name?.[0]?.toUpperCase() || '?'}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-text-primary text-sm truncate"><MemberName user={u} /></span>
                      <span className="admin-pill" style={{ color: '#a855f7', background: 'rgba(168,85,247,0.12)' }}>
                        {expiredLabel}
                      </span>
                    </div>
                    <div className="text-xs text-text-muted truncate mt-0.5">{u.email}</div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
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
                  <span>Ended {fmtDate(expiredAt)}</span>
                  {lastSub && (
                    <>
                      <span>· Last plan {fmtAmount(lastSub.amount)} ({lastSub.billingCycle})</span>
                      {lastSub.paymentMethod === 'wallet' && <span>· Admin grant</span>}
                    </>
                  )}
                  {u.proPurchaseCount > 1 && (
                    <span className="flex items-center gap-1">
                      <History size={10} /> {u.proPurchaseCount} plan records
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => toggleHistory(u.id)}
                    className={`admin-inline-toggle ${historyOpen === u.id ? 'is-open' : ''}`}
                  >
                    {historyOpen === u.id ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                    Subscription logs
                  </button>
                </div>

                {historyOpen === u.id && (
                  <div className="mx-4 mb-3 admin-sub-box overflow-hidden">
                    <div className="px-3.5 py-2 text-[10px] font-bold tracking-wider uppercase text-text-muted border-b border-border/60">
                      All subscription records
                    </div>
                    <SubscriptionLogTimeline
                      logs={historyLogs[u.id]}
                      loading={historyLoading === u.id}
                      emptyText="No subscription records for this user"
                    />
                  </div>
                )}

                {isOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setExpanded(null)} />
                    <div className="admin-popover-menu">
                      <div className="admin-popover-title">Manage User</div>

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

                      {canGrant && u.role === 'user' && (
                        <>
                          <div className="admin-popover-divider" />
                          <div className="px-2 py-1">
                            <select
                              aria-label="Subscription plan"
                              value={planGrants[u.id] || 'lite'}
                              onChange={e => setPlanGrants(previous => ({ ...previous, [u.id]: e.target.value }))}
                              className="admin-mini-select mb-2 w-full"
                            >
                              <option value="lite">CricEdge Lite</option>
                              <option value="pro">CricEdge Pro</option>
                            </select>
                            <div className="flex items-center justify-between gap-2 mb-1.5 px-1">
                              <span className="text-[11px] text-text-muted font-semibold">Grant Duration</span>
                              <select
                                value={proMonths[u.id] || 1}
                                onChange={e => setProMonths(p => ({ ...p, [u.id]: +e.target.value }))}
                                className="admin-mini-select"
                              >
                                {[1, 2, 3, 6, 12].map(m => <option key={m} value={m}>{m}mo</option>)}
                              </select>
                            </div>
                            <ActionMenuItem
                              disabled={isActing}
                              loading={isActing}
                              color="#f59e0b"
                              icon={<Crown size={14} />}
                              label="Activate selected plan"
                              onClick={() => act(u.id, adminUpdateUserPlan, u.id, planGrants[u.id] || 'lite', 'Admin re-activation', proMonths[u.id] || 1)}
                            />
                          </div>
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

      {pagination.pages > 1 && (
        <div className="admin-pagination">
          <span className="text-xs text-text-muted">{pagination.total} former subscribers</span>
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
