import { LayoutDashboard, Users, Crown, UserMinus, Receipt, ShieldCheck, CreditCard, QrCode, Tag, Settings, ScrollText } from 'lucide-react'

const groups = [
  {
    label: 'Overview',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, description: 'Track subscriptions, payments and account activity.' },
    ],
  },
  {
    label: 'People & access',
    items: [
      { id: 'users', label: 'Users', icon: Users, right: 'users', description: 'Find accounts and review their access.' },
      { id: 'pro_users', label: 'Active plans', icon: Crown, right: 'users', description: 'Monitor active Lite and Pro subscriptions and expiry dates.' },
      { id: 'lapsed_users', label: 'Expired plans', icon: UserMinus, right: 'history', description: 'Review expired subscriptions and past plans.' },
      { id: 'admins', label: 'Roles & access', icon: ShieldCheck, superadminOnly: true, description: 'Manage the admin team and individual permissions.' },
    ],
  },
  {
    label: 'Billing',
    items: [
      { id: 'payments', label: 'UPI payments', icon: QrCode, superadminOnly: true, description: 'Review payment requests and manage UPI checkout.' },
      { id: 'sub_logs', label: 'Payment history', icon: Receipt, right: 'history', description: 'Review purchases, trial grants and payment status in IST.' },
      { id: 'plans', label: 'Plans', icon: CreditCard, superadminOnly: true, description: 'Manage pricing, billing periods and availability.' },
      { id: 'coupons', label: 'Coupons', icon: Tag, right: 'coupons', description: 'Check discounts, usage limits and validity dates.' },
    ],
  },
  {
    label: 'System',
    items: [
      { id: 'settings', label: 'Settings', icon: Settings, superadminOnly: true, description: 'Configure site access, registration, trials and data feeds.' },
      { id: 'audit', label: 'Audit logs', icon: ScrollText, right: 'audit', description: 'Review changes made by administrators.' },
    ],
  },
]

export function adminNavigation(isSuperAdmin, rights, requestedTab) {
  const visible = groups.map(group => ({
    label: group.label,
    items: group.items.filter(item => (!item.superadminOnly || isSuperAdmin)
      && (!item.right || rights.includes(item.right))),
  })).filter(group => group.items.length)
  // Dashboard is always the first permitted page.
  const active = visible.flatMap(group => group.items).find(item => item.id === requestedTab)
    ?? visible[0].items[0]
  return { groups: visible, active }
}

export function sectionSearch(previous, value, paidMonth) {
  const next = new URLSearchParams(previous)
  next.set('tab', value)
  next.delete('section')
  if (paidMonth) next.set('paidMonth', paidMonth)
  else next.delete('paidMonth')
  return '?' + next.toString()
}
