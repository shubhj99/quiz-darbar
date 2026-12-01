import { createClient } from '@supabase/supabase-js'
import type { Profile } from './types'

const endpoint = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
export const rehearsal = import.meta.env.DEV && import.meta.env.MODE === 'rehearsal'
export const supabase = endpoint && key && !rehearsal ? createClient(endpoint, key) : null

async function local<T>(category: string, action: string, data: object = {}): Promise<T> {
  const response = await fetch('/rehearsal/' + category, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, data, profile: sessionStorage.getItem('darbar-rehearsal-role') }),
    signal: AbortSignal.timeout(55000),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'The operation failed')
  return result as T
}

export async function rpc<T>(action: string, data: object = {}): Promise<T> {
  if (rehearsal) return local<T>('api', action, data)
  if (!supabase) throw new Error('The pilot backend needs configuration')
  const result = await supabase.rpc('quiz_darbar', { action, data }).abortSignal(AbortSignal.timeout(12000))
  if (result.error) throw new Error(result.error.message)
  if (result.data?._quizError) throw new Error(result.data._quizError)
  return result.data as T
}

export async function edge<T>(category: string, action: string, data: object = {}): Promise<T> {
  if (rehearsal) return local<T>(category, action, data)
  if (!supabase) throw new Error('The pilot backend needs configuration')
  const { data: result, error } = await supabase.functions.invoke(category, { body: { action, ...data } })
  if (error) {
    const detail = error.context instanceof Response ? await error.context.json().catch(() => null) : null
    throw new Error(detail?.error || error.message)
  }
  return result as T
}

export async function profile(): Promise<Profile | null> {
  if (rehearsal ? !sessionStorage.getItem('darbar-rehearsal-role') : !(await supabase?.auth.getSession())?.data.session) return null
  return rpc<Profile>('me')
}

export const message = (error: unknown) => error instanceof Error ? error.message : 'The operation failed. Try again.'
export const timeIST = (timestamp: string) => new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
}).format(new Date(timestamp))

export function download(filename: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
