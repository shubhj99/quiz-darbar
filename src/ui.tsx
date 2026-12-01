import { Component, useEffect, useState, type ReactNode } from 'react'
import type { Mark, Question } from './types'
import { message } from './api'

export function Notice({ error }: { error: string }) {
  return error ? <p className="notice error" role="alert">{error}</p> : null
}

export function useLoad<T>(load: () => Promise<T>) {
  const [value, setValue] = useState<T>()
  const [error, setError] = useState('')
  const [generation, setGeneration] = useState(0)
  useEffect(() => {
    let current = true
    load().then(result => {
      if (current) {
        setValue(result)
        setError('')
      }
    }).catch(problem => { if (current) setError(message(problem)) })
    return () => { current = false }
  }, [generation, load])
  return { value, error, reload: () => setGeneration(count => count + 1) }
}

export function PageHeading({ label, title, children }: { label?: string; title: string; children?: ReactNode }) {
  return <header className="page-heading">{label && <p className="eyebrow">{label}</p>}<h1>{title}</h1>{children}</header>
}

export function AnswerFields({ question, values, onChange, disabled }: {
  question: Question; values: string[]; onChange: (part: number, answer: string) => void; disabled: boolean
}) {
  return <div className="fields">{question.parts.map((part, index) => <label key={index}>
    <span>{part.label} <small>{part.points} {part.points === 1 ? 'point' : 'points'}</small></span>
    <input maxLength={500} autoComplete="off" value={values[index] || ''} disabled={disabled}
      onChange={event => onChange(index, event.target.value)} />
  </label>)}</div>
}

export function Reveal({ question, marks }: { question: Question; marks?: Mark[] | null }) {
  return <section className="reveal">
    <h2>{question.parts.map(part => part.answer).join(' · ')}</h2>
    <p>{question.reveal}</p>
    <dl>{question.parts.map((part, index) => {
      const mark = marks?.find(item => item.version === question.id && item.part === index)
      return <div key={index}><dt>{part.label}</dt><dd>{mark ? `${mark.points} / ${mark.max} points` : `${part.points} points`}
        {mark?.review && ' · awaiting review'}
        {!!part.aliases?.length && <small>Accepted variants: {part.aliases.join(', ')}</small>}</dd></div>
    })}</dl>
    {!!question.sources?.length && <details><summary>Source notes</summary><ul>{question.sources.map((source, index) =>
      <li key={index}><a href={source.url} target="_blank" rel="noreferrer">{source.note}</a></li>)}</ul></details>}
  </section>
}

export class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    return this.state.failed ? <section className="panel"><h1>Quiz Darbar needs to reload</h1>
      <button onClick={() => location.reload()}>Reload page</button></section> : this.props.children
  }
}
