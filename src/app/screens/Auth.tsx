import { ArrowRight, Check, Github, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Character, CharacterMotionButton } from '../character/Character';
import { authActivity, type Activity } from '../character/activity';
import { authPath, checkUsername, demoCode, demoEmail, demoPassword, emailAction, evaluateEligibility, finishSetup,
  normalizeUsername, onboardingStep, providerAction, safeDestination, saveEligibility, saveSetupName, signOut, stepPath, useAuth, verifyChallenge } from '../demo/auth';
import { createOrganization, savePreference } from '../demo/state';
import './auth-v21.css';

const steps = ['age', 'profile', 'username'] as const;
const forms: Record<string, [string, string, string, string]> = {
  signin:['Welcome back','Sign in to CodeSentinel','Pick up your reviews, investigations and Studio sessions where you left them.','Sign in'],
  signup:['Get started','Create your account','Set up an account to review code in your own workspace.','Create account'],
  verify:['Email verification','Check your inbox','Confirm your email address to continue account setup.','Verify email'],
  twofa:['Two-factor authentication','Enter your verification code','Enter the six-digit code from your authenticator.','Verify and continue'],
  recovery:['Account recovery','Use a recovery code','Enter one of your recovery codes to continue.','Recover access'],
  provider:['Continue with a provider','Confirm your provider identity','This preview uses a fictional provider identity. Repository authorization is a separate step.','Continue with demo identity'],
  forgot:['Account recovery','Reset your password','Enter the email you use for CodeSentinel.','Continue'],
  'reset-sent':['Account recovery','Check your inbox','Open the local password reset preview.','Open reset preview'],
  reset:['Account recovery','Set a new password','Use the demonstration password in both fields.','Finish password reset preview'],
  expired:['Session expired','Sign in again','Your demonstration session ended. Sign in to resume from where you left off.','Return to sign in'],
  reauth:['Sensitive action','Confirm it’s you','This action requires signing in again.','Return to sign in'],
  invite:['Invitation','Accept an invitation','Set up your account before choosing an organization.','Create an account'],
  age:['Account setup','Before you continue','Enter a fictional date of birth to check your eligibility for this demonstration.','Continue'],
  profile:['Account setup','Set up your profile','Choose the fictional full name that will appear across your workspace.','Continue'],
  username:['Account setup','Choose your username','Your CodeSentinel username identifies your profile and contributions.','Confirm username'],
  restricted:['Account setup','Account setup is restricted','This account cannot access a workspace under the illustrated eligibility policy.','Return to sign in'],
  github:['Workspace setup','Connect GitHub','Preview GitHub App authorization for your workspace.','Preview connection'],
  repos:['Workspace setup','Choose repositories','A repository connection is needed before selecting repositories. Your workspace is empty for now.','Continue'],
  workspace:['Workspace setup','Where will you work?','Choose a personal workspace or set up an organization.','Continue'],
  done:['Account setup complete','Your workspace is ready','Your profile is set up. You can configure repository access from the workspace.','Open workspace'],
};

function screenStep(pathname:string, required:string) {
  return pathname.startsWith('/onboarding/')?([...steps,'done'] as string[]).indexOf(required):-1;
}

export function AppWordmark({ to='/' }: {to?:string}) {
  return <Link className="cs-auth-brand" to={to} aria-label="CodeSentinel"><span aria-hidden="true"><i/><i/><i/></span>CodeSentinel</Link>;
}

export function Auth() {
  const {step}=useParams();
  const { pathname }=useLocation();
  const auth=useAuth();
  const [characterActivity,setCharacterActivity]=useState<Activity>('idle');
  const [acknowledging,setAcknowledging]=useState(false);
  const previousSetupStep=useRef(-1);
  const setupStep=screenStep(pathname,auth.account?onboardingStep(auth.account):'');
  useEffect(()=>{
    const previous=previousSetupStep.current;
    const finishedAStep=previous>=0&&setupStep>previous;
    if (setupStep>=0) previousSetupStep.current=setupStep;
    else previousSetupStep.current=-1;
    if (!finishedAStep) return;
    setAcknowledging(true);
    const timer=window.setTimeout(()=>setAcknowledging(false),1050);
    return ()=>{window.clearTimeout(timer);setAcknowledging(false);};
  },[setupStep]);
  const [query]=useSearchParams();
  const destination=safeDestination(query.get('return'));
  let screen=step ?? (pathname==='/signup'?'signup':'signin');
  let redirect:string|undefined;
  if (pathname.startsWith('/onboarding/')) {
    if (!auth.account) return <Navigate to={authPath('/signin',destination)} replace />;
    const required=onboardingStep(auth.account);
    if (screen!==required && !(required==='done' && ['done','workspace','github','repos'].includes(screen))) {
      // Guard the content immediately while keeping the editorial presenter mounted
      // during the history replacement between required setup steps.
      screen=required;
      redirect=authPath(`/onboarding/${required}`,destination);
    }
  }
  if ((screen==='verify' && auth.challenge?.kind!=='verify') || (['twofa','recovery'].includes(screen) && auth.challenge?.kind!=='twofa')) {
    return <Navigate to={auth.account?stepPath(onboardingStep(auth.account),destination):authPath('/signin',destination)} replace />;
  }
  return <AuthFrame screen={screen} destination={destination} activity={acknowledging&&['idle','attention'].includes(characterActivity)?'confirmed':characterActivity} onboarding={pathname.startsWith('/onboarding/')}>
    {redirect && <Navigate to={redirect} replace />}
    <AuthView key={screen+query.get('via')} screen={screen} destination={destination} onActivity={setCharacterActivity}/>
  </AuthFrame>;
}

function AuthFrame({screen, destination, activity, onboarding, children}: {
  screen:string; destination:string; activity:Activity; onboarding:boolean; children:ReactNode;
}) {
  const to=(path:string)=>authPath(path,destination);
  const [paused,setPaused]=useState(false);
  return <div className="cs-auth">
    <header className="cs-auth-header"><AppWordmark/><div><span>{screen==='signin'?'New to CodeSentinel?':'Already have an account?'}</span>
      <Link className="cs-auth-outline" to={to(screen==='signin'?'/signup':'/signin')}>{screen==='signin'?'Create account':'Sign in'}</Link></div></header>
    <main className="cs-auth-layout">
      <section className="cs-auth-editorial" aria-label="Secure development workspace">
        <p>Secure development workspace</p>
        <ol><li><small>01</small><span>Scanners detect.</span></li><li><small>02</small><span>Detective investigates.</span></li><li><small>03</small><span>You <u>decide.</u></span></li></ol>
        <p>CodeSentinel finds risky code in branches and pull requests with deterministic rules, helps you investigate what it found, and lets you prepare and verify changes in a local working copy.</p>
        <div className="cs-auth-character"><Character id="cs-auth-portrait" className="cs-auth-portrait" surface={onboarding?'onboarding':'auth'}
          activity={activity} paused={paused}/>
          <div><div className="cs-character-caption"><strong>Code Detective</strong>
            <CharacterMotionButton controls="cs-auth-portrait" paused={paused} onToggle={()=>setPaused(value=>!value)}/>
          </div><p>Available in your workspace</p><p>Explains findings and drafts corrections for you to review. Scanner results are separate.</p></div></div>
      </section>
      {children}
    </main>
    <footer className="cs-auth-footer"><span>© 2026 CodeSentinel</span><nav aria-label="Support">
      {[['terms','Terms'],['privacy','Privacy'],['security','Security'],['help','Help']].map(([to,title])=><Link to={`/${to}`} key={to}>{title}</Link>)}</nav></footer>
  </div>;
}


function GoogleIcon() {
  return <svg width="17" height="17" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"></path><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"></path><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"></path><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"></path></svg>;
}

const availabilityText = {
  empty:'', pending:'Checking username availability…', available:'Available in this demonstration.',
  invalid:'Use 3–39 letters or numbers, with single hyphens between them.',
  reserved:'This username is reserved by CodeSentinel.', taken:'This username is already taken.',
  error:'The availability check could not finish. Try again or use a different username.',
};
type Availability = keyof typeof availabilityText;

function AuthView({ screen, destination, onActivity }: {screen:string; destination:string; onActivity:(activity:Activity)=>void}) {
  const navigate = useNavigate();
  const [query]=useSearchParams();
  const auth=useAuth();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [focus,setFocus]=useState<'ordinary'|'password'|null>(null);
  const [confirmed,setConfirmed]=useState(false);
  useEffect(()=>{
    onActivity(authActivity(focus,busy,Boolean(error),confirmed));
  },[error,busy,focus,confirmed,onActivity]);
  const [attempt,setAttempt]=useState(0);
  const loginTimer=useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(()=>()=>clearTimeout(loginTimer.current),[]);
  const [ack,setAck]=useState(false);
  const [showPassword,setShowPassword]=useState(false);
  const [name,setName]=useState(auth.account?.suggestedName ?? '');
  const [username,setUsername]=useState('');
  const [availability,setAvailability]=useState<Availability>('empty');
  const [usernameRetry,setUsernameRetry]=useState(0);
  const [workspace,setWorkspace]=useState('personal');
  const [org,setOrg]=useState('');
  const [invite,setInvite]=useState('');
  const suggestion=auth.account?.name?.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase()
    .replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,39).replace(/-$/,'')??'';
  const setUsernameInput=(value:string)=>{
    setUsername(value);
    setAvailability(normalizeUsername(value)?'pending':'empty');
    setError('');
  };
  const provider=query.get('via')==='google' ? 'Google':'GitHub';
  const [label,title,description,button]=forms[screen] ?? ['Demonstration','Explore authentication scenarios','These accounts and codes are fictional. No provider or email service is contacted.',''];
  const step=steps.findIndex(value=>value===screen);
  const signUp=screen==='signup';
  const to=(path:string)=>authPath(path,destination);
  const go=(path:string,replace=false)=>navigate(to(path),{replace});
  function acknowledge(next:()=>void) {
    setConfirmed(true);
    loginTimer.current=setTimeout(next,360);
  }
  const forward=(value:string)=>acknowledge(()=>value==='done'?navigate(destination,{replace:true})
    : go(['verify','twofa'].includes(value)?`/auth/${value}`:`/onboarding/${value}`,true));

  useEffect(()=>{
    if (screen!=='username' || !normalizeUsername(username)) return;
    const timer=setTimeout(()=>setAvailability(checkUsername(username)),350);
    return ()=>clearTimeout(timer);
  },[screen,username,usernameRetry]);

  const privacy=<label className="cs-auth-check"><input type="checkbox" required checked={ack} onChange={event=>setAck(event.currentTarget.checked)}/>
    <span>I acknowledge the <Link to="/terms">Terms</Link> and <Link to="/privacy">Privacy notice</Link>.</span></label>;
  const emailField=<label>Email<input name="email" type="email" autoComplete="off" placeholder="name@example.test" required maxLength={60}/></label>;
  const providers=<div className="cs-auth-providers">
    <Link to={to('/auth/provider?via=github')}><Github size={17} aria-hidden="true"/>Continue with GitHub</Link>
    <Link to={to('/auth/provider?via=google')}><GoogleIcon/>Continue with Google</Link>
  </div>;
  const fields: Record<string,ReactNode> = {
    signin:<>{providers}<div className="cs-auth-divider">or use email</div>{emailField}
      <div className="cs-auth-field"><div><label htmlFor="auth-password">Password</label><Link to={to('/auth/forgot')}>Forgot password?</Link></div>
        <div className="cs-auth-password"><input id="auth-password" name="password" type={showPassword?'text':'password'} autoComplete="off" required maxLength={72}/>
          <button type="button" onClick={()=>setShowPassword(!showPassword)} aria-pressed={showPassword}>{showPassword?'Hide':'Show'}</button></div></div>
      <label className="cs-auth-check"><input name="remember" type="checkbox"/>Keep me signed in on this device for 30 days</label></>,
    signup:<>{providers}<div className="cs-auth-divider">or register with email</div>{emailField}
      <label>Password<input name="password" type="password" autoComplete="off" minLength={8} maxLength={72} required/></label>{privacy}</>,
    age:<><label>Date of birth<input name="birthdate" type="date" autoComplete="off" aria-describedby="age-note" required/></label>
      <p className="cs-auth-muted" id="age-note">Try a fictional date such as 15 May 1995. Only the result of this check is saved.</p></>,
    profile:<><label>Full name<input required name="full-name" minLength={2} maxLength={64} value={name} onChange={event=>setName(event.currentTarget.value)} autoComplete="off"/></label>
      {auth.account?.suggestedName && <p className="cs-auth-muted">Suggested by the simulated provider. You can change it here.</p>}</>,
    username:<><label>Username<input required value={username} onChange={event=>setUsernameInput(event.currentTarget.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={39} aria-describedby="username-note username-state"/></label>
      <div className="cs-auth-username"><span>@{normalizeUsername(username)||'your-username'}</span><span role="status" id="username-state" data-state={availability}>{availabilityText[availability]}</span></div>
      <p className="cs-auth-muted" id="username-note">3–39 letters or numbers. Use single hyphens between them. Usernames are lowercase.</p>
      {!username && checkUsername(suggestion)==='available' && <p className="cs-auth-muted"><button className="cs-auth-suggest" type="button" onClick={()=>setUsernameInput(suggestion)}>Use @{suggestion}</button></p>}
      {availability==='taken' && <p className="cs-auth-muted">Try <button className="cs-auth-suggest" type="button" onClick={()=>setUsernameInput(normalizeUsername(username).slice(0,34).replace(/-$/,'')+'-dev')}>@{normalizeUsername(username).slice(0,34).replace(/-$/,'')}-dev</button></p>}
      {availability==='error' && <button className="cs-auth-outline" type="button" onClick={()=>{setAvailability('pending');setUsernameRetry(value=>value+1);}}>Retry availability check</button>}</>,
    provider:<><div className="cs-auth-facts"><p><strong>{provider} demonstration</strong><span>{provider==='Google'?'Avery Chen':'Robin Vale'} · Verified fictional email</span></p><p>CodeSentinel will ask for your date of birth and your chosen username separately.</p></div>{privacy}</>,
    verify:<label>Verification code<input name="code" required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="off"/></label>,
    twofa:<label>Verification code<input name="code" required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="off"/></label>,
    recovery:<label>Recovery code<input name="code" required maxLength={24} autoComplete="off"/></label>,
    forgot:emailField,
    reset:<><label>New password<input name="password" type="password" autoComplete="off" minLength={8} maxLength={72} required/></label>
      <label>Confirm password<input name="confirm" type="password" autoComplete="off" minLength={8} maxLength={72} required/></label></>,
    'reset-sent':<p className="cs-auth-muted">The preview will not send an email.</p>,
    restricted:auth.account?.eligibility==='guardian' && <div className="cs-auth-facts">Guardian consent is required for this demonstration. The account stays pending until a consent service is available.</div>,
    github:<p className="cs-auth-facts">Sign-in identity and repository access are separate. This preview will not install an app or open GitHub.</p>,
    workspace:<><fieldset className="cs-auth-facts"><legend>Workspace type</legend>
      {[['personal','Personal workspace'],['org','Create an organization'],['join','Join an organization']].map(([value,title])=><label key={value} className="cs-auth-check">
        <input type="radio" name="workspace" checked={value===workspace} onChange={()=>setWorkspace(value!)}/>{title}</label>)}</fieldset>
      {workspace==='org' && <label>Organization name<input value={org} onChange={event=>setOrg(event.currentTarget.value)} maxLength={50} required /></label>}
      {workspace==='join' && <label>Demo invitation code<input value={invite} onChange={event=>setInvite(event.currentTarget.value.toUpperCase())} placeholder="NORTH-2Q9D" required /></label>}</>,
    done:<div className="cs-auth-facts"><Check size={16} aria-hidden="true"/>@{auth.account?.username} · Account setup complete</div>,
  };

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy||confirmed) return;
    setError('');
    const input=new FormData(event.currentTarget);
    const value=(field:string)=>String(input.get(field)??'');
    switch(screen) {
      case 'signin': case 'signup': {
        setBusy(true);
        loginTimer.current=setTimeout(()=>{
          const result=emailAction(value('email'),value('password'),signUp,input.has('remember'));
          setBusy(false);
          if (result.next) forward(result.next);
          else {
            setAttempt(current=>current+1);
            setError(attempt>=4?'Too many attempts in this form. Reopen sign-in to try again.':result.error ?? 'Sign-in is unavailable.');
          }
        },250);
        break;
      }
      case 'verify': case 'twofa': case 'recovery': {
        const next=verifyChallenge(screen==='verify'?'verify':'twofa',value('code'),screen==='recovery');
        if (next) forward(next);
        else setError('That code could not be verified. Use the code in the demonstration instructions.');
        break;
      }
      case 'provider': forward(providerAction(provider==='Google'?'google':'github')); break;
      case 'age': {
        const outcome=evaluateEligibility(value('birthdate'));
        if (!outcome) {setError('Enter a valid fictional date of birth in the past.');break;}
        saveEligibility(outcome);
        if (outcome==='eligible') forward('profile'); else go('/onboarding/restricted',true);
        break;
      }
      case 'profile': if (saveSetupName(name)) forward('username'); else setError('Enter a fictional full name, using 2–64 letters and standard name punctuation.'); break;
      case 'username': if (availability==='available' && finishSetup(username)) acknowledge(()=>go('/onboarding/done',true)); else setError('Choose an available username to continue.'); break;
      case 'forgot': if (demoEmail(value('email'))) go('/auth/reset-sent'); else setError('Use a fictional address ending in @example.test.'); break;
      case 'reset-sent': go('/auth/reset'); break;
      case 'reset': if (value('password')===demoPassword && value('confirm')===demoPassword) go('/signin?reset=1',true); else setError('Both fields must use the supplied demonstration password.'); break;
      case 'done': navigate(destination,{replace:true}); break;
      case 'invite': go('/signup'); break;
      case 'restricted': case 'expired': case 'reauth': signOut(); go('/signin',true); break;
      case 'github': savePreference('setupGitHub',true); go('/onboarding/repos'); break;
      case 'repos': go('/onboarding/workspace'); break;
      case 'workspace': {
        if (workspace==='org') {
          const slug=org.trim().toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
          if (!slug || !createOrganization(org.trim(),slug)) {setError('Choose an unused organization name.');break;}
        }
        if (workspace==='join' && (invite!=='NORTH-2Q9D' || !createOrganization('Northstar Docs','northstar',[],'Member'))) {
          setError('Use the invitation code NORTH-2Q9D for the fictional organization.');break;
        }
        go('/onboarding/done',true);
        break;
      }
      default: go('/signin');
    }
  }

  return <section className="cs-auth-sheet" aria-label="Account">
        {step>=0 && <><p className="cs-auth-step">Account setup <span>Step {step+1} of {steps.length}</span></p><progress max={steps.length} value={step+1} aria-label="Onboarding progress"/></>}
        <p className="cs-auth-label">{label}</p><h1>{screen==='provider'? `Confirm your ${provider} identity`:title}</h1><p className="cs-auth-sub">{description}</p>
        {screen==='signin' && query.get('reset') && <p role="status">Password reset preview complete.</p>}
        {screen==='demo' ? <div className="cs-auth-facts">
          <p><strong>Demo accounts</strong></p>
          <ul><li>Returning account <code>returning@example.test</code></li><li>Incomplete setup <code>incomplete@example.test</code></li>
            <li>Two-factor challenge <code>twofactor@example.test</code></li><li>Restricted account <code>restricted@example.test</code></li><li>Rate-limited sign-in <code>throttle@example.test</code></li>
            <li>Use a different <code>@example.test</code> address to register.</li></ul>
          <p>Demo password <code>{demoPassword}</code></p><p>Verification <code>{demoCode}</code> · Recovery <code>DEMO-ONLY</code></p>
          <p><Link to={to('/signin')}>Sign in</Link> · <Link to={to('/signup')}>Create account</Link></p>
        </div> : <form onSubmit={submit} aria-busy={busy} onFocusCapture={event=>{
          const field=event.target;
          setFocus(field instanceof HTMLInputElement && ['password','confirm'].includes(field.name)?'password':'ordinary');
        }} onBlurCapture={event=>{if(!event.currentTarget.contains(event.relatedTarget))setFocus(null);}}>{fields[screen]}
          {error && <p className="cs-auth-error" role="alert">{error}</p>}
          <button type="submit" className="cs-auth-submit" disabled={busy||confirmed||attempt>=5||(screen==='username'&&availability!=='available')}>{busy?'Please wait…':button}</button>
        </form>}
        <div className="cs-auth-links">
          {screen==='signin' && <><p>New here? <Link to={to('/signup')}>Create an account</Link></p>
            <p>Organization invitation? <Link to={to('/auth/invite')}>Accept invitation</Link></p>
            <Link to="/app/sample">Explore sample workspace <ArrowRight size={14} aria-hidden="true"/></Link></>}
          {screen==='twofa' && <p><Link to={to('/auth/recovery')}>Use a recovery code</Link></p>}
          {['verify','twofa','recovery'].includes(screen) && <details><summary>Demonstration code</summary><code>{screen==='recovery'?'DEMO-ONLY':demoCode}</code></details>}
          {screen==='done' && <p><Link to={to('/onboarding/github')}>Set up GitHub access</Link> · <Link to={to('/onboarding/workspace')}>Choose a workspace</Link></p>}
          {screen==='github' && <p><Link to={to('/onboarding/workspace')}>Skip GitHub connection</Link></p>}
        </div>
        <div className="cs-auth-demo"><ShieldCheck size={14} aria-hidden="true" /><span>Local demonstration. Use fictional details only. {['signin','signup','forgot','reset'].includes(screen) && <Link to={to('/auth/demo')}>Demo credentials</Link>}</span></div>
      </section>;
}
