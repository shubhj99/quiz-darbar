import { useState } from 'react'
import { edge, message, rpc, timeIST } from './api'
import { Notice, PageHeading, useLoad } from './ui'
import type { Pack, Profile } from './types'

type Operations = {
  rooms: number; editorial: number; appeals: number; flagged: number; ai30: number; emailFailures: number;
  paymentFailures: number; reconciliation: number; active30: number; returning30: number;
  enrolments: number; passHolders: number; approvalHours: number | null;
  requests: { player: string; name: string; requested_at: string }[]; players: Profile[];
  orderQueue: { id: string; status: string; mode: string; amount: number; provider_order: string | null }[]
}
const overview = () => Promise.all([rpc<Operations>('ops.dashboard'),rpc<Pack[]>('live.packs')])

export function Ops() {
  const { value, error, reload } = useLoad(overview)
  const [problem, setProblem] = useState('')
  const [notice, setNotice] = useState('')
  const [working, setWorking] = useState(false)
  async function act(work: () => Promise<unknown>, success: string) {
    setWorking(true); setProblem(''); setNotice('')
    try { await work(); setNotice(success); reload() }
    catch (failure) { setProblem(message(failure)) }
    finally { setWorking(false) }
  }
  const stats = value?.[0]
  return <>
    <PageHeading label="Private pilot" title="Operations" /><Notice error={error || problem} /><p role="status">{notice}</p>
    {!stats && !error && <p>Loading operating metrics…</p>}
    {stats && <>
      <dl className="metrics">
        {[
          ['Active rooms', stats.rooms], ['Editorial backlog', stats.editorial], ['Open appeals', stats.appeals],
          ['Flagged part marks', stats.flagged], ['30-day AI cost or reserve', `USD ${(stats.ai30 / 1e6).toFixed(4)}`],
          ['30-day invite failures',stats.emailFailures], ['30-day failed payments',stats.paymentFailures], ['Orders for reconciliation', stats.reconciliation],
          ['30-day submitting players', stats.active30], ['Players who returned within the window',stats.returning30],
          ['Season registrations', stats.enrolments], ['Season passes',stats.passHolders], ['Mean hours to first question approval',stats.approvalHours ?? '–'],
        ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <div className="studio-grid">
        <section className="panel"><h2>Invite to the pilot</h2><form className="fields" onSubmit={event => {
          event.preventDefault()
          const data = Object.fromEntries(new FormData(event.currentTarget))
          void act(() => edge('pilot-invite','invite',data),'Invitation sent.')
        }}><label>Display name<input name="name" maxLength={60} required /></label>
          <label>Email address<input type="email" name="email" maxLength={254} required /></label>
          <label>Pilot role<select name="role"><option value="player">Player</option><option value="editor">Editor</option>
            <option value="reviewer">Reviewer</option><option value="organiser">Organiser</option></select></label>
          <button disabled={working}>Send pilot invitation</button></form></section>
        <section className="panel"><h2>Grant pack access</h2><form className="fields" onSubmit={event => {
          event.preventDefault()
          const data = Object.fromEntries(new FormData(event.currentTarget))
          void act(() => rpc('ops.share_pack',data),'Pack shared with organiser.')
        }}><label>Pack<select name="pack" required><option value="">Choose a pack</option>
          {value?.[1].map(pack => <option key={pack.id} value={pack.id}>{pack.title}</option>)}</select></label>
          <label>Organiser<select name="organiser" required><option value="">Choose an organiser</option>
            {stats.players.filter(user => user.role === 'organiser').map(user => <option key={user.id} value={user.id}>{user.name}</option>)}</select></label>
          <button className="secondary" disabled={working}>Grant access</button></form></section>
      </div>
      <section className="panel"><h2>Order reconciliation</h2>{stats.orderQueue.length ? <ul className="list">{stats.orderQueue.map(order => <li key={order.id}>
        <code>{order.id}</code><small>{order.mode} · {order.status} · {order.amount} paise · {order.provider_order || 'No provider order recorded'}</small>
        {!order.provider_order && <details><summary>Release a reservation after provider review</summary>
          <form className="fields" onSubmit={event => {
            event.preventDefault()
            const data = new FormData(event.currentTarget)
            void act(() => rpc('ops.order_release',{ id:order.id, reason:data.get('reason'), confirmed:data.get('verified') === 'on' }),
              'Reservation released. The player can start a new checkout.')
          }}><label>Reason<input name="reason" minLength={10} maxLength={500} required /></label>
            <label className="check"><input name="verified" type="checkbox" required /> I verified in Razorpay that no order exists for this receipt.</label>
            <button className="secondary" disabled={working}>Release reservation</button></form></details>}
      </li>)}</ul> : <p>No orders need review.</p>}</section>
      <section className="panel"><h2>Account requests</h2>{stats.requests.length ? <ul className="list">{stats.requests.map(request => <li key={request.player}>
        {request.name} · {timeIST(request.requested_at)} <button className="secondary" disabled={working}
          onClick={() => void act(() => rpc('ops.deactivate',{ player: request.player }),'Player access revoked and answers scrubbed. Review Auth retention.')}>Process player request</button>
      </li>)}</ul> : <p>No open requests.</p>}</section>
      <section className="panel"><h2>Pilot accounts</h2><ul className="list">{stats.players.map(user =>
        <li key={user.id}>{user.name} · {user.role}<small><code>{user.id}</code></small></li>)}</ul></section>
    </>}
  </>
}
