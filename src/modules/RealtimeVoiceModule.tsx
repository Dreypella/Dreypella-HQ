import { useEffect, useRef, useState } from 'react'
import type { AuthenticatedUser } from '../auth/types'
import './RealtimeVoiceModule.css'

type TranscriptLine={id:string;role:'user'|'assistant';text:string}
type LiveSessionResponse={session:{sessionId:string;sdp:string;model:string;voice:string}}

function waitForIceGatheringComplete(peer:RTCPeerConnection){
  if(peer.iceGatheringState==='complete')return Promise.resolve()
  return new Promise<void>((resolve,reject)=>{
    const finish=()=>{if(peer.iceGatheringState==='complete'){peer.removeEventListener('icegatheringstatechange',finish);clearTimeout(timeout);resolve()}}
    const timeout=setTimeout(()=>{peer.removeEventListener('icegatheringstatechange',finish);reject(new Error('WebRTC ICE gathering did not complete in time. Please retry on a stable network.'))},12000)
    peer.addEventListener('icegatheringstatechange',finish)
  })
}

export default function RealtimeVoiceModule({user}:{user:AuthenticatedUser}){
  const [consented,setConsented]=useState(false)
  const [status,setStatus]=useState('Not connected')
  const [error,setError]=useState('')
  const [transcript,setTranscript]=useState<TranscriptLine[]>([])
  const [connecting,setConnecting]=useState(false)
  const [sessionId,setSessionId]=useState<string|null>(null)
  const [model,setModel]=useState('')
  const [sessionVoice,setSessionVoice]=useState('marin')
  const [voiceUsageSeconds,setVoiceUsageSeconds]=useState(0)
  const [activeSeconds,setActiveSeconds]=useState(0)
  const [standbySeconds,setStandbySeconds]=useState(0)
  const peerRef=useRef<RTCPeerConnection|null>(null)
  const channelRef=useRef<RTCDataChannel|null>(null)
  const microphoneRef=useRef<MediaStream|null>(null)
  const audioRef=useRef<HTMLAudioElement|null>(null)
  const assistantTurnRef=useRef<string|null>(null)
  const userTurnRef=useRef<string|null>(null)
  const assistantEndRef=useRef<number|null>(null)
  const userEndRef=useRef<number|null>(null)
  const activeRef=useRef(true)

  function cleanup(){
    channelRef.current?.close();channelRef.current=null
    peerRef.current?.close();peerRef.current=null
    microphoneRef.current?.getTracks().forEach(track=>track.stop());microphoneRef.current=null
    if(audioRef.current){audioRef.current.pause();audioRef.current.srcObject=null}
    assistantTurnRef.current=null;userTurnRef.current=null
    assistantEndRef.current=null;userEndRef.current=null
    if(activeRef.current){setConnecting(false);setStatus('Not connected')}
  }

  useEffect(()=>()=>{activeRef.current=false;channelRef.current?.close();peerRef.current?.close();microphoneRef.current?.getTracks().forEach(track=>track.stop());if(audioRef.current)audioRef.current.srcObject=null},[])

  function appendTranscript(role:'user'|'assistant',delta:string,startMs?:number,endMs?:number){
    const turnRef=role==='user'?userTurnRef:assistantTurnRef
    const endRef=role==='user'?userEndRef:assistantEndRef
    const gap=typeof startMs==='number'&&endRef.current!==null&&startMs-endRef.current>1500
    if(!turnRef.current||gap)turnRef.current=crypto.randomUUID()
    if(typeof endMs==='number')endRef.current=endMs
    const id=turnRef.current
    setTranscript(current=>{
      const last=current[current.length-1]
      if(last?.id===id)return [...current.slice(0,-1),{...last,text:last.text+delta}]
      return [...current,{id,role,text:delta}]
    })
  }

  async function startSession(){
    if(connecting||!consented)return
    setConnecting(true);setError('');setTranscript([]);setStatus('Preparing microphone…');setSessionId(null);setVoiceUsageSeconds(0);setActiveSeconds(0);setStandbySeconds(0)
    try{
      if(!navigator.mediaDevices?.getUserMedia)throw new Error('Microphone access requires HTTPS or localhost and a supported browser.')
      const microphone=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}})
      microphoneRef.current=microphone
      const peer=new RTCPeerConnection()
      peerRef.current=peer
      peer.addEventListener('track',event=>{
        if(audioRef.current){audioRef.current.srcObject=event.streams[0];void audioRef.current.play().catch(()=>setStatus('Connected. Tap the audio player if playback is blocked.'))}
      })
      peer.addEventListener('connectionstatechange',()=>{
        if(peer.connectionState==='connected')setStatus('Connected · listening')
        if(peer.connectionState==='failed'||peer.connectionState==='disconnected'){setError('The live connection was interrupted.');cleanup()}
      })
      for(const track of microphone.getAudioTracks())peer.addTrack(track,microphone)
      const channel=peer.createDataChannel('oai-events')
      channelRef.current=channel
      channel.addEventListener('open',()=>setStatus('Connected · starting session…'))
      channel.addEventListener('message',message=>{
        let event:Record<string,unknown>
        try{event=JSON.parse(message.data) as Record<string,unknown>}catch{return}
        if(event.type==='session.started')setStatus('Connected · waiting for speech')
        if(event.type==='session.resumed')setStatus('Listening · active')
        if(event.type==='session.paused')setStatus('Standby · waiting for speech')
        if(event.type==='session.input_transcript.delta'&&typeof event.delta==='string')
          appendTranscript('user',event.delta,typeof event.start_ms==='number'?event.start_ms:undefined,typeof event.end_ms==='number'?event.end_ms:undefined)
        if(event.type==='session.output_transcript.delta'&&typeof event.delta==='string')
          appendTranscript('assistant',event.delta,typeof event.start_ms==='number'?event.start_ms:undefined,typeof event.end_ms==='number'?event.end_ms:undefined)
        if(event.type==='session.usage.updated'){
          const usage=event.usage as {seconds?:number}|undefined
          if(typeof usage?.seconds==='number')setVoiceUsageSeconds(usage.seconds)
        }
        if(event.type==='session.closed'){
          const usage=event.usage as {seconds?:number;active_seconds?:number;paused_seconds?:number}|undefined
          if(typeof usage?.seconds==='number')setVoiceUsageSeconds(usage.seconds)
          if(typeof usage?.active_seconds==='number')setActiveSeconds(usage.active_seconds)
          if(typeof usage?.paused_seconds==='number')setStandbySeconds(usage.paused_seconds)
          setStatus('Session closed')
          setTimeout(()=>{cleanup();if(activeRef.current)setStatus('Session closed')},0)
        }
        if(event.type==='error'){
          const details=event.error as {message?:string}|undefined
          setError(details?.message||'GPT-Live returned an error.')
        }
      })

      setStatus('Negotiating secure WebRTC connection…')
      const offer=await peer.createOffer()
      await peer.setLocalDescription(offer)
      await waitForIceGatheringComplete(peer)
      const response=await fetch('/api/voice/live-session',{method:'POST',credentials:'same-origin',headers:{Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify({sdp:peer.localDescription?.sdp||offer.sdp})})
      const data=await response.json() as LiveSessionResponse&{error?:string}
      if(!response.ok||!data.session?.sdp)throw new Error(data.error||'GPT-Live session could not be created.')
      await peer.setRemoteDescription({type:'answer',sdp:data.session.sdp})
      setSessionId(data.session.sessionId);setModel(data.session.model);setSessionVoice(data.session.voice)
      setConnecting(false);setStatus('Connected · waiting for speech')
    }catch(e){
      setError(e instanceof Error?e.message:'Realtime voice could not be started.')
      cleanup()
    }
  }

  async function stopSession(){
    const channel=channelRef.current
    if(!channel||channel.readyState!=='open'){cleanup();return}
    let finalised=false
    try{
      await new Promise<void>(resolve=>{
        const timeout=setTimeout(()=>{channel.removeEventListener('message',onMessage);resolve()},15000)
        const onMessage=(message:MessageEvent)=>{
          try{
            const event=JSON.parse(message.data) as {type?:string;usage?:{seconds?:number;active_seconds?:number;paused_seconds?:number}}
            if(event.type==='session.closed'){
              finalised=true
              if(typeof event.usage?.seconds==='number')setVoiceUsageSeconds(event.usage.seconds)
              if(typeof event.usage?.active_seconds==='number')setActiveSeconds(event.usage.active_seconds)
              if(typeof event.usage?.paused_seconds==='number')setStandbySeconds(event.usage.paused_seconds)
              clearTimeout(timeout);channel.removeEventListener('message',onMessage);resolve()
            }
          }catch{}
        }
        channel.addEventListener('message',onMessage)
        channel.send(JSON.stringify({type:'session.close'}))
      })
    }catch{setError('The Live session could not be closed cleanly.')}
    cleanup()
    setStatus(finalised?'Session closed · usage confirmed':'Disconnected · final usage unconfirmed')
    if(!finalised)setError('The session closed without a final usage event. The connection was released, but final usage is unconfirmed.')
  }

  if(!user.permissions.includes('assistant.use'))return <section className="realtime-voice"><h1>GPT-Live Voice Studio</h1><p>Your account does not have permission to use the AI assistant voice service.</p></section>

  return <section className="realtime-voice">
    <header><div><span>GPT-LIVE · WEBRTC · ENCRYPTED TRANSPORT</span><h1>Realtime Voice Studio</h1><p>Speak naturally with the Dreypella HQ assistant. Signed in as {user.displayName}. This uses full-duplex speech-to-speech, not browser speech synthesis.</p></div><span className={status.startsWith('Connected')?'voice-connected':'voice-status'}>{status}</span></header>
    <div className="voice-consent">
      <strong>Microphone and data notice</strong>
      <p>Your microphone audio is streamed to OpenAI for live processing. Dreypella HQ does not store this session's audio or transcript. The provider processes data under your API project's applicable data controls. GPT-Live usage is billed by session duration; backend tools are not enabled in this voice session. Do not speak passwords, API keys or other credentials.</p>
      <label><input type="checkbox" checked={consented} onChange={event=>setConsented(event.target.checked)}/> I consent to stream microphone audio for this live session.</label>
    </div>
    {error&&<div className="voice-error" role="alert">{error}</div>}
    <div className="voice-controls"><button onClick={()=>void startSession()} disabled={!consented||connecting||status.startsWith('Connected')}>{connecting?'Connecting…':'Start live conversation'}</button><button className="voice-stop" onClick={()=>void stopSession()} disabled={!peerRef.current}>End conversation</button></div>
    {sessionId&&<small className="voice-expiry">Session {sessionId} · {model} · {voiceUsageSeconds}s total · {activeSeconds}s active · {standbySeconds}s standby · voice: {sessionVoice}</small>}
    <audio ref={audioRef} autoPlay playsInline controls className="voice-audio"/>
    <section className="voice-transcript"><h2>Live transcript</h2>{transcript.length===0?<p>Conversation text will appear here while the session is active. Transcripts are held in this page only.</p>:transcript.map(line=><article key={line.id} className={'voice-line '+line.role}><strong>{line.role==='user'?'You':'Dreypella Assistant'}</strong><p>{line.text}</p></article>)}</section>
    <footer>Ending the session waits for the provider's final usage event when available, then stops microphone tracks and closes the peer connection.</footer>
  </section>
}
