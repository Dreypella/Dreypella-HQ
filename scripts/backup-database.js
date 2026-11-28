import { access, chmod, mkdir } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { closeDatabase, DATA_DIRECTORY, getDatabase, initializeDatabase } from '../server/database/connection.js'

async function main() {
  const backupDirectory=path.resolve(process.env.DREYPELLA_BACKUP_DIR||path.join(DATA_DIRECTORY,'backups'))
  await mkdir(backupDirectory,{recursive:true,mode:0o700})
  await chmod(backupDirectory,0o700)
  const timestamp=new Date().toISOString().replace(/[:.]/g,'-')
  const destination=path.resolve(process.argv[2]||path.join(backupDirectory,'dreypella-hq-'+timestamp+'.sqlite'))
  if(destination===path.join(DATA_DIRECTORY,'dreypella-hq.sqlite'))throw new Error('The backup destination cannot replace the live database.')
  await mkdir(path.dirname(destination),{recursive:true,mode:0o700})
  try {
    await access(destination)
    throw new Error('The backup destination already exists. Choose a new filename.')
  } catch(error) {
    if(error?.code!=='ENOENT')throw error
  }
  await initializeDatabase()
  getDatabase().prepare('VACUUM INTO ?').run(destination)
  await chmod(destination,0o600)
  console.log('Database backup created successfully.')
  console.log(destination)
}

main().catch(error=>{
  console.error('Database backup failed:',error instanceof Error?error.message:String(error))
  process.exitCode=1
}).finally(()=>{
  closeDatabase()
})
