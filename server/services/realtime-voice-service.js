import { createHash } from 'node:crypto'

const VOICES=new Set(['alloy','ash','ballad','beacon','bossa','brise','calandria','cedar','cinder','compas','coral','delta','destello','echo','flitz','gleam','halo','harema','hornero','juni','luciernaga','marin','meridian','nira','noeul','nuri','pearl','quartz','ripple','sage','shida','shimmer','sillage','stone','tempo','verse','vesper','willow'])

export async function createLiveVoiceSession(identity,sdp,fetchImpl=globalThis.fetch){
  const userId=identity?.user?.id
  if(typeof userId!=='string'||!userId.trim())throw Object.assign(new Error('Authenticated user is required.'),{status:401})
  const apiKey=process.env.OPENAI_API_KEY
  if(!apiKey?.trim())throw Object.assign(new Error('Live voice is not configured on the server.'),{status:503})
  if(typeof fetchImpl!=='function')throw Object.assign(new Error('Server fetch support is unavailable.'),{status:503})
  if(typeof sdp!=='string'||!sdp.startsWith('v=0')||sdp.length>120000)throw new TypeError('A valid WebRTC SDP offer is required.')
  const model=(process.env.DREYPELLA_LIVE_MODEL||'gpt-live-1.1').trim()
  if(!/^[a-z0-9._-]{3,100}$/i.test(model))throw new TypeError('Live model configuration is invalid.')
  const configuredVoice=(process.env.DREYPELLA_LIVE_VOICE||'marin').trim()
  const voice=VOICES.has(configuredVoice)?configuredVoice:'marin'
  const instructions=[
    'You are the Dreypella HQ real-time voice assistant.',
    'Be clear, professional, concise and respectful.',
    'Help the authenticated user understand company operations and prepare work.',
    'This is a conversation-only voice session with no tools, no company-record access and no delegation handler. Never request delegation or claim to perform an action.',
    'Do not claim that you changed records, sent messages, moved money, executed trades, approved decisions or deployed software.',
    'Never bypass Founder Authority, human approvals, financial controls or task review.',
    'When asked to take an action, explain what approval or confirmed system action is required.',
  ].join(' ')
  const payload={
    session:{
      model,instructions,store:false,delegation:{type:'client'},
      wake_policy:{type:'speech'},idle_timeout_s:10,
      audio:{output:{voice}},
      client:{data_channel:{
        allowed_client_events:['session.close'],
        allowed_server_events:[
          {type:'session.started'},{type:'session.closed'},{type:'session.input_transcript.delta'},
          {type:'session.output_transcript.delta'},{type:'session.usage.updated'},
            {type:'session.paused'},{type:'session.resumed'},{type:'error'},
        ],
      }},
    },
    transport:{type:'webrtc',sdp},
  }
  const safetyIdentifier=createHash('sha256').update('dreypella-hq-user:'+userId).digest('hex')
  let response
  try{
    response=await fetchImpl('https://api.openai.com/v1/live/sessions',{
      method:'POST',
      headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json','OpenAI-Safety-Identifier':safetyIdentifier},
      body:JSON.stringify(payload),
      signal:AbortSignal.timeout(15000),
    })
  }catch{
    throw Object.assign(new Error('Live voice provider could not be reached.'),{status:502})
  }
  let data
  try{data=await response.json()}catch{data={}}
  if(!response.ok)throw Object.assign(new Error('Live voice session could not be created. Provider status: '+response.status+'.'),{status:502})
  if(typeof data.session?.id!=='string'||!data.session.id.trim()||data.transport?.type!=='webrtc'||typeof data.transport?.sdp!=='string'||!data.transport.sdp.startsWith('v=0'))
    throw Object.assign(new Error('Live provider returned an invalid WebRTC session response.'),{status:502})
  return {sessionId:data.session.id,sdp:data.transport.sdp,model,voice}
}
