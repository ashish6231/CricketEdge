import { useOutletContext } from 'react-router-dom'

const publicView = {
  label: 'Markets',
  source: null,
  // Feed warnings and settlement reasons can also contain the provider name.
  message: text => text?.replace(/settled outcome on polymarket\./gi, 'Market settled.')
    .replace(/unexpected polymarket (?:events?|markets) response\./gi, 'Unexpected response from the market feed.')
    .replace(/polymarket/gi, 'The market feed'),
}

const adminView = {
  label: 'Polymarket',
  source: 'Polymarket',
  message: text => text,
}

export function marketBranding(session) {
  const role = session?.user?.role
  return session?.authReady && session.isLoggedIn && (role === 'admin' || role === 'superadmin')
    ? adminView : publicView
}

export function useMarketBranding() {
  return marketBranding(useOutletContext())
}
