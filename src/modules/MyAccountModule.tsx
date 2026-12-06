import { useState } from 'react'
import type { FormEvent } from 'react'
import type { AuthenticatedUser } from '../auth/types'
import './MyAccountModule.css'

export default function MyAccountModule({user}:{user:AuthenticatedUser}){
 const [currentPassword,setCurrentPassword]=useState(''),[newPassword,setNewPassword]=useState(''),[confirmPassword,setConfirmPassword]=useState('')
 const [saving,setSaving]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
 async function changePassword(event:FormEvent<HTMLFormElement>){
  event.preventDefault();setError('');setNotice('')
  if(newPassword!==confirmPassword){setError('The new passwords do not match.');return}
  if(newPassword.length<12){setError('Use at least 12 characters for your new password.');return}
  setSaving(true)
  try{
   const response=await fetch('/api/auth/change-password',{method:'POST',credentials:'same-origin',headers:{Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify({currentPassword,newPassword})})
   const data=await response.json().catch(()=>({})) as {success?:boolean;error?:string}
   if(!response.ok||!data.success)throw new Error(data.error||'Your password could not be changed.')
   setCurrentPassword('');setNewPassword('');setConfirmPassword('');setNotice('Your password has been changed. Other active sessions have been signed out.')
  }catch(e){setError(e instanceof Error?e.message:'Password change failed.')}finally{setSaving(false)}
 }
 const roleLabels=user.roles.length?user.roles.join(' · '):'No role assigned'
 const permissionGroups=user.permissions.reduce<Record<string,string[]>>((groups,permission)=>{const group=permission.split('.')[0]||'other';(groups[group]??=[]).push(permission);return groups},{})
 return <section className="my-account page-content">
  <div className="eyebrow">ACCOUNT SECURITY & ACCESS</div><h1>My Account</h1>
  <p className="page-subtitle">Review your account identity, assigned roles and access permissions. Keep your password private.</p>
  <div className="my-account-grid">
   <article className="panel my-account-profile"><div className="my-account-avatar">{user.displayName.trim().split(/\s+/).slice(0,2).map(part=>part[0]?.toUpperCase()).join('')}</div><h2>{user.displayName}</h2><p>{user.email}</p><div className="my-account-role">{roleLabels}</div><div className="my-account-stat"><span>Assigned permissions</span><strong>{user.permissions.length}</strong></div><div className="my-account-access-note">Access is controlled by your assigned role and individual permissions. Contact the Group CEO or authorised administrator if you need additional access.</div></article>
   <article className="panel my-account-password"><h2>Change password</h2><p>Use a unique password with at least 12 characters. Changing it signs out other active sessions.</p>
    {error&&<div className="my-account-error" role="alert">{error}</div>}{notice&&<div className="my-account-notice" role="status">{notice}</div>}
    <form onSubmit={changePassword}>
     <label>Current password<input type="password" autoComplete="current-password" value={currentPassword} onChange={e=>setCurrentPassword(e.target.value)} required maxLength={256}/></label>
     <label>New password<input type="password" autoComplete="new-password" value={newPassword} onChange={e=>setNewPassword(e.target.value)} required minLength={12} maxLength={256}/></label>
     <label>Confirm new password<input type="password" autoComplete="new-password" value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} required minLength={12} maxLength={256}/></label>
     <button disabled={saving||!currentPassword||newPassword.length<12||!confirmPassword}>{saving?'Updating password…':'Update password'}</button>
    </form>
   </article>
  </div>
  <article className="panel my-account-permissions"><h2>Access permissions</h2><p>These are the permissions currently available to your signed-in session.</p><div className="my-account-permission-groups">{Object.entries(permissionGroups).map(([group,items])=><section key={group}><h3>{group.replaceAll('_',' ')}</h3><ul>{items.sort().map(item=><li key={item}>{item}</li>)}</ul></section>)}</div></article>
 </section>
}
