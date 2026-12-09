import { useEffect, useRef, useState } from 'react'
import type { AuthenticatedUser } from '../auth/types'
import './RealtimeVoiceModule.css'

type TranscriptLine={id:string;role:'user'|'assistant';text:string}
type RealtimeTokenResponse={session:{value:string;expiresAt:number;model:string;voice:string;sessionId:string|null}}

function waitForIceGatheringComplete(peer:RTCPeerConnection){
  if(peer.iceGatheringState==='complete')return Promise.resolve()
  return new Promise<void>(resolve=>{
    const finish=()=>{if(peer.iceGatheringState==='complete'){peer.removeEventListener('icegatheringstatechange',finish);clearTimeout(timeout);resolve()}}
    const timeout=setTimeout(()=>{peer.removeEventListener('icegatheringstatechange',finish);resolve()},8000)
    peer.addEventListener('icegatheringstatechange',finish)
  })
}

export default function RealtimeVoiceModule({user}:{user:AuthenticatedUser}){
  const [consented,setConsented]=useState(false)
  const [status,setStatus]=useState('Not connected')
  const [error,setError]=useState('')
  const [transcript,setTranscript]=useState<TranscriptLine[]>([])
  const [expiresAt,setExpiresAt]=useState<number|null>(null)
  const [connecting,setConnecting]=useState(false)
  const peerRef=useRef<RTCPeerConnection|null>(null)
  const channelRef=useRef<RTCDataChannel|null>(null)
  const microphoneRef=useRef<MediaStream|null>(null)
  const audioRef=useRef<HTMLAudioElement|null>(null)
  const assistantTurnRef=useRef<string|null>(null)
  const activeRef=useRef(true)

  function cleanup(){
    channelRef.current?.close();channelRef.current=null
    peerRef.current?.close();peerRef.current=null
    microphoneRef.current?.getTracks().forEach(track=>track.stop());microphoneRef.current=null
    if(audioRef.current){audioRef.current.pause();audioRef.current.srcObject=null}
    assistantTurnRef.current=null
    if(activeRef.current){setConnecting(false);setStatus('Not connected')}
  }

  useEffect(()=>()=>{activeRef.current=false;channelRef.current?.close();peerRef.current?.close();microphoneRef.current?.getTracks().forEach(track=>track.stop());if(audioRef.current)audioRef.current.srcObject=null},[])

  async function startSession(){
    if(connecting||!consented)return
    setConnecting(true);setError('');setTranscript([]);setStatus('Requesting secure session…')
    try{
      if(!navigator.mediaDevices?.getUserMedia)throw new Error('Microphone access requires HTTPS or localhost and a supported browser.')
      const tokenResponse=await fetch('/api/voice/realtime-token',{method:'POST',credentials:'same-origin',headers:{Accept:'application/json','Content-Type':'application/json'},body:'{}'})
      const tokenData=await tokenResponse.json() as RealtimeTokenResponse&{error?:string}
      if(!tokenResponse.ok||!tokenData.session?.value)throw new Error(tokenData.error||'A secure voice session could not be created.')

      const peer=new RTCPeerConnection()
      peerRef.current=peer
      peer.addEventListener('track',event=>{
        if(audioRef.current){audioRef.current.srcObject=event.streams[0];void audioRef.current.play().catch(()=>setStatus('Connected. Tap the audio player if playback is blocked.'))}
      })
      peer.addEventListener('connectionstatechange',()=>{
        if(peer.connectionState==='connected')setStatus('Connected · listening')
        if(peer.connectionState==='failed'||peer.connectionState==='disconnected'){setError('The realtime connection was interrupted.');cleanup()}
      })

      const microphone=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}})
      microphoneRef.current=microphone
      for(const track of microphone.getAudioTracks())peer.addTrack(track,microphone)

      const channel=peer.createDataChannel('oai-events')
      channelRef.current=channel
      channel.addEventListener('open',()=>setStatus('Connected · listening'))
      channel.addEventListener('message',message=>{
        let event:Record<string,unknown>
        try{event=JSON.parse(message.data) as Record<string,unknown>}catch{return}
        if(event.type==='session.created'||event.type==='session.updated')setStatus('Connected · listening')
        if(event.type==='input_audio_buffer.speech_started')setStatus('Listening to your voice…')
        if(event.type==='response.output_audio_transcript.delta'&&typeof event.delta==='string'){
          const id=assistantTurnRef.current||crypto.randomUUID();assistantTurnRef.current=id
          setTranscript(current=>{
            const last=current[current.length-1]
            if(last?.id===id)return [...current.slice(0,-1),{...last,text:last.text+event.delta as string}]
            return [...current,{id,role:'assistant',text:event.delta as string}]
          })
        }
        if(event.type==='conversation.item.input_audio_transcription.completed'&&typeof event.transcript==='string'&&event.transcript.trim()){
          setTranscript(current=>[...current,{id:crypto.randomUUID(),role:'user',text:event.transcript as string}])
        }
        if(event.type==='response.done'){assistantTurnRef.current=null;setStatus('Connected · listening')}
        if(event.type==='error'){
          const details=event.error as {message?:string}|undefined
          setError(details?.message||'Realtime voice returned an error.')
        }
      })

      setStatus('Negotiating encrypted audio connection…')
      const offer=await peer.createOffer()
      await peer.setLocalDescription(offer)
      await waitForIceGatheringComplete(peer)
      const sdpResponse=await fetch('https://api.openai.com/v1/realtime/calls?model='+encodeURIComponent(tokenData.session.model),{
        method:'POST',headers:{Authorization:'Bearer '+tokenData.session.value,'Content-Type':'application/sdp'},
        body:peer.localDescription?.sdp||offer.sdp,
      })
      const answer=await sdpResponse.text()
      if(!sdpResponse.ok)throw new Error('Realtime connection was rejected by the provider (HTTP '+sdpResponse.status+').')
      await peer.setRemoteDescription({type:'answer',sdp:answer})
      setExpiresAt(tokenData.session.expiresAt)
      setConnecting(false)
      setStatus('Connected · listening')
    }catch(e){
      setError(e instanceof Error?e.message:'Realtime voice could not be started.')
      cleanup()
    }
  }

  async function stopSession(){
    const channel=channelRef.current
    if(channel?.readyState==='open'){
      try{
        await new Promise<void>(resolve=>{
          const timeout=setTimeout(resolve,1500)
          const onMessage=(message:MessageEvent)=>{
            try{if((JSON.parse(message.data) as {type?:string}).type==='session.closed'){clearTimeout(timeout);channel.removeEventListener('message',onMessage);resolve()}}catch{}
          }
          channel.addEventListener('message',onMessage)
          channel.send(JSON.stringify({type:'session.close'}))
        })
      }catch{}
    }
    cleanup()
  }

  if(!user.permissions.includes('assistant.use'))return <section className="realtime-voice"><h1>Realtime Voice Studio</h1><p>Your account does not have permission to use the AI assistant voice service.</p></section>

  return <section className="realtime-voice">
    <header><div><span>LIVE SPEECH · WEBRTC · ENCRYPTED TRANSPORT</span><h1>Realtime Voice Studio</h1><p>Speak naturally with the Dreypella HQ assistant. Signed in as {user.displayName}. This uses live speech-to-speech rather than browser speech synthesis.</p></div><span className={status.startsWith('Connected')?'voice-connected':'voice-status'}>{status}</span></header>
    <div className="voice-consent">
      <strong>Microphone and data notice</strong>
      <p>Your microphone audio is streamed to OpenAI for real-time processing. Dreypella HQ does not store this session's audio or transcript. The provider processes data under your API project's applicable data controls, and realtime usage may incur API charges. Do not speak passwords, API keys or other credentials.</p>
      <label><input type="checkbox" checked={consented} onChange={event=>setConsented(event.target.checked)}/> I consent to stream microphone audio for this live session.</label>
    </div>
    {error&&<div className="voice-error" role="alert">{error}</div>}
    <div className="voice-controls"><button onClick={()=>void startSession()} disabled={!consented||connecting||status.startsWith('Connected')}>{connecting?'Connecting…':'Start live conversation'}</button><button className="voice-stop" onClick={()=>void stopSession()} disabled={!peerRef.current}>End conversation</button></div>
    {expiresAt&&<small className="voice-expiry">Client credential expiry: {new Date(expiresAt*1000).toLocaleTimeString()}</small>}
    <audio ref={audioRef} autoPlay playsInline controls className="voice-audio"/>
    <section className="voice-transcript"><h2>Live transcript</h2>{transcript.length===0?<p>Conversation text will appear here while the session is active. Transcripts are held in this page only.</p>:transcript.map(line=><article key={line.id} className={'voice-line '+line.role}><strong>{line.role==='user'?'You':'Dreypella Assistant'}</strong><p>{line.text}</p></article>)}</section>
    <footer>Session controls are local to this page. Ending the session stops the microphone tracks and closes the peer connection.</footer>
  </section>
}
