import { createDecipheriv } from 'node:crypto'
import { getPostgresDatabase } from '../../database/postgres-connection.js'

function encryptionKey() {
  const raw=process.env.DREYPELLA_TRADING_ENCRYPTION_KEY
  if(!raw)throw new Error('Trading encryption is not configured. Set DREYPELLA_TRADING_ENCRYPTION_KEY.')
  const value=Buffer.from(raw,'base64')
  if(value.length!==32)throw new Error('Trading encryption key must decode to exactly 32 bytes.')
  return value
}

function decryptCredentials(row) {
  const decipher=createDecipheriv('aes-256-gcm',encryptionKey(),Buffer.from(row.credentials_iv,'base64'))
  decipher.setAuthTag(Buffer.from(row.credentials_tag,'base64'))
  const plaintext=Buffer.concat([
    decipher.update(Buffer.from(row.credentials_ciphertext,'base64')),
    decipher.final(),
  ]).toString('utf8')
  return JSON.parse(plaintext)
}

export async function listVerifiedExnessPaperConnectionsFromPostgres() {
  const db=getPostgresDatabase()
  const rows=await db.many(
    `SELECT * FROM trading_broker_connections
     WHERE provider='exness' AND environment='paper' AND status='verified'
     ORDER BY created_at`,
  )
  return rows.map(connection=>({connection,credentials:decryptCredentials(connection)}))
}
