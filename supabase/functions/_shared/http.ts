import { createClient } from 'npm:@supabase/supabase-js@2'

export const env = (key: string) => Deno.env.get(key) || ''
export const server = () => createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })

export function webHandler(work: (req: Request, identity: { id: string; role: string }, data: Record<string, unknown>) => Promise<unknown>) {
  return async (req: Request) => {
    const origin = req.headers.get('origin')
    const permitted = env('APP_ORIGINS').split(',').map(origin => origin.trim()).filter(Boolean)
    const headers = new Headers({ 'Vary': 'Origin', 'Cache-Control': 'no-store', 'Content-Type': 'application/json' })
    if (origin && !permitted.includes(origin)) return new Response('Origin not allowed', { status: 403, headers })
    if (origin) headers.set('Access-Control-Allow-Origin', origin)
    headers.set('Access-Control-Allow-Headers', 'authorization, apikey, content-type, x-client-info')
    headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS')
    const reply = (status: number, result: unknown) => new Response(JSON.stringify(result), { status, headers })
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    if (req.method !== 'POST') return reply(405, { error: 'Use POST' })
    const authorization = req.headers.get('authorization')
    if (!authorization?.startsWith('Bearer ')) return reply(401, { error: 'Sign in first' })
    const userClient = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), {
      auth: { persistSession: false }, global: { headers: { Authorization: authorization } },
    })
    const result = await userClient.auth.getUser(authorization.slice(7))
    if (result.error || !result.data.user) return reply(401, { error: 'Your session has expired' })
    const { data: identity, error } = await userClient.rpc('quiz_darbar', { action: 'me', data: {} })
    if (error || !identity) return reply(403, { error: 'An active pilot invitation is required' })
    const id = crypto.randomUUID()
    try {
      const raw = await req.text()
      if (raw.length > 25000) return reply(413, { error: 'Request is too large' })
      const body = JSON.parse(raw)
      if (!body || Array.isArray(body) || typeof body !== 'object') return reply(400, { error: 'Invalid request' })
      return reply(200, await work(req, identity, body))
    } catch (problem) {
      const error = problem instanceof Error ? problem.message : 'Operation failed'
      console.error(JSON.stringify({ id, route: new URL(req.url).pathname, status: 'failed' }))
      return reply(400, { error, requestId: id })
    }
  }
}

export async function worker(name: string, action: string, data: Record<string, unknown>) {
  const result = await server().rpc(name, { action, data })
  if (result.error) throw new Error(result.error.message)
  return result.data
}
