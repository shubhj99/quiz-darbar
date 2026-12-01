import { useState } from 'react'
import { message, rpc } from './api'
import { Notice, PageHeading, useLoad } from './ui'
import type { Entry, Pack, Profile, QuestionContent } from './types'

const blank = (): QuestionContent => ({
  prompt: '', category: '', difficulty: 'hard', reveal: '',
  parts: [{ label: '', answer: '', points: 1, aliases: [], wrong: [] }],
  sources: [{ url: '', note: '' }],
})
const bankRequest = () => rpc<{ questions: Entry[]; packs: Pack[] }>('bank')

function parseCSV(input: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let index = 0; index < input.length; index++) {
    const char = input[index]
    if (char === '"') {
      if (quoted && input[index + 1] === '"') { cell += '"'; index++ }
      else quoted = !quoted
    } else if (char === ',' && !quoted) { row.push(cell); cell = '' }
    else if (char === '\n' && !quoted) { rows.push([...row, cell.replace(/\r$/, '')]); row = []; cell = '' }
    else cell += char
  }
  if (quoted) throw new Error('CSV contains an unclosed quoted field')
  if (cell || row.length) rows.push([...row, cell.replace(/\r$/, '')])
  return rows
}

export function Editorial({ profile }: { profile: Profile }) {
  const { value, error, reload } = useLoad(bankRequest)
  const [selected, setSelected] = useState<Entry>()
  const [content, setContent] = useState<QuestionContent>(blank)
  const [checked, setChecked] = useState(false)
  const [problem, setProblem] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [chosen, setChosen] = useState<string[]>([])
  const [importText, setImportText] = useState('')
  const [preview, setPreview] = useState<{ content: QuestionContent; issue: string; duplicate: boolean }[]>([])
  const [inReview, setInReview] = useState(false)
  const editable = profile.role === 'admin' || profile.role === 'editor'
  const reviewable = profile.role === 'admin' || profile.role === 'reviewer'

  function open(item?: Entry) {
    setSelected(item)
    setContent(item ? structuredClone(item.content) : blank())
    setChecked(false)
    setProblem('')
    setNotice('')
  }
  async function run(action: () => Promise<void>) {
    setBusy(true)
    setProblem('')
    setNotice('')
    try { await action(); reload() } catch (failure) { setProblem(message(failure)) }
    finally { setBusy(false) }
  }
  function inspect() {
    setProblem('')
    setPreview([])
    try {
      const trimmed = importText.replace(/^\uFEFF/, '').trim()
      const rows: unknown = trimmed.startsWith('[') ? JSON.parse(trimmed) : (() => {
        const [header, ...lines] = parseCSV(trimmed)
        if (!header?.includes('content')) throw new Error('CSV requires a content column containing question JSON')
        const index = header.indexOf('content')
        return lines.map(line => { try { return JSON.parse(line[index]) } catch { return null } })
      })()
      if (!Array.isArray(rows) || rows.length < 1 || rows.length > 50) throw new Error('Import one to 50 questions at a time')
      const known = new Set(value?.questions.map(item => fingerprint(item.content.prompt)))
      setPreview(rows.map(item => {
        const valid = item && typeof item.prompt === 'string' && item.prompt.length >= 20 && item.prompt.length <= 2200 &&
          Array.isArray(item.parts) && item.parts.length > 0 && item.parts.length <= 6 &&
          item.parts.every((part: QuestionContent['parts'][number]) => part?.label && part.answer &&
            Number.isInteger(part.points) && part.points >= 1 && part.points <= 10 && Array.isArray(part.aliases) && Array.isArray(part.wrong)) &&
          Array.isArray(item.sources) && item.sources.every((source: QuestionContent['sources'][number]) =>
            typeof source?.url === 'string' && source.url.startsWith('https://') && source.note) &&
          typeof item.category === 'string' && item.category.trim() && ['intermediate', 'hard', 'open'].includes(item.difficulty) &&
          typeof item.reveal === 'string' && item.reveal.length >= 10
        const key = valid ? fingerprint(item.prompt) : ''
        const duplicate = valid && known.has(key)
        if (valid) known.add(key)
        return { content: item as QuestionContent, issue: valid ? '' : 'Invalid question or evidence fields', duplicate }
      }))
    } catch (failure) { setProblem(message(failure)) }
  }

  return <>
    <PageHeading label="Editorial desk" title="Question bank" />
    <Notice error={error || problem} /><p role="status">{notice}</p>
    {!value && !error && <p>Loading question bank…</p>}
    <div className="editor-layout">
      <aside className="panel entry-list">
        <div className="section-bar"><h2>Inventory</h2>{editable && <button className="secondary" onClick={() => open()}>New draft</button>}</div>
        <label className="check"><input type="checkbox" checked={inReview} onChange={event => setInReview(event.target.checked)} /> In review only</label>
        {value?.questions.filter(item => !inReview || item.state === 'in review').map(item => <button className="entry" type="button" key={item.id}
          aria-pressed={selected?.id === item.id} onClick={() => open(item)}>
          <span className="eyebrow">{item.state} · v{item.revision}{item.duplicate ? ' · duplicate' : ''}</span>
          <span>{item.content.prompt}</span>
        </button>)}
        {value && !value.questions.length && <p>There are no questions yet.</p>}
      </aside>
      <form className="panel" onSubmit={event => {
        event.preventDefault()
        void run(async () => {
          const saved = await rpc<{ id: string; version: string; revision: number; duplicate: boolean }>('question.save', {
            id: selected?.id, revision: selected?.revision,
            content: { ...content, sources: content.sources.filter(source => source.url || source.note) },
          })
          setSelected({ ...saved, state: 'draft', content })
          setNotice(saved.duplicate ? 'Draft saved. A question has the same prompt.' : 'Draft version saved.')
        })
      }}>
        <div className="section-bar"><h2>{selected ? 'Question version' : 'New draft'}</h2>
          <span className="eyebrow">{selected ? `${selected.state} · v${selected.revision}` : 'Draft'}</span></div>
        {!!content.flags?.length && <p className="notice">Review flags · {content.flags.join(' · ')}</p>}
        {selected && JSON.stringify(content) !== JSON.stringify(selected.content) && <details>
          <summary>Compare changes with saved version</summary>
          <div className="editor-fields">
            <section><h3>Saved v{selected.revision}</h3><p>{selected.content.prompt}</p><p>{selected.content.reveal}</p>
              <p>{selected.content.parts.map(part => part.answer).join(' · ')}</p></section>
            <section><h3>Current edits</h3><p>{content.prompt}</p><p>{content.reveal}</p>
              <p>{content.parts.map(part => part.answer).join(' · ')}</p></section>
          </div>
        </details>}
        <div className="editor-fields">
          <fieldset disabled={!editable || selected?.state === 'archived'}>
            <legend>Question and rubric</legend>
            <label>Prompt<textarea required rows={6} minLength={20} maxLength={2200} value={content.prompt} onChange={event => setContent({ ...content, prompt: event.target.value })} /></label>
            <label>Category<input required maxLength={80} value={content.category} onChange={event => setContent({ ...content, category: event.target.value })} /></label>
            <label>Difficulty<select value={content.difficulty} onChange={event => setContent({ ...content, difficulty: event.target.value })}>
              <option value="intermediate">Intermediate</option><option value="hard">Hard</option><option value="open">Open</option></select></label>
            {content.parts.map((part, index) => <div className="rubric" key={index}>
              {(['label','answer','points','aliases','wrong'] as const).map(field => <label key={field}>
                {({ label: 'Answer label', answer: 'Canonical answer', points: 'Points', aliases: 'Variants (one per line)', wrong: 'Common wrong answers (one per line)' })[field]}
                {field === 'aliases' || field === 'wrong' ? <textarea rows={2} value={part[field].join('\n')} onChange={event => setContent({
                  ...content, parts: content.parts.map((item, pos) => pos === index ? { ...item, [field]: event.target.value.split('\n') } : item),
                })} onBlur={() => setContent(previous => ({ ...previous, parts: previous.parts.map(item => ({
                  ...item, aliases: item.aliases.map(v => v.trim()).filter(Boolean), wrong: item.wrong.map(v => v.trim()).filter(Boolean),
                })) }))} /> : <input required type={field === 'points' ? 'number' : 'text'} min={1} max={10} value={part[field]}
                  onChange={event => setContent({ ...content, parts: content.parts.map((item, pos) =>
                    pos === index ? { ...item, [field]: field === 'points' ? Number(event.target.value) : event.target.value } : item) })} />}
              </label>)}
              {content.parts.length > 1 && <button className="secondary" type="button" onClick={() => setContent({ ...content, parts: content.parts.filter((_, pos) => pos !== index) })}>Remove part {index + 1}</button>}
            </div>)}
            {content.parts.length < 6 && <button className="secondary" type="button" onClick={() => setContent({ ...content, parts: [...content.parts, blank().parts[0]] })}>Add answer part</button>}
          </fieldset>
          <fieldset disabled={!editable || selected?.state === 'archived'}>
            <legend>Evidence and reveal</legend>
            <label>Clue-by-clue explanation<textarea required minLength={10} maxLength={2200} rows={6} value={content.reveal} onChange={event => setContent({ ...content, reveal: event.target.value })} /></label>
            {content.sources.map((source, index) => <div className="rubric" key={index}>
              <label>Source URL<input type="url" pattern="https://.+" value={source.url} onChange={event => setContent({ ...content, sources: content.sources.map((entry, pos) => pos === index ? { ...entry, url: event.target.value } : entry) })} /></label>
              {source.url.startsWith('https://') && <a href={source.url} rel="noreferrer" target="_blank">Read evidence</a>}
              <label>Evidence note<textarea rows={3} value={source.note} onChange={event => setContent({ ...content, sources: content.sources.map((entry, pos) => pos === index ? { ...entry, note: event.target.value } : entry) })} /></label>
              <button className="secondary" type="button" onClick={() => setContent({ ...content, sources: content.sources.filter((_, pos) => pos !== index) })}>Remove source {index + 1}</button>
            </div>)}
            {content.sources.length < 10 && <button className="secondary" type="button" onClick={() => setContent({ ...content, sources: [...content.sources, blank().sources[0]] })}>Add source</button>}
          </fieldset>
        </div>
        <div className="button-row">
          {editable && selected?.state !== 'archived' && <button disabled={busy}>Save draft version</button>}
          {!!selected && [['draft','in review',editable],['in review','approved',reviewable]].map(([from, to, permitted]) =>
            selected.state === from && permitted && <button className="secondary" disabled={busy || (to === 'approved' && !checked)}
              key={String(to)} type="button" onClick={() => void run(async () => {
                await rpc('question.transition', { id: selected.id, revision: selected.revision, state: to, checked })
                setSelected({ ...selected, state: String(to) })
                setNotice(to === 'approved' ? 'Question approved.' : 'Sent for review.')
              })}>{to === 'approved' ? 'Approve saved version' : 'Send saved version for review'}</button>)}
          {selected && profile.role === 'admin' && selected.state !== 'archived' && <button className="secondary" type="button" disabled={busy} onClick={() => void run(async () => {
            await rpc('question.transition', { id: selected.id, revision: selected.revision, state: 'archived' })
            open()
            setNotice('Question archived.')
          })}>Archive question</button>}
        </div>
        {selected?.state === 'in review' && reviewable && <label className="check">
          <input type="checkbox" checked={checked} onChange={event => setChecked(event.target.checked)} /> I verified the saved clues, evidence, and marking rubric.
        </label>}
      </form>
    </div>
    {editable && <>
      <section className="panel"><h2>Import questions</h2>
        <label>JSON array or CSV with a content column<textarea rows={5} value={importText} maxLength={200000} onChange={event => { setImportText(event.target.value); setPreview([]) }} /></label>
        <div className="button-row"><button className="secondary" onClick={inspect}>Preview import</button>
          {!!preview.length && <button disabled={busy || preview.every(row => row.issue || row.duplicate)} onClick={() => void run(async () => {
            const inserted: number[] = []
            const next = [...preview]
            for (const [index, row] of preview.entries()) {
              if (row.issue || row.duplicate) continue
              try { await rpc('question.save', { content: row.content }); inserted.push(index + 1); next[index] = { ...row, issue: 'Imported' } }
              catch (failure) { next[index] = { ...row, issue: message(failure) } }
            }
            setPreview(next)
            setNotice(`${inserted.length} drafts imported.`)
          })}>Import valid unique drafts</button>}</div>
        {!!preview.length && <ol>{preview.map((row, index) => <li key={index}>{row.issue || row.content.prompt}{row.duplicate && ' · duplicate'}</li>)}</ol>}
      </section>
      <section className="panel"><h2>Build a pack</h2><form className="fields" onSubmit={event => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        void run(async () => {
          await rpc('pack.create', { title: form.get('title'), theme: form.get('theme'), versions: chosen })
          setChosen([])
          setNotice('Pack saved with pinned question versions.')
        })
      }}>
        <div className="filter-row"><label>Pack title<input name="title" required maxLength={100} /></label><label>Theme<input name="theme" required maxLength={80} /></label></div>
        {value?.questions.filter(item => ['approved','scheduled','published'].includes(item.state)).map(item => <label className="check" key={item.version}>
          <input type="checkbox" checked={chosen.includes(item.version)} onChange={event => setChosen(event.target.checked ?
            [...chosen, item.version] : chosen.filter(id => id !== item.version))} /> {item.content.prompt}</label>)}
        <button disabled={busy || !chosen.length}>Create pack ({chosen.length})</button>
      </form></section>
      <section className="panel"><h2>Schedule play</h2><form className="fields" onSubmit={event => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        const utc = (key: string) => new Date(`${form.get(key)}:00+05:30`).toISOString()
        void run(async () => {
          await rpc('round.schedule', { pack: form.get('pack'), kind: form.get('kind'), opensAt: utc('open'), deadline: utc('close'), revealAt: utc('reveal') })
          setNotice('Round scheduled.')
        })
      }}>
        <div className="filter-row"><label>Pack<select name="pack" required><option value="">Select a pack</option>
          {value?.packs.map(pack => <option key={pack.id} value={pack.id}>{pack.title}</option>)}</select></label>
          <label>Mode<select name="kind"><option value="daily">Daily Five</option><option value="practice">Practice</option></select></label></div>
        <div className="filter-row">{[['open','Opens'],['close','Deadline'],['reveal','Reveals']].map(([name,label]) =>
          <label key={name}>{label} (IST)<input name={name} type="datetime-local" required /></label>)}</div>
        <button disabled={busy || !value?.packs.length}>Schedule round</button>
      </form></section>
    </>}
  </>
}

function fingerprint(value: string) {
  return value.normalize('NFC').toLowerCase().replace(/[\p{P}\s]+/gu, ' ').trim()
}
