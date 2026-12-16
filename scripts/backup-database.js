import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { chmod, copyFile, constants, mkdir, open, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import path from 'node:path'

function connectionEnvironment(connectionString) {
  if(typeof connectionString!=='string'||!connectionString.trim())throw new Error('DREYPELLA_HQ_DATABASE_URL is required for PostgreSQL backups.')
  let url
  try { url=new URL(connectionString) } catch { throw new Error('DREYPELLA_HQ_DATABASE_URL must be a valid PostgreSQL URL.') }
  if(!['postgres:','postgresql:'].includes(url.protocol))throw new Error('Backups require a PostgreSQL connection URL.')
  const sslmode=url.searchParams.get('sslmode')||'require'
  if(!['require','verify-ca','verify-full'].includes(sslmode)&&!(process.env.CI==='true'&&sslmode==='disable'))throw new Error('PostgreSQL backups require sslmode=require or stricter; sslmode=disable is permitted only in isolated CI.')
  const database=decodeURIComponent(url.pathname.replace(/^\//,''))
  if(!database)throw new Error('The PostgreSQL URL must include a database name.')
  const env={
    ...process.env,
    PGHOST:url.hostname,
    PGPORT:url.port||'5432',
    PGUSER:decodeURIComponent(url.username),
    PGPASSWORD:decodeURIComponent(url.password),
    PGDATABASE:database,
    PGSSLMODE:sslmode,
    PGCONNECT_TIMEOUT:'10',
  }
  const sslMap={sslrootcert:'PGSSLROOTCERT',sslcert:'PGSSLCERT',sslkey:'PGSSLKEY'}
  for(const [parameter,name] of Object.entries(sslMap)){
    const value=url.searchParams.get(parameter)
    if(value)env[name]=value
  }
  return env
}

async function hashFile(filename) {
  const hash=createHash('sha256')
  for await (const chunk of createReadStream(filename))hash.update(chunk)
  return hash.digest('hex')
}

function runPgDump(binary,filename,env) {
  return new Promise((resolve,reject)=>{
    const child=spawn(binary,['--format=custom','--no-owner','--no-acl','--no-password','--file',filename,'--dbname',env.PGDATABASE],{
      env,stdio:['ignore','ignore','pipe'],
    })
    let stderr=''
    child.stderr.on('data',chunk=>{stderr=(stderr+chunk.toString()).slice(-5000)})
    child.once('error',reject)
    child.once('close',code=>{
      if(code===0)resolve()
      else reject(new Error('pg_dump failed with exit code '+code+'. '+stderr.trim()))
    })
  })
}

async function pruneBackups(directory,retentionDays,keepPath) {
  const cutoff=Date.now()-retentionDays*24*60*60*1000
  for(const name of await readdir(directory)){
    if(!name.endsWith('.dump'))continue
    const candidate=path.join(directory,name)
    if(candidate===keepPath)continue
    const info=await stat(candidate).catch(()=>null)
    if(info?.isFile()&&info.mtimeMs<cutoff){
      await rm(candidate,{force:true})
      await rm(candidate+'.sha256',{force:true})
    }
  }
}

async function main() {
  const env=connectionEnvironment(process.env.DREYPELLA_HQ_DATABASE_URL)
  const backupDirectory=path.resolve(process.env.DREYPELLA_HQ_BACKUP_DIR||'/var/backups/dreypella-hq')
  await mkdir(backupDirectory,{recursive:true,mode:0o700})
  await chmod(backupDirectory,0o700)
  const timestamp=new Date().toISOString().replace(/[:.]/g,'-')
  const destination=path.resolve(process.argv[2]||path.join(backupDirectory,'dreypella-hq-'+timestamp+'-'+randomUUID()+'.dump'))
  const temporary=destination+'.'+randomUUID()+'.partial'
  const retentionDays=Number(process.env.DREYPELLA_HQ_BACKUP_RETENTION_DAYS||30)
  if(!Number.isInteger(retentionDays)||retentionDays<1||retentionDays>3650)throw new Error('DREYPELLA_HQ_BACKUP_RETENTION_DAYS must be between 1 and 3650.')
  await mkdir(path.dirname(destination),{recursive:true,mode:0o700})
  const handle=await open(temporary,'wx',0o600)
  await handle.close()
  let finalFileCreated=false
  try{
    await runPgDump(process.env.PG_DUMP_BIN||'pg_dump',temporary,env)
    await chmod(temporary,0o600)
    const digest=await hashFile(temporary)
    await copyFile(temporary,destination,constants.COPYFILE_EXCL)
    finalFileCreated=true
    await chmod(destination,0o600)
    await writeFile(destination+'.sha256',digest+'  '+path.basename(destination)+'\n',{flag:'wx',mode:0o600})
    await rm(temporary,{force:true})
    if(path.dirname(destination)===backupDirectory)await pruneBackups(backupDirectory,retentionDays,destination)
    console.log('PostgreSQL custom-format backup created and SHA-256 verified.')
    console.log(destination)
  }catch(error){
    await rm(temporary,{force:true})
    if(finalFileCreated){
      await rm(destination,{force:true})
      await rm(destination+'.sha256',{force:true})
    }
    throw error
  }
}

main().catch(error=>{
  console.error('PostgreSQL backup failed:',error instanceof Error?error.message:String(error))
  process.exitCode=1
})
