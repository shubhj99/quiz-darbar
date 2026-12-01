import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { download, message, rpc, timeIST } from './api'
import type { Answers, Question, Round, Summary } from './types'
import { AnswerFields, Notice, PageHeading, Reveal, useLoad } from './ui'

const homeRequest = () => rpc<Summary[]>('home')
const historyRequest = () => rpc<{ attempts: { receipt: string; round: string; title: string; submitted_at: string; score: number | null }[]; bookmarks: Question[] }>('history')
const AppealForm = lazy(() => import('./League').then(module => ({ default: module.AppealForm })))

function PackCard({ pack }: { pack: Summary }) {
  return <article className="pack-card">
    <div className="pack-strip" aria-hidden="true"></div>
    <div className="pack-copy">
      <p className="eyebrow">{pack.kind === 'daily' ? 'Daily Five' : pack.kind} · {pack.count} questions</p>
      <h2>{pack.title}</h2><p>{pack.theme}</p>
      <p className="quiet">{pack.kind === 'practice' ? 'Answers after submission' : `Closes ${timeIST(pack.deadline)}`}</p>
      <a className="button" href={`#/round/${pack.id}`}>{pack.kind === 'practice' ? 'Start practice' : 'View round'}</a>
    </div>
  </article>
}

export function Play({ practice = false }: { practice?: boolean }) {
  const { value, error, reload } = useLoad(homeRequest)
  const [theme, setTheme] = useState('')
  const [difficulty, setDifficulty] = useState('')
  const packs = (value || []).filter(pack => practice ? pack.kind === 'practice' : pack.kind === 'daily')
  const visible = packs.filter(pack => (!theme || pack.theme === theme) && (!difficulty || pack.difficulties.includes(difficulty)))
  return <>
    {practice ? <PageHeading label="The reading room" title="Practice" /> : <header className="cover">
      <div><p className="eyebrow">Written-answer quiz</p><h1>Daily Five</h1><p>Good clues. Tough company.</p></div>
      <div className="cover-pattern" aria-hidden="true"></div>
    </header>}
    <Notice error={error} />
    {error && <button className="secondary" onClick={reload}>Retry</button>}
    {practice && <div className="filter-row">
      <label>Theme<select value={theme} onChange={event => setTheme(event.target.value)}><option value="">All themes</option>
        {[...new Set(packs.map(pack => pack.theme))].sort().map(item => <option key={item}>{item}</option>)}</select></label>
      <label>Difficulty<select value={difficulty} onChange={event => setDifficulty(event.target.value)}><option value="">All difficulties</option>
        {['intermediate','hard','open'].map(item => <option key={item}>{item}</option>)}</select></label>
    </div>}
    {!value && !error && <p role="status">Loading rounds…</p>}
    {value && (visible.length === 0 ? <p className="panel">No rounds available in this view.</p> : <div className="pack-grid">{visible.map(pack => <PackCard key={pack.id} pack={pack} />)}</div>)}
  </>
}

export function useClock(serverTime?: string) {
  const [current, setCurrent] = useState(Date.now)
  const [offset, setOffset] = useState(0)
  useEffect(() => { if (serverTime) setOffset(Date.parse(serverTime) - Date.now()) }, [serverTime])
  useEffect(() => {
    const timer = window.setInterval(() => setCurrent(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [])
  return current + offset
}

export function RoundPlayer({ id }: { id: string }) {
  const [round, setRound] = useState<Round>()
  const [answers, setAnswers] = useState<Answers>({})
  const [index, setIndex] = useState(0)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('Loading round…')
  const [pending, setPending] = useState(false)
  const inFlight = useRef(false)
  const dirty = useRef(false)
  const lastAutoTry = useRef<Answers | null>(null)
  const request = useRef(0)
  const revision = useRef(0)
  const now = useClock(round?.serverTime)
  const complete = !!round?.receipt
  const canAnswer = round?.phase === 'open' && now < Date.parse(round.deadline) && !complete

  const accept = useCallback((next: Round, useDraft: boolean) => {
    if (useDraft || inFlight.current || next.receipt) revision.current = next.draftRevision
    setRound(next)
    if (useDraft || next.receipt) setAnswers(next.answers)
    if (next.receipt) setStatus('Submission confirmed')
    else if (!dirty.current) setStatus(next.draftRevision ? 'Draft saved' : 'Ready')
  }, [])
  const refresh = useCallback(async () => {
    if (inFlight.current) return
    const ticket = ++request.current
    try {
      const next = await rpc<Round>('round.get', { id })
      if (ticket !== request.current || inFlight.current) return
      accept(next, !dirty.current)
      if (!dirty.current || next.receipt) setError('')
    } catch (problem) { if (ticket === request.current) setError(message(problem)) }
  }, [accept, id])

  useEffect(() => {
    const reconnect = () => { setStatus('Reconnecting…'); void refresh() }
    const offline = () => setStatus('Offline. Draft is on this screen.')
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, 4000)
    void refresh()
    window.addEventListener('online', reconnect)
    window.addEventListener('offline', offline)
    return () => {
      window.clearInterval(poll)
      window.removeEventListener('online', reconnect)
      window.removeEventListener('offline', offline)
    }
  }, [refresh])

  const save = useCallback(async (values: Answers, submit: boolean) => {
    if (inFlight.current) return
    inFlight.current = true
    ++request.current
    setPending(true)
    setError('')
    setStatus(submit ? 'Submitting…' : 'Saving draft…')
    dirty.current = false
    try {
      const next = await rpc<Round>(submit ? 'round.submit' : 'round.draft', { id, answers: values, revision: revision.current })
      accept(next, !dirty.current)
    } catch (problem) {
      dirty.current = true
      setStatus(submit ? 'Submission unconfirmed' : 'Draft save failed')
      setError(message(problem))
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }, [accept, id])
  useEffect(() => {
    if (!dirty.current || !canAnswer || pending || lastAutoTry.current === answers) return
    const timer = window.setTimeout(() => {
      lastAutoTry.current = answers
      void save(answers, false)
    }, 700)
    return () => window.clearTimeout(timer)
  }, [answers, canAnswer, pending, save])

  function change(question: Question, part: number, answer: string) {
    dirty.current = true
    setStatus('Unsaved draft')
    setAnswers(previous => {
      const parts = question.parts.map((_, position) => previous[question.id]?.[position] || '')
      parts[part] = answer
      return { ...previous, [question.id]: parts }
    })
  }
  const question = round?.questions[index]
  const completeCount = round?.questions.filter(item => answers[item.id]?.some(part => part.trim())).length ?? 0
  const seconds = round ? Math.max(0, Math.ceil((Date.parse(round.deadline) - now) / 1000)) : 0
  return <>
    <PageHeading label={round?.kind === 'daily' ? 'Daily Five' : round?.kind} title={round?.title || 'Round'} />
    <Notice error={error} />
    {!round && <p role="status">{error ? <button onClick={() => void refresh()}>Retry</button> : status}</p>}
    {round && <div className="round">
      <div className="round-meta"><p className="eyebrow">{complete ? 'Submitted' : canAnswer ? 'Open' : round.phase === 'open' ? 'Locked' : round.phase}</p>
        {canAnswer && <p className="timer">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')} remaining</p>}
        {!round.revealed && !canAnswer && round.kind !== 'practice' && <p>Reveal {timeIST(round.revealAt)}</p>}
      </div>
      {complete && <p className="notice success"><strong>Submission confirmed.</strong> Receipt <code>{round.receipt}</code></p>}
      {round.revealed && round.score !== null && <p className="notice">Score <strong>{round.score} / {round.grade?.reduce((sum, mark) => sum + mark.max, 0)}</strong></p>}
      {question && <>
        <nav className="question-nav" aria-label="Questions">{round.questions.map((item, position) => <button className="secondary"
          key={item.id} aria-current={position === index ? 'step' : undefined} onClick={() => setIndex(position)}>
          <span className="sr-only">Question </span>{position + 1}{answers[item.id]?.some(Boolean) && <span className="sr-only"> answered</span>}
        </button>)}</nav>
        <form onSubmit={event => { event.preventDefault(); if (canAnswer) void save(answers, true) }}>
          <article className="question-panel" key={question.id}>
            <p className="eyebrow">{question.category} · Question {index + 1} of {round.questions.length}</p>
            <p className="clue">{question.prompt}</p>
            <AnswerFields question={question} values={answers[question.id] || []} onChange={(part, answer) => change(question, part, answer)} disabled={!canAnswer} />
            {question.reveal && <><Reveal question={question} marks={round.grade} />
              <button className="secondary" type="button" onClick={async () => {
                try { await rpc('bookmark', { id, version: question.id, saved: !round.bookmarks.includes(question.id) }); await refresh() }
                catch (problem) { setError(message(problem)) }
              }}>{round.bookmarks.includes(question.id) ? 'Remove bookmark' : 'Bookmark question'}</button></>}
          </article>
          <footer className="sticky-actions">
            <span role="status">{status}{canAnswer && ` · ${completeCount} of ${round.questions.length} answered`}</span>
            {canAnswer && status === 'Draft save failed' && <button className="secondary" type="button" disabled={pending} onClick={() => void save(answers, false)}>Retry draft</button>}
            {index + 1 < round.questions.length && <button className="secondary" type="button" onClick={() => setIndex(index + 1)}>Next question</button>}
            {canAnswer && <button disabled={pending} type="submit">{round.kind === 'practice' ? 'Submit and reveal' : 'Submit round'}</button>}
          </footer>
        </form>
        {round.revealed && round.receipt && ['qualifier','league'].includes(round.kind) &&
          <Suspense fallback={null}><AppealForm round={round} question={question} /></Suspense>}
      </>}
    </div>}
  </>
}

export function History() {
  const { value, error } = useLoad(historyRequest)
  const [status, setStatus] = useState('')
  const [problem, setProblem] = useState('')
  async function account(action: 'account.export' | 'account.delete') {
    try {
      const result = await rpc(action)
      if (action === 'account.export') download('quiz-darbar-account.json', JSON.stringify(result, null, 2), 'application/json')
      else setStatus('Deletion request recorded for the pilot operator.')
    } catch (failure) { setProblem(message(failure)) }
  }
  return <>
    <PageHeading title="Play history" /><Notice error={error || problem} />
    {!value && !error && <p role="status">Loading history…</p>}
    {value && <>
      <section className="panel"><h2>Submissions</h2>{value.attempts.length ? <ul className="list">{value.attempts.map(attempt => <li key={attempt.receipt}>
        <a href={`#/round/${attempt.round}`}>{attempt.title}</a><small>{timeIST(attempt.submitted_at)} · {attempt.score === null ? 'Awaiting reveal' : `${attempt.score} points`}</small>
      </li>)}</ul> : <p>No confirmed submissions yet.</p>}</section>
      <section className="panel"><h2>Bookmarks</h2>{value.bookmarks.length ? value.bookmarks.map(item => <details key={item.id}><summary>{item.prompt}</summary>
        <Reveal question={item} /></details>) : <p>Bookmark questions from a reveal to revisit them here.</p>}</section>
      <section className="panel"><h2>Account data</h2><div className="button-row"><button className="secondary" onClick={() => void account('account.export')}>Export my data</button>
        <button className="secondary" onClick={() => void account('account.delete')}>Request account deletion</button></div><p role="status">{status}</p></section>
    </>}
  </>
}
