import { useLayoutEffect, useRef } from 'react'
import { ChevronLeft, ChevronRight, Search, X } from 'lucide-react'
import MemberName from '../../components/MemberName'

export function AccountActions({ user, onDismiss, children }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])

  return (
    <dialog ref={ref} className="ce-actions" aria-label={`Manage ${user.name || user.email}`}
      onCancel={onDismiss} onClick={event => { if (event.target === event.currentTarget) onDismiss() }}>
      <div>
        <header className="ce-row">
          <div><strong><MemberName user={user} /></strong><small>{user.email}</small></div>
          <button type="button" onClick={onDismiss} aria-label="Close account actions" className="admin-icon-btn"><X size={18} /></button>
        </header>
        <div className="ce-action-list">{children}</div>
      </div>
    </dialog>
  )
}

export function AccountFilters({ search, setSearch, status, setStatus, setPage, role, setRole, children }) {
  const update = (setter, value) => { setter(value); setPage(1) }
  return (
    <div className="admin-toolbar">
      <label className="admin-search-box">
        <Search size={16} className="text-text-muted shrink-0" />
        <input type="search" aria-label="Search by name or email" placeholder="Search by name or email"
          value={search} onChange={event => update(setSearch, event.target.value)} />
      </label>
      {setRole && (
        <select aria-label="Account role" className="admin-select" value={role} onChange={event => update(setRole, event.target.value)}>
          <option value="">All roles</option>
          <option value="user">User</option>
          <option value="admin">Admin</option>
          <option value="superadmin">Superadmin</option>
        </select>
      )}
      <select aria-label="Account status" className="admin-select" value={status} onChange={event => update(setStatus, event.target.value)}>
        <option value="">All statuses</option>
        <option value="active">Active</option>
        <option value="banned">Banned</option>
        <option value="suspended">Suspended</option>
      </select>
      {(search || role || status) && (
        <button type="button" className="admin-btn-secondary" onClick={() => {
          setSearch(''); setRole?.(''); setStatus(''); setPage(1)
        }}>Clear filters</button>
      )}
      {children}
    </div>
  )
}

export function AdminPagination({ pagination, page, setPage, loading }) {
  const { total = 0, limit, pages = Math.ceil(total / limit) } = pagination
  if (!(pages > 1)) return null
  const jump = (event, next) => {
    event.currentTarget.closest('.admin-content')?.scrollTo({ top: 0 })
    setPage(next)
  }
  return (
    <div className="admin-pagination">
      <span aria-live="polite">Page {page} of {pages}</span>
      <div className="admin-pagination-controls">
        <button type="button" className="admin-page-btn" aria-label="Previous page" disabled={loading || page <= 1}
          onClick={event => jump(event, page - 1)}><ChevronLeft size={16} /></button>
        <button type="button" className="admin-page-btn" aria-label="Next page" disabled={loading || page >= pages}
          onClick={event => jump(event, page + 1)}><ChevronRight size={16} /></button>
      </div>
    </div>
  )
}

export function AdminListError({ error, retry }) {
  return (
    <div className="ce-panel ce-row" role="alert">
      <span>{error}</span>
      <button type="button" className="admin-btn-secondary" onClick={retry}>Retry</button>
    </div>
  )
}
