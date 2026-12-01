import { env, server, webHandler, worker } from '../_shared/http.ts'

Deno.serve(webHandler(async (_request, actor, data) => {
  if (actor.role !== 'admin') throw new Error('Only administrators can invite people')
  if (data.action !== 'invite') throw new Error('Unknown invitation action')
  const name = typeof data.name === 'string' ? data.name.trim() : ''
  const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : ''
  const role = typeof data.role === 'string' ? data.role : ''
  if (!name || name.length > 60 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !['player','editor','reviewer','organiser'].includes(role)) throw new Error('Provide a name, email and pilot role')
  const redirectTo = env('APP_INVITE_REDIRECT')
  if (!redirectTo || !env('APP_ORIGINS').split(',').map(value => value.trim()).includes(new URL(redirectTo).origin)) {
    throw new Error('Configure the invitation callback URL first')
  }
  const ticket = await worker('quiz_invite_worker','reserve',{ actor: actor.id })
  const result = await server().auth.admin.inviteUserByEmail(email, { redirectTo })
  if (!result.data.user || result.error) {
    await worker('quiz_invite_worker','failed',{ actor: actor.id, ticket: ticket.ticket })
    throw new Error('Invitation could not be sent. Check the Auth and SMTP logs')
  }
  return worker('quiz_invite_worker','sent',{ actor: actor.id, ticket: ticket.ticket, player: result.data.user.id, name, role })
}))
