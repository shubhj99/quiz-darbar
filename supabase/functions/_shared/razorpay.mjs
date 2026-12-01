export async function verifySignature(bytes, signature, secret) {
  if (!secret || !/^[a-f0-9]{64}$/i.test(signature || '')) return false
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  const expected = Uint8Array.from(signature.match(/.{2}/g), value => Number.parseInt(value, 16))
  return crypto.subtle.verify('HMAC', key, expected, bytes)
}

export function eventData(body, eventId, mode, account) {
  if (!eventId || eventId.length > 200 || !account || body.account_id !== account) throw new Error('Invalid event identity')
  const eventType = body.event
  const base = { eventId, eventType, mode }
  if (eventType === 'refund.processed') {
    const item = body.payload?.refund?.entity
    if (item?.status !== 'processed' || !Number.isSafeInteger(item.amount)) throw new Error('Invalid refund')
    return { ...base, payment: item.payment_id, refund: item.id, amount: item.amount }
  }
  if (['payment.captured','payment.failed'].includes(eventType)) {
    const item = body.payload?.payment?.entity
    const expected = eventType === 'payment.captured' ? 'captured' : 'failed'
    if (item?.status !== expected || !Number.isSafeInteger(item.amount) || item.currency !== 'INR' || !item.order_id) throw new Error('Invalid payment')
    return { ...base, order: item.order_id, payment: item.id, status: item.status, amount: item.amount, currency: item.currency }
  }
  return null
}
