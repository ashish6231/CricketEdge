import { useEffect, useReducer } from 'react'
import { Crown, Gem } from 'lucide-react'
import { getMembershipTier } from '../lib/subscriptionAccess'
import './MemberName.css'

const tiers = {
  lite: { Icon: Gem, label: 'Lite', description: 'CricEdge Lite · Silver' },
  pro: { Icon: Crown, label: 'Pro', description: 'CricEdge Pro · Gold' },
}

export function MembershipBadge({ user, compact = false }) {
  const tier = getMembershipTier(user)
  const expiry = user?.subscription ? user.subscription.expiresAt : user?.subExpiresAt
  const [, refresh] = useReducer(n => n + 1, 0)

  useEffect(() => {
    if (!tier || !expiry) return
    // Long plans can exceed a browser's maximum timeout.
    let timer
    const schedule = () => {
      const remaining = new Date(expiry).getTime() - Date.now()
      if (remaining <= 0) refresh()
      else timer = setTimeout(schedule, Math.min(remaining, 2147483647))
    }
    schedule()
    return () => clearTimeout(timer)
  }, [tier, expiry])

  if (!tier) return null
  const { Icon, label, description } = tiers[tier]
  return (
    <span className={`ce-tier ce-tier--${tier}${compact ? ' ce-tier--compact' : ''}`}
      role="img" aria-label={description} title={description}>
      <Icon size={12} strokeWidth={2.4} aria-hidden="true" />
      {!compact && label}
    </span>
  )
}

export default function MemberName({ user }) {
  return (
    <span className="ce-member-name">
      <MembershipBadge user={user} />
      <span className="ce-member-label" title={user?.name}>{user?.name || 'User'}</span>
    </span>
  )
}
