import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'
import { initializePostgresDatabase, closePostgresDatabase } from '../server/database/postgres-connection.js'
import { bootstrapFounderAuthorityWithPostgres } from '../server/auth/postgres-founder-bootstrap-service.js'

function askVisible(question) {
  return new Promise((resolve, reject) => {
    const terminal = createInterface({ input: stdin, output: stdout })
    terminal.question(question)
      .then(answer => { terminal.close(); resolve(answer.trim()) })
      .catch(error => { terminal.close(); reject(error) })
  })
}

function askHidden(question) {
  return new Promise((resolve, reject) => {
    if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') {
      reject(new Error('Founder Authority bootstrap requires an interactive terminal.'))
      return
    }
    stdout.write(question)
    let answer = ''
    const wasRaw = stdin.isRaw
    function cleanup() {
      stdin.removeListener('data', onData)
      stdin.setRawMode(Boolean(wasRaw))
      stdin.pause()
      stdout.write('\n')
    }
    function onData(chunk) {
      for (const character of chunk.toString()) {
        if (character === '\u0003') { cleanup(); reject(new Error('Input cancelled.')); return }
        if (character === '\r' || character === '\n') { cleanup(); resolve(answer); return }
        if (character === '\u007f' || character === '\b') answer = answer.slice(0, -1)
        else if (character >= ' ') answer += character
      }
    }
    stdin.setRawMode(true)
    stdin.resume()
    stdin.on('data', onData)
  })
}

await initializePostgresDatabase()
try {
  const email = (await askVisible('Founder Authority email: ')).toLowerCase()
  const displayName = await askVisible('Founder Authority display name: ')
  const password = await askHidden('Create Founder Authority password (minimum 12 characters): ')
  const confirmation = await askHidden('Confirm Founder Authority password: ')
  if (password !== confirmation) throw new Error('Passwords do not match.')

  const account = await bootstrapFounderAuthorityWithPostgres({ email, displayName, password })
  console.log('Founder Authority account created successfully for ' + account.email + '.')
  console.log('The one-time PostgreSQL Founder Authority bootstrap is now permanently closed.')
  console.log('No login session was created.')
} finally {
  await closePostgresDatabase()
}
