import { useEffect, useState, type FormEvent } from 'react'
import type { AuthenticatedUser } from './types'
import App from '../App'
import './AuthGate.css'

type GateStatus = 'checking' | 'unauthenticated' | 'authenticated' | 'error'

const logoSrc = `${import.meta.env.BASE_URL}dreypella-ride-logo.svg`

async function readSession(): Promise<AuthenticatedUser | null> {
  const response = await fetch('/api/auth/session', {
    method: 'GET',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  })

  if (response.status === 401) return null
  if (!response.ok) throw new Error('Unable to verify your session.')

  const data = await response.json() as {
    authenticated?: boolean
    user?: AuthenticatedUser
  }

  return data.authenticated && data.user ? data.user : null
}

function SecureAuthGate() {
  const isGitHubPagesPreview = window.location.hostname.endsWith('.github.io') || import.meta.env.VITE_HQ_PREVIEW === 'true'
  const [status, setStatus] = useState<GateStatus>('checking')
  const [user, setUser] = useState<AuthenticatedUser | null>(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [currentPassword,setCurrentPassword] = useState('')
  const [newPassword,setNewPassword] = useState('')
  const [confirmPassword,setConfirmPassword] = useState('')

  async function restoreSession() {
    setStatus('checking')
    setError('')

    try {
      const currentUser = await readSession()
      setUser(currentUser)
      setStatus(currentUser ? 'authenticated' : 'unauthenticated')
    } catch {
      setUser(null)
      setStatus('error')
      setError('The HQ authentication service could not be reached. Check that the local API server is running.')
    }
  }

  useEffect(() => {
    if (isGitHubPagesPreview) return () => {}
    let active = true

    readSession()
      .then(currentUser => {
        if (!active) return
        setUser(currentUser)
        setStatus(currentUser ? 'authenticated' : 'unauthenticated')
      })
      .catch(() => {
        if (!active) return
        setStatus('error')
        setError('The HQ authentication service could not be reached. Check that the local API server is running.')
      })

    return () => {
      active = false
    }
  }, [])

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setBusy(true)

    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ email, password }),
      })

      const result = await response.json().catch(() => ({})) as {
        success?: boolean
        error?: string
      }

      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Login failed. Check your email and password.')
      }

      const currentUser = await readSession()
      if (!currentUser) {
        throw new Error('Login was accepted, but the session could not be verified. Please try again.')
      }

      setUser(currentUser)
      setPassword('')
      setStatus('authenticated')
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : 'An unexpected login error occurred.')
    } finally {
      setBusy(false)
    }
  }

  async function handleChangePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if(newPassword!==confirmPassword){setError('The new passwords do not match.');return}
    setBusy(true)
    try {
      const response=await fetch('/api/auth/change-password',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({currentPassword,newPassword})})
      const result=await response.json().catch(()=>({})) as {success?:boolean;error?:string}
      if(!response.ok||!result.success)throw new Error(result.error||'The password could not be changed.')
      const currentUser=await readSession()
      if(!currentUser)throw new Error('Password changed, but the session could not be verified. Sign in again.')
      setUser(currentUser);setCurrentPassword('');setNewPassword('');setConfirmPassword('');setStatus('authenticated')
    } catch(changeError) {
      setError(changeError instanceof Error?changeError.message:'Password change failed.')
    } finally {setBusy(false)}
  }

  async function handleLogout() {
    setBusy(true)
    setError('')

    try {
      const response = await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      })

      if (!response.ok) {
        throw new Error('The server could not confirm logout. Your session has not been cleared from this interface.')
      }

      setUser(null)
      setPassword('')
      setStatus('unauthenticated')
    } catch (logoutError) {
      setError(logoutError instanceof Error ? logoutError.message : 'Logout failed.')
    } finally {
      setBusy(false)
    }
  }

  if (isGitHubPagesPreview) {
    return (
      <main className="auth-screen">
        <section className="auth-card">
          <img src={logoSrc} alt="Dreypella HQ" className="auth-logo"/>
          <div className="auth-kicker">DREYPELLA GROUP · HEADQUARTERS</div>
          <h1>Frontend preview published</h1>
          <p>This GitHub Pages site hosts the static headquarters interface only. Secure sign-in, company data, AI services, database operations and broker integrations require the separately hosted Dreypella HQ backend.</p>
          <p>The backend is not connected to this preview. Do not enter account credentials here.</p>
          <p><strong>Live trading is not available on this preview.</strong></p>
        </section>
      </main>
    )
  }

  if (status === 'checking') {
    return <main className="auth-screen"><section className="auth-card"><img src={logoSrc} alt="Dreypella Ride" className="auth-logo"/>
          <div className="auth-kicker">GROUP HEADQUARTERS</div><p>Verifying your secure session...</p></section></main>
  }

  if (status === 'error') {
    return (
      <main className="auth-screen">
        <section className="auth-card">
          <img src={logoSrc} alt="Dreypella Ride" className="auth-logo"/>
          <div className="auth-kicker">GROUP HEADQUARTERS</div>
          <h1>Connection unavailable</h1>
          <p>{error}</p>
          <button className="auth-submit" onClick={restoreSession}>Retry connection</button>
        </section>
      </main>
    )
  }

  if (status === 'authenticated' && user) {
    if (!user.roles.some(role => ['Group CEO','Founder Authority','Staff'].includes(role))) {
      return (
        <main className="auth-screen">
          <section className="auth-card">
            <img src={logoSrc} alt="Dreypella Ride" className="auth-logo"/>
          <div className="auth-kicker">GROUP HEADQUARTERS</div>
            <h1>Access not authorised</h1>
            <p>This account is authenticated, but it does not have an authorised headquarters role.</p>
            <p className="auth-identity">{user.displayName} · {user.email}</p>
            <button className="auth-submit" onClick={handleLogout} disabled={busy}>Sign out</button>
            {error && <p className="auth-error">{error}</p>}
          </section>
        </main>
      )
    }

    if (user.mustChangePassword) {
      return (
        <main className="auth-screen">
          <section className="auth-card">
            <img src={logoSrc} alt="Dreypella Ride" className="auth-logo"/>
          <div className="auth-kicker">GROUP HEADQUARTERS</div>
            <div className="auth-kicker">ACCOUNT SECURITY</div>
            <h1>Change your temporary password</h1>
            <p>Set a private password before entering headquarters. Use at least 12 characters and do not share it with anyone.</p>
            <form onSubmit={handleChangePassword}>
              <label htmlFor="hq-current-password">Current temporary password</label>
              <input id="hq-current-password" type="password" autoComplete="current-password" value={currentPassword} onChange={event=>setCurrentPassword(event.target.value)} required maxLength={256}/>
              <label htmlFor="hq-new-password">New password</label>
              <input id="hq-new-password" type="password" autoComplete="new-password" value={newPassword} onChange={event=>setNewPassword(event.target.value)} required minLength={12} maxLength={256}/>
              <label htmlFor="hq-confirm-password">Confirm new password</label>
              <input id="hq-confirm-password" type="password" autoComplete="new-password" value={confirmPassword} onChange={event=>setConfirmPassword(event.target.value)} required minLength={12} maxLength={256}/>
              {error&&<p className="auth-error" role="alert">{error}</p>}
              <button className="auth-submit" type="submit" disabled={busy}>{busy?'Updating password…':'Update password securely'}</button>
            </form>
            <button className="auth-submit auth-secondary" onClick={handleLogout} disabled={busy}>Sign out</button>
          </section>
        </main>
      )
    }

    return <App user={user} onLogout={handleLogout} />
  }

  return (
    <main className="auth-screen">
      <section className="auth-card">
        <img src={logoSrc} alt="Dreypella Ride" className="auth-logo"/>
          <div className="auth-kicker">GROUP HEADQUARTERS</div>
        <div className="auth-kicker">SECURE ACCESS</div>
        <h1>Welcome back</h1>
        <p className="auth-intro">Sign in with your authorised Dreypella HQ account.</p>
        <form onSubmit={handleLogin}>
          <label htmlFor="hq-email">Email address</label>
          <input id="hq-email" type="email" autoComplete="username" value={email} onChange={event => setEmail(event.target.value)} required maxLength={254} />
          <label htmlFor="hq-password">Password</label>
          <input id="hq-password" type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required maxLength={256} />
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button className="auth-submit" type="submit" disabled={busy}>
            {busy ? 'Signing in...' : 'Sign in securely'}
          </button>
        </form>
        <p className="auth-footnote">Authorised access only · Dreypella Group</p>
      </section>
    </main>
  )
}


const previewUser: AuthenticatedUser = {
  id: 'public-preview',
  email: 'preview@dreypella.example',
  displayName: 'Dreypella HQ Preview',
  status: 'active',
  mustChangePassword: false,
  roles: ['Group CEO'],
  permissions: [
    'ai.policies.manage','ai.policies.read','ai_employees.manage','approvals.decide','approvals.read',
    'assistant.use','departments.read','hq.approvals.decide','hq.approvals.read','hq.audit.read',
    'hq.notifications.read','interventions.create','interventions.read','interventions.resolve',
    'security.audit.read','tasks.assign','tasks.create','tasks.create_all','tasks.read','tasks.update_all',
    'tasks.update_assigned','tasks.update_department','users.manage','workforce.appointments.manage',
    'workforce.positions.approve','workforce.read','workforce.structure.manage',
    'workspace.business-divisions.create','workspace.business-divisions.manage','workspace.business-divisions.read',
    'workspace.company-memory.manage','workspace.company-memory.read','workspace.customer-relations.manage',
    'workspace.customer-relations.read','workspace.finance.manage','workspace.finance.read','workspace.hr.manage',
    'workspace.hr.read','workspace.investment.manage','workspace.investment.read','workspace.legal-compliance.manage',
    'workspace.legal-compliance.read','workspace.marketing.manage','workspace.marketing.read','workspace.operations.manage',
    'workspace.operations.read','workspace.projects.create','workspace.projects.manage','workspace.projects.read',
    'workspace.reports.manage','workspace.reports.read','workspace.research.manage','workspace.research.read',
    'workspace.sales-crm.manage','workspace.sales-crm.read',
  ],
}

function PublicPreviewGate() {
  return (
    <>
      <div style={{ position: 'fixed', right: 12, bottom: 12, zIndex: 10000, maxWidth: 'min(560px, calc(100vw - 24px))', padding: '10px 14px', borderRadius: 9, background: '#081b5a', color: '#fff', boxShadow: '0 8px 28px #0003', fontSize: 12, lineHeight: 1.45 }}>
        PUBLIC DESIGN PREVIEW · DEMO MODE · No live records, authentication or backend connection.
      </div>
      <App user={previewUser} onLogout={() => undefined} />
    </>
  )
}

export default function AuthGate() {
  return import.meta.env.VITE_HQ_PREVIEW === 'true' ? <PublicPreviewGate /> : <SecureAuthGate />
}
