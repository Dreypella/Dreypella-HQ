import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRealtimeVoiceToken } from '../server/services/realtime-voice-service.js'

test('Realtime voice service mints a short-lived client secret without exposing the project API key',async()=>{
  const previousKey=process.env.OPENAI_API_KEY,previousModel=process.env.DREYPELLA_REALTIME_MODEL,previousVoice=process.env.DREYPELLA_REALTIME_VOICE
  process.env.OPENAI_API_KEY='test-project-key-not-real'
  process.env.DREYPELLA_REALTIME_MODEL='gpt-realtime-2.1-mini'
  process.env.DREYPELLA_REALTIME_VOICE='marin'
  try{
    let requestUrl='',requestOptions
    const result=await createRealtimeVoiceToken({user:{id:'user-voice-test'}},async(url,options)=>{
      requestUrl=url;requestOptions=options
      return {ok:true,status:200,json:async()=>({value:'ek_ephemeral_test',expires_at:1900000000,session:{id:'sess_voice_test'}})}
    })
    assert.equal(requestUrl,'https://api.openai.com/v1/realtime/client_secrets')
    assert.equal(requestOptions.headers.Authorization,'Bearer test-project-key-not-real')
    assert.equal(requestOptions.headers['OpenAI-Safety-Identifier'],createHash('sha256').update('dreypella-hq-user:user-voice-test').digest('hex'))
    const payload=JSON.parse(requestOptions.body)
    assert.equal(payload.expires_after.seconds,600)
    assert.equal(payload.session.type,'realtime')
    assert.equal(payload.session.model,'gpt-realtime-2.1-mini')
    assert.equal(payload.session.audio.output.voice,'marin')
    assert.equal(payload.session.audio.input.turn_detection.type,'server_vad')
    assert.equal(result.value,'ek_ephemeral_test')
    assert.equal(result.sessionId,'sess_voice_test')
    assert.equal(JSON.stringify(result).includes('test-project-key-not-real'),false)
  }finally{
    if(previousKey===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=previousKey
    if(previousModel===undefined)delete process.env.DREYPELLA_REALTIME_MODEL;else process.env.DREYPELLA_REALTIME_MODEL=previousModel
    if(previousVoice===undefined)delete process.env.DREYPELLA_REALTIME_VOICE;else process.env.DREYPELLA_REALTIME_VOICE=previousVoice
  }
})

test('Realtime voice service fails closed when credentials are missing or provider rejects the session',async()=>{
  const previousKey=process.env.OPENAI_API_KEY
  try{
    delete process.env.OPENAI_API_KEY
    await assert.rejects(()=>createRealtimeVoiceToken({user:{id:'user-voice-test'}},async()=>{throw new Error('must not be called')}),error=>error.status===503)
    process.env.OPENAI_API_KEY='test-project-key-not-real'
    await assert.rejects(()=>createRealtimeVoiceToken({user:{id:'user-voice-test'}},async()=>({ok:false,status:429,json:async()=>({error:'rate limit'})})),error=>error.status===502)
  }finally{
    if(previousKey===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=previousKey
  }
})
