import { PGlite } from '@electric-sql/pglite'
import { readFile, readdir } from 'node:fs/promises'
import { identities, inventory } from './fixtures.mjs'

export async function createLocalDatabase() {
  const db = new PGlite()
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key, email text not null unique, raw_user_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated,service_role,anon;
    create publication supabase_realtime;
  `)
  const directory = new URL('../supabase/migrations/', import.meta.url)
  for (const filename of (await readdir(directory)).filter(name => name.endsWith('.sql')).sort()) {
    try { await db.exec(await readFile(new URL(filename, directory), 'utf8')) }
    catch (problem) { throw new Error(filename + ': ' + problem.message) }
  }
  for (const [key, [id, name, role]] of Object.entries(identities)) {
    await db.query('insert into auth.users(id,email) values($1,$2)', [id, key + '@example.invalid'])
    await db.query('insert into darbar.profiles(id,name,role) values($1,$2,$3)', [id, name, role])
  }
  const admin = identities.meera[0]
  const versions = []
  for (const content of inventory) {
    const saved = await call(db, admin, 'question.save', { content })
    await call(db, admin, 'question.transition', { ...saved, state: 'in review' })
    await call(db, admin, 'question.transition', { ...saved, state: 'approved', checked: true })
    versions.push(saved.version)
  }
  const first = await call(db, admin, 'pack.create', { title: 'The Daily Register', theme: 'India and the world', versions: versions.slice(0, 5) })
  const practice = await call(db, admin, 'pack.create', { title: 'Optical impressions', theme: 'Art and science', versions: versions.slice(5, 7) })
  const event = await call(db, admin, 'pack.create', { title: 'The matinee round', theme: 'Screen and sport', versions: versions.slice(7, 10) })
  const league = await call(db, admin, 'pack.create', { title: 'From print to orbit', theme: 'Film and space', versions: versions.slice(10) })
  const opensAt = new Date(Date.now() - 3600000).toISOString()
  const deadline = new Date(Date.now() + 3600000).toISOString()
  const revealAt = new Date(Date.now() + 3660000).toISOString()
  const daily = await call(db, admin, 'round.schedule', { pack: first.id, kind: 'daily', opensAt, deadline, revealAt })
  const reading = await call(db, admin, 'round.schedule', { pack: practice.id, kind: 'practice', opensAt, deadline, revealAt })
  await call(db, admin, 'ops.share_pack', { pack: event.id, organiser: identities.dev[0] })
  return { db, daily: daily.id, reading: reading.id, event: event.id, leaguePack: league.id, versions }
}

export function call(db, id, action, data = {}, role = 'authenticated') {
  return callFunction(db, 'quiz_darbar', id, action, data, role)
}

export function callFunction(db, name, id, action, data = {}, role = 'service_role') {
  if (!['authenticated', 'anon', 'service_role'].includes(role)) throw new Error('Unsupported local database role')
  if (!['quiz_darbar', 'quiz_studio_worker', 'quiz_order_worker', 'quiz_invite_worker'].includes(name)) throw new Error('Unsupported local function')
  return db.transaction(async tx => {
    await tx.exec('set local role ' + role)
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [id || ''])
    return (await tx.query('select public.' + name + '($1,$2::jsonb) as data', [action, JSON.stringify(data)])).rows[0].data
  })
}
