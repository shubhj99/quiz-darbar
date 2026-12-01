import { useState } from 'react'
import { edge, message, rpc, timeIST } from './api'
import { Standings, type Standing } from './Live'
import type { Mark, Pack, Profile, Question, Round } from './types'
import { Notice, PageHeading, Reveal, useLoad } from './ui'

type Season = {
  id: string; title: string; state: string; starts: string; ends: string; paid: boolean; price: number; payment_mode: string;
  open_registration: boolean; appeal_hours: number; division: string | null; access: boolean; operator: boolean;
  rounds: { id: string; kind: string; title: string; opens_at: string; reveal_at: string }[];
  standings: Standing[]; corrections: { id: string; decision: string; points: number; at: string }[]
}
type Order = { id: string; season: string; amount: number; currency: string; mode: string; terms: { title: string }; status: string }
type Checkout = { status: string; order?: string; amount?: number; currency?: string; key?: string; mode?: string }
type RazorpayDialog = { open: () => void; on: (event: string, handler: () => void) => void }
type RazorpayConstructor = new (options: Record<string, unknown>) => RazorpayDialog
const requestSeasons = () => rpc<Season[]>('season.list')
const requestOrders = () => rpc<Order[]>('orders.mine')
const requestPacks = () => rpc<Pack[]>('live.packs')
const ist = (form: FormData, key: string) => new Date(`${form.get(key)}:00+05:30`).toISOString()
const rupees = (paise: number) => new Intl.NumberFormat('en-IN',{ style: 'currency', currency: 'INR' }).format(paise / 100)

async function checkout(season: string, result: (status: string) => void) {
  const order = await edge<Checkout>('checkout','order',{ season })
  if (order.status !== 'pending' || !order.key) {
    result(order.status === 'pass granted' ? 'Your season pass is active.' : `Order ${order.status}. Check your order status.`)
    return
  }
  const runtime = window as Window & { Razorpay?: RazorpayConstructor }
  if (!runtime.Razorpay) {
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement('script')
      const timer = window.setTimeout(() => { script.remove(); reject(new Error('Checkout took too long to load')) }, 10000)
      script.src = 'https://checkout.razorpay.com/v1/checkout.js'
      script.async = true
      script.onload = () => { window.clearTimeout(timer); resolve() }
      script.onerror = () => { window.clearTimeout(timer); script.remove(); reject(new Error('Checkout could not load')) }
      document.head.append(script)
    })
  }
  if (!runtime.Razorpay) throw new Error('Checkout did not initialise')
  const dialog = new runtime.Razorpay({
    key: order.key, order_id: order.order, amount: order.amount, currency: order.currency, name: 'Quiz Darbar',
    description: order.mode === 'test' ? 'Test season pass' : 'Season pass',
    handler: () => result('Checkout returned. Waiting for verified capture. Refresh order status.'),
    modal: { ondismiss: () => result('Checkout closed. You can resume the pending order.') },
  })
  dialog.on('payment.failed', () => result('Payment failed. You can retry from the pending order.'))
  dialog.open()
}

export function League({ profile }: { profile: Profile }) {
  const { value, error, reload } = useLoad(requestSeasons)
  const orders = useLoad(requestOrders)
  const [problem, setProblem] = useState('')
  const [notice, setNotice] = useState('')
  const [working, setWorking] = useState(false)
  const operator = ['admin','organiser'].includes(profile.role)
  const reviewer = operator || profile.role === 'reviewer'
  async function run(action: string, data: object, success: string) {
    if (working) return
    setWorking(true)
    setProblem('')
    try { await rpc(action,data); setNotice(success); reload() }
    catch (failure) { setProblem(message(failure)) }
    finally { setWorking(false) }
  }
  return <>
    <PageHeading label="Competitive play" title="Season League" /><Notice error={error || problem || orders.error} /><p role="status">{notice}</p>
    <div className="button-row"><button className="secondary" onClick={() => { reload(); orders.reload() }}>Refresh seasons and orders</button>
      {reviewer && <a href="#/appeals" className="button secondary">Review appeals</a>}</div>
    {!value && !error && <p>Loading seasons…</p>}
    {value && !value.length && <p className="panel">No seasons are available.</p>}
    {value?.map(season => <section className="panel" key={season.id}>
      <p className="eyebrow">{season.state} · {season.division || 'Registration'}</p>
      <h2>{season.title}</h2><p>{timeIST(season.starts)} – {timeIST(season.ends)}</p>
      <p>{season.paid ? `${rupees(season.price)} season pass · ${season.payment_mode} mode${season.access ? ' · access active' : ''}` : 'Complimentary entry'}</p>
      {season.state === 'active' && season.open_registration && !season.division && season.access &&
        <button disabled={working} onClick={() => void run('season.join',{ id: season.id },'Season registration confirmed.')}>Register</button>}
      {season.state === 'active' && season.paid && !season.access && (season.open_registration || season.division) &&
        <button disabled={working} onClick={async () => {
          setWorking(true); setProblem('')
          try { await checkout(season.id, setNotice); orders.reload() } catch (failure) { setProblem(message(failure)) } finally { setWorking(false) }
        }}>{season.payment_mode === 'test' ? 'Open test checkout' : 'Pay for season pass'}</button>}
      <h3>Rounds</h3>{season.rounds.length ? <ul className="list">{season.rounds.map(round => <li key={round.id}>
        {season.division && season.access && season.state !== 'draft' ? <a href={`#/round/${round.id}`}>{round.title}</a> : round.title}
        <small>{round.kind} · {timeIST(round.opens_at)}</small></li>)}</ul> : <p>No rounds scheduled.</p>}
      {season.state !== 'draft' && <><h3>{season.state === 'active' ? 'Provisional standings' : 'Final standings'}</h3><Standings rows={season.standings} /></>}
      {!!season.corrections.length && <details><summary>Published decisions</summary><ul>{season.corrections.map(item => <li key={item.id}>{item.decision} · {item.points} points · {timeIST(item.at)}</li>)}</ul></details>}
      {season.operator && <SeasonControls season={season} run={run} working={working} />}
    </section>)}
    {!!orders.value?.length && <section className="panel"><h2>Orders</h2><ul className="list">{orders.value.map(order => <li key={order.id}>
      {order.terms.title} · {rupees(order.amount)} · {order.mode} · <strong>{order.status}</strong></li>)}</ul></section>}
    {operator && <section className="panel"><h2>Create season</h2>
      <form className="fields" onSubmit={event => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        const starts = ist(data,'start')
        const ends = data.get('end') ? ist(data,'end') : new Date(Date.parse(starts) + 28 * 86400000).toISOString()
        void run('season.create', { title: data.get('title'), starts, ends, paid: data.get('paid') === 'on',
          registration: data.get('registration') === 'on', price: Number(data.get('price')), paymentMode: data.get('paymentMode'),
          presence: Number(data.get('presence')), absence: Number(data.get('absence')), tiebreak: data.get('tiebreak'),
          promotion: Number(data.get('promotion')), relegation: Number(data.get('relegation')), appealHours: Number(data.get('appealHours')),
        },'Draft season created.')
      }}>
        <div className="filter-row"><label>Season title<input name="title" required maxLength={100} /></label>
          <label>Starts (IST)<input name="start" type="datetime-local" required /></label><label>Ends (IST), optional<input name="end" type="datetime-local" /></label></div>
        <div className="filter-row"><label>Presence points<input type="number" name="presence" min={0} max={50} defaultValue={0} required /></label>
          <label>Absence points<input type="number" name="absence" min={-50} max={0} defaultValue={0} required /></label>
          <label>Tie-break<select name="tiebreak"><option value="shared">Shared rank</option><option value="participation">Rounds played, then shared rank</option></select></label></div>
        <div className="filter-row"><label>Promotion places<input type="number" name="promotion" min={0} max={10} defaultValue={1} required /></label>
          <label>Relegation places<input type="number" name="relegation" min={0} max={10} defaultValue={0} required /></label>
          <label>Appeal window (hours)<input type="number" name="appealHours" min={1} max={168} defaultValue={24} required /></label></div>
        <div className="filter-row"><label className="check"><input type="checkbox" name="registration" /> Open registration for invited users</label>
          <label className="check"><input type="checkbox" name="paid" /> Require a pass</label>
          <label>Price (paise)<input type="number" name="price" min={100} max={10000000} defaultValue={39900} required /></label>
          <label>Checkout mode<select name="paymentMode"><option value="test">Test</option><option value="live">Live</option></select></label></div>
        <button disabled={working}>Create draft season</button>
      </form></section>}
  </>
}

function SeasonControls({ season, run, working }: { season: Season; run: (action: string, data: object, success: string) => Promise<void>; working: boolean }) {
  const { value, error } = useLoad(requestPacks)
  return <details><summary>Organiser controls</summary>
    <Notice error={error} />
    {season.state === 'draft' && <>
      <form className="fields" onSubmit={event => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        void run('season.round',{ id: season.id, pack: form.get('pack'), kind: form.get('kind'), opensAt: ist(form,'open'), deadline: ist(form,'close'), revealAt: ist(form,'reveal') },'Season round scheduled.')
      }}><div className="filter-row"><label>Pack<select name="pack" required><option value="">Choose a pack</option>
        {value?.map(pack => <option key={pack.id} value={pack.id}>{pack.title}</option>)}</select></label>
        <label>Round type<select name="kind"><option value="qualifier">Qualifier</option><option value="league">League</option></select></label></div>
        <div className="filter-row">{[['open','Opens'],['close','Deadline'],['reveal','Reveal']].map(([name,label]) =>
          <label key={name}>{label} (IST)<input name={name} type="datetime-local" required /></label>)}</div>
        <button className="secondary" disabled={working || !value?.length}>Schedule season round</button></form>
      <button disabled={working || !season.rounds.length} onClick={() => void run('season.transition',{ id: season.id, state: 'active' },'Season opened. Rules are frozen.')}>Open season and freeze rules</button>
    </>}
    {['draft','active'].includes(season.state) && <form className="filter-row" onSubmit={event => {
      event.preventDefault()
      const form = new FormData(event.currentTarget)
      void run(form.get('comp') === 'on' ? 'season.comp' : 'season.assign', { id: season.id, player: form.get('player'), division: form.get('division') },'Player assignment saved.')
    }}><label>Player account ID<input name="player" required pattern="[a-fA-F0-9\-]{36}" /></label>
      <label>Division<select name="division"><option value="intermediate">Intermediate</option><option value="open">Open</option></select></label>
      <label className="check"><input type="checkbox" name="comp" /> Grant complimentary pass</label><button className="secondary" disabled={working}>Assign player</button>
    </form>}
    {['active','final'].includes(season.state) && <button className="secondary" disabled={working} onClick={() => void run('season.transition',
      { id: season.id, state: season.state === 'active' ? 'final' : 'archived' },'Season status updated.')}>{season.state === 'active' ? 'Finalise results' : 'Archive season'}</button>}
  </details>
}

export function AppealForm({ round, question }: { round: Round; question: Question }) {
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  return <details><summary>Appeal a part mark</summary>
    <form className="fields" onSubmit={async event => {
      event.preventDefault()
      const form = new FormData(event.currentTarget)
      setWorking(true); setError('')
      try { await rpc('appeal.open', { round: round.id, version: question.id, part: Number(form.get('part')), reason: form.get('reason') }); setNotice('Appeal recorded.') }
      catch (failure) { setError(message(failure)) } finally { setWorking(false) }
    }}>
      <label>Answer part<select name="part">{question.parts.map((part, index) => <option value={index} key={index}>{part.label}</option>)}</select></label>
      <label>What should the reviewer consider?<textarea name="reason" required minLength={5} maxLength={1000} rows={3} /></label>
      <button className="secondary" disabled={working}>Submit appeal</button>
      <Notice error={error} /><p role="status">{notice}</p>
    </form>
  </details>
}

type Appeal = { id: string; argument: string; title: string; part: number; decision: string | null; grade: Mark[]; question: Question;
  suggestion: { points: number; reason: string; certainty: string } | null }
const appeals = () => rpc<Appeal[]>('appeal.queue')
export function Appeals({ canAskAI }: { canAskAI: boolean }) {
  const { value, error, reload } = useLoad(appeals)
  const [problem, setProblem] = useState('')
  const [notice, setNotice] = useState('')
  const [suggesting, setSuggesting] = useState(false)
  return <>
    <PageHeading label="Editorial desk" title="Appeal queue" /><Notice error={error || problem} /><p role="status">{notice}</p>
    {!value && !error && <p>Loading appeals…</p>}
    {value && !value.length && <p className="panel">No appeals to review.</p>}
    {value?.map(appeal => {
      const mark = appeal.grade.find(item => item.version === appeal.question.id && item.part === appeal.part)
      return <section className="panel" key={appeal.id}><p className="eyebrow">{appeal.title} · {appeal.decision ? 'Resolved' : 'Pending'}</p>
        <p className="clue">{appeal.question.prompt}</p><p><strong>Submitted answer</strong> {mark?.given}</p><p><strong>Appeal</strong> {appeal.argument}</p>
        <Reveal question={appeal.question} marks={appeal.grade} />
        {appeal.suggestion && <p className="notice"><strong>AI suggestion · {appeal.suggestion.certainty} certainty.</strong> {appeal.suggestion.points} points. {appeal.suggestion.reason}</p>}
        {canAskAI && !appeal.decision && !appeal.suggestion && <button className="secondary" disabled={suggesting} onClick={async () => {
          setSuggesting(true); setProblem('')
          try { await edge('studio','suggest',{ appeal:appeal.id }); setNotice('Advisory suggestion saved for human review.'); reload() }
          catch (failure) { setProblem(message(failure)) } finally { setSuggesting(false) }
        }}>Request advisory mark</button>}
        {appeal.decision ? <p>{appeal.decision}</p> : <form className="filter-row" onSubmit={async event => {
          event.preventDefault()
          setProblem('')
          const data = new FormData(event.currentTarget)
          try {
            await rpc('appeal.resolve',{ id: appeal.id, points: Number(data.get('points')), reason: data.get('reason') })
            setNotice('Decision published and standings updated.')
            reload()
          } catch (failure) { setProblem(message(failure)) }
        }}>
          <label>Points<input type="number" name="points" min={0} max={mark?.max ?? 0} defaultValue={mark?.points ?? 0} required /></label>
          <label>Decision reason<input name="reason" required minLength={5} maxLength={1000} /></label><button>Publish decision</button>
        </form>}
      </section>
    })}
  </>
}
