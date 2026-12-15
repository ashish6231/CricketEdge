import useDebouncedValue from '../../lib/useDebouncedValue'
import { useEffect, useState, useCallback, useRef } from 'react'
import { LoaderCircle, Search, ChevronLeft, ChevronRight, Receipt } from 'lucide-react'
import { adminGetSubscriptionLogs } from '../../api'
import { useToast } from '../../components/ToastProvider'
import { SubscriptionLogEntry } from './SubscriptionLogList'

export default function AdminSubscriptionLogs({ paidMonth }) {
  const toast = useToast()
  const [logs, setLogs]           = useState([])
  const [pagination, setPagination] = useState({})
  const [loading, setLoading]     = useState(true)
  const [search, setSearch]       = useState('')
  const debouncedSearch = useDebouncedValue(search)
  const loadVersion = useRef(0)
  const [paymentStatus, setPaymentStatus] = useState(paidMonth ? 'paid' : '')
  const [month, setMonth] = useState(paidMonth && paidMonth !== 'all' ? paidMonth : '')
  const [planSlug, setPlanSlug]   = useState('')
  const [subStatus, setSubStatus] = useState('')
  const [page, setPage]           = useState(1)

  const load = useCallback(() => {
    const version = ++loadVersion.current
    setLoading(true)
    adminGetSubscriptionLogs({ page, limit: 50, search: debouncedSearch, month, paymentStatus, planSlug, status: subStatus })
      .then(res => { if (version !== loadVersion.current) return; setLogs(res.data); setPagination(res.pagination) })
      .catch(e => {
        if (version !== loadVersion.current) return
        setLogs([])
        setPagination({})
        toast.error(e.detail || 'Failed to load')
      })
      .finally(() => { if (version === loadVersion.current) setLoading(false) })
  }, [page, debouncedSearch, month, paymentStatus, planSlug, subStatus, toast])

  useEffect(() => { load(); return () => { loadVersion.current++ } }, [load])

  return (
    <div className="space-y-4">

      <div className="admin-notice-bar is-emerald">
        Payment dates use IST. Paid plans include completed INR purchases. Zero-value plans and trials have separate labels.
      </div>

      <div className="admin-toolbar">
        <div className="admin-search-box">
          <Search size={14} className="text-text-muted shrink-0" />
          <input
            value={search}
            onChange={e => { setSearch(e.target.value); setPage(1) }}
            placeholder="Search user name or email…"
          />
        </div>
        <input type="month" aria-label="Payment month in IST" className="admin-select" value={month}
          onChange={e => { setMonth(e.target.value); setPage(1) }} />
        <select aria-label="Payment type" value={paymentStatus} onChange={e => { setPaymentStatus(e.target.value); setPage(1) }} className="admin-select">
          <option value="">All Payments</option>
          <option value="paid">Paid plans</option>
          <option value="zero">₹0 plans &amp; trials</option>
          <option value="completed">All completed</option>
          <option value="pending">Pending</option>
          <option value="failed">Failed</option>
        </select>
        <select value={planSlug} onChange={e => { setPlanSlug(e.target.value); setPage(1) }} className="admin-select">
          <option value="">All Plans</option>
          <option value="lite">CricEdge Lite</option>
          <option value="pro">CricEdge Pro</option>
          <option value="free">Free</option>
          <option value="trial">Trial</option>
        </select>
        <select value={subStatus} onChange={e => { setSubStatus(e.target.value); setPage(1) }} className="admin-select">
          <option value="">All Status</option>
          <option value="active">Active</option>
          <option value="expired">Expired</option>
          <option value="cancelled">Cancelled</option>
          <option value="pending">Pending</option>
        </select>
        {(search || paymentStatus || month || planSlug || subStatus) && <button type="button" className="admin-btn-secondary" onClick={() => {
          setSearch(''); setPaymentStatus(''); setMonth(''); setPlanSlug(''); setSubStatus(''); setPage(1)
        }}>Clear filters</button>}
      </div>

      {!loading && (
        <div className="admin-count-bar">
          <span className="font-bold text-emerald-500 text-sm">{pagination.total ?? 0}</span> records
          {pagination.pages > 1 && (
            <>
              <span>·</span>
              page <span className="font-semibold text-text-primary">{pagination.page}</span> of <span className="font-semibold text-text-primary">{pagination.pages}</span>
            </>
          )}
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-16"><LoaderCircle className="animate-spin text-emerald-500" /></div>
      ) : logs.length === 0 ? (
        <div className="admin-empty-box">
          <Receipt size={32} className="opacity-25" />
          <p className="text-sm">No subscription logs found.</p>
        </div>
      ) : (
        <div className="admin-card overflow-hidden">
          <div className="admin-list-divide">
            {logs.map(log => (
              <SubscriptionLogEntry key={log.id} log={log} showUser />
            ))}
          </div>
        </div>
      )}

      {pagination.pages > 1 && (
        <div className="admin-pagination">
          <span className="text-xs text-text-muted">{pagination.total} records</span>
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
