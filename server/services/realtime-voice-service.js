import { createHash } from 'node:crypto'

const VOICES=new Set(['alloy','ash','ballad','coral','echo','sage','shimmer','verse','marin','cedar'])

export async function createRealtimeVoiceToken(identity,fetchImpl=globalThis.fetch){
  const userId=identity?.user?.id
  if(typeof userId!=='string'||!userId.trim())throw Object.assign(new Error('Authenticated user is required.'),{status:401})
  const apiKey=process.env.OPENAI_API_KEY
  if(!apiKey?.trim())throw Object.assign(new Error('Realtime voice is not configured on the server.'),{status:503})
  if(typeof fetchImpl!=='function')throw Object.assign(new Error('Server fetch support is unavailable.'),{status:503})
  const model=(process.env.DREYPELLA_REALTIME_MODEL||'gpt-realtime-2.1-mini').trim()
  if(!/^[a-z0-9._-]{3,100}$/i.test(model))throw new TypeError('Realtime model configuration is invalid.')
  const configuredVoice=(process.env.DREYPELLA_REALTIME_VOICE||'marin').trim()
  const voice=VOICES.has(configuredVoice)?configuredVoice:'marin'
  const instructions=[
    'You are the Dreypella HQ real-time voice assistant.',
    'Be clear, professional, concise and respectful.',
    'Help the authenticated user understand company operations and prepare work.',
    'Do not claim that you changed company records, sent messages, moved money, executed trades, approved decisions or deployed software.',
    'Never bypass Founder Authority, human approvals, financial controls or task review.',
    'When asked to take an action, explain what approval or confirmed system action is required.',
  ].join(' ')
  const payload={
    expires_after:{anchor:'created_at',seconds:600},
    session:{
      type:'realtime',model,instructions,output_modalities:['audio'],max_output_tokens:1200,
      audio:{
        input:{
          noise_reduction:{type:'near_field'},
          transcription:{model:'gpt-realtime-whisper',language:'en'},
          turn_detection:{type:'server_vad',create_response:true,interrupt_response:true},
        },
        output:{voice},
      },
    },
  }
  const safetyIdentifier=createHash('sha256').update('dreypella-hq-user:'+userId).digest('hex')
  let response
  try{
    response=await fetchImpl('https://api.openai.com/v1/realtime/client_secrets',{
      method:'POST',
      headers:{
        Authorization:'Bearer '+apiKey,
        'Content-Type':'application/json',
        'OpenAI-Safety-Identifier':safetyIdentifier,
      },
      body:JSON.stringify(payload),
      signal:AbortSignal.timeout(12000),
    })
  }catch{
    throw Object.assign(new Error('Realtime voice provider could not be reached.'),{status:502})
  }
  let data
  try{data=await response.json()}catch{data={}}
  if(!response.ok)throw Object.assign(new Error('Realtime voice session could not be created. Provider status: '+response.status+'.'),{status:502})
  if(typeof data.value!=='string'||!data.value.startsWith('ek_')||!Number.isFinite(data.expires_at))
    throw Object.assign(new Error('Realtime provider returned an invalid short-lived client secret.'),{status:502})
  return {value:data.value,expiresAt:data.expires_at,model,voice,sessionId:typeof data.session?.id==='string'?data.session.id:null}
}
