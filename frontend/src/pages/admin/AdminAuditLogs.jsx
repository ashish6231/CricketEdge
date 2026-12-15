import { useAdminList } from './useAdminList'
import { AdminListError, AdminPagination } from './AdminControls'
import { useState, useCallback } from 'react'
import { LoaderCircle, ChevronDown, ScrollText } from 'lucide-react'
import { adminGetAuditLogs } from '../../api'
import {
  AUDIT_ACTIONS,
  getAuditActionColor,
  getAuditChanges,
} from '../../utils/adminAuditLogs'

const actionLabel = value => String(value).replaceAll('_', ' ').toLowerCase().replace(/^./, c => c.toUpperCase())

const fmtDateTime = (d) => d
  ? new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  : '—'

export default function AdminAuditLogs() {
  const [action, setAction]     = useState('')
  const [page, setPage]         = useState(1)
  const [expanded, setExpanded] = useState(null)

  const request = useCallback(
    () => adminGetAuditLogs({ page, limit: 50, action }),
    [page, action],
  )
  const { rows: logs, pagination, loading, error, reload: load } = useAdminList(request)

  return (
    <div className="space-y-4">
      {/* Filter */}
      <div className="admin-toolbar">
        <select aria-label="Filter by action" value={action} onChange={e => { setAction(e.target.value); setPage(1) }} className="admin-select">
          <option value="">All actions</option>
          {AUDIT_ACTIONS.map(a => <option key={a} value={a}>{actionLabel(a)}</option>)}
        </select>
        {!loading && !error && <span className="admin-count-bar">{pagination.total ?? 0} entries</span>}
      </div>

      {error ? <AdminListError error={error} retry={load} /> : loading ? (
        <div className="flex justify-center py-10"><LoaderCircle className="animate-spin text-primary" /></div>
      ) : logs.length === 0 ? (
        <div className="admin-empty-box">
          <ScrollText size={28} className="opacity-25" />
          <p className="text-sm">No audit logs found</p>
        </div>
      ) : (
        <div className="admin-card overflow-hidden">
          <div className="admin-list-divide">
            {logs.map(log => {
              const changes = getAuditChanges(log)
              return (
                <div key={log.id}>
                  <button type="button" disabled={!changes}
                    aria-expanded={changes ? expanded === log.id : undefined}
                    className="admin-list-row ce-audit-row"
                    onClick={() => setExpanded(expanded === log.id ? null : log.id)}
                  >
                    <span className={`shrink-0 px-2.5 py-0.5 rounded-full text-[11px] font-bold mt-0.5 ${getAuditActionColor(log.action)}`}>
                      {actionLabel(log.action)}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="text-sm text-text-primary">
                        <span className="font-semibold">{log.adminEmail}</span>
                        {' → '}
                        <span className="text-text-muted">{log.targetIdentifier || log.targetId}</span>
                      </span>
                      {log.reason && <span className="block text-xs text-text-muted mt-0.5">{log.reason}</span>}
                    </span>
                    <span className="admin-mono-date shrink-0">{fmtDateTime(log.createdAt)}</span>
                    {changes && <ChevronDown size={16} aria-hidden="true" />}
                  </button>
                  {expanded === log.id && changes && (
                    <div className="grid gap-2.5 px-4 pb-3.5 ml-2 sm:grid-cols-2">
                      <div>
                        <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-text-muted">Before</div>
                        <pre className="admin-code-diff">
                          {JSON.stringify(changes.before, null, 2)}
                        </pre>
                      </div>
                      <div>
                        <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-text-muted">After</div>
                        <pre className="admin-code-diff">
                          {JSON.stringify(changes.after, null, 2)}
                        </pre>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Pagination */}
      <AdminPagination pagination={pagination} page={page} setPage={setPage} loading={loading} />
    </div>
  )
}
