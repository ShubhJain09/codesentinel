import { GoogleIcon } from '../../components/GoogleIcon';
import { ArrowRight, Check, ShieldCheck } from 'lucide-react';
import { GitHubIcon } from '../../components/GitHubIcon';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Character, CharacterMotionButton } from '../character/Character';
import { authActivity, type Activity } from '../character/activity';
import { authPath, checkUsername, demoCode, demoEmail, demoPassword, emailAction, evaluateEligibility, finishSetup, leaveSample,
  normalizeUsername, onboardingStep, providerAction, safeDestination, saveEligibility, saveSetupName, signOut, stepPath, useAuth, verifyChallenge } from '../demo/auth';
import { createOrganization, savePreference } from '../demo/state';
import { CONNECTED, PAGES_CONNECTED, humanError, request, useAcademic, useRemote } from '../../academic/client';
import { DigitCode, countdownLabel, useCountdown } from '../../academic/account/DigitCode';
import { policies } from '../../../shared/policy';
import type { AcademicSession, AccountSecurityNotice, AuthProvider, EmailDelivery, OAuthSignupProfile } from '../../../shared/types';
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

export function Auth() { return CONNECTED ? <ConnectedAuth/> : <DemoAuth/>; }

function DemoAuth() {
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
    <Link to={to('/auth/provider?via=github')}><GitHubIcon size={17} aria-hidden="true"/>Continue with GitHub</Link>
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

function ConnectedAuth() {
  const {pathname}=useLocation();
  const [query]=useSearchParams();
  const navigate=useNavigate();
  const connected=useAcademic();
  const [busy,setBusy]=useState(false);
  const cloud=connected.session.security?.firebaseLive===true;
  const [popupClient,setPopupClient]=useState<{
    run:(provider:AuthProvider)=>Promise<{idToken:string;name:string;email:string;verified:boolean}>;
    explain:(error:unknown)=>string;
  }>();
  const [enrollment,setEnrollment]=useState<{idToken:string;name:string;email:string}>();
  const [verifyProvider,setVerifyProvider]=useState<string>();
  const [mailNotice,setMailNotice]=useState('');
  const hasCloudProvider=cloud&&(connected.session.security?.google||connected.session.security?.github);
  useEffect(()=>{
    if(!hasCloudProvider)return;
    let current=true;
    void import('../../academic/account/firebase-popup').then(async sdk=>{
      const auth=await sdk.prepareFirebasePopup();
      if(current)setPopupClient({run:kind=>sdk.firebasePopup(auth,kind),explain:sdk.firebasePopupError});
    }).catch(()=>{if(current)setError('Firebase sign-in could not initialize. Reload to retry.');});
    return ()=>{current=false;};
  },[hasCloudProvider]);
  useEffect(()=>{setEnrollment(undefined);setVerifyProvider(undefined);setMailNotice('');},[pathname]);
  const [error,setError]=useState('');
  const [activity,setActivity]=useState<Activity>('idle');
  const callback=pathname==='/auth/oauth-return';
  const provider=query.get('provider');
  const operation=query.get('operation');
  const securityReturn=callback&&(provider==='github'||provider==='google')&&(operation==='link'||operation==='reauth');
  const problem=query.get('problem');
  useEffect(()=>{if(callback&&connected.session.account&&(!problem||securityReturn))leaveSample();},[callback,connected.session.account,problem,securityReturn]);
  const signup=pathname==='/signup'||PAGES_CONNECTED&&!!enrollment;
  const screen=signup?'signup':'signin';
  const destination=safeDestination(query.get('return'));
  if (connected.session.account?.mustChange) {
    return pathname==='/auth/change-password'
      ? <TemporaryPassword destination={destination}/>
      : <Navigate to={authPath('/auth/change-password',destination)} replace/>;
  }
  if (securityReturn&&connected.session.account) {
    const oauthNotice:AccountSecurityNotice={provider,operation,...(problem?{error:providerProblem(problem,query.get('reason'))}:{})};
    return <Navigate to="/app/settings#account-security" state={{oauthNotice}} replace/>;
  }
  if (callback&&query.has('problem')) return <ConnectedAccountFlow key={pathname} destination={destination}/>;
  if (connected.session.account&&!['/auth/reset','/auth/verify-email'].includes(pathname)) return <Navigate to={destination} replace/>;
  if (pathname==='/auth/oauth-signup') return <ConnectedProviderSignup/>;
  if (['/auth/forgot','/auth/verify-email','/auth/reset','/auth/two-factor','/auth/oauth-return'].includes(pathname)) {
    return <ConnectedAccountFlow key={pathname} destination={destination}/>;
  }
  if (connected.session.authStep==='two-factor') return <Navigate to={authPath('/auth/two-factor',destination)} replace/>;
  if (pathname!=='/signin'&&!signup) return <Navigate to={authPath('/signin',destination)} replace/>;
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form=new FormData(event.currentTarget);
    const data={...Object.fromEntries(form),accepted:form.get('accepted')==='on',termsVersion:policies.terms,privacyVersion:policies.privacy};
    setBusy(true);setError('');
    try {
      const session=await request<AcademicSession>(enrollment?'/firebase/signup':signup?'/register':cloud||form.get('firebasePreview')==='on'?'/firebase/password':'/login',
        {method:'POST',data:enrollment?{...data,idToken:enrollment.idToken}:data});
      leaveSample();
      connected.replaceSession(session);
      const next=session.registrationRequired?'/signup':session.authStep==='verify-email'?'/auth/verify-email':session.authStep==='two-factor'?'/auth/two-factor':null;
      navigate(next?authPath(next,destination):destination,{replace:true,state:{verificationDelivery:session.verificationDelivery}});
    } catch(error) {setError(humanError(error));}
    finally {setBusy(false);}
  }
  async function startProvider(provider:AuthProvider) {
    if(busy)return;
    setError('');setMailNotice('');setVerifyProvider(undefined);setBusy(true);
    try {
      if(cloud){
        if(!popupClient)return;
        const proof=await popupClient.run(provider).catch(error=>{throw new Error(popupClient.explain(error));});
        if(!proof.email)throw new Error('Choose a provider account with an email address.');
        if(!proof.verified){setVerifyProvider(proof.idToken);return;}
        if(signup){setEnrollment(proof);return;}
        const session=await request<AcademicSession>('/firebase/exchange',{method:'POST',data:{idToken:proof.idToken}});
        if(PAGES_CONNECTED&&session.registrationRequired){setEnrollment(proof);return;}
        leaveSample();connected.replaceSession(session);
        navigate(session.authStep==='two-factor'?authPath('/auth/two-factor',destination):destination,{replace:true});
        return;
      }
      const {authorizationUrl}=await request<{authorizationUrl:string}>('/oauth/'+provider+'/start',{method:'POST',data:{
        mode:signup?'register':'login',returnTo:destination,
      }});
      window.location.assign(authorizationUrl);
    } catch(error) {setError(humanError(error));}
    finally{setBusy(false);}
  }
  async function sendProviderVerification(){
    if(!verifyProvider||busy)return;
    setBusy(true);setError('');
    try{
      await request('/firebase/verification',{method:'POST',data:{idToken:verifyProvider}});
      setMailNotice('Verification email sent. Open the link, then use the provider button again.');
      setVerifyProvider(undefined);
    }catch(error){setError(humanError(error));}
    finally{setBusy(false);}
  }
  const providerButtons=<div className="cs-auth-providers">{(['google','github'] as const).map(provider=><button key={provider} type="button"
    disabled={busy||!connected.session.security?.[provider]||(cloud&&!popupClient)} onClick={()=>void startProvider(provider)}>
    {provider==='google'?<GoogleIcon/>:<GitHubIcon size={17} aria-hidden="true"/>}
    {signup?'Continue with':'Sign in with'} {provider==='google'?'Google':'GitHub'}{connected.session.security?.[provider]?'':' (setup required)'}
  </button>)}</div>;
  return <AuthFrame screen={screen} destination={destination} activity={activity} onboarding={false}>
    <section className="cs-auth-sheet" aria-label="Account">
      <h1>{PAGES_CONNECTED&&enrollment?'Complete your registration':signup?'Create your account':'Sign in to CodeSentinel'}</h1>
      <p className="cs-auth-sub">{PAGES_CONNECTED?(signup?'Verify your identity to create a private workspace.':'Sign in to your private workspace.'):cloud?'Sign in with an approved account to access your workspace.':'Use an authorized account for this academic workspace.'}</p>
      {connected.error&&<p role="alert">{connected.error}</p>}
      {signup&&connected.session.registrationRequired&&!enrollment&&<p role="status">Confirm your credentials and finish setting up your profile.</p>}
      <form aria-busy={busy} onSubmit={submit} onFocusCapture={event=>setActivity(event.target instanceof HTMLInputElement&&event.target.name==='password'?'privacy':'attention')}
        onBlurCapture={event=>{if(!event.currentTarget.contains(event.relatedTarget))setActivity('idle');}}>
        {signup&&<>{!enrollment&&<>{providerButtons}<div className="cs-auth-divider">or register with email</div></>}
          <label>Display name<input key={enrollment?.email??'email-form'} name="name" defaultValue={enrollment?.name} required autoComplete="name" maxLength={80}/></label>
          <label>Username<input name="username" required autoComplete="username" minLength={3} maxLength={39} pattern="[a-zA-Z0-9]+(-[a-zA-Z0-9]+)*"/></label></>}
        {enrollment?<p>Creating an account for {enrollment.email}.</p>:<>
          <label>Email<input name="email" type="email" autoComplete="email" required maxLength={120}/></label>
          <label>Password<input name="password" type="password" autoComplete={signup?'new-password':'current-password'} required minLength={signup?12:1} maxLength={128}/></label>
          {!PAGES_CONNECTED&&cloud&&signup&&<p className="cs-auth-sub">Use an email address approved for this workspace.</p>}
        </>}
        {connected.session.security?.firebasePreview&&!connected.session.security.firebaseLive&&<label className="cs-auth-check"><input type="checkbox" name="firebasePreview"/><span>{signup?'Create a Firebase emulator account':'Use Firebase emulator sign-in'}</span></label>}
        {signup&&connected.session.registration==='invite'&&<label>Evaluation access code
          <input name="registrationCode" type="password" autoComplete="off" required maxLength={128}/></label>}
        {signup&&<label className="cs-auth-check"><input name="accepted" type="checkbox" required/>
          <span>I acknowledge the {!PAGES_CONNECTED&&'evaluation '}<Link to="/terms">draft terms</Link> and <Link to="/privacy">privacy notice</Link>.</span></label>}
        {verifyProvider&&<div className="cs-auth-links"><p>Verify this email before continuing with the provider.</p><button type="button" className="cs-button" disabled={busy} onClick={()=>void sendProviderVerification()}>Send verification email</button></div>}
        {mailNotice&&<p role="status">{mailNotice}</p>}
        {error&&<p className="cs-auth-error" role="alert">{error}</p>}
        <button type="submit" className="cs-auth-submit" disabled={busy||connected.pending||(PAGES_CONNECTED&&!cloud)}>{busy?'Please wait…':signup?'Create account':'Sign in'}</button>
        {!signup&&<><div className="cs-auth-divider">or use an identity provider</div>{providerButtons}</>}
      </form>
      {!signup&&<div className="cs-auth-links"><Link to={authPath('/auth/forgot',destination)}>Forgot password?</Link></div>}
      <div className="cs-auth-links"><Link to="/app/sample">Explore sample workspace <ArrowRight size={14} aria-hidden="true"/></Link></div>
      <div className="cs-auth-demo"><ShieldCheck size={14} aria-hidden="true" /><span>Server-managed account. {cloud?'Firebase manages provider verification and eligible password recovery.':connected.session.security?.email?'Email verification and password recovery are enabled.':'Email delivery is unconfigured.'}</span></div>
    </section>
  </AuthFrame>;
}

const providerProblems:Record<string,string>={
  authorization_declined:'The provider authorization was declined. Start the GitHub or Google flow again when you are ready.',
  setup_required:'The provider rejected this application’s setup. Ask the evaluation operator to check the client settings and callback URL.',
  code_invalid:'The authorization code expired or could not be verified. Start the flow again and finish in the same browser.',
  token_rejected:'The provider rejected the sign-in token before the identity could be read. Start the flow again.',
  verified_email_required:'Set a verified primary email in your provider account, then retry registration or linking.',
  account_lookup_failed:'The provider could not return your account identity. Try again. If the problem continues, contact the evaluation operator.',
  email_lookup_failed:'The provider could not return a verified email. Allow the requested email permission and retry.',
  account_unavailable:'This account cannot sign in. Contact the evaluation operator if you expected access.',
  identity_already_linked:'This provider connection is already in use. Sign in with the linked identity or manage the connection in Account security.',
  email_conflict:'An account with this email already exists. Sign in to that account first and connect the provider in Account security.',
  session_expired:'Your CodeSentinel session expired during authorization. Sign in again and retry from Account security.',
  reauth_required:'Recent authentication expired during linking. Confirm your identity in Account security and connect again.',
  identity_mismatch:'Choose the provider account already linked to this CodeSentinel account and retry.',
};
function providerProblem(problem:string|null,reason:string|null) {
  if(problem==='state')return 'This authorization request expired, was already used, or started in a different browser. Start again in the same browser.';
  if(reason&&Object.hasOwn(providerProblems,reason))return providerProblems[reason];
  return 'The provider sign-in could not be completed. Start again, or contact the evaluation operator if the problem repeats.';
}

function ConnectedProviderSignup() {
  const pending=useRemote<OAuthSignupProfile&{inviteRequired:boolean}>('/oauth/signup');
  const connected=useAcademic();
  const navigate=useNavigate();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const profile=pending.value;
  const destination=safeDestination(profile?.destination??null);
  const providerName=profile?.provider==='google'?'Google':'GitHub';
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(busy||!profile)return;
    const form=new FormData(event.currentTarget);
    setError('');setBusy(true);
    try {
      const session=await request<AcademicSession>('/oauth/signup',{method:'POST',data:{
        name:form.get('name'),username:form.get('username'),registrationCode:form.get('registrationCode'),
        accepted:form.has('accepted'),termsVersion:policies.terms,privacyVersion:policies.privacy,
      }});
      leaveSample();connected.replaceSession(session);navigate(destination,{replace:true});
    } catch(error) {setError(humanError(error));setBusy(false);}
  }
  return <AuthFrame screen="signup" destination={destination} activity="attention" onboarding={false}>
    <section className="cs-auth-sheet" aria-labelledby="provider-signup-heading">
      <h1 id="provider-signup-heading">Finish setting up your account</h1>
      {pending.loading&&<p role="status">Loading your verified provider profile…</p>}
      {pending.error&&<p className="cs-auth-error" role="alert">{pending.error}</p>}
      {profile&&<form onSubmit={submit} aria-busy={busy}>
        <p className="cs-auth-sub">Choose a CodeSentinel username to create your personal workspace.</p>
        <div className="cs-auth-provider-profile">
          {profile.avatar&&<img width={40} height={40} src={profile.avatar} alt="" referrerPolicy="no-referrer"
            onError={event=>{event.currentTarget.hidden=true;}}/>}
          <label>Verified email from {providerName}<input type="email" value={profile.email} readOnly/></label>
        </div>
        <label>Display name<input name="name" defaultValue={profile.name} autoComplete="name" required minLength={2} maxLength={80}/></label>
        <label>Username<input name="username" autoComplete="username" required minLength={3} maxLength={39} pattern="[a-zA-Z0-9]+(-[a-zA-Z0-9]+)*"/></label>
        {profile.inviteRequired&&<label>Evaluation access code<input name="registrationCode" type="password" autoComplete="off" required maxLength={128}/></label>}
        <label className="cs-auth-check"><input name="accepted" type="checkbox" required/>
          <span>I acknowledge the evaluation <Link to="/terms" target="_blank" rel="noopener">draft terms</Link> and <Link to="/privacy" target="_blank" rel="noopener">privacy notice</Link>.</span></label>
        {error&&<p className="cs-auth-error" role="alert">{error}</p>}
        <button className="cs-auth-submit" disabled={busy}>{busy?'Creating account…':'Create account'}</button>
      </form>}
      <div className="cs-auth-links"><Link to={authPath('/signin',destination)}>Back to sign in</Link></div>
    </section>
  </AuthFrame>;
}

function ConnectedAccountFlow({destination}:{destination:string}) {
  const {pathname,hash,state}=useLocation();
  const verificationDelivery=(state as {verificationDelivery?:EmailDelivery}|null)?.verificationDelivery;
  const [query]=useSearchParams();
  const connected=useAcademic();
  const navigate=useNavigate();
  const [pending,setPending]=useState(false);
  const [error,setError]=useState('');
  const [done,setDone]=useState(false);
  const [notice,setNotice]=useState('');
  const token=new URLSearchParams(hash.slice(1)).get('token');
  const callback=pathname==='/auth/oauth-return';
  const problem=callback&&query.has('problem');
  const factor=pathname==='/auth/two-factor'||(callback&&connected.session.authStep==='two-factor');
  const reset=pathname==='/auth/reset';
  const verify=pathname==='/auth/verify-email';
  const forgot=pathname==='/auth/forgot';
  const emailSetup=useRemote<{email:string|null;resendAt?:number}>(verify&&!token?'/email/setup':'');
  const [address,setAddress]=useState<string>();
  const [recovery,setRecovery]=useState(false);
  const [changing,setChanging]=useState(false);
  const [sentAt,setSentAt]=useState<number|null>(null);
  const [codeRevision,setCodeRevision]=useState(0);
  const seconds=useCountdown(sentAt??emailSetup.value?.resendAt??null);
  const email=address??emailSetup.value?.email??'';
  const emailCode=(verify&&!token||forgot&&recovery);
  const resetting=reset||forgot&&recovery;
  if(callback&&!problem&&!connected.pending&&!factor) return <Navigate to={authPath('/signin',destination)} replace/>;
  const title=problem?'Provider sign-in could not finish':factor?'Enter your verification code':resetting?'Set a new password':verify?'Verify your email':forgot?'Recover account access':'Finishing sign-in';
  async function send(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(pending)return;
    const data=Object.fromEntries(new FormData(event.currentTarget));
    setError('');setNotice('');
    if(resetting&&data.password!==data.confirm) {setError('The new passwords must match.');return;}
    setPending(true);
    try {
      if(factor) {
        const session=await request<AcademicSession>('/factor/login',{method:'POST',data:{code:String(data.code).trim()}});
        leaveSample();connected.replaceSession(session);navigate(destination,{replace:true});
      } else if(changing) {
        const result=await request<{email:string;delivery?:EmailDelivery}>('/email/setup',{method:'POST',data});
        setAddress(result.email);setChanging(false);emailSetup.reload();setCodeRevision(value=>value+1);
        if(result.delivery==='sent')setNotice('Verification email sent to the updated address.');
        else if(result.delivery==='failed')setError('The verification email could not be sent. Request another code.');
      } else if((reset||verify)&&token||emailCode) {
        const result=await request<{passwordNotice?:EmailDelivery}>(resetting?'/password/reset':'/email/verify',{
          method:'POST',data:{token,email,code:data.code,password:data.password},
        });
        if(result.passwordNotice)setNotice(result.passwordNotice==='sent'?'A password-change notice was sent.':'The password-change notice could not be sent.');
        window.history.replaceState(window.history.state,'',pathname+window.location.search);
        setDone(true);
        if(connected.session.account)await connected.refresh();
      } else {
        if(connected.session.security?.firebaseLive){
          await request('/firebase/recovery',{method:'POST',data:{email}});
          setNotice('If the address is eligible, Firebase will send a password reset link.');
          return;
        }
        await request('/password/forgot',{method:'POST',data:{email}});
        setRecovery(true);setSentAt(Date.now()+60_000);
        setNotice('If the address is eligible, check your inbox or spam folder for a code and reset link.');
      }
    } catch(error) {setError(humanError(error));}
    finally {setPending(false);}
  }
  async function resend() {
    if(pending||seconds||!email)return;
    setPending(true);setError('');setNotice('');
    try {
      await request(forgot?'/password/forgot':'/email/resend',{method:'POST',data:{email}});
      setSentAt(Date.now()+60_000);setCodeRevision(value=>value+1);
      setNotice('If the address is eligible, check your inbox or spam folder for a new code.');
    } catch(error){setError(humanError(error));}
    finally{setPending(false);}
  }
  if(connected.session.security?.firebaseLive&&(verify||forgot))return <AuthFrame screen="signin" destination={destination} activity="attention" onboarding={false}>
    <section className="cs-auth-sheet" aria-label={title}>
      <h1>{title}</h1>
      <p className="cs-auth-sub">{verify?'Open the verification link from Firebase, then return to sign in.':'Request a Firebase password reset link for your email address.'}</p>
      {verify?<button className="cs-auth-submit" type="button" disabled={pending} onClick={()=>void (async()=>{
        setPending(true);setNotice('');setError('');
        try{await request('/firebase/verification-pending',{method:'POST',data:{}});setNotice('Verification email sent.');}
        catch(error){setError(humanError(error));}finally{setPending(false);}
      })()}>Send verification email</button>:<form onSubmit={event=>void send(event)}>
        <label>Email<input name="email" type="email" required maxLength={120} value={email} onChange={event=>setAddress(event.currentTarget.value)}/></label>
        <button className="cs-auth-submit" disabled={pending}>Send reset link</button>
      </form>}
      {notice&&<p role="status">{notice}</p>}
      {error&&<p role="alert">{error}</p>}
      <div className="cs-auth-links"><Link to={authPath('/signin',destination)}>Back to sign in</Link></div>
    </section></AuthFrame>;
  return <AuthFrame screen="signin" destination={destination} activity={factor||resetting?'privacy':'attention'} onboarding={false}>
    <section className="cs-auth-sheet" aria-label={title}>
      <h1>{title}</h1>
      {problem&&<p role="alert">{providerProblem(query.get('problem'),query.get('reason'))}</p>}
      {connected.pending&&callback&&!problem&&<p role="status">Checking your sign-in…</p>}
      {factor&&<p className="cs-auth-sub">{PAGES_CONNECTED?'Use the six-digit code from your authenticator app.':'Use the six-digit code from your authenticator or an unused recovery code. If you just used the current code, wait for the next one.'}</p>}
      {verify&&!done&&<p className="cs-auth-sub">{token?'Confirm this email address to finish setting up the account.':
        verificationDelivery==='sent'?'Enter the six-digit code in your email, or open the verification link.':'Enter the six-digit code in your email, or request a new code.'}</p>}
      {verify&&!token&&!done&&verificationDelivery==='failed'&&<p role="alert">The verification email could not be sent. Use Resend code to try again.</p>}
      {forgot&&<p className="cs-auth-sub">For an organization-managed account, ask an owner to issue a new temporary password.</p>}
      {(forgot||verify&&!token)&&!done&&!connected.pending&&!connected.session.security?.email&&
        <p>Recovery email and verification delivery are unavailable for this evaluation. Contact the evaluation operator.</p>}
      {reset&&!token&&!done&&<p role="alert">This link is missing or invalid. <Link to={authPath('/auth/forgot',destination)}>Request a new link</Link>.</p>}
      {done&&<p role="status">{resetting?'Password reset. Other sessions have ended.':'Email verified. You can now sign in.'}</p>}
      {!done&&!problem&&(factor||reset&&token||verify&&token||(forgot||verify)&&connected.session.security?.email)&&
        <form key={changing?'change-email':resetting?'reset':'account'} onSubmit={event=>void send(event)} aria-busy={pending}>
          {factor?<label>{PAGES_CONNECTED?'Authenticator code':'Authenticator or recovery code'}<input name="code" autoComplete="one-time-code" maxLength={PAGES_CONNECTED?6:35} required/></label>:null}
          {changing?<><label>New email address<input name="email" type="email" autoComplete="email" required maxLength={120}/></label>
            <label>Current password<input name="password" type="password" autoComplete="current-password" required/></label></>
            :<>{(emailCode||forgot&&!recovery)&&<label>Email<input name="email" value={email} readOnly={verify&&!!emailSetup.value?.email}
              onChange={event=>setAddress(event.currentTarget.value)} type="email" autoComplete="email" required maxLength={120}/></label>}
            {emailCode&&<DigitCode key={codeRevision} disabled={pending}/>}
            {resetting&&<><label>New password<input name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={128}/></label>
              <label>Confirm new password<input name="confirm" type="password" autoComplete="new-password" required minLength={12} maxLength={128}/></label></>}</>}
          <button className="cs-auth-submit" disabled={pending}>{pending?'Please wait…':changing?'Change email':factor?'Verify and sign in':
            resetting?'Reset password':verify?'Confirm email':'Send recovery email'}</button>
          {emailCode&&<div className="cs-email-code-actions">
            {changing?<button type="button" onClick={()=>setChanging(false)}>Cancel</button>:<>
              <button type="button" disabled={pending||!email||seconds>0} onClick={()=>void resend()}>{seconds?'Resend in '+countdownLabel(seconds):'Resend code'}</button>
              {verify&&emailSetup.value?.email&&<button type="button" onClick={()=>{setChanging(true);setError('');setNotice('');}}>Change email</button>}
            </>}
          </div>}
        </form>}
      {error&&<p className="cs-auth-error" role="alert">{error}</p>}
      {notice&&<p role="status">{notice}</p>}
      <div className="cs-auth-links cs-email-auth-links">{factor?<button className="cs-auth-outline" type="button" disabled={pending} onClick={async()=>{
        setPending(true);
        try {connected.replaceSession(await request<AcademicSession>('/factor/cancel',{method:'POST'}));navigate(authPath('/signin',destination),{replace:true});}
        catch(error){setError(humanError(error));setPending(false);}
      }}>Back to sign in</button>:<Link to={problem&&connected.session.account?'/app/settings':
        authPath('/signin',query.get('reason')==='email_conflict'?'/app/settings#account-security':destination)}>
        {problem&&connected.session.account?'Back to Settings':'Back to sign in'}</Link>}<Link to="/help">Help</Link></div>
    </section>
  </AuthFrame>;
}

function TemporaryPassword({destination}:{destination:string}) {
  const {refresh,replaceSession}=useAcademic();
  const navigate=useNavigate();
  const [error,setError]=useState('');
  const [pending,setPending]=useState(false);
  async function change(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields=new FormData(event.currentTarget);
    if(fields.get('password')!==fields.get('confirm')){setError('The new passwords must match.');return;}
    setError('');setPending(true);
    try {
      await request('/password',{method:'POST',data:{previous:fields.get('previous'),password:fields.get('password'),accepted:fields.has('accepted'),termsVersion:policies.terms,privacyVersion:policies.privacy}});
      await refresh();
      navigate(destination,{replace:true});
    } catch(error) {setError(humanError(error));}
    finally {setPending(false);}
  }
  return <AuthFrame screen="signin" destination={destination} activity="privacy" onboarding={false}>
    <section className="cs-auth-sheet" aria-label="Change temporary password">
      <h1>Choose a new password</h1>
      <p className="cs-auth-sub">Replace the temporary password before entering your organization’s workspace.</p>
      <form aria-busy={pending} onSubmit={event=>void change(event)}>
        <label>Temporary password<input name="previous" type="password" autoComplete="current-password" required/></label>
        <label>New password<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required/></label>
        <label>Confirm new password<input name="confirm" type="password" autoComplete="new-password" minLength={12} maxLength={128} required/></label>
        <label className="cs-auth-check"><input name="accepted" type="checkbox" required/>
          <span>I acknowledge the <Link to="/terms">Terms</Link> and <Link to="/privacy">Privacy notice</Link>.</span></label>
        {error&&<p className="cs-auth-error" role="alert">{error}</p>}
        <button type="submit" className="cs-auth-submit" disabled={pending}>Change password</button>
        <button type="button" className="cs-auth-outline" disabled={pending} onClick={async()=>{
          try { replaceSession(await request<AcademicSession>('/logout',{method:'POST'}));navigate('/signin',{replace:true}); }
          catch(error){setError(humanError(error));}
        }}>Sign out</button>
      </form>
    </section>
  </AuthFrame>;
}
