import { useState } from 'react'
import { useNavigate, useOutletContext } from 'react-router-dom'
import { ArrowUpRight, ChartNoAxesCombined } from 'lucide-react'
import { studioRequest } from '../api'
import { useToast } from '../components/ToastProvider'
import { prefetchRoute } from '../lib/routePrefetch'
import { studioAccessKey } from './presentation'

export default function StudioLaunch({ matchId, isLoggedIn, onLaunch, className = '' }) {
  const account = useOutletContext()
  const navigate = useNavigate()
  const toast = useToast()
  const [opening, setOpening] = useState(false)
  const loggedIn = isLoggedIn ?? account?.isLoggedIn

  async function open() {
    if (!loggedIn) {
      window.dispatchEvent(new CustomEvent('open-login-modal'))
      return
    }
    setOpening(true)
    try {
      const result = await studioRequest('/launch', {
        method: 'POST', body: matchId ? { matchId: String(matchId) } : {}, timeoutMs: 20000,
      })
      if (!/^\/studio(?:\/matches\/[\w.:%-]+)?$/.test(result.path)) throw new Error('Invalid Studio route')
      sessionStorage.setItem(studioAccessKey, result.studioAccess)
      onLaunch?.()
      navigate(result.path)
    } catch (error) {
      toast.error(error.detail || 'Could not open CricEdge Studio. Try again.')
      if (error.status === 401) window.dispatchEvent(new CustomEvent('open-login-modal'))
    } finally {
      setOpening(false)
    }
  }

  return (
    <button
      type="button" onClick={open} onPointerEnter={() => prefetchRoute('/studio')}
      disabled={opening} className={'studio-launch ' + className}
    >
      <ChartNoAxesCombined size={15} />
      <span>{opening ? 'Opening Studio…' : matchId ? 'Match Analysis' : 'CricEdge Studio'}</span>
      <ArrowUpRight size={13} className="studio-launch-arrow" />
    </button>
  )
}
