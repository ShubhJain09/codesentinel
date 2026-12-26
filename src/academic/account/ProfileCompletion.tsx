import {ArrowRight,Check,ChevronDown,Info,Layers,LockKeyhole,Shield,Smartphone} from 'lucide-react';
import {getCountries,getCountryCallingCode,type CountryCode} from 'libphonenumber-js/max';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {Link,useNavigate,useSearchParams} from 'react-router-dom';
import {safeDestination} from '../../app/demo/auth';
import {humanError,request,useAcademic,useRemote} from '../client';
import {DigitCode,countdownLabel,useCountdown} from './DigitCode';
import {parseValidPhone} from '../../../shared/phone';
import {policies} from '../../../shared/policy';
import type {AcademicSession,ProfileSetup} from '../../../shared/types';

const path='/account/onboarding';
const regions=new Intl.DisplayNames(['en'],{type:'region'});
const flag=(country:string)=>String.fromCodePoint(...[...country].map(letter=>letter.charCodeAt(0)+127397));
const countries=getCountries().map(code=>({code,name:regions.of(code)??code,dial:getCountryCallingCode(code)}))
  .sort((a,b)=>a.name.localeCompare(b.name));
const privacyFields={termsVersion:policies.terms,privacyVersion:policies.privacy};

export function ProfileCompletion() {
  const {session,replaceSession}=useAcademic();
  const navigate=useNavigate();
  const [query]=useSearchParams();
  const [country,setCountry]=useState<CountryCode>('IN');
  const [number,setNumber]=useState('');
  const [numberTouched,setNumberTouched]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [saved,setSaved]=useState(false);
  const [changing,setChanging]=useState(false);
  const [revision,setRevision]=useState(0);
  const [accepted,setAccepted]=useState(false);
  const remote=useRemote<ProfileSetup>(path,true);
  const [updated,setUpdated]=useState<ProfileSetup>();
  const state=updated??remote.value;
  const seconds=useCountdown(state?.resendAt??null);
  const account=session.account;
  const unavailable=state?.mode==='unavailable';
  const validNumber=!!parseValidPhone(number,country);
  const canSend=validNumber&&!unavailable&&!busy&&!seconds&&state?.phase!=='sending';
  const invalidNumber=numberTouched&&!!number&&!validNumber;
  const hasCode=!changing&&!state?.verified&&(state?.phase==='code'||state?.phase==='expired');
  const verified=!changing&&!!state?.verified;
  const stepTwo=hasCode||verified;
  const canContinue=state&&(!state.required||state.verified&&state.emailVerified);
  const phoneInput=useRef<HTMLInputElement>(null);
  const stageHeading=useRef<HTMLHeadingElement>(null);
  const previousStage=useRef<string>(null);

  useEffect(()=>{
    if(!state)return;
    const nextStage=verified?'verified':hasCode?'code':'phone';
    if(previousStage.current&&previousStage.current!==nextStage) {
      if(nextStage==='phone')phoneInput.current?.focus();
      else stageHeading.current?.focus();
    }
    previousStage.current=nextStage;
  },[state,verified,hasCode]);


  function changeNumber() {
    if(state?.phoneCountry)setCountry(state.phoneCountry as CountryCode);
    setNumber('');setNumberTouched(false);setChanging(true);setError('');
  }

  async function perform(work:()=>Promise<void>) {
    if(busy)return;
    setBusy(true);setError('');
    try{await work();}catch(error){setError(humanError(error));}
    finally{setBusy(false);}
  }
  function phoneAction(action:'send'|'verify',data:Record<string,unknown>) {
    void perform(async()=>{
      const next=await request<ProfileSetup>(path+'/'+action,{method:'POST',data}).catch(error=>{
        setUpdated(undefined);remote.reload();
        throw error;
      });
      setUpdated(next);setChanging(false);setRevision(value=>value+1);
      if(action==='send'){setNumber('');setNumberTouched(false);}
    });
  }
  function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data=Object.fromEntries(new FormData(event.currentTarget));
    setSaved(false);
    void perform(async()=>{
      replaceSession(await request<AcademicSession>(path,{method:'PATCH',data}));
      setSaved(true);
    });
  }
  function finish() {
    void perform(async()=>{
      const next=await request<AcademicSession>(path+'/complete',{method:'POST',data:{accepted,...privacyFields}});
      replaceSession(next);navigate(safeDestination(query.get('return')),{replace:true});
    });
  }

  return <div className="cs-profile-setup">
    <section className="cs-setup-panel" aria-labelledby="cs-setup-title">
      <ol className="cs-setup-steps" aria-label="Phone verification progress" data-step={stepTwo?2:1}>
        <li aria-current={!stepTwo?'step':undefined} data-complete={stepTwo}>
          <span>{stepTwo?<Check size={15} aria-hidden="true"/>:1}</span>Add phone number
        </li>
        <li aria-current={stepTwo?'step':undefined}><span>{verified?<Check size={15} aria-hidden="true"/>:2}</span>Verify code</li>
      </ol>

      <header className="cs-setup-heading">
        <span className="cs-setup-device"><Smartphone size={30} strokeWidth={1.65} aria-hidden="true"/></span>
        <div>
          <h1 id="cs-setup-title">Complete your profile</h1>
          <p>Add and verify a private phone number for account security.</p>
        </div>
      </header>

      {remote.error&&<p className="cs-setup-message cs-setup-error" role="alert">{remote.error}</p>}
      {remote.loading&&<p className="cs-setup-message" role="status">Loading account setup…</p>}

      {state&&account&&<>
        {unavailable&&<p className="cs-setup-message" role="status"><Info size={19} aria-hidden="true"/>
          <span>SMS verification is unavailable in this local workspace. You can continue without adding a number.</span>
        </p>}

        {!state.emailVerified&&state.required&&<p className="cs-setup-message"><Info size={19} aria-hidden="true"/>
          <span>Verify your email to finish setup. <Link to="/auth/verify-email">Verify your email</Link>.</span>
        </p>}

        {!stepTwo&&<form id="cs-setup-phone-form" className="cs-setup-task" onSubmit={event=>{
          event.preventDefault();
          if(canSend)phoneAction('send',{phone:number,country});
        }} aria-busy={busy}>
          <label className="cs-setup-label" htmlFor="cs-setup-phone">Phone number</label>
          <div className="cs-setup-number">
            <label className="cs-setup-country">
              <span aria-hidden="true"><span className="cs-setup-flag">{flag(country)}</span> +{getCountryCallingCode(country)}
                <ChevronDown size={16} aria-hidden="true"/>
              </span>
              <select aria-label="Country calling code" value={country} disabled={unavailable||busy}
                onChange={event=>setCountry(event.currentTarget.value as CountryCode)}>
                {countries.map(item=><option key={item.code} value={item.code}>{item.name} (+{item.dial})</option>)}
              </select>
            </label>
            <input id="cs-setup-phone" ref={phoneInput} aria-describedby="cs-setup-phone-help" type="tel" autoComplete="tel-national" value={number}
              placeholder="Enter your phone number" onChange={event=>setNumber(event.currentTarget.value)} onBlur={()=>setNumberTouched(true)}
              aria-invalid={invalidNumber||undefined} maxLength={40}
              disabled={unavailable||busy} required/>
          </div>
          <p id="cs-setup-phone-help" className="cs-setup-help">{unavailable?'A six-digit code confirms this number when SMS is available.':
            invalidNumber?'Enter a valid phone number for the selected country or region.':
            'We’ll send a six-digit code to confirm this number.'}</p>
          {changing&&state.verified&&<p className="cs-setup-help"><Link to="/app/settings#account-security">Confirm your identity in Account security</Link> if prompted.</p>}
        </form>}

        {hasCode&&<form id="cs-setup-code-form" className="cs-setup-task" onSubmit={event=>{
          event.preventDefault();phoneAction('verify',{code:new FormData(event.currentTarget).get('code')});
        }} aria-busy={busy}>
          <h2 ref={stageHeading} tabIndex={-1}>Verify your phone number</h2>
          <p className="cs-setup-help">{state.phase==='expired'?'The code expired. Request a new code for':'Enter the six-digit code sent to'} <strong>{state.masked}</strong>.</p>
          <DigitCode key={revision} disabled={busy||state.phase==='expired'}/>
          <div className="cs-setup-code-links">
            <button className="cs-setup-link" type="button" disabled={busy||seconds>0} onClick={()=>phoneAction('send',{resend:true})}>
              {seconds?'Resend in '+countdownLabel(seconds):'Resend code'}
            </button>
            <button className="cs-setup-link" type="button" disabled={busy} onClick={changeNumber}>Change number</button>
          </div>
        </form>}

        {verified&&<div className="cs-setup-task cs-setup-result">
          <span className="cs-setup-verified" role="status"><Check size={16} aria-hidden="true"/>Phone verified</span>
          <h2 ref={stageHeading} tabIndex={-1}>Phone number verified</h2>
          <p className="cs-setup-help"><strong>{state.masked}</strong> is verified for your CodeSentinel account.</p>
          {!unavailable&&<button type="button" disabled={busy} className="cs-setup-link" onClick={changeNumber}>Change number</button>}
        </div>}

        {state.mode==='test'&&<p className="cs-setup-test-note">Local test adapter · reserved synthetic numbers only.</p>}
        {state.phase==='sending'&&<p className="cs-setup-help" role="status">Preparing your verification message…</p>}
        {!state.policiesAccepted&&<label className="cs-setup-consent">
          <input type="checkbox" checked={accepted} onChange={event=>setAccepted(event.currentTarget.checked)}/>
          <span>I acknowledge the <Link to="/terms" target="_blank" rel="noopener">draft Terms</Link> and <Link to="/privacy" target="_blank" rel="noopener">Privacy Notice</Link>.</span>
        </label>}
        {error&&<p className="cs-setup-message cs-setup-error" role="alert">{error}</p>}

        <div className="cs-setup-actions">
          {!stepTwo&&<button type="submit" form="cs-setup-phone-form" className="cs-setup-action"
            disabled={!canSend}>{busy?'Please wait…':seconds?'Send again in '+countdownLabel(seconds):'Send verification code'} <ArrowRight size={18} aria-hidden="true"/></button>}
          {hasCode&&<button type="submit" form="cs-setup-code-form" disabled={busy||state.phase==='expired'} className="cs-setup-action">
            {busy?'Please wait…':'Verify and continue'} <ArrowRight size={18} aria-hidden="true"/>
          </button>}
          {canContinue&&<button type="button" className={verified?'cs-setup-action':'cs-setup-action cs-setup-action-secondary'}
            disabled={busy||!state.policiesAccepted&&!accepted} onClick={finish}>{verified?'Continue to workspace':'Continue later'}
            {verified&&<ArrowRight size={18} aria-hidden="true"/>}</button>}
          {changing&&<button type="button" disabled={busy} className="cs-setup-link" onClick={()=>{setChanging(false);setError('');}}>Cancel change</button>}
          <details className="cs-setup-details">
            <summary>Profile details</summary>
            <form onSubmit={save} className="cs-setup-fields">
              <label>Display name<input name="name" required minLength={2} maxLength={80} defaultValue={account.name} autoComplete="name"/></label>
              <label>Username<input name="username" required minLength={3} maxLength={39} defaultValue={account.username} autoComplete="username"/></label>
              <label>Email address {state.emailVerified&&<span className="cs-setup-help">· Verified</span>}
                <input value={account.email} readOnly type="email"/></label>
              <button type="submit" disabled={busy} className="cs-setup-link">Save profile details</button>
              {saved&&<span className="cs-setup-saved" role="status">Profile details saved.</span>}
            </form>
          </details>
        </div>
      </>}

      <ul className="cs-setup-benefits" aria-label="About phone verification">
        <li><Shield size={23} strokeWidth={1.65} aria-hidden="true"/><div><strong>Verify ownership</strong><span>Confirms the number is yours.</span></div></li>
        <li><LockKeyhole size={23} strokeWidth={1.65} aria-hidden="true"/><div><strong>Private and secure</strong><span>Your number stays private.</span></div></li>
        <li><Layers size={23} strokeWidth={1.65} aria-hidden="true"/><div><strong>Account protection</strong><span>Works alongside authenticator 2FA.</span></div></li>
      </ul>
    </section>
  </div>;
}
