import { useEffect, useState, useCallback } from 'react'
import { LoaderCircle, ChevronLeft, ChevronRight, ScrollText } from 'lucide-react'
import { adminGetAuditLogs } from '../../api'
import { useToast } from '../../components/ToastProvider'
import {
  AUDIT_ACTIONS,
  getAuditActionColor,
  getAuditChanges,
} from '../../utils/adminAuditLogs'

const fmtDateTime = (d) => d
  ? new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  : '—'

export default function AdminAuditLogs() {
  const toast = useToast()
  const [logs, setLogs]         = useState([])
  const [pagination, setPagination] = useState({})
  const [loading, setLoading]   = useState(true)
  const [action, setAction]     = useState('')
  const [page, setPage]         = useState(1)
  const [expanded, setExpanded] = useState(null)

  const load = useCallback(() => {
    setLoading(true)
    adminGetAuditLogs({ page, limit: 50, action })
      .then(res => { setLogs(res.data); setPagination(res.pagination) })
      .catch(e => toast.error(e.detail || 'Failed to load'))
      .finally(() => setLoading(false))
  }, [page, action, toast])

  useEffect(() => { load() }, [load])

  return (
    <div className="space-y-4">
      {/* Filter */}
      <div className="admin-toolbar">
        <select value={action} onChange={e => { setAction(e.target.value); setPage(1) }} className="admin-select">
          <option value="">All Actions</option>
          {AUDIT_ACTIONS.map(a => <option key={a} value={a}>{a}</option>)}
        </select>
        <span className="admin-count-bar">{pagination.total ?? 0} entries</span>
      </div>

      {loading ? (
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
                  <div
                    className="admin-list-row items-start cursor-pointer"
                    onClick={() => setExpanded(expanded === log.id ? null : log.id)}
                  >
                    <span className={`shrink-0 px-2.5 py-0.5 rounded-full text-[11px] font-bold mt-0.5 ${getAuditActionColor(log.action)}`}>
                      {log.action}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm text-text-primary">
                        <span className="font-semibold">{log.adminEmail}</span>
                        {' → '}
                        <span className="text-text-muted">{log.targetIdentifier || log.targetId}</span>
                      </div>
                      {log.reason && <div className="text-xs text-text-muted mt-0.5 truncate">{log.reason}</div>}
                    </div>
                    <div className="admin-mono-date shrink-0">{fmtDateTime(log.createdAt)}</div>
                  </div>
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
      {pagination.total > 50 && (
        <div className="admin-pagination">
          <span className="text-xs text-text-muted">Page {page}</span>
          <div className="admin-pagination-controls">
            <button type="button" disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="admin-page-btn">
              <ChevronLeft size={14} />
            </button>
            <button type="button" disabled={logs.length < 50} onClick={() => setPage(p => p + 1)} className="admin-page-btn">
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
