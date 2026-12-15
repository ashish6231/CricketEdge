import { useAdminList } from './useAdminList'
import { AdminListError } from './AdminControls'
import { useState } from 'react'
import { LoaderCircle, Plus, X, Tag } from 'lucide-react'
import { adminGetCoupons, adminCreateCoupon, adminUpdateCoupon } from '../../api'
import { useToast } from '../../components/ToastProvider'

const fmtDate = (d) => d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'

const EMPTY = {
  code: '', description: '', discountType: 'percentage', discountValue: '',
  maxDiscount: '', usageLimit: '', perUserLimit: 1,
  validFrom: '', validUntil: '', isActive: true,
}

export default function AdminCoupons({ canEdit }) {
  const toast = useToast()
  const [showForm, setShowForm] = useState(false)
  const [form, setForm]       = useState(EMPTY)
  const [saving, setSaving]   = useState(false)

  const { rows: coupons, loading, error, reload: load } = useAdminList(adminGetCoupons)

  const set = (k, v) => setForm(p => ({ ...p, [k]: v }))

  const create = async () => {
    setSaving(true)
    try {
      await adminCreateCoupon({
        ...form,
        code: form.code.toUpperCase(),
        discountValue: Number(form.discountValue),
        maxDiscount: Number(form.maxDiscount) || 0,
        usageLimit: Number(form.usageLimit) || 0,
        perUserLimit: Number(form.perUserLimit) || 1,
      })
      toast.success('Coupon created')
      setShowForm(false)
      setForm(EMPTY)
      load()
    } catch (e) {
      toast.error(e.detail || 'Create failed')
    } finally {
      setSaving(false)
    }
  }

  const toggle = async (c) => {
    try {
      await adminUpdateCoupon(c.id, { isActive: !c.isActive })
      toast.success(c.isActive ? 'Coupon deactivated' : 'Coupon activated')
      load()
    } catch (e) {
      toast.error(e.detail || 'Update failed')
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <span className="admin-count-bar">
          <strong className="text-text-primary">{coupons.length}</strong> coupon{coupons.length !== 1 ? 's' : ''}
        </span>
        {canEdit && <button
          type="button"
          onClick={() => setShowForm(!showForm)}
          className={showForm ? 'admin-btn-secondary' : 'admin-btn-primary'}
        >
          {showForm ? <X size={13} /> : <Plus size={13} />}
          {showForm ? 'Cancel' : 'New coupon'}
        </button>}
      </div>

      {/* Create Form */}
      {canEdit && showForm && (
        <div className="admin-card p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Tag size={15} className="text-primary" />
            <span className="font-bold text-sm text-text-primary">Create coupon</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[
              { label: 'Code', key: 'code', placeholder: 'SAVE20' },
              { label: 'Description', key: 'description', placeholder: 'Optional' },
            ].map(f => (
              <div key={f.key}>
                <label className="admin-field-label block mb-1">{f.label}</label>
                <input
                  aria-label={f.label} value={form[f.key]}
                  onChange={e => set(f.key, e.target.value)}
                  placeholder={f.placeholder}
                  className="admin-field-input"
                />
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="admin-field-label block mb-1">Discount Type</label>
              <select aria-label="Discount type" value={form.discountType} onChange={e => set('discountType', e.target.value)} className="admin-select w-full">
                <option value="percentage">Percentage (%)</option>
                <option value="fixed">Fixed (₹)</option>
              </select>
            </div>
            <div>
              <label className="admin-field-label block mb-1">Discount Value</label>
              <input type="number" aria-label="Discount value" value={form.discountValue} onChange={e => set('discountValue', e.target.value)} className="admin-field-input" />
            </div>
            <div>
              <label className="admin-field-label block mb-1">Max Discount (₹, 0=unlimited)</label>
              <input type="number" aria-label="Maximum discount" value={form.maxDiscount} onChange={e => set('maxDiscount', e.target.value)} className="admin-field-input" />
            </div>
            <div>
              <label className="admin-field-label block mb-1">Usage Limit (0=unlimited)</label>
              <input type="number" aria-label="Usage limit" value={form.usageLimit} onChange={e => set('usageLimit', e.target.value)} className="admin-field-input" />
            </div>
            <div>
              <label className="admin-field-label block mb-1">Valid From</label>
              <input type="date" aria-label="Valid from" value={form.validFrom} onChange={e => set('validFrom', e.target.value)} className="admin-field-input" />
            </div>
            <div>
              <label className="admin-field-label block mb-1">Valid Until</label>
              <input type="date" aria-label="Valid until" value={form.validUntil} onChange={e => set('validUntil', e.target.value)} className="admin-field-input" />
            </div>
          </div>
          <button
            type="button"
            onClick={create}
            disabled={saving || !form.code || !form.discountValue || !form.validFrom || !form.validUntil}
            className="admin-btn-primary"
          >
            {saving ? <LoaderCircle size={14} className="animate-spin" /> : <Plus size={14} />}
            Create coupon
          </button>
        </div>
      )}

      {/* List */}
      {error ? <AdminListError error={error} retry={load} /> : loading ? (
        <div className="flex justify-center py-10"><LoaderCircle className="animate-spin text-primary" /></div>
      ) : coupons.length === 0 ? (
        <div className="admin-empty-box">
          <Tag size={28} className="opacity-25" />
          <p className="text-sm">No coupons yet</p>
        </div>
      ) : (
        <div className="admin-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="admin-table ce-coupons" aria-label="Coupons">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Discount</th>
                  <th>Usage</th>
                  <th>Valid</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {coupons.map(c => (
                  <tr key={c.id}>
                    <td data-label="Code">
                      <div className="font-mono font-bold text-text-primary">{c.code}</div>
                      {c.description && <div className="text-xs text-text-muted">{c.description}</div>}
                    </td>
                    <td data-label="Discount" className="font-semibold font-mono text-text-primary">
                      {c.discountType === 'percentage' ? `${c.discountValue}%` : `₹${c.discountValue}`}
                      {c.maxDiscount > 0 && <span className="text-xs text-text-muted font-sans ml-1">(max ₹{c.maxDiscount})</span>}
                    </td>
                    <td data-label="Usage" className="font-mono text-text-secondary">
                      {c.usageCount}/{c.usageLimit || '∞'}
                    </td>
                    <td data-label="Valid" className="text-xs text-text-muted">
                      {fmtDate(c.validFrom)} – {fmtDate(c.validUntil)}
                    </td>
                    <td data-label="Status">
                      <button
                        type="button"
                        aria-label={`${c.code} active`} aria-pressed={c.isActive}
                        disabled={!canEdit}
                        onClick={() => toggle(c)}
                        className="admin-pill cursor-pointer"
                        style={
                          c.isActive
                            ? { color: '#10b981', background: 'rgba(16,185,129,0.12)' }
                            : { color: '#64748b', background: 'rgba(100,116,139,0.12)' }
                        }
                      >
                        {c.isActive ? 'Active' : 'Inactive'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
