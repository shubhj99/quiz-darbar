import { useCallback, useEffect, useRef, useState } from 'react'
import { download, message, rpc, supabase } from './api'
import { useClock } from './Play'
import type { Mark, Pack, Profile, Question } from './types'
import { AnswerFields, Notice, PageHeading, Reveal, useLoad } from './ui'

export type Standing = { name: string; points: number; rank: number; submitted?: number; played?: number; movement?: string; division?: string }
type LiveRoom = {
  id: string; code: string | null; title: string; mode: string; phase: string; deadline: string | null; count: number;
  position: number; revision: number; serverTime: string; isHost: boolean; visibleStandings: boolean; canSubmit: boolean;
  canTakeOver: boolean; backup: string | null; confirmedCount: number | null;
  question: Question | null; receipt: string | null; answers: string[] | null; grade: Mark[] | null; team: string | null;
  standings: Standing[]; roster: { id: string; name: string; team: string | null }[] | null;
  teams: { id: string; name: string; submitter: string | null }[] | null;
  entries: { receipt: string; name: string; grade: Mark[] }[] | null
}
const roomList = () => rpc<{ id: string; title: string; phase: string; hosting: boolean }[]>('live.list')
const packList = () => rpc<Pack[]>('live.packs')

export function Standings({ rows }: { rows: Standing[] }) {
  if (!rows.length) return <p>Standings are empty.</p>
  return <div className="scroll-table"><table><thead><tr><th scope="col">Rank</th><th scope="col">Name</th>
    {rows.some(row => row.division) && <th scope="col">Division</th>}<th scope="col">Points</th>
    {rows.some(row => row.movement) && <th scope="col">Movement</th>}</tr></thead>
    <tbody>{rows.map((row, index) => <tr key={index}><td>{row.rank}</td><th scope="row">{row.name}</th>
      {rows.some(entry => entry.division) && <td>{row.division}</td>}<td>{row.points}</td>
      {rows.some(entry => entry.movement) && <td>{row.movement || '–'}</td>}</tr>)}</tbody></table></div>
}

export function LiveIndex({ profile }: { profile: Profile }) {
  const { value: rooms, error } = useLoad(roomList)
  const [problem, setProblem] = useState('')
  const [pending, setPending] = useState(false)
  async function enter(action: string, data: object) {
    setPending(true)
    setProblem('')
    try { const result = await rpc<LiveRoom>(action, data); location.hash = '/live/' + result.id }
    catch (failure) { setProblem(message(failure)) } finally { setPending(false) }
  }
  return <>
    <PageHeading label="Game night" title="Quizmaster Mode" /><Notice error={error || problem} />
    <div className="studio-grid"><section className="panel"><h2>Join a room</h2><form className="fields" onSubmit={event => {
      event.preventDefault()
      void enter('live.join', { code: new FormData(event.currentTarget).get('code') })
    }}><label>Room code<input name="code" required maxLength={8} minLength={8} autoCapitalize="characters" autoComplete="off" /></label>
      <button disabled={pending}>Join room</button></form></section>
      {['admin','organiser'].includes(profile.role) && <CreateRoom enter={enter} pending={pending} />}</div>
    <section className="panel"><h2>Your rooms</h2>
      {!rooms && !error && <p>Loading rooms…</p>}
      {rooms && (rooms.length ? <ul className="list">{rooms.map(room => <li key={room.id}>
        <a href={`#/live/${room.id}`}>{room.title}</a><small>{room.phase}{room.hosting && ' · hosting'}</small></li>)}</ul> : <p>You haven’t joined a room yet.</p>)}
    </section>
  </>
}

function CreateRoom({ enter, pending }: { enter: (action: string, data: object) => Promise<void>; pending: boolean }) {
  const { value, error } = useLoad(packList)
  return <section className="panel"><h2>Create a room</h2><Notice error={error} />
    <form className="fields" onSubmit={event => {
      event.preventDefault()
      void enter('live.create', Object.fromEntries(new FormData(event.currentTarget)))
    }}><label>Room title<input name="title" required maxLength={100} /></label>
      <label>Question pack<select required name="pack"><option value="">Select a pack</option>{value?.map(pack => <option key={pack.id} value={pack.id}>{pack.title}</option>)}</select></label>
      {value && !value.length && <p>Ask an administrator to grant access to a pack.</p>}
      <label>Play format<select name="mode"><option value="solo">Solo</option><option value="team">Team</option></select></label>
      <button disabled={pending || !value?.length}>Create room</button>
    </form></section>
}

export function LiveView({ id, projector = false }: { id: string; projector?: boolean }) {
  const [room, setRoom] = useState<LiveRoom>()
  const [answers, setAnswers] = useState<string[]>([])
  const [error, setError] = useState('')
  const [connection, setConnection] = useState('Connecting…')
  const [working, setWorking] = useState(false)
  const [seconds, setSeconds] = useState(60)
  const pending = useRef(false)
  const sequence = useRef(0)
  const seenPosition = useRef(-1)
  const now = useClock(room?.serverTime)
  const accept = useCallback((next: LiveRoom) => {
    if (next.position !== seenPosition.current || next.receipt) {
      seenPosition.current = next.position
      setAnswers(next.answers || [])
    }
    setRoom(next)
    if (next.receipt) setError('')
    setConnection(next.receipt ? 'Answer confirmed' : 'Connected')
  }, [])
  const refresh = useCallback(async () => {
    if (pending.current) return
    const request = ++sequence.current
    try {
      const result = await rpc<LiveRoom>('live.get', { id, projector })
      if (request !== sequence.current || pending.current) return
      accept(result)
    } catch (failure) {
      if (request !== sequence.current) return
      setConnection('Reconnect pending')
      setError(message(failure))
    }
  }, [accept, id, projector])
  useEffect(() => {
    const online = () => { setConnection('Reconnecting…'); void refresh() }
    const offline = () => setConnection('Offline')
    const interval = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh() }, 1800)
    const channel = supabase?.channel('quiz-room-' + id).on('postgres_changes',
      { event: '*', schema: 'public', table: 'quiz_room_signal', filter: 'room=eq.' + id }, () => void refresh()).subscribe(() => void refresh())
    window.addEventListener('online', online)
    window.addEventListener('offline', offline)
    void refresh()
    return () => {
      window.removeEventListener('online', online)
      window.removeEventListener('offline', offline)
      window.clearInterval(interval)
      if (channel) void supabase?.removeChannel(channel)
    }
  }, [id, refresh])

  async function act(action: string, data: object = {}) {
    if (!room || pending.current) return
    pending.current = true
    setWorking(true)
    setError('')
    try {
      const next = await rpc<LiveRoom>('live.' + action, { id, revision: room.revision, ...data })
      accept(next)
    } catch (failure) {
      setError(message(failure))
      setConnection(action === 'submit' ? 'Submission unconfirmed' : 'Connected')
    } finally { pending.current = false; setWorking(false) }
  }

  const question = room?.question
  const countdown = room?.deadline ? Math.max(0, Math.ceil((Date.parse(room.deadline) - now) / 1000)) : 0
  const phase = room?.phase === 'open' && countdown === 0 ? 'expired' : room?.phase
  const stageTitle = room?.title || 'Live room'
  return <div className={projector ? 'projector' : ''}>
    <PageHeading label={projector ? 'Quiz Darbar · Projector' : room?.isHost ? 'Host console' : 'Participant'} title={stageTitle} />
    <Notice error={error} />
    {!room && <p role="status">{connection} {error && <button className="secondary" onClick={() => { setError(''); void refresh() }}>Retry</button>}</p>}
    {room && <>
      <div className="round-meta"><p className="eyebrow">{phase === 'expired' ? 'Time expired' : phase}
        {room.position > 0 && ` · Question ${room.position} of ${room.count}`}</p>
        {phase === 'open' && <p className="timer">{Math.floor(countdown / 60)}:{String(countdown % 60).padStart(2,'0')} remaining</p>}</div>
      {!projector && <p role="status">{connection}{room.team && ` · ${room.team}`}</p>}
      {room.canTakeOver && <p className="notice">You are this room’s backup host. <button className="secondary" disabled={working}
        onClick={() => void act('takeover')}>Take over hosting</button></p>}
      {room.receipt && <p className="notice success"><strong>Answer confirmed.</strong> Receipt <code>{room.receipt}</code></p>}
      {phase === 'lobby' && <section className="question-panel"><h2>Waiting for the first question</h2>{room.isHost && <p>Invite code <strong>{room.code}</strong></p>}</section>}
      {question && <section className="question-panel" key={room.position}>
        {(!projector || !question.reveal) && <p className="clue">{question.prompt}</p>}
        {!room.isHost && !projector && (room.canSubmit || room.receipt) && <form className="fields" onSubmit={event => {
          event.preventDefault()
          if (room.canSubmit && phase === 'open') void act('submit', { position: room.position, answers: question.parts.map((_, index) => answers[index] || '') })
        }}>
          <AnswerFields question={question} values={answers} disabled={!room.canSubmit || phase !== 'open'}
            onChange={(part, answer) => setAnswers(question.parts.map((_, index) => part === index ? answer : answers[index] || ''))} />
          {!room.receipt && room.canSubmit && <div className="sticky-actions"><button disabled={working || phase !== 'open'}>{working ? 'Submitting…' : 'Submit answer'}</button></div>}
        </form>}
        {!room.isHost && !projector && room.mode === 'team' && phase === 'open' && !room.canSubmit && !room.receipt && <p>The designated submitter sends the team’s answer.</p>}
        {question.reveal && <Reveal question={question} marks={room.grade} />}
      </section>}
      {(room.visibleStandings || phase === 'ended') && <section className="panel"><h2>{phase === 'ended' ? 'Final results' : 'Standings'}</h2><Standings rows={room.standings} /></section>}
      {room.isHost && !projector && <>
        <section className="panel host-controls"><div className="section-bar"><h2>Room controls</h2><a href={`#/projector/${room.id}`} target="_blank" rel="noreferrer">Open projector</a></div>
          <p>Code <strong>{room.code}</strong> · {room.roster?.length || 0} participants</p>
          {room.confirmedCount !== null && <p>{room.confirmedCount} confirmed {room.confirmedCount === 1 ? 'answer' : 'answers'}</p>}
          {room.backup && <p>Backup host: {room.backup}</p>}
          <div className="button-row">
            {(phase === 'lobby' || phase === 'revealed') && room.position < room.count && <>
              <label>Question time (seconds)<input type="number" min={5} max={900} value={seconds} onChange={event => setSeconds(Number(event.target.value))} /></label>
              <button disabled={working || seconds < 5 || seconds > 900} onClick={() => void act('transition', { target: 'open', seconds })}>Open question</button></>}
            {(phase === 'open' || phase === 'expired') && <button disabled={working} onClick={() => void act('transition',{ target: 'locked' })}>Lock answers</button>}
            {phase === 'locked' && <button disabled={working} onClick={() => void act('transition',{ target: 'revealed' })}>Reveal answer</button>}
            {phase === 'revealed' && <button className="secondary" disabled={working} onClick={() => void act('transition',{ target: room.visibleStandings ? 'hide standings' : 'standings' })}>{room.visibleStandings ? 'Hide standings' : 'Show standings'}</button>}
            {(phase === 'lobby' || (phase === 'revealed' && room.position === room.count)) && <button className="secondary" disabled={working} onClick={() => void act('transition',{ target: 'ended' })}>End session</button>}
            {phase === 'ended' && <button className="secondary" onClick={async () => {
              try {
                const result = await rpc<Standing[]>('live.export', { id })
                const safeCell = (name: string) => '"' + (/^[=+@\-\t\r]/.test(name) ? "'" : '') + name.replaceAll('"', '""') + '"'
                download('quiz-darbar-results.csv', ['Rank,Name,Points,Submitted', ...result.map(row => [row.rank,safeCell(row.name),row.points,row.submitted].join(','))].join('\r\n'), 'text/csv')
              } catch (failure) { setError(message(failure)) }
            }}>Export results (CSV)</button>}
          </div>
          {!!room.roster?.length && phase !== 'ended' && <form className="filter-row" onSubmit={event => {
            event.preventDefault()
            const form = event.currentTarget
            const button = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
            void act(button?.value || 'transfer', { player: new FormData(form).get('player') })
          }}><label>Transfer hosting to or designate backup<select name="player" required><option value="">Choose a participant</option>
            {room.roster.map(player => <option key={player.id} value={player.id}>{player.name}</option>)}</select></label>
            <button className="secondary" value="transfer" disabled={working}>Transfer hosting</button>
            <button className="secondary" value="backup" disabled={working}>Designate backup</button></form>}
        </section>
        {room.mode === 'team' && phase === 'lobby' && <section className="panel"><h2>Team rosters</h2>
          <form className="filter-row" onSubmit={event => {
            event.preventDefault()
            void act('team',{ name: new FormData(event.currentTarget).get('name') })
          }}><label>Team name<input name="name" required maxLength={60} /></label><button className="secondary" disabled={working}>Create team</button></form>
          {room.teams?.map(team => <p key={team.id}><strong>{team.name}</strong> · {room.roster?.filter(player => player.team === team.id)
            .map(player => player.name + (player.id === team.submitter ? ' (submitter)' : '')).join(', ') || 'No members'}</p>)}
          <form className="filter-row" onSubmit={event => {
            event.preventDefault()
            const data = new FormData(event.currentTarget)
            void act('assign',{ player: data.get('player'), team: data.get('team'), submitter: data.get('submitter') === 'on' })
          }}><label>Participant<select name="player" required><option value="">Select</option>
            {room.roster?.map(player => <option key={player.id} value={player.id}>{player.name}</option>)}</select></label>
            <label>Team<select name="team" required><option value="">Select</option>
              {room.teams?.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label>
            <label className="check"><input type="checkbox" name="submitter" /> Designated submitter</label>
            <button className="secondary" disabled={working}>Assign player</button></form></section>}
        {room.entries && phase !== 'ended' && <section className="panel"><h2>Adjudication</h2>{room.entries.length ? room.entries.map(entry =>
          <details key={entry.receipt}><summary>{entry.name} · {entry.grade.filter(mark => mark.review).length} flagged</summary>
            {entry.grade.map(mark => <form className="filter-row" key={mark.part} onSubmit={event => {
              event.preventDefault()
              const fields = new FormData(event.currentTarget)
              void act('grade',{ receipt: entry.receipt, part: mark.part, points: Number(fields.get('points')), reason: fields.get('reason') })
            }}><label>Part {mark.part + 1}: {mark.given || '(blank)'}
              <input aria-label={`Part ${mark.part + 1} points`} name="points" type="number" required min={0} max={mark.max} defaultValue={mark.points} /></label>
              <label>Reason<input name="reason" minLength={5} maxLength={1000} required /></label>
              <button className="secondary" disabled={working}>Save ruling</button></form>)}
          </details>) : <p>No answers were submitted for this question.</p>}</section>}
      </>}
    </>}
  </div>
}
