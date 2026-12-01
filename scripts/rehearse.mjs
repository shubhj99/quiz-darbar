import http from 'node:http'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'
import { call, callFunction, createLocalDatabase } from './local-db.mjs'
import { identities } from './fixtures.mjs'
import { mockOutput, parseInput, validateOutput } from '../supabase/functions/_shared/studio.mjs'

export async function startRehearsal({ webPort = 5173 } = {}) {
  const { db, leaguePack } = await createLocalDatabase()
  const admin = identities.meera[0]
  const season = await call(db, admin,'season.create', {
    title: 'Rehearsal Season', starts: new Date(Date.now()-7200000).toISOString(), ends: new Date(Date.now()+2419200000).toISOString(), registration: true,
  })
  await call(db, admin, 'season.round', { id: season.id, pack: leaguePack, kind: 'league',
    opensAt: new Date(Date.now()-3600000).toISOString(), deadline: new Date(Date.now()+3600000).toISOString(), revealAt: new Date(Date.now()+3700000).toISOString() })
  await call(db, admin, 'season.transition', { id: season.id, state: 'active' })
  await call(db, admin, 'ai.settings', { enabled: true, day_limit: 1000000, month_limit: 5000000, job_limit: 50000 })

  const server = http.createServer(async (request, response) => {
    function reply(status, data) {
      response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      response.end(JSON.stringify(data))
    }
    if (request.method !== 'POST' || !request.url?.startsWith('/rehearsal/')) return reply(404, { error: 'Unsupported rehearsal route' })
    try {
      let body = ''
      for await (const chunk of request) {
        body += chunk
        if (body.length > 240000) return reply(413, { error: 'Request is too large' })
      }
      const { action, data, profile } = JSON.parse(body)
      const id = Object.hasOwn(identities, profile) ? identities[profile]?.[0] : null
      if (!id) return reply(401, { error: 'Choose a rehearsal account first' })
      if (request.url === '/rehearsal/api') {
        const result = await call(db,id,action,data)
        return result?._quizError ? reply(403,{ error:result._quizError }) : reply(200,result)
      }
      if (request.url === '/rehearsal/studio' && id === admin) {
        if (action === 'status' || action === 'test') return reply(200, { mode: 'mock', connected: true, model: null })
        if (action === 'suggest') {
          const rubric = await callFunction(db,'quiz_studio_worker',null,'review_input',{ actor:id,appeal:data.appeal })
          if (!rubric) return reply(400,{ error:'The appeal is unavailable' })
          const fields = { id:crypto.randomUUID(), actor:id, appeal:data.appeal }
          await callFunction(db,'quiz_studio_worker',null,'start',{ ...fields, mode:'mock', hold:0 })
          return reply(200,await callFunction(db,'quiz_studio_worker',null,'review_finish',{
            ...fields, points:0, reason:'Mock advisory mark for editorial rehearsal.', certainty:'low', cost:0,input:0,output:0,
          }))
        }
        if (action === 'generate') {
          const input = parseInput(data)
          const fields = { id: input.id, actor: id }
          const start = await callFunction(db,'quiz_studio_worker',null,'start',{ ...fields, mode: 'mock', hold: 0 })
          if (!start.started) return reply(200,start)
          return reply(200, await callFunction(db,'quiz_studio_worker',null,'finish',{
            ...fields, drafts: validateOutput(mockOutput(input), input), cost: 0, input: 0, output: 0,
          }))
        }
      }
      return reply(404, { error: 'This operation requires the configured provider' })
    } catch (error) {
      return reply(error.code === '42501' ? 403 : 400, { error: error.message })
    }
  })
  await new Promise((resolve,reject) => server.listen(0,'127.0.0.1',resolve).once('error',reject))
  const apiPort = server.address().port
  const vite = await createServer({ mode:'rehearsal', server:{
    host:'127.0.0.1',port:webPort,strictPort:false,proxy:{ '/rehearsal':'http://127.0.0.1:' + apiPort },
  } })
  await vite.listen()
  return { url:vite.resolvedUrls.local[0], close:async () => {
    server.closeAllConnections()
    await Promise.all([vite.close(),new Promise(resolve => server.close(resolve))])
    await db.close()
  } }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const rehearsal = await startRehearsal()
  console.log('Quiz Darbar rehearsal: ' + rehearsal.url)
  process.once('SIGINT',rehearsal.close)
  process.once('SIGTERM',rehearsal.close)
}
