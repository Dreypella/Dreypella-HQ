import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import type { AuthenticatedUser } from '../auth/types'
import './DpnNetworkModule.css'

type Gateway={id:string;gatewayCode:string;displayName:string;regionCode:string;endpointHost:string;status:string;wireguardInterface:string|null;wireguardListenPort:number|null;tunnelNetworkCidr:string|null;lastHeartbeatAt:string|null}
type Device={id:string;userId?:string;userName?:string;deviceName:string;platform:string;publicKeyFingerprint:string;gatewayId:string|null;gatewayCode?:string|null;tunnelAddress:string|null;status:string;approvedAt:string|null;revokedAt:string|null;lastSeenAt:string|null;createdAt:string}
type Policy={id:string;policyCode:string;name:string;description:string;status:string;allowedServices:string[]|string;allowedRoutes:string[]|string;splitTunnel:boolean}
type Uplink={id:string;gatewayId:string;uplinkCode:string;displayName:string;sourceType:string;interfaceName:string;costClass:string;accessStatus:string;healthStatus:string;priority:number;metered:boolean;lastHealthCheckAt:string|null}
type Overview={gateways:Gateway[];devices:Device[];policies:Policy[];uplinks:Uplink[]}
type MyDevices={devices:Device[]}
const emptyOverview:Overview={gateways:[],devices:[],policies:[],uplinks:[]}
function readList(value:string[]|string):string[]{
  if(Array.isArray(value))return value
  try{const parsed=JSON.parse(value);return Array.isArray(parsed)?parsed:[]}catch{return []}
}
const emptyGateway={gatewayCode:'',displayName:'',regionCode:'NG-LAG',endpointHost:'',wireguardInterface:'dpn0',wireguardListenPort:'51820',serverPublicKey:'',tunnelNetworkCidr:'10.77.0.0/24'}
const emptyPolicy={policyCode:'employee-standard',name:'Employee Standard',description:'',allowedServices:'hq,connect',allowedRoutes:'10.77.0.0/24',splitTunnel:true}
const emptyUplink={gatewayId:'',uplinkCode:'',displayName:'',sourceType:'free_public_wifi',interfaceName:'wlan0',costClass:'free',termsAccepted:false,ownerPermissionConfirmed:false,metered:false}

async function api<T>(path:string,init?:RequestInit):Promise<T>{
  const response=await fetch(path,{credentials:'same-origin',headers:{Accept:'application/json','Content-Type':'application/json',...(init?.headers||{})},...init})
  if(!response.ok){const body=await response.json().catch(()=>({}));throw new Error(body.error||'DPN request failed.')}
  return response.json() as Promise<T>
}

export default function DpnNetworkModule({user}:{user:AuthenticatedUser}){
  const canRead=user.permissions.includes('dpn.read')
  const canManage=user.permissions.includes('dpn.manage')
  const [overview,setOverview]=useState<Overview>(emptyOverview)
  const [myDevices,setMyDevices]=useState<Device[]>([])
  const [loading,setLoading]=useState(true)
  const [saving,setSaving]=useState('')
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [gatewayForm,setGatewayForm]=useState(emptyGateway)
  const [policyForm,setPolicyForm]=useState(emptyPolicy)
  const [uplinkForm,setUplinkForm]=useState(emptyUplink)
  const [deviceForm,setDeviceForm]=useState({deviceName:'',platform:'android',publicKey:''})
  const [approvalForms,setApprovalForms]=useState<Record<string,{gatewayId:string;policyId:string;tunnelAddress:string;reason:string}>>({})
  const [revokeReasons,setRevokeReasons]=useState<Record<string,string>>({})

  const refresh=useCallback(async()=>{
    if(canRead){
      const data=await api<Overview>('/api/dpn')
      setOverview(data)
      setMyDevices(data.devices.filter(device=>device.userId===user.id))
    }else{
      const data=await api<MyDevices>('/api/dpn/my-devices')
      setMyDevices(data.devices)
      setOverview(emptyOverview)
    }
  },[canRead,user.id])

  useEffect(()=>{
    let alive=true
    setLoading(true);setError('')
    refresh().catch(cause=>{if(alive)setError(cause instanceof Error?cause.message:'Unable to load DPN records.')})
      .finally(()=>{if(alive)setLoading(false)})
    return()=>{alive=false}
  },[refresh])

  async function run(key:string,action:()=>Promise<unknown>,message:string){
    setSaving(key);setError('');setNotice('')
    try{await action();await refresh();setNotice(message)}
    catch(cause){setError(cause instanceof Error?cause.message:'DPN operation failed.')}
    finally{setSaving('')}
  }

  async function submitGateway(event:FormEvent){
    event.preventDefault()
    await run('gateway',async()=>{
      await api('/api/dpn/gateways',{method:'POST',body:JSON.stringify({...gatewayForm,wireguardListenPort:Number(gatewayForm.wireguardListenPort)})})
      setGatewayForm(emptyGateway)
    },'Gateway registered. Configure and test its dedicated WireGuard interface on the host before enabling the agent.')
  }
  async function submitPolicy(event:FormEvent){
    event.preventDefault()
    await run('policy',async()=>{
      await api('/api/dpn/policies',{method:'POST',body:JSON.stringify({...policyForm,allowedServices:policyForm.allowedServices.split(',').map(v=>v.trim()).filter(Boolean),allowedRoutes:policyForm.allowedRoutes.split(',').map(v=>v.trim()).filter(Boolean)})})
      setPolicyForm(emptyPolicy)
    },'Access policy saved in draft state. Activate it after reviewing its routes and services.')
  }
  async function activatePolicy(id:string){
    await run('policy:'+id,()=>api('/api/dpn/policies/'+encodeURIComponent(id)+'/activate',{method:'POST',body:'{}'}),'DPN access policy activated.')
  }
  async function submitDevice(event:FormEvent){
    event.preventDefault()
    await run('device',async()=>{
      await api('/api/dpn/devices',{method:'POST',body:JSON.stringify(deviceForm)})
      setDeviceForm({deviceName:'',platform:'android',publicKey:''})
    },'Device enrolment submitted. An authorized administrator must approve it before network access is granted.')
  }
  async function approveDevice(device:Device){
    const form=approvalForms[device.id]
    if(!form?.gatewayId||!form.policyId||!form.tunnelAddress||!form.reason.trim())return
    await run('approve:'+device.id,()=>api('/api/dpn/devices/'+encodeURIComponent(device.id)+'/approve',{method:'POST',body:JSON.stringify(form)}),'Device approved and assigned an active access policy.')
  }
  async function revokeDevice(device:Device){
    const reason=revokeReasons[device.id]||''
    if(!reason.trim())return
    await run('revoke:'+device.id,()=>api('/api/dpn/devices/'+encodeURIComponent(device.id)+'/revoke',{method:'POST',body:JSON.stringify({reason})}),'Device access revoked. The gateway agent will remove its peer on reconciliation.')
  }
  async function submitUplink(event:FormEvent){
    event.preventDefault()
    await run('uplink',async()=>{
      await api('/api/dpn/gateways/'+encodeURIComponent(uplinkForm.gatewayId)+'/uplinks',{method:'POST',body:JSON.stringify({...uplinkForm,gatewayId:undefined})})
      setUplinkForm(emptyUplink)
    },'Authorized uplink registered. Health checks will detect connectivity and captive-portal requirements.')
  }

  const pendingDevices=overview.devices.filter(device=>['pending','blocked'].includes(device.status))
  const activeDevices=overview.devices.filter(device=>device.status==='approved')
  const freeUplinkCount=overview.uplinks.filter(uplink=>uplink.costClass==='free'&&uplink.accessStatus==='authorized').length
  const ownerPermissionRequired=['institution_wifi','employee_authorized'].includes(uplinkForm.sourceType)

  return <section className="dpn-module">
    <header className="dpn-heading"><div><span className="dpn-eyebrow">DREYPELLA PRIVATE NETWORK</span><h1>Private Network</h1><p>Secure employee connectivity through approved gateways and lawful internet uplinks.</p></div><button className="dpn-refresh" onClick={()=>void refresh()} disabled={loading||!!saving}>Refresh</button></header>
    <div className="dpn-notice"><strong>Free network access is possible.</strong> Public, community and institution Wi-Fi can be used where its terms and owner permissions allow it. DPN does not bypass captive portals or carrier billing; zero-rated mobile data still needs carrier-side sponsorship.</div>
    {error&&<div className="dpn-alert error" role="alert">{error}</div>}
    {notice&&<div className="dpn-alert success" role="status">{notice}</div>}
    {loading?<div className="dpn-panel">Loading network records…</div>:<>
      {canRead&&<div className="dpn-stats">
        <article><span>Gateways</span><strong>{overview.gateways.length}</strong></article>
        <article><span>Approved devices</span><strong>{activeDevices.length}</strong></article>
        <article><span>Pending enrolments</span><strong>{pendingDevices.length}</strong></article>
        <article><span>Authorized free uplinks</span><strong>{freeUplinkCount}</strong></article>
      </div>}
      <section className="dpn-panel">
        <div className="dpn-section-head"><div><h2>My devices</h2><p>Enroll a device using its public WireGuard key. Never paste or upload its private key.</p></div></div>
        {myDevices.length===0?<p className="dpn-empty">No devices have been enrolled under your account.</p>:<div className="dpn-device-list">{myDevices.map(device=><article key={device.id}><div><strong>{device.deviceName}</strong><small>{device.platform} · {device.status} · {device.gatewayCode||'Gateway not assigned'}</small><code>{device.publicKeyFingerprint}</code></div><span className={'dpn-status '+device.status}>{device.status.replaceAll('_',' ')}</span></article>)}</div>}
        <form className="dpn-form" onSubmit={submitDevice}>
          <label>Device name<input required maxLength={120} value={deviceForm.deviceName} onChange={e=>setDeviceForm(v=>({...v,deviceName:e.target.value}))} placeholder="My Android phone"/></label>
          <label>Platform<select value={deviceForm.platform} onChange={e=>setDeviceForm(v=>({...v,platform:e.target.value}))}>{['android','ios','windows','macos','linux','other'].map(v=><option key={v}>{v}</option>)}</select></label>
          <label className="wide">WireGuard public key<input required value={deviceForm.publicKey} onChange={e=>setDeviceForm(v=>({...v,publicKey:e.target.value.trim()}))} placeholder="Paste the 44-character public key from your WireGuard client"/></label>
          <button disabled={!!saving||!deviceForm.deviceName.trim()||!deviceForm.publicKey.trim()}>{saving==='device'?'Submitting…':'Request device access'}</button>
        </form>
      </section>

      {canRead&&<section className="dpn-panel">
        <div className="dpn-section-head"><div><h2>Network gateways</h2><p>Registered gateway hosts and their WireGuard configuration.</p></div></div>
        {overview.gateways.length===0?<p className="dpn-empty">No gateways registered yet.</p>:<div className="dpn-card-grid">{overview.gateways.map(gateway=><article key={gateway.id} className="dpn-card"><div className="dpn-card-top"><strong>{gateway.displayName}</strong><span className={'dpn-status '+gateway.status}>{gateway.status}</span></div><p>{gateway.gatewayCode} · {gateway.regionCode}</p><small>{gateway.endpointHost} · {gateway.wireguardInterface||'Interface not configured'} · {gateway.tunnelNetworkCidr||'Tunnel network pending'}</small><small>Last heartbeat: {gateway.lastHeartbeatAt?new Date(gateway.lastHeartbeatAt).toLocaleString():'Not yet reported'}</small></article>)}</div>}
      </section>}

      {canRead&&<section className="dpn-panel">
        <div className="dpn-section-head"><div><h2>Access policies</h2><p>Approved devices require an active policy grant.</p></div></div>
        {overview.policies.length===0?<p className="dpn-empty">No access policies configured.</p>:<div className="dpn-device-list">{overview.policies.map(policy=><article key={policy.id}><div><strong>{policy.name}</strong><small>{policy.policyCode} · {policy.splitTunnel?'Split tunnel':'Full tunnel'}</small><small>{readList(policy.allowedServices).join(', ')||'No services'} · {readList(policy.allowedRoutes).join(', ')||'No routes'}</small></div><span className={'dpn-status '+policy.status}>{policy.status}</span>{canManage&&policy.status==='draft'&&<button className="dpn-small-button" disabled={!!saving} onClick={()=>void activatePolicy(policy.id)}>Activate</button>}</article>)}</div>}
      </section>}

      {canRead&&<section className="dpn-panel">
        <div className="dpn-section-head"><div><h2>Device approvals</h2><p>Only devices with an active policy and an address inside the gateway tunnel network are admitted.</p></div></div>
        {overview.devices.length===0?<p className="dpn-empty">No enrolled devices.</p>:<div className="dpn-device-list">{overview.devices.map(device=><article key={device.id} className="dpn-device-approval"><div><strong>{device.deviceName}</strong><small>{device.userName||device.userId} · {device.platform} · {device.status}</small><code>{device.publicKeyFingerprint}</code>{device.tunnelAddress&&<small>{device.tunnelAddress}</small>}</div>
          <span className={'dpn-status '+device.status}>{device.status}</span>
          {canManage&&['pending','blocked'].includes(device.status)&&<div className="dpn-approval-form">
            <select value={approvalForms[device.id]?.gatewayId||''} onChange={e=>setApprovalForms(v=>({...v,[device.id]:{gatewayId:e.target.value,policyId:v[device.id]?.policyId||overview.policies.find(p=>p.status==='active')?.id||'',tunnelAddress:v[device.id]?.tunnelAddress||'',reason:v[device.id]?.reason||'Approved by authorized administrator'}}))}><option value="">Choose gateway</option>{overview.gateways.filter(g=>g.status!=='retired').map(g=><option key={g.id} value={g.id}>{g.displayName}</option>)}</select>
            <select value={approvalForms[device.id]?.policyId||''} onChange={e=>setApprovalForms(v=>({...v,[device.id]:{gatewayId:v[device.id]?.gatewayId||'',policyId:e.target.value,tunnelAddress:v[device.id]?.tunnelAddress||'',reason:v[device.id]?.reason||'Approved by authorized administrator'}}))}><option value="">Choose active policy</option>{overview.policies.filter(p=>p.status==='active').map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>
            <input value={approvalForms[device.id]?.tunnelAddress||''} onChange={e=>setApprovalForms(v=>({...v,[device.id]:{gatewayId:v[device.id]?.gatewayId||'',policyId:v[device.id]?.policyId||'',tunnelAddress:e.target.value,reason:v[device.id]?.reason||'Approved by authorized administrator'}}))} placeholder="10.77.0.2/32"/>
            <button disabled={!!saving||!approvalForms[device.id]?.gatewayId||!approvalForms[device.id]?.policyId||!approvalForms[device.id]?.tunnelAddress} onClick={()=>void approveDevice(device)}>Approve</button>
          </div>}
          {canManage&&device.status==='approved'&&<div className="dpn-approval-form"><input value={revokeReasons[device.id]||''} onChange={e=>setRevokeReasons(v=>({...v,[device.id]:e.target.value}))} placeholder="Reason for revoking access"/><button className="danger" disabled={!!saving||!revokeReasons[device.id]?.trim()} onClick={()=>void revokeDevice(device)}>Revoke</button></div>}
        </article>)}</div>}
      </section>}

      {canRead&&<section className="dpn-panel">
        <div className="dpn-section-head"><div><h2>Internet uplinks</h2><p>Only networks with recorded terms and required owner permission are probed.</p></div></div>
        {overview.uplinks.length===0?<p className="dpn-empty">No authorized uplinks registered.</p>:<div className="dpn-device-list">{overview.uplinks.map(uplink=><article key={uplink.id}><div><strong>{uplink.displayName}</strong><small>{uplink.sourceType.replaceAll('_',' ')} · {uplink.interfaceName} · {uplink.costClass}</small><small>Last check: {uplink.lastHealthCheckAt?new Date(uplink.lastHealthCheckAt).toLocaleString():'Not checked yet'}</small></div><span className={'dpn-status '+uplink.healthStatus}>{uplink.healthStatus}</span><span className={'dpn-status '+uplink.accessStatus}>{uplink.accessStatus}</span></article>)}</div>}
      </section>}

      {canManage&&<section className="dpn-manage-grid">
        <form className="dpn-panel dpn-form-panel" onSubmit={submitGateway}><h2>Register gateway</h2><p>Store public metadata only. The gateway private key stays on the host.</p>
          {([['gatewayCode','Gateway code'],['displayName','Display name'],['regionCode','Region'],['endpointHost','Public endpoint'],['wireguardInterface','Dedicated WireGuard interface'],['wireguardListenPort','Listen port'],['serverPublicKey','Server public key'],['tunnelNetworkCidr','Tunnel network CIDR']] as const).map(([key,label])=><label key={key}>{label}<input required value={gatewayForm[key]} onChange={e=>setGatewayForm(v=>({...v,[key]:e.target.value}))}/></label>)}
          <button disabled={!!saving}>{saving==='gateway'?'Saving…':'Register gateway'}</button>
        </form>
        <form className="dpn-panel dpn-form-panel" onSubmit={submitPolicy}><h2>Create access policy</h2><p>Use explicit service names and network routes. New policies start as drafts.</p>
          <label>Policy code<input required value={policyForm.policyCode} onChange={e=>setPolicyForm(v=>({...v,policyCode:e.target.value}))}/></label>
          <label>Name<input required value={policyForm.name} onChange={e=>setPolicyForm(v=>({...v,name:e.target.value}))}/></label>
          <label>Description<input value={policyForm.description} onChange={e=>setPolicyForm(v=>({...v,description:e.target.value}))}/></label>
          <label>Allowed services<input value={policyForm.allowedServices} onChange={e=>setPolicyForm(v=>({...v,allowedServices:e.target.value}))}/></label>
          <label>Allowed routes<input value={policyForm.allowedRoutes} onChange={e=>setPolicyForm(v=>({...v,allowedRoutes:e.target.value}))}/></label>
          <label className="dpn-check"><input type="checkbox" checked={policyForm.splitTunnel} onChange={e=>setPolicyForm(v=>({...v,splitTunnel:e.target.checked}))}/> Split tunnel</label>
          <button disabled={!!saving}>{saving==='policy'?'Saving…':'Create policy'}</button>
        </form>
        <form className="dpn-panel dpn-form-panel" onSubmit={submitUplink}><h2>Register lawful uplink</h2><p>Free public Wi-Fi is valid when its terms permit the gateway's use.</p>
          <label>Gateway<select required value={uplinkForm.gatewayId||''} onChange={e=>setUplinkForm(v=>({...v,gatewayId:e.target.value}))}><option value="">Choose gateway</option>{overview.gateways.filter(g=>g.status!=='retired').map(g=><option key={g.id} value={g.id}>{g.displayName}</option>)}</select></label>
          <label>Uplink code<input required value={uplinkForm.uplinkCode} onChange={e=>setUplinkForm(v=>({...v,uplinkCode:e.target.value}))}/></label>
          <label>Name<input required value={uplinkForm.displayName} onChange={e=>setUplinkForm(v=>({...v,displayName:e.target.value}))}/></label>
          <label>Source type<select value={uplinkForm.sourceType} onChange={e=>setUplinkForm(v=>({...v,sourceType:e.target.value}))}>{['free_public_wifi','community_network','institution_wifi','employee_authorized','company_funded_mobile','carrier_sponsored','other_authorized'].map(v=><option key={v} value={v}>{v.replaceAll('_',' ')}</option>)}</select></label>
          <label>Interface<input required value={uplinkForm.interfaceName} onChange={e=>setUplinkForm(v=>({...v,interfaceName:e.target.value}))}/></label>
          <label>Cost class<select value={uplinkForm.costClass} onChange={e=>setUplinkForm(v=>({...v,costClass:e.target.value}))}>{['free','employee_paid','company_paid','sponsored','unknown'].map(v=><option key={v} value={v}>{v.replaceAll('_',' ')}</option>)}</select></label>
          <label className="dpn-check"><input type="checkbox" checked={uplinkForm.termsAccepted} onChange={e=>setUplinkForm(v=>({...v,termsAccepted:e.target.checked}))}/> I confirm the network terms permit this use</label>
          {ownerPermissionRequired&&<label className="dpn-check"><input type="checkbox" checked={uplinkForm.ownerPermissionConfirmed} onChange={e=>setUplinkForm(v=>({...v,ownerPermissionConfirmed:e.target.checked}))}/> Network owner permission is confirmed</label>}
          <label className="dpn-check"><input type="checkbox" checked={uplinkForm.metered} onChange={e=>setUplinkForm(v=>({...v,metered:e.target.checked}))}/> Metered / usage charged</label>
          <button disabled={!!saving||!uplinkForm.gatewayId||!uplinkForm.termsAccepted||(ownerPermissionRequired&&!uplinkForm.ownerPermissionConfirmed)}>{saving==='uplink'?'Saving…':'Register uplink'}</button>
        </form>
      </section>}
    </>}
  </section>
}
