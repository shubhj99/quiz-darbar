import { useState } from 'react'
import { edge, message, rpc, timeIST } from './api'
import { Notice, PageHeading, useLoad } from './ui'

type Settings = { enabled: boolean; day_limit: number; month_limit: number; job_limit: number;
  schedule_enabled: boolean; schedule_template: { topic: string; geography: string; period: string; count: number; difficulty: string; evidence: string } | null }
type Job = { id: string; mode: string; status: string; issue: string | null; held: number; started_at: string; input_tokens: number | null; output_tokens: number | null }
const overview = () => Promise.all([rpc<{ settings: Settings; jobs: Job[] }>('ai.get'), edge<{ mode: string; model: string | null }>('studio','status')])

export function Studio() {
  const { value, error, reload } = useLoad(overview)
  const [problem, setProblem] = useState('')
  const [status, setStatus] = useState('')
  const [running, setRunning] = useState('')
  async function perform(work: () => Promise<string>) {
    setProblem('')
    try { setStatus(await work()) } catch (failure) { setProblem(message(failure)) }
    finally { reload() }
  }
  return <>
    <PageHeading label="Editorial desk" title="AI Question Studio"><p>Generated questions enter the question bank as drafts for human review.</p></PageHeading>
    <Notice error={error || problem} /><p role="status">{status}</p>
    {!value && !error && <p>Loading provider and jobs…</p>}
    {value && <>
      <div className="studio-grid">
        <section className="panel"><h2>Generate a draft pack</h2>
          <p>Provider <strong>{value[1].mode}</strong>{value[1].model && ` · ${value[1].model}`}</p>
          <button className="secondary" disabled={value[1].mode === 'unavailable'} onClick={() => void perform(async () => {
            const result = await edge<{ mode: string }>('studio', 'test')
            return `${result.mode} connection test passed.`
          })}>Test connection</button>
          <form className="fields" onSubmit={event => {
            event.preventDefault()
            const form = new FormData(event.currentTarget)
            const id = crypto.randomUUID()
            setRunning(id)
            setStatus('Generating draft pack…')
            void perform(async () => {
              try {
                const result = await edge<{ status: string; result?: unknown[] }>('studio', 'generate', {
                  id, topic: form.get('topic'), geography: form.get('geography'), period: form.get('period'),
                  count: Number(form.get('count')), difficulty: form.get('difficulty'), evidence: form.get('evidence'),
                })
                return result.status === 'succeeded' ? `${result.result?.length ?? 0} draft questions saved. Open the question bank to review them.` : `Job ${result.status}.`
              } finally { setRunning('') }
            })
          }}>
            <label>Topic<input name="topic" maxLength={160} required /></label>
            <div className="filter-row"><label>Geography<input name="geography" maxLength={100} defaultValue="India" /></label><label>Period<input name="period" maxLength={100} /></label></div>
            <div className="filter-row"><label>Difficulty<select name="difficulty" defaultValue="hard"><option value="intermediate">Intermediate</option><option value="hard">Hard</option><option value="open">Open</option></select></label>
              <label>Questions<input name="count" type="number" min={1} max={20} defaultValue={3} required /></label></div>
            <label>Editor-provided evidence and source URLs<textarea name="evidence" maxLength={4000} rows={5} /></label>
            <div className="button-row"><button disabled={!!running || !value[0].settings.enabled || value[1].mode === 'unavailable'}>Generate draft pack</button>
              {!!running && <button type="button" className="secondary" onClick={() => void perform(async () => {
                await rpc('ai.cancel', { id: running })
                return 'Cancellation recorded. A request already sent may be billable.'
              })}>Cancel generation</button>}</div>
          </form>
        </section>
        <section className="panel"><h2>Application spending limits</h2>
          <form className="fields" key={JSON.stringify(value[0].settings)} onSubmit={event => {
            event.preventDefault()
            const data = new FormData(event.currentTarget)
            void perform(async () => {
              await rpc('ai.settings', { enabled: data.get('enabled') === 'on', day_limit: Math.round(Number(data.get('day_limit')) * 1e6),
                month_limit: Math.round(Number(data.get('month_limit')) * 1e6), job_limit: Math.round(Number(data.get('job_limit')) * 1e6) })
              return 'Studio controls updated.'
            })
          }}><label className="check"><input type="checkbox" name="enabled" defaultChecked={value[0].settings.enabled} /> Enable new AI jobs</label>
            {([['job_limit','Per job',1],['day_limit','Daily',100],['month_limit','Monthly',1000]] as const).map(([key,label,max]) =>
              <label key={key}>{label} limit (USD)<input type="number" step="0.000001" min={0} max={max} name={key}
                defaultValue={value[0].settings[key] / 1e6} required /></label>)}
            <button className="secondary">Save controls</button>
          </form>
          <p><a href="#/editor">Open question bank</a></p>
        </section>
      </div>
      <section className="panel"><h2>Scheduled drafts</h2>
        <p>The schedule runs only when an authorised backend timer is configured. The same kill switch and spending limits apply.</p>
        <form className="fields" onSubmit={event => {
          event.preventDefault()
          const data = new FormData(event.currentTarget)
          void perform(async () => {
            await rpc('ai.schedule',{ enabled:data.get('enabled') === 'on', template:{
              ...Object.fromEntries(data), count:Number(data.get('count')),
            } })
            return 'Schedule preference saved.'
          })
        }}>
          <label className="check"><input type="checkbox" name="enabled" defaultChecked={value[0].settings.schedule_enabled} /> Allow scheduled draft generation</label>
          <div className="filter-row"><label>Scheduled topic<input name="topic" required maxLength={160} defaultValue={value[0].settings.schedule_template?.topic} /></label>
            <label>Scheduled question count<input type="number" name="count" min={1} max={20} defaultValue={value[0].settings.schedule_template?.count || 3} required /></label></div>
          <div className="filter-row"><label>Geography<input name="geography" maxLength={100} defaultValue={value[0].settings.schedule_template?.geography || 'India'} /></label>
            <label>Period<input name="period" maxLength={100} defaultValue={value[0].settings.schedule_template?.period} /></label>
            <label>Difficulty<select name="difficulty" defaultValue={value[0].settings.schedule_template?.difficulty || 'hard'}><option>intermediate</option><option>hard</option><option>open</option></select></label></div>
          <label>Scheduled evidence<textarea name="evidence" maxLength={4000} rows={3} defaultValue={value[0].settings.schedule_template?.evidence} /></label>
          <div className="button-row"><button className="secondary">Save schedule</button>
            {value[0].settings.schedule_enabled && <button type="button" className="secondary" onClick={() => void perform(async () => {
              await rpc('ai.schedule',{ enabled:false })
              return 'Scheduled drafts paused.'
            })}>Pause scheduled drafts</button>}</div>
        </form>
      </section>
      <section className="panel"><h2>Recent jobs</h2><button className="secondary" onClick={reload}>Refresh jobs</button>
        {value[0].jobs.length ? <ul className="list">{value[0].jobs.map(job => <li key={job.id}>
          <strong>{job.status} · {job.mode}</strong> · {timeIST(job.started_at)}
          <small>{job.input_tokens ?? '–'} input / {job.output_tokens ?? '–'} output tokens · USD {(job.held / 1e6).toFixed(6)} charged or reserved</small>
          {job.issue && <small>{job.issue}</small>}
          {job.status === 'running' && <button className="secondary" onClick={() => void perform(async () => { await rpc('ai.cancel',{ id: job.id }); return 'Cancellation recorded.' })}>Cancel job</button>}
        </li>)}</ul> : <p>No jobs yet.</p>}
      </section>
    </>}
  </>
}
