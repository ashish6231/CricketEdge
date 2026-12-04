import { useEffect, useState } from 'react'
import { Lock, ArrowLeft, ArrowRight, Send } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { getSignupStatus } from '../api'
import { resolveAllowSignups } from '../utils/publicAuth'

const TELEGRAM_HANDLE = 'cricedgeonline'
const TELEGRAM_URL = `https://t.me/${TELEGRAM_HANDLE}`

export default function LoginRequiredGate({
  title = 'Login required',
  description = 'Sign in to view live and upcoming match data.',
}) {
  const navigate = useNavigate()
  const [allowSignups, setAllowSignups] = useState(false)

  useEffect(() => {
    getSignupStatus()
      .then((res) => setAllowSignups(resolveAllowSignups(res)))
      .catch(() => setAllowSignups(false))
  }, [])

  return (
    <div className="login-gate-wrap">
      <div className="login-gate-card">
        <div className="login-gate-icon">
          <Lock size={22} />
        </div>
        <span className="login-gate-eyebrow">Protected Workspace</span>
        <h2 className="login-gate-title">{title}</h2>
        <p className="login-gate-desc">{description}</p>

        <div className="login-gate-note">
          {allowSignups ? (
            <p className="login-gate-sub">
              Sign in with your account, or switch to the Sign Up tab to create a new one.
            </p>
          ) : (
            <p className="login-gate-sub">
              Need a new account? Contact{' '}
              <a
                href={TELEGRAM_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="login-gate-tg-link"
              >
                @{TELEGRAM_HANDLE}
              </a>
              {' '}on Telegram.
            </p>
          )}
        </div>

        <div className="login-gate-actions">
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('open-login-modal'))}
            className="login-gate-cta"
          >
            <span>Sign In</span>
            <ArrowRight size={15} />
          </button>

          {!allowSignups && (
            <a
              href={TELEGRAM_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="login-gate-secondary-cta"
            >
              <Send size={14} />
              <span>Request New Account</span>
            </a>
          )}
        </div>

        <button
          type="button"
          onClick={() => navigate(-1)}
          className="login-gate-back"
        >
          <ArrowLeft size={14} />
          <span>Back</span>
        </button>
      </div>
    </div>
  )
}
