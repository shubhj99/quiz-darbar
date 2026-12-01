import { env, worker } from '../_shared/http.ts'
import { eventData, verifySignature } from '../_shared/razorpay.mjs'

Deno.serve(async request => {
  if (request.method !== 'POST') return new Response('Use POST', { status: 405 })
  const mode = env('PAYMENT_MODE') || 'test'
  if (!['test','live'].includes(mode) || (mode === 'live' && env('RAZORPAY_LIVE_AUTHORISED') !== 'true')) {
    return new Response('Payment mode unavailable', { status: 503 })
  }
  const bytes = new Uint8Array(await request.arrayBuffer())
  if (bytes.length > 100000) return new Response('Body too large', { status: 413 })
  const signature = request.headers.get('x-razorpay-signature')
  if (!await verifySignature(bytes, signature, env('RAZORPAY_WEBHOOK_SECRET')) &&
    !await verifySignature(bytes, signature, env('RAZORPAY_PREVIOUS_WEBHOOK_SECRET'))) return new Response('Invalid signature', { status: 401 })
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes))
    const data = eventData(body, request.headers.get('x-razorpay-event-id'), mode, env('RAZORPAY_ACCOUNT_ID'))
    if (data) await worker('quiz_order_worker','event',data)
    return new Response('OK')
  } catch {
    const id = crypto.randomUUID()
    console.error(JSON.stringify({ id, route: 'razorpay-webhook', mode, status: 'requires_review' }))
    return new Response('Event needs reconciliation: ' + id, { status: 422 })
  }
})
