import { lazy, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { message, profile as sessionProfile, rehearsal, supabase } from './api'
import { History, Play, RoundPlayer } from './Play'
import { Boundary, Notice, PageHeading } from './ui'
import type { Profile } from './types'
import './style.css'

const Editorial = lazy(() => import('./Editorial').then(module => ({ default: module.Editorial })))
const Studio = lazy(() => import('./Studio').then(module => ({ default: module.Studio })))
const League = lazy(() => import('./League').then(module => ({ default: module.League })))
const Appeals = lazy(() => import('./League').then(module => ({ default: module.Appeals })))
const LiveIndex = lazy(() => import('./Live').then(module => ({ default: module.LiveIndex })))
const LiveView = lazy(() => import('./Live').then(module => ({ default: module.LiveView })))
const Ops = lazy(() => import('./Ops').then(module => ({ default: module.Ops })))

function Login({ onChange, issue }: { onChange: () => void; issue: string }) {
  const client = supabase
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [pending, setPending] = useState(false)
  return <div className="login"><header className="cover"><div>
    <p className="eyebrow">Invite-only quiz club</p><h1>Quiz Darbar</h1><p>Good clues. Tough company.</p>
  </div><div className="cover-pattern" aria-hidden="true" /></header>
    <section className="panel"><h2>{rehearsal ? 'Choose a rehearsal account' : 'Sign in to play'}</h2>
      <Notice error={error || issue} /><p role="status">{status}</p>
      {rehearsal ? <div className="button-row">{[['anika','Anika · Player'],['rohan','Rohan · Player'],['dev','Dev · Host'],['meera','Meera · Admin'],['isha','Isha · Reviewer']].map(([id, label]) =>
        <button key={id} className="secondary" onClick={() => { sessionStorage.setItem('darbar-rehearsal-role', id); onChange() }}>{label}</button>)}</div>
        : client ? <form className="fields" onSubmit={async event => {
          event.preventDefault()
          setPending(true)
          setError('')
          setStatus('')
          try {
            const email = String(new FormData(event.currentTarget).get('email')).trim()
            const result = await client.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: location.origin + '/' } })
            if (result.error) throw new Error(result.error.message)
            setStatus('Check your invited inbox for a sign-in link.')
          } catch (problem) { setError(message(problem)) } finally { setPending(false) }
        }}><label>Invited email address<input type="email" name="email" autoComplete="email" required maxLength={254} /></label>
          <button disabled={pending}>{pending ? 'Sending…' : 'Send sign-in link'}</button></form>
          : <p>The operator must configure the pilot backend before invitees can sign in.</p>}
      {!rehearsal && client && issue && <button className="secondary" onClick={async () => { await client.auth.signOut(); onChange() }}>Clear session</button>}
    </section>
  </div>
}

function App() {
  const [path, setPath] = useState(() => location.hash.slice(1) || '/')
  const [profile, setProfile] = useState<Profile | null>()
  const [issue, setIssue] = useState('')
  useEffect(() => {
    const updateRoute = () => setPath(location.hash.slice(1) || '/')
    window.addEventListener('hashchange', updateRoute)
    return () => window.removeEventListener('hashchange', updateRoute)
  }, [])
  async function refresh() {
    try { setProfile(await sessionProfile()); setIssue('') }
    catch (problem) { setIssue(message(problem)); setProfile(null) }
  }
  useEffect(() => {
    void refresh()
    const subscription = supabase?.auth.onAuthStateChange(event => {
      if (event !== 'INITIAL_SESSION') window.setTimeout(() => void refresh(), 0)
    })
    return () => subscription?.data.subscription.unsubscribe()
  }, [])
  const admin = profile?.role === 'admin'
  const canEdit = profile && ['admin', 'editor', 'reviewer'].includes(profile.role)
  const canResolve = profile && ['admin','reviewer','organiser'].includes(profile.role)
  const links = [['/','Daily Five'],['/practice','Practice'],['/league','League'],['/live','Live'],['/history','History'],
    ...(canEdit ? [['/editor','Editorial']] : []), ...(admin ? [['/studio','AI Studio'],['/ops','Operations']] : [])]
  const [route, id] = path.split('/').slice(1)
  let page
  if (profile === undefined) page = <p role="status">Loading session…</p>
  else if (profile === null) page = <Login onChange={() => void refresh()} issue={issue} />
  else if (route === 'practice') page = <Play practice />
  else if (route === 'history') page = <History />
  else if (route === 'round' && id) page = <RoundPlayer key={id} id={id} />
  else if (route === 'editor' && canEdit) page = <Editorial profile={profile} />
  else if (route === 'league') page = <League profile={profile} />
  else if (route === 'appeals' && canResolve) page = <Appeals canAskAI={admin} />
  else if (route === 'live' && !id) page = <LiveIndex profile={profile} />
  else if ((route === 'live' || route === 'projector') && id) page = <LiveView key={id + route} id={id} projector={route === 'projector'} />
  else if (route === 'studio' && admin) page = <Studio />
  else if (route === 'ops' && admin) page = <Ops />
  else if (!route) page = <Play />
  else page = <PageHeading title="Page unavailable"><a href="#/">Go to Daily Five</a></PageHeading>
  return <>
    <a className="skip" href="#content" onClick={event => { event.preventDefault(); document.getElementById('content')?.focus() }}>Skip to quiz content</a>
    {(!profile || route !== 'projector') && <header className="masthead">
      <a className="wordmark" href="#/" aria-label="Quiz Darbar home"><span className="mark" aria-hidden="true" />Quiz Darbar</a>
      {profile && <nav aria-label="Main navigation">{links.map(([target, label]) => <a key={target} href={`#${target}`} aria-current={path === target ? 'page' : undefined}>{label}</a>)}</nav>}
      {profile && <div className="identity"><span>{profile.name}</span><button className="plain" onClick={async () => {
        if (rehearsal) sessionStorage.removeItem('darbar-rehearsal-role')
        else await supabase?.auth.signOut()
        location.hash = '/'
        await refresh()
      }}>Sign out</button></div>}
    </header>}
    {rehearsal && <div className="rehearsal">Local rehearsal · demo accounts and questions</div>}
    <main id="content" tabIndex={-1} className={route === 'projector' && profile ? 'projector-main' : undefined}>
      <Boundary key={route}><Suspense fallback={<p role="status">Opening view…</p>}>{page}</Suspense></Boundary></main>
    {(!profile || route !== 'projector') && <footer className="site-footer"><strong>Quiz Darbar</strong><span>Good clues. Tough company.</span></footer>}
  </>
}

createRoot(document.getElementById('root')!).render(<App />)
