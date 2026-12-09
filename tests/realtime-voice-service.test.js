import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createLiveVoiceSession } from '../server/services/realtime-voice-service.js'

const offer='v=0\\r\\no=- 123 2 IN IP4 127.0.0.1\\r\\ns=-\\r\\nt=0 0\\r\\n'

test('GPT-Live service creates a server-side WebRTC session without exposing the project API key',async()=>{
  const previousKey=process.env.OPENAI_API_KEY,previousModel=process.env.DREYPELLA_LIVE_MODEL,previousVoice=process.env.DREYPELLA_LIVE_VOICE
  process.env.OPENAI_API_KEY='test-project-key-not-real'
  process.env.DREYPELLA_LIVE_MODEL='gpt-live-1.1'
  process.env.DREYPELLA_LIVE_VOICE='marin'
  try{
    let requestUrl='',requestOptions
    const result=await createLiveVoiceSession({user:{id:'user-voice-test'}},offer,async(url,options)=>{
      requestUrl=url;requestOptions=options
      return {ok:true,status:201,json:async()=>({session:{id:'live_session_test'},transport:{type:'webrtc',sdp:'v=0\\r\\ns=answer\\r\\n'}})}
    })
    assert.equal(requestUrl,'https://api.openai.com/v1/live/sessions')
    assert.equal(requestOptions.headers.Authorization,'Bearer test-project-key-not-real')
    assert.equal(requestOptions.headers['OpenAI-Safety-Identifier'],createHash('sha256').update('dreypella-hq-user:user-voice-test').digest('hex'))
    const payload=JSON.parse(requestOptions.body)
    assert.equal(payload.session.model,'gpt-live-1.1')
    assert.equal(payload.session.audio.output.voice,'marin')
    assert.equal(payload.session.delegation.type,'client')
    assert.equal(payload.session.store,false)
    assert.deepEqual(payload.session.wake_policy,{type:'speech'})
    assert.equal(payload.session.idle_timeout_s,10)
    assert.deepEqual(payload.session.client.data_channel.allowed_client_events,['session.close'])
    assert.deepEqual(payload.session.client.data_channel.allowed_server_events.map(event=>event.type),['session.started','session.closed','session.input_transcript.delta','session.output_transcript.delta','session.usage.updated','session.paused','session.resumed','error'])
    assert.equal(payload.transport.type,'webrtc')
    assert.equal(payload.transport.sdp,offer)
    assert.equal(result.sessionId,'live_session_test')
    assert.equal(result.sdp,'v=0\\r\\ns=answer\\r\\n')
    assert.equal(JSON.stringify(result).includes('test-project-key-not-real'),false)
  }finally{
    if(previousKey===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=previousKey
    if(previousModel===undefined)delete process.env.DREYPELLA_LIVE_MODEL;else process.env.DREYPELLA_LIVE_MODEL=previousModel
    if(previousVoice===undefined)delete process.env.DREYPELLA_LIVE_VOICE;else process.env.DREYPELLA_LIVE_VOICE=previousVoice
  }
})

test('GPT-Live service fails closed for missing credentials, malformed SDP and provider errors',async()=>{
  const previousKey=process.env.OPENAI_API_KEY
  try{
    delete process.env.OPENAI_API_KEY
    await assert.rejects(()=>createLiveVoiceSession({user:{id:'user-voice-test'}},offer,async()=>{throw new Error('must not be called')}),error=>error.status===503)
    process.env.OPENAI_API_KEY='test-project-key-not-real'
    await assert.rejects(()=>createLiveVoiceSession({user:{id:'user-voice-test'}},'not-an-sdp',async()=>{throw new Error('must not be called')}),/valid WebRTC SDP/)
    await assert.rejects(()=>createLiveVoiceSession({user:{id:'user-voice-test'}},offer,async()=>({ok:false,status:429,json:async()=>({error:'rate limit'})})),error=>error.status===502)
    await assert.rejects(()=>createLiveVoiceSession({user:{id:'user-voice-test'}},offer,async()=>({ok:true,status:201,json:async()=>({session:{id:'live_missing_sdp'},transport:{type:'webrtc',sdp:''}})})),error=>error.status===502)
  }finally{
    if(previousKey===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=previousKey
  }
})
