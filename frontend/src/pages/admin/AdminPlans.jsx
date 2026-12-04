import { useEffect, useState } from 'react'
import { LoaderCircle, CheckCircle, Edit2, X, Check, Crown } from 'lucide-react'
import { adminGetPlans, adminUpdatePlan } from '../../api'
import { useToast } from '../../components/ToastProvider'

const fmt = (n) => Number(n).toLocaleString('en-IN')

export default function AdminPlans({ isSuperAdmin }) {
  const toast = useToast()
  const [plans, setPlans]   = useState([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(null)
  const [form, setForm]     = useState({})
  const [saving, setSaving] = useState(false)

  const load = () => {
    setLoading(true)
    adminGetPlans()
      .then(res => setPlans(res.data))
      .catch(e => toast.error(e.detail || 'Failed to load'))
      .finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [])

  const startEdit = (plan) => {
    setEditing(plan.id)
    setForm({
      name: plan.name,
      description: plan.description,
      price: plan.price,
      yearlyPrice: plan.yearlyPrice,
      features: plan.features?.join('\n') || '',
      isActive: plan.isActive,
    })
  }

  const save = async () => {
    setSaving(true)
    try {
      await adminUpdatePlan(editing, {
        ...form,
        price: Number(form.price),
        yearlyPrice: Number(form.yearlyPrice),
        features: form.features.split('\n').map(f => f.trim()).filter(Boolean),
      })
      toast.success('Plan updated')
      setEditing(null)
      load()
    } catch (e) {
      toast.error(e.detail || 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <div className="flex justify-center py-16"><LoaderCircle className="animate-spin text-primary" /></div>

  return (
    <div className="grid gap-4 md:grid-cols-2">
      {plans.map(plan => (
        <div key={plan.id} className={`admin-plan-card ${plan.slug === 'pro' ? 'is-featured' : ''}`}>
          {editing === plan.id ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between mb-1">
                <span className="font-bold text-text-primary capitalize">{plan.slug} Plan — Edit</span>
                <button type="button" onClick={() => setEditing(null)} className="admin-icon-btn">
                  <X size={16} />
                </button>
              </div>
              {[
                { label: 'Name', key: 'name' },
                { label: 'Description', key: 'description' },
                { label: 'Monthly Price (₹)', key: 'price', type: 'number' },
                { label: 'Yearly Price (₹)', key: 'yearlyPrice', type: 'number' },
              ].map(f => (
                <div key={f.key}>
                  <label className="admin-field-label block mb-1">{f.label}</label>
                  <input
                    type={f.type || 'text'}
                    value={form[f.key]}
                    onChange={e => setForm(p => ({ ...p, [f.key]: e.target.value }))}
                    className="admin-field-input"
                  />
                </div>
              ))}
              <div>
                <label className="admin-field-label block mb-1">Features (one per line)</label>
                <textarea
                  rows={5}
                  value={form.features}
                  onChange={e => setForm(p => ({ ...p, features: e.target.value }))}
                  className="admin-textarea resize-none"
                />
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id={`isActive-${plan.id}`}
                  checked={form.isActive}
                  onChange={e => setForm(p => ({ ...p, isActive: e.target.checked }))}
                  className="accent-emerald-500"
                />
                <label htmlFor={`isActive-${plan.id}`} className="text-sm font-medium text-text-primary">Active</label>
              </div>
              <button type="button" onClick={save} disabled={saving} className="admin-btn-primary">
                {saving ? <LoaderCircle size={14} className="animate-spin" /> : <Check size={14} />}
                Save Changes
              </button>
            </div>
          ) : (
            <div className="flex flex-col h-full">
              <div className="flex items-start justify-between gap-2 mb-3">
                <div className="flex items-center gap-2.5">
                  <span className={`admin-settings-icon ${plan.slug === 'pro' ? 'is-amber' : 'is-blue'}`}>
                    <Crown size={15} />
                  </span>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-black text-base text-text-primary">{plan.name}</span>
                      <span
                        className="admin-pill"
                        style={
                          plan.isActive
                            ? { color: '#10b981', background: 'rgba(16,185,129,0.12)' }
                            : { color: '#64748b', background: 'rgba(100,116,139,0.12)' }
                        }
                      >
                        {plan.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </div>
                  </div>
                </div>
                {isSuperAdmin && (
                  <button type="button" onClick={() => startEdit(plan)} className="admin-btn-secondary px-3 py-1.5 text-xs">
                    <Edit2 size={12} /> Edit
                  </button>
                )}
              </div>
              <p className="text-xs text-text-muted mb-4 leading-relaxed">{plan.description}</p>
              <div className="grid grid-cols-2 gap-2.5 mb-4">
                <div className="admin-telemetry-tile py-2.5 px-3">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-text-muted block">Monthly</span>
                  <span className="font-black font-mono text-lg text-text-primary">₹{fmt(plan.price)}</span>
                </div>
                <div className="admin-telemetry-tile py-2.5 px-3">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-text-muted block">Yearly</span>
                  <span className="font-black font-mono text-lg text-text-primary">₹{fmt(plan.yearlyPrice)}</span>
                </div>
              </div>
              <div className="space-y-1.5 mt-auto">
                {plan.features?.map((f, i) => (
                  <div key={i} className="flex items-center gap-2 text-xs">
                    <CheckCircle size={13} className="text-emerald-500 shrink-0" />
                    <span className="text-text-secondary">{f}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
