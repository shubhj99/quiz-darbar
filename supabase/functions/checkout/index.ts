import { env, webHandler, worker } from '../_shared/http.ts'

Deno.serve(webHandler(async (_request, actor, data) => {
  const mode = env('PAYMENT_MODE') || 'test'
  const key = env('RAZORPAY_KEY_ID')
  const secret = env('RAZORPAY_KEY_SECRET')
  if (data.action === 'status') return { mode, ready: key.startsWith('rzp_' + mode + '_') && !!secret && env('PAYMENTS_ENABLED') === 'true' }
  if (data.action !== 'order' || typeof data.season !== 'string' || !/^[\da-f-]{36}$/i.test(data.season)) throw new Error('Select a season')
  if (!['test','live'].includes(mode) || (mode === 'live' && env('RAZORPAY_LIVE_AUTHORISED') !== 'true') ||
    !key.startsWith('rzp_' + mode + '_') || !secret || env('PAYMENTS_ENABLED') !== 'true') throw new Error('Season checkout is unavailable')
  const order = await worker('quiz_order_worker','start',{ actor: actor.id, season: data.season, mode })
  if (order.status === 'pass granted') return { status: order.status }
  if (!order.created) {
    if (order.status !== 'pending') return { status: order.status }
    return { status: 'pending', order: order.provider_order, amount: order.amount, currency: order.currency, key, mode }
  }
  try {
    const response = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { Authorization: 'Basic ' + btoa(key + ':' + secret), 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: order.amount, currency: order.currency, receipt: order.id, notes: { quiz_darbar_season: data.season } }),
    })
    if (!response.ok) throw new Error('Razorpay order creation failed')
    const result = await response.json()
    if (result.amount !== order.amount || result.currency !== order.currency || result.receipt !== order.id) throw new Error('Razorpay order terms did not match')
    await worker('quiz_order_worker','pending',{ id: order.id, actor: actor.id, mode, order: result.id })
    return { status: 'pending', order: result.id, amount: order.amount, currency: order.currency, key, mode }
  } catch {
    await worker('quiz_order_worker','attention',{ id: order.id, actor: actor.id, mode })
    throw new Error('Checkout requires reconciliation before you retry. Contact the quiz operator.')
  }
}))
