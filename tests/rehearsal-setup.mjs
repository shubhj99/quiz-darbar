import { startRehearsal } from '../scripts/rehearse.mjs'

export default async function setup() {
  const rehearsal = await startRehearsal({ webPort: 0 })
  process.env.QUIZ_TEST_BASE_URL = rehearsal.url
  return rehearsal.close
}
