import { GitHubIcon } from '../../components/GitHubIcon';
import { GoogleIcon } from '../../components/GoogleIcon';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Confirmation } from '../../app/workspace/foundation';
import { humanError, request } from '../client';
import type { AccountSecurity, AccountSecurityNotice, AuthProvider, ProfileSetup } from '../../../shared/types';

type SecurityArea='identity'|'contact'|'providers'|'factor'|'sessions';
const base='/account/security';
const label={google:'Google',github:'GitHub'} as const;
const shortDate=(value:number|string)=>new Date(value).toLocaleString();
const codeField=(name='code')=><label>Authenticator or recovery code<input name={name} autoComplete="one-time-code" maxLength={35} required/></label>;

export function PhoneStatus({phone}: {phone:ProfileSetup}) {
  return <span>{phone.verifiedAt?<>Phone verified · {phone.masked} · <time dateTime={phone.verifiedAt}>{shortDate(phone.verifiedAt)}</time></>:
    phone.mode==='unavailable'?'Phone verification is unavailable.':'Phone not verified.'}</span>;
}

export function SecuritySettings({state,email,reload,phone,phoneError,password,area:section}: {
  state:AccountSecurity;email:string;reload:()=>void;phone:ProfileSetup|undefined;phoneError:string;password:ReactNode;area:string;
}) {
  const [busy,setBusy]=useState(false);
  const [firebase,setFirebase]=useState<{
    popup:(provider:AuthProvider)=>Promise<{idToken:string}>;
    link:(original:AuthProvider,target:AuthProvider)=>Promise<{cancel:()=>Promise<void>;finish:()=>Promise<void>}>;
    explain:(error:unknown)=>string;
  }>();
  const [linking,setLinking]=useState<{provider:AuthProvider;cancel:()=>Promise<void>;finish:()=>Promise<void>}>();
  useEffect(()=>{
    if(!state.firebaseLive||!state.providers.length)return;
    let current=true;
    void import('./firebase-popup').then(async sdk=>{
      const auth=await sdk.prepareFirebasePopup();
      if(current)setFirebase({popup:provider=>sdk.firebasePopup(auth,provider),link:(from,to)=>sdk.beginFirebaseLink(auth,from,to),explain:sdk.firebasePopupError});
    }).catch(()=>{});
    return ()=>{current=false;};
  },[state.firebaseLive,state.providers.length]);
  useEffect(()=>()=>{if(linking)void linking.cancel().catch(()=>{});},[linking]);
  const [area,setArea]=useState<SecurityArea>('identity');
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [enroll,setEnroll]=useState<{secret:string;qr:string;enrollment:string}|null>(null);
  const [codes,setCodes]=useState<string[]>([]);
  const [confirmation,setConfirmation]=useState<'disable'|'recovery'|'others'|null>(null);
  const location=useLocation();
  const navigate=useNavigate();
  const outcome=(location.state as {oauthNotice?:AccountSecurityNotice}|null)?.oauthNotice;
  const noticeRef=useRef<HTMLParagraphElement>(null);
  useEffect(()=>{noticeRef.current?.focus();},[outcome]);
  const providerName=outcome&&label[outcome.provider];
  const noticeError=outcome&&(outcome.error||(outcome.operation==='link'&&!state.providers.includes(outcome.provider)
    ? 'The connection could not be confirmed. Confirm your identity and try again.'
    : ''));
  const notice=outcome&&(noticeError
    ? (outcome.operation==='link'?providerName+' could not be connected. ':'Identity confirmation could not finish. ')+noticeError
    : outcome.operation==='link'?providerName+' is now connected.':'Identity confirmed with '+providerName+'.');

  function feedback(at:SecurityArea) {
    if(at!==area)return null;
    return error?<p className="cs-management-feedback" data-state="error" role="alert">{error}</p>
      :message?<p className="cs-management-feedback" role="status">{message}</p>:null;
  }
  async function run(work:()=>Promise<void>,at:SecurityArea='identity') {
    if(busy)return;
    if(outcome)navigate(location.pathname+location.search+location.hash,{replace:true});
    setBusy(true);setArea(at);setError('');setMessage('');
    try {await work();}
    catch(error){setError(humanError(error));}
    finally{setBusy(false);}
  }
  const post=<T,>(path:string,data:unknown={})=>request<T>(base+path,{method:'POST',data});
  function mutate(path:string,data:unknown,message:string,at:SecurityArea) {
    void run(async()=>{await post(path,data);setMessage(message);reload();},at);
  }
  function reauthenticate(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=event.currentTarget;
    const data=Object.fromEntries(new FormData(form));
    void run(async()=>{
      await post('/reauth',{...data,code:typeof data.code==='string'?data.code.trim():undefined});form.reset();
      setMessage('Identity confirmed. Continue with your security change.');reload();
    });
  }
  function providerAuth(provider:AuthProvider,mode:'link'|'reauth',form?:HTMLFormElement|null) {
    const code=form ? new FormData(form).get('code') : null;
    if(mode==='reauth'&&state.totpEnabled&&typeof code==='string'&&!code.trim()){
      setArea('identity');setMessage('');setError('Enter an authenticator or recovery code.');return;
    }
    void run(async()=>{
      if(state.firebaseLive){
        if(!firebase)throw new Error('Use an existing connected sign-in provider to continue.');
        if(mode==='reauth'){
          const proof=await firebase.popup(provider).catch(error=>{throw new Error(firebase.explain(error));});
          await request('/firebase/reauth-provider',{method:'POST',data:{idToken:proof.idToken,code:typeof code==='string'?code.trim():undefined}});
          setMessage('Identity confirmed. Continue with your security change.');reload();
        }else{
          const original=state.providers.find(existing=>existing!==provider);
          if(!original)throw new Error('Sign in with an existing provider before linking another.');
          const link=await firebase.link(original,provider).catch(error=>{
            if((error as {code?:unknown})?.code)throw new Error(firebase.explain(error));
            throw error;
          });
          setLinking({provider,...link});
        }
        return;
      }
      const result=await request<{authorizationUrl:string}>('/oauth/'+provider+'/start',{method:'POST',data:{
        mode,code:typeof code==='string'?code.trim():undefined,returnTo:'/app/settings',
      }});
      window.location.assign(result.authorizationUrl);
    },mode==='link'?'providers':'identity');
  }

  function enable(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!enroll)return;
    const code=new FormData(event.currentTarget).get('code');
    void run(async()=>{
      const result=await post<{recovery:string[]}>('/totp/enable',{enrollment:enroll.enrollment,code});
      setEnroll(null);setCodes(result.recovery);setMessage('Two-factor authentication enabled. Other sessions have ended.');reload();
    },'factor');
  }
  function confirm() {
    if(confirmation==='recovery') {
      void run(async()=>{
        const result=await post<{recovery:string[]}>('/totp/recovery');
        setCodes(result.recovery);setConfirmation(null);setMessage('Old recovery codes were invalidated.');reload();
      },'factor');
    } else if(confirmation) {
      void run(async()=>{
        await post(confirmation==='disable'?'/totp/disable':'/sessions/revoke-others');
        setCodes([]);setConfirmation(null);
        setMessage(confirmation==='disable'?'Two-factor authentication disabled. Other sessions have ended.':'Other sessions have ended.');
        reload();
      },confirmation==='disable'?'factor':'sessions');
    }
  }

  const focused=['email-and-phone','sign-in-accounts','two-factor','active-sessions','policy','security-activity'].includes(section);
  const hidden=(id:string)=>focused&&section!==id;
  return <section aria-labelledby="account-security">
    <header className="cs-security-intro"><h2 id="account-security" tabIndex={-1}>Account security</h2>
      <p>Manage sign-in methods, recovery and sessions for your personal account.</p></header>
    {notice&&<p ref={noticeRef} tabIndex={-1} className="cs-management-feedback" data-state={noticeError?'error':undefined} role={noticeError?'alert':'status'}>{notice}</p>}
    <section className="cs-security-section" aria-labelledby="cs-confirm-identity"><h3 id="cs-confirm-identity">Confirm your identity</h3>
      <p>{state.recent?'Recent authentication is active for up to five minutes.':'Confirm your identity to change sensitive security settings.'}</p>
      {state.hasPassword?
        <form className="cs-account-form cs-management-form" aria-label="Confirm identity" onSubmit={reauthenticate}>
          <div className="cs-management-fields">
            <label>Confirm current password<input name="password" type="password" autoComplete="current-password" required maxLength={128}/></label>
            {state.totpEnabled&&codeField()}
          </div>
          <div><button type="submit" className="cs-button" disabled={busy}>Confirm identity</button></div>
        </form>:
        <form className="cs-account-form cs-management-form" aria-label="Confirm provider identity" onSubmit={event=>event.preventDefault()}>
          {state.totpEnabled&&codeField()}
          <div className="cs-management-actions">{state.providers.map(provider=><button key={provider} type="button" className="cs-button" disabled={busy||!state[provider]||(state.firebaseLive&&!firebase)}
            onClick={event=>providerAuth(provider,'reauth',event.currentTarget.form)}>Confirm identity with {label[provider]}</button>)}</div>
        </form>}
      {feedback('identity')}
    </section>
    <div hidden={focused}>{password}</div>
    <section className="cs-security-section" hidden={hidden('email-and-phone')} aria-labelledby="email-and-phone"><h3 id="email-and-phone" tabIndex={-1}>Email and phone</h3>
      <dl className="cs-account-ledger">
        <div><dt>Email address</dt><dd>{email}<small>{state.emailVerifiedAt?'Verified on '+shortDate(state.emailVerifiedAt):'Unverified email address.'}</small>
          {!state.emailVerifiedAt&&(state.email?<button className="cs-button" type="button" disabled={busy} onClick={()=>void run(async()=>{
            await request('/email/resend',{method:'POST',data:{email}});setMessage('If eligible, a verification code and link will be sent.');
          },'contact')}>Send verification email</button>:<small>Email delivery is unconfigured.</small>)}
          {!state.emailVerifiedAt&&state.email&&<Link className="cs-management-link" to="/auth/verify-email?return=%2Fapp%2Fsettings%23email-and-phone">Enter verification code</Link>}</dd></div>
        <div><dt>Private phone</dt><dd>{phone?<PhoneStatus phone={phone}/>:phoneError||'Loading phone verification…'}
          <Link className="cs-management-link" to="/app/complete-profile">Profile and phone verification</Link></dd></div>
      </dl>
      {feedback('contact')}
    </section>
    <section className="cs-security-section" hidden={hidden('sign-in-accounts')} aria-labelledby="sign-in-accounts"><h3 id="sign-in-accounts" tabIndex={-1}>Connected sign-in accounts</h3>
      <p>These identities are used for account sign-in. Manage repository access in <Link to="/app/integrations">Integrations</Link>.</p>
      <ul className="cs-core-rows cs-management-rows">{(['google','github'] as const).map(provider=>{
        const linked=state.providers.includes(provider);
        const alternate=state.hasPassword||state.providers.some(other=>other!==provider&&state[other]);
        return <li key={provider} className="cs-core-row"><span className="cs-managed-identity"><span className="cs-account-avatar" aria-hidden="true">
          {provider==='github'?<GitHubIcon size={17}/>:<GoogleIcon/>}</span>
          <strong>{label[provider]}<small>{linked?'Connected':state[provider]?'Not connected':'Setup required'}</small></strong>
        </span>
          {linked?<button className="cs-button" disabled={busy||!state.recent||!alternate||state.firebaseLive} onClick={()=>mutate('/unlink',{provider},label[provider]+' disconnected.','providers')}>Disconnect {label[provider]}</button>
            :<button className="cs-button" disabled={busy||!state.recent||!state[provider]||!!linking||(state.firebaseLive&&!firebase)} onClick={()=>providerAuth(provider,'link')}>Connect {label[provider]}</button>}
        </li>;
      })}</ul>
      {linking&&<div className="cs-management-actions">
        <button type="button" className="cs-button" disabled={busy} onClick={()=>void run(async()=>{
          try{await linking.finish();setMessage(label[linking.provider]+' connected.');reload();}
          catch(error){if((error as {code?:unknown})?.code&&firebase)throw new Error(firebase.explain(error));throw error;}
          finally{setLinking(undefined);}
        },'providers')}>Confirm link to {label[linking.provider]}</button>
        <button type="button" className="cs-button" disabled={busy} onClick={()=>setLinking(undefined)}>Cancel</button>
      </div>}
      {feedback('providers')}
    </section>
    <section className="cs-security-section" hidden={hidden('two-factor')} aria-labelledby="two-factor"><h3 id="two-factor" tabIndex={-1}>Two-factor authentication</h3>
      <p>{state.totpEnabled?'Authenticator enabled. An authenticator or recovery code is required at sign-in.':
        state.totp?'Add a second factor with a standard authenticator app.':'Authenticator enrollment is unconfigured.'}</p>
      {!state.totpEnabled&&!enroll&&<button className="cs-button" disabled={busy||!state.recent||!state.totp} onClick={()=>void run(async()=>{
        setEnroll(await post('/totp/enroll'));
      },'factor')}>Set up authenticator</button>}
      {enroll&&<form className="cs-account-form cs-management-form" aria-label="Authenticator enrollment" onSubmit={enable}>
        <p>Scan the QR code with your authenticator or enter the setup key manually. The key grants access to your codes. Keep it private.</p>
        <img src={enroll.qr} width={168} height={168} alt="Authenticator enrollment QR code"/>
        <label>Manual setup key<input readOnly value={enroll.secret} aria-label="Manual setup key"/></label>
        <label>Six-digit verification code<input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required/></label>
        <div className="cs-management-actions"><button className="cs-button cs-button-primary" disabled={busy}>Enable two-factor authentication</button>
          <button className="cs-button" type="button" onClick={()=>setEnroll(null)}>Cancel setup</button></div>
      </form>}
      {state.totpEnabled&&<div className="cs-management-actions">
        <button className="cs-button" disabled={busy||!state.recent} onClick={()=>setConfirmation('recovery')}>Regenerate recovery codes</button>
        <button className="cs-button" disabled={busy||!state.recent} onClick={()=>setConfirmation('disable')}>Disable two-factor authentication</button>
      </div>}
      {!!codes.length&&<section className="cs-recovery-receipt" aria-label="Recovery codes">
        <h4>Save your recovery codes</h4><p>Each code works once. Store these privately. They are displayed only after creation.</p>
        <ul aria-label="New recovery codes">{codes.map(code=><li key={code}><code>{code}</code></li>)}</ul>
        <button className="cs-button" onClick={()=>setCodes([])}>Hide recovery codes</button>
      </section>}
      {feedback('factor')}
    </section>
    <section className="cs-security-section" hidden={hidden('active-sessions')} aria-labelledby="active-sessions"><h3 id="active-sessions" tabIndex={-1}>Active sessions</h3>
      <ul className="cs-core-rows cs-management-rows">{state.sessions.map(session=><li key={session.id} className="cs-core-row">
        <strong>{session.current?'Current session':'Other session'}<small>Started {shortDate(session.created)} · Expires {shortDate(session.expires)}</small></strong>
        {!session.current&&<button className="cs-button" disabled={busy||!state.recent}
          aria-label={'Revoke session started '+shortDate(session.created)} onClick={()=>mutate('/sessions/revoke',{id:session.id},'Session revoked.','sessions')}>Revoke session</button>}
      </li>)}</ul>
      <button className="cs-button" disabled={busy||!state.recent||state.sessions.length<2} onClick={()=>setConfirmation('others')}>Sign out other sessions</button>
      {feedback('sessions')}
    </section>
    {confirmation&&<Confirmation title={confirmation==='disable'?'Disable two-factor authentication?':confirmation==='recovery'?'Replace recovery codes?':'Sign out other sessions?'}
      description={confirmation==='disable'?'Other sessions will end.':confirmation==='recovery'?'Existing recovery codes will stop working.':'The current session will remain signed in.'}
      confirmLabel="Confirm change" onConfirm={confirm} onCancel={()=>setConfirmation(null)}/>}
    <section className="cs-security-section" hidden={hidden('policy')} aria-labelledby="policy"><h3 id="policy" tabIndex={-1}>Policy acknowledgments</h3>
      <p className="cs-management-actions"><Link to="/terms">Draft evaluation terms</Link><Link to="/privacy">Draft privacy notice</Link></p>
      {state.acceptances.length?<ul className="cs-core-rows cs-management-rows">{state.acceptances.map(item=><li className="cs-core-row" key={item.terms+item.privacy}>
        <span>{item.terms===item.privacy&&item.terms==='legacy-unversioned'?'Earlier unversioned acknowledgment':item.terms+' / '+item.privacy}</span>
        <time dateTime={item.at}>{shortDate(item.at)}</time></li>)}</ul>:<p>No policy acknowledgment recorded.</p>}
    </section>
    <section className="cs-security-section" hidden={hidden('security-activity')} aria-labelledby="security-activity"><h3 id="security-activity" tabIndex={-1}>Recent security activity</h3>
      {state.activity.length?<ul className="cs-core-rows cs-management-rows">{state.activity.map(item=><li className="cs-core-row" key={item.id}>
        <span>{item.action}</span><time dateTime={item.at}>{shortDate(item.at)}</time></li>)}</ul>
        :<p>No account security activity has been recorded.</p>}
    </section>
  </section>;
}
