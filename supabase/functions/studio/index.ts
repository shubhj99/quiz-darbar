import { env, webHandler, worker } from '../_shared/http.ts'
import { actualCost, estimatedHold, generate, mockOutput, modelSnapshot, parseInput, providerFetch, suggest, validateOutput } from '../_shared/studio.mjs'

function configuration() {
  const key = env('OPENAI_API_KEY')
  const model = env('OPENAI_MODEL')
  const setting = env('AI_MODE')
  const pricing = { input: Number(env('OPENAI_INPUT_USD_PER_MTOK')), output: Number(env('OPENAI_OUTPUT_USD_PER_MTOK')) }
  const mode = setting === 'mock' ? 'mock' : setting === 'real' && key && model &&
    (model === modelSnapshot || (pricing.input > 0 && pricing.output > 0)) ? 'real' : 'unavailable'
  return { mode, model, key, pricing }
}

async function run(actor: string, data: Record<string, unknown>) {
  const { mode,model,key,pricing } = configuration()
  if (mode === 'unavailable') throw new Error('Configure AI_MODE, OPENAI_API_KEY, OPENAI_MODEL and model prices')
  const isReview = data.action === 'suggest'
  const input = isReview ? null : parseInput(data)
  if (isReview && (typeof data.appeal !== 'string' || !/^[\da-f-]{36}$/i.test(data.appeal))) throw new Error('Choose a pending appeal')
  const rubric = isReview ? await worker('quiz_studio_worker','review_input',{ actor,appeal:data.appeal }) : null
  if (isReview && !rubric) throw new Error('The appeal is unavailable')
  if (isReview && typeof rubric?.given === 'string' && (/\S+@\S+|(?:\+?\d[ ().-]*){9,}/.test(rubric.given))) {
    throw new Error('The answer may contain contact details. Use human review.')
  }
  const id = input?.id || crypto.randomUUID()
  const hold = mode === 'mock' ? 0 : estimatedHold(model, pricing)
  const start = await worker('quiz_studio_worker', 'start', { id, actor, hold, mode })
  if (!start.started) return start
  try {
    if (isReview) {
      const response = mode === 'mock'
        ? { result: { points:0,reason:'Mock advisory mark. Review the submitted answer independently.',certainty:'low' }, usage:{ input_tokens:0,output_tokens:0 } }
        : await suggest(key,model,rubric)
      return await worker('quiz_studio_worker','review_finish',{ id,actor, appeal:data.appeal,...response.result,
        cost:mode === 'mock' ? 0 : actualCost(response.usage,model,pricing) ?? hold,
        input:response.usage?.input_tokens,output:response.usage?.output_tokens,
      })
    }
    const result = mode === 'mock'
      ? { drafts: validateOutput(mockOutput(input), input), usage: { input_tokens: 0, output_tokens: 0 } }
      : await generate(key, model, input)
    return await worker('quiz_studio_worker', 'finish', {
      id, actor, drafts: result.drafts,
      cost: mode === 'mock' ? 0 : actualCost(result.usage, model, pricing) ?? hold,
      input: result.usage?.input_tokens, output: result.usage?.output_tokens,
    })
  } catch (problem) {
    const issue = problem instanceof Error ? problem.message : 'Draft generation failed'
    await worker('quiz_studio_worker', 'fail', { id, actor, issue })
    throw new Error(issue)
  }
}

const interactive = webHandler(async (_request, actor, data) => {
  if (actor.role !== 'admin') throw new Error('Studio requires an admin')
  const { mode,model,key } = configuration()
  if (data.action === 'status') return { mode, model: mode === 'real' ? model : null }
  if (data.action === 'test') {
    if (mode === 'unavailable') throw new Error('Configure the AI provider first')
    if (mode === 'real') await providerFetch('models/' + encodeURIComponent(model), key, null)
    return { mode, connected: true }
  }
  if (data.action !== 'generate' && data.action !== 'suggest') throw new Error('Unknown studio action')
  return run(actor.id, data)
})

Deno.serve(async request => {
  const presented = request.headers.get('x-quiz-schedule-secret')
  if (!presented) return interactive(request)
  const secret = env('AI_SCHEDULE_SECRET')
  if (request.method !== 'POST' || !secret || presented !== secret || env('AI_SCHEDULE_RUNS_ALLOWED') !== 'true') {
    return new Response('Schedule unavailable',{ status:403 })
  }
  try {
    const actor = env('AI_SCHEDULE_ADMIN_ID')
    const plan = await worker('quiz_studio_worker','schedule_plan',{ actor })
    if (plan) await run(actor,plan)
    return Response.json({ scheduled: !!plan })
  } catch {
    console.error(JSON.stringify({ route:'studio.schedule', status:'failed' }))
    return new Response('Scheduled generation failed',{ status:503 })
  }
})
