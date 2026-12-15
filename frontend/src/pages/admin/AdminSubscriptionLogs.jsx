import { useAdminList } from './useAdminList'
import { AdminListError, AdminPagination } from './AdminControls'
import useDebouncedValue from '../../lib/useDebouncedValue'
import { useState, useCallback } from 'react'
import { LoaderCircle, Search, Receipt } from 'lucide-react'
import { adminGetSubscriptionLogs } from '../../api'
import { SubscriptionLogEntry } from './SubscriptionLogList'

export default function AdminSubscriptionLogs({ paidMonth }) {
  const [search, setSearch]       = useState('')
  const debouncedSearch = useDebouncedValue(search)
  const [paymentStatus, setPaymentStatus] = useState(paidMonth ? 'paid' : '')
  const [month, setMonth] = useState(paidMonth && paidMonth !== 'all' ? paidMonth : '')
  const [planSlug, setPlanSlug]   = useState('')
  const [subStatus, setSubStatus] = useState('')
  const [page, setPage]           = useState(1)

  const request = useCallback(
    () => adminGetSubscriptionLogs({ page, limit: 50, search: debouncedSearch, month, paymentStatus, planSlug, status: subStatus }),
    [page, debouncedSearch, month, paymentStatus, planSlug, subStatus],
  )
  const { rows: logs, pagination, loading, error, reload: load } = useAdminList(request)

  return (
    <div className="space-y-4">

      <div className="admin-notice-bar is-emerald">
        Paid plans include completed purchases only. Use the payment filter to see ₹0 plans and trials.
      </div>

      <div className="admin-toolbar">
        <div className="admin-search-box">
          <Search size={14} className="text-text-muted shrink-0" />
          <input type="search" aria-label="Search by name or email"
            value={search}
            onChange={e => { setSearch(e.target.value); setPage(1) }}
            placeholder="Search by name or email"
          />
        </div>
        <input type="month" aria-label="Payment month in IST" className="admin-select" value={month}
          onChange={e => { setMonth(e.target.value); setPage(1) }} />
        <select aria-label="Payment type" value={paymentStatus} onChange={e => { setPaymentStatus(e.target.value); setPage(1) }} className="admin-select">
          <option value="">All payments</option>
          <option value="paid">Paid plans</option>
          <option value="zero">₹0 plans &amp; trials</option>
          <option value="completed">All completed</option>
          <option value="pending">Pending</option>
          <option value="failed">Failed</option>
        </select>
        <select aria-label="Subscription plan" value={planSlug} onChange={e => { setPlanSlug(e.target.value); setPage(1) }} className="admin-select">
          <option value="">All plans</option>
          <option value="lite">CricEdge Lite</option>
          <option value="pro">CricEdge Pro</option>
          <option value="free">Free</option>
          <option value="trial">Trial</option>
        </select>
        <select aria-label="Subscription status" value={subStatus} onChange={e => { setSubStatus(e.target.value); setPage(1) }} className="admin-select">
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="expired">Expired</option>
          <option value="cancelled">Cancelled</option>
          <option value="pending">Pending</option>
        </select>
        {(search || paymentStatus || month || planSlug || subStatus) && <button type="button" className="admin-btn-secondary" onClick={() => {
          setSearch(''); setPaymentStatus(''); setMonth(''); setPlanSlug(''); setSubStatus(''); setPage(1)
        }}>Clear filters</button>}
      </div>

      {!loading && !error && (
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

      {error ? <AdminListError error={error} retry={load} /> : loading ? (
        <div className="flex justify-center py-16"><LoaderCircle className="animate-spin text-emerald-500" /></div>
      ) : logs.length === 0 ? (
        <div className="admin-empty-box">
          <Receipt size={32} className="opacity-25" />
          <p className="text-sm">No payments or grants match these filters.</p>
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

      <AdminPagination pagination={pagination} page={page} setPage={setPage} loading={loading} />
    </div>
  )
}
