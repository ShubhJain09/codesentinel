import { useState, type FormEvent } from 'react';
import type { AcademicSession } from '../../../shared/types';
import { humanError, request, useAcademic } from '../client';

export function PagesAuthenticator() {
  const {session,replaceSession}=useAcademic();
  const [enrollment,setEnrollment]=useState<{secret:string;qr:string}>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  async function enroll() {
    setBusy(true);setError('');
    try {
      const {secret,uri}=await request<{secret:string;uri:string}>('/account/security/totp/enroll',{method:'POST'});
      const {toDataURL}=await import('qrcode');
      setEnrollment({secret,qr:await toDataURL(uri,{width:168})});
    } catch(error) {setError(humanError(error));}
    finally {setBusy(false);}
  }
  async function enable(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code=new FormData(event.currentTarget).get('code');
    setBusy(true);setError('');
    try {
      const updated=await request<AcademicSession>('/account/security/totp/enable',{method:'POST',data:{code}});
      replaceSession(updated);
      setEnrollment(undefined);
      setMessage('Authenticator enabled.');
    } catch(error) {setError(humanError(error));}
    finally {setBusy(false);}
  }
  return <section className="cs-core-panel" id="account-security" aria-labelledby="pages-authenticator-title">
    <h2 id="pages-authenticator-title">Authenticator</h2>
    <p>{session.authenticatorEnabled?'A code from your authenticator is required at sign-in.':'Add a second factor with your authenticator app.'}</p>
    {!session.authenticatorEnabled&&!enrollment&&<button type="button" className="cs-button" disabled={busy}
      onClick={()=>void enroll()}>Set up authenticator</button>}
    {enrollment&&<form className="cs-account-form cs-management-form" aria-label="Authenticator enrollment" onSubmit={enable}>
      <p>Scan the QR code or enter the setup key in your authenticator.</p>
      <img src={enrollment.qr} width={168} height={168} alt="Authenticator enrollment QR code"/>
      <p><code aria-label="Authenticator setup key">{enrollment.secret}</code></p>
      <label>Authenticator code<input name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required/></label>
      <div className="cs-academic-controls">
        <button className="cs-button" disabled={busy}>Enable authenticator</button>
        <button className="cs-button" disabled={busy} type="button" onClick={()=>{setEnrollment(undefined);setError('');}}>Cancel</button>
      </div>
    </form>}
    {error&&<p role="alert">{error}</p>}
    {message&&<p role="status">{message}</p>}
  </section>;
}
