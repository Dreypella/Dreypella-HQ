import { useCallback,useEffect,useMemo,useState } from 'react'
import type { FormEvent } from 'react'
import type { AuthenticatedUser } from '../auth/types'
import './UserAdministrationModule.css'

type StaffUser={id:string;email:string;displayName:string;status:string;mustChangePassword:boolean;roles:string[];protected:boolean;directPermissions:string[]}
type Permission={id:string;description:string}
async function request<T>(url:string,options?:RequestInit):Promise<T>{
 const response=await fetch(url,{credentials:'same-origin',headers:{Accept:'application/json','Content-Type':'application/json',...(options?.headers||{})},...options})
 if(!response.ok){let message='The request could not be completed.';try{message=(await response.json()).error||message}catch{};throw new Error(message)}
 return response.json() as Promise<T>
}
const permissionLabel=(id:string)=>id.split('.').join(' · ').replaceAll('_',' ')
export default function UserAdministrationModule({user}:{user:AuthenticatedUser}){
 const [users,setUsers]=useState<StaffUser[]>([]),[permissions,setPermissions]=useState<Permission[]>([])
 const [selectedId,setSelectedId]=useState(''),[selectedPermissions,setSelectedPermissions]=useState<string[]>([])
 const [loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const [name,setName]=useState(''),[email,setEmail]=useState(''),[temporaryPassword,setTemporaryPassword]=useState(''),[initialPermissions,setInitialPermissions]=useState<string[]>([])
 const [permissionReason,setPermissionReason]=useState(''),[statusReason,setStatusReason]=useState('')
 const [search,setSearch]=useState(''),[statusFilter,setStatusFilter]=useState('all')
 const load=useCallback(async()=>{
  try{const [u,p]=await Promise.all([request<{users:StaffUser[]}>('/api/admin/users'),request<{permissions:Permission[]}>('/api/admin/permissions')]);setUsers(u.users);setPermissions(p.permissions)}
  catch(e){setError(e instanceof Error?e.message:'Staff records could not be loaded.')}finally{setLoading(false)}
 },[])
 useEffect(()=>{void load()},[load])
 const selected=users.find(item=>item.id===selectedId)
 const visible=useMemo(()=>users.filter(item=>(statusFilter==='all'||item.status===statusFilter)&&(item.displayName+' '+item.email+' '+item.roles.join(' ')).toLowerCase().includes(search.toLowerCase())),[users,statusFilter,search])
 function choose(item:StaffUser){setSelectedId(item.id);setSelectedPermissions(item.directPermissions);setPermissionReason('');setStatusReason('');setError('');setNotice('')}
 function togglePermission(id:string,enabled:boolean,initial=false){const setter=initial?setInitialPermissions:setSelectedPermissions;setter(current=>enabled?[...new Set([...current,id])]:current.filter(value=>value!==id))}
 async function create(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(saving)return;setSaving(true);setError('');setNotice('')
  try{const result=await request<{user:StaffUser}>('/api/admin/users',{method:'POST',body:JSON.stringify({displayName:name,email,temporaryPassword,permissions:initialPermissions})});setName('');setEmail('');setTemporaryPassword('');setInitialPermissions([]);await load();setSelectedId(result.user.id);setSelectedPermissions(result.user.directPermissions);setNotice('Staff account created. Share the temporary password securely; the user must change it at first sign-in.')}
  catch(e){setError(e instanceof Error?e.message:'Staff account could not be created.')}finally{setSaving(false)}
 }
 async function savePermissions(){
  if(!selected||saving||!permissionReason.trim())return;setSaving(true);setError('');setNotice('')
  try{await request('/api/admin/users/'+encodeURIComponent(selected.id)+'/permissions',{method:'PUT',body:JSON.stringify({permissions:selectedPermissions,reason:permissionReason})});setPermissionReason('');await load();setNotice('Staff permissions updated. The changes take effect at the next sign-in.')}
  catch(e){setError(e instanceof Error?e.message:'Permissions could not be updated.')}finally{setSaving(false)}
 }
 async function changeStatus(status:'active'|'disabled'){
  if(!selected||saving||!statusReason.trim())return;setSaving(true);setError('');setNotice('')
  try{await request('/api/admin/users/'+encodeURIComponent(selected.id)+'/status',{method:'PATCH',body:JSON.stringify({status,reason:statusReason})});setStatusReason('');await load();setNotice(status==='disabled'?'Account disabled and active sessions revoked.':'Account re-enabled.')}
  catch(e){setError(e instanceof Error?e.message:'Account status could not be changed.')}finally{setSaving(false)}
 }
 const grouped=useMemo(()=>permissions.reduce<Record<string,Permission[]>>((groups,item)=>{const group=item.id.split('.')[0]||'other';(groups[group]??=[]).push(item);return groups},{}),[permissions])
 return <div className="user-admin page-content">
  <div className="eyebrow">PEOPLE & ACCESS GOVERNANCE</div><h1>User Administration</h1>
  <p className="page-subtitle">Create staff accounts, grant individual permissions and control account access. Protected CEO and Founder Authority identities cannot be modified here.</p>
  {error&&<div className="user-admin-error" role="alert">{error}</div>}{notice&&<div className="user-admin-notice" role="status">{notice}</div>}
  <div className="user-admin-stats"><article><span>Human accounts</span><strong>{users.length}</strong></article><article><span>Active accounts</span><strong>{users.filter(item=>item.status==='active').length}</strong></article><article><span>Disabled accounts</span><strong>{users.filter(item=>item.status==='disabled').length}</strong></article><article><span>Protected identities</span><strong>{users.filter(item=>item.protected).length}</strong></article></div>
  <section className="panel user-admin-create">
   <div><h2>Create a staff account</h2><p>New accounts receive the Staff role, the permissions selected below and a mandatory first-login password change.</p></div>
   <form onSubmit={create}>
    <div className="user-admin-create-fields"><label>Full name<input value={name} onChange={e=>setName(e.target.value)} required maxLength={120}/></label><label>Email address<input type="email" value={email} onChange={e=>setEmail(e.target.value)} required maxLength={254}/></label><label>Temporary password<input type="password" value={temporaryPassword} onChange={e=>setTemporaryPassword(e.target.value)} required minLength={12} maxLength={256}/></label></div>
    <p className="user-admin-hint">Use at least 12 characters. The temporary password is never displayed again after this form is cleared. Deliver it to the employee through a secure channel; email delivery is not connected.</p>
    <details className="user-admin-permissions"><summary>Assign initial permissions ({initialPermissions.length} selected)</summary>
     {Object.entries(grouped).map(([group,items])=><fieldset key={group}><legend>{group.replaceAll('_',' ')}</legend><div className="user-admin-check-grid">{items.map(item=><label key={item.id}><input type="checkbox" checked={initialPermissions.includes(item.id)} onChange={e=>togglePermission(item.id,e.target.checked,true)}/><span><strong>{permissionLabel(item.id)}</strong><small>{item.description}</small></span></label>)}</div></fieldset>)}
    </details>
    <button disabled={saving||!name.trim()||!email.trim()||temporaryPassword.length<12}>{saving?'Creating account…':'Create staff account'}</button>
   </form>
  </section>
  <div className="user-admin-layout">
   <section className="panel user-admin-directory"><div className="user-admin-section-title"><div><h2>Account directory</h2><p>{visible.length} account(s)</p></div><button onClick={()=>{setLoading(true);void load()}} disabled={loading}>Refresh</button></div>
    <input className="user-admin-search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search name or email…"/>
    <select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="all">All account statuses</option><option value="active">Active</option><option value="disabled">Disabled</option><option value="locked">Locked</option></select>
    {loading?<p>Loading accounts…</p>:visible.length===0?<p>No accounts match this search.</p>:<div className="user-admin-list">{visible.map(item=><button className={'user-admin-person '+(selectedId===item.id?'selected':'')} key={item.id} onClick={()=>choose(item)}><span className="user-admin-avatar">{item.displayName.trim().split(/\s+/).slice(0,2).map(part=>part[0]?.toUpperCase()).join('')}</span><span className="user-admin-person-copy"><strong>{item.displayName}</strong><small>{item.email}</small><small>{item.roles.join(' · ')}</small></span><span className={'user-admin-status '+item.status}>{item.protected?'Protected':item.status}</span></button>)}</div>}
   </section>
   <section className="panel user-admin-detail"><h2>Access and account controls</h2>
    {!selected?<p>Select a staff account from the directory to review its permissions and account status.</p>:<>
     <div className="user-admin-selected"><strong>{selected.displayName}</strong><span>{selected.email}</span><small>{selected.roles.join(' · ')} · {selected.status}</small></div>
     {selected.protected?<div className="user-admin-protected">Protected identity. This account is read-only in this administration workspace.</div>:<>
      <h3>Individual permissions</h3><p>These permissions apply to this account only. Changes take effect after the user signs in again.</p>
      <div className="user-admin-check-groups">{Object.entries(grouped).map(([group,items])=><fieldset key={group}><legend>{group.replaceAll('_',' ')}</legend>{items.map(item=><label key={item.id}><input type="checkbox" checked={selectedPermissions.includes(item.id)} onChange={e=>togglePermission(item.id,e.target.checked)}/><span>{permissionLabel(item.id)}</span></label>)}</fieldset>)}</div>
      <label className="user-admin-reason">Reason for permission changes<textarea value={permissionReason} onChange={e=>setPermissionReason(e.target.value)} maxLength={1000} placeholder="Explain why this access is needed or being removed…"/></label>
      <button onClick={()=>void savePermissions()} disabled={saving||!permissionReason.trim()}>Save permissions</button>
      <div className="user-admin-status-control"><h3>Account status</h3><p>{selected.status==='disabled'?'This account is disabled. Re-enabling permits the user to sign in.':'Disabling blocks sign-in and revokes active sessions.'}</p><textarea value={statusReason} onChange={e=>setStatusReason(e.target.value)} maxLength={1000} placeholder="Reason for account status change…"/><button className={selected.status==='disabled'?'':'danger'} disabled={saving||!statusReason.trim()} onClick={()=>void changeStatus(selected.status==='disabled'?'active':'disabled')}>{selected.status==='disabled'?'Re-enable account':'Disable account'}</button></div>
     </>}
     {selected.mustChangePassword&&<p className="user-admin-hint">This account must change its temporary password before accessing HQ.</p>}
    </>}
   </section>
  </div>
  <div className="user-admin-footnote">Access grants and revocations are recorded in an immutable audit log. CEO and Founder Authority identities are protected and cannot be edited, disabled or given direct permissions through this module.</div>
 </div>
}
