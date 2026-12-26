import { configuredVivaProviders } from '../server/firebase/provider-config.ts';
import { digest } from '../server/db.ts';
import { normalizedEmail } from '../server/security.ts';
import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readFile, writeFile, appendFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { deleteApp } from 'firebase-admin/app';
import { parseEnv } from 'node:util';
import { detectiveConfiguration } from '../server/detective.ts';
import { githubAppConfiguration } from '../server/github-app.ts';
import { githubConfiguration } from '../server/github.ts';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { openDatabase } from '../server/db.ts';
import { liveConfiguration } from '../server/firebase/live-config.ts';
import { createOperationalStore } from '../server/firebase/operational.ts';
import { createPlatformDirectory } from '../server/firebase/platform.ts';
import { verifyVivaIdentity, vivaClaim, vivaEmail, vivaPasswordAuth } from '../server/firebase/viva-auth.ts';
import { startServer } from '../server/main.ts';

const namespace=process.env.CS_FIREBASE_VIVA_NAMESPACE??'viva-local';
if(!/^viva-(?:local|test-[a-f0-9]{12})$/.test(namespace))throw new Error('Use the isolated viva namespace.');
const approval=process.argv[2]==='--approve-firebase-oauth';
const bootstrap=process.argv[2]==='--confirm-synthetic-viva-owner';
const verifyEmail=process.argv[2]==='--confirm-synthetic-viva-email';
if(!approval&&!bootstrap&&!verifyEmail&&process.argv[2]!=='--confirm-synthetic-viva')throw new Error('Explicit viva mode confirmation is required.');
process.umask(0o077);
const root=resolve('.local/phase10bf-viva',namespace);
await mkdir(root,{recursive:true,mode:0o700});
const dir=await lstat(root);
if(!dir.isDirectory()||dir.uid!==process.getuid?.()||(dir.mode&0o077))throw new Error('Use the owner-only viva directory.');
const approvedFile=resolve(root,'oauth-approved.sha256');
async function approvals(){
  const file=await lstat(approvedFile).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
  if(!file)return [];
  if(!file.isFile()||file.uid!==process.getuid?.()||(file.mode&0o077)||file.size>16_384)
    throw new Error('Use the private approval file.');
  return (await readFile(approvedFile,'utf8')).split(/\r?\n/).filter(value=>/^[a-f0-9]{64}$/.test(value));
}
if(approval){
  await approvals();
  const email=normalizedEmail((await readFile('/dev/stdin','utf8')).trim());
  if(vivaEmail.test(email))throw new Error('Use the dedicated real OAuth test account email.');
  const existing=await approvals();
  const key=digest(email);
  if(!existing.includes(key))await appendFile(approvedFile,key+'\n',{mode:0o600});
  console.log('Approved one test email for the local Firebase OAuth candidate.');
  process.exit(0);
}
const approved=async email=>(await approvals()).includes(digest(normalizedEmail(email)));
const dbPath=resolve(root,'sessions.sqlite');
const config=await liveConfiguration();
const app=config.app('codesentinel-viva');
const auth=getAuth(app), firestore=getFirestore(app);
const password=vivaPasswordAuth(auth,config.apiKey,approved);
const operational=createOperationalStore(firestore,namespace,{viva:true});
const platform=createPlatformDirectory(auth,firestore,namespace,namespace);
const closeCloud=async()=>{await firestore.terminate();await deleteApp(app);};

if(bootstrap||verifyEmail) {
  try {
    const email=process.argv[3];
    if(!vivaEmail.test(email??''))throw new Error('Use the exact synthetic viva account email.');
    const db=openDatabase(dbPath);
    let account;
    try {account=db.prepare('SELECT id,email,totpSecret FROM users WHERE email=? AND disabled=0').get(email);}
    finally {db.close();}
    if(!account||bootstrap&&!account.totpSecret)throw new Error(bootstrap?'Enroll the application authenticator first.':'Register the synthetic account first.');
    const cloudUser=await auth.getUser(String(account.id));
    if(cloudUser.email!==email||cloudUser.customClaims?.[vivaClaim]!==true||cloudUser.disabled)
      throw new Error('Firebase and application identities must match.');
    if(!cloudUser.emailVerified){
      const action=new URL(await auth.generateEmailVerificationLink(email));
      const oobCode=action.searchParams.get('oobCode');
      if(action.protocol!=='https:'||!oobCode)throw new Error('Invalid synthetic verification link.');
      const endpoint=new URL('https://identitytoolkit.googleapis.com/v1/accounts:update');
      endpoint.searchParams.set('key',config.apiKey);
      const response=await fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
        headers:{'Content-Type':'application/json'},body:JSON.stringify({oobCode})});
      if(!response.ok || !(await auth.getUser(cloudUser.uid)).emailVerified)
        throw new Error('Synthetic Firebase email verification did not complete.');
    }
    const confirmed=openDatabase(dbPath);
    try{confirmed.prepare("UPDATE users SET emailVerifiedAt=COALESCE(emailVerifiedAt,?) WHERE id=? AND email=?").run(new Date().toISOString(),cloudUser.uid,email);}
    finally{confirmed.close();}
    if(bootstrap){
      await platform.bootstrap(cloudUser.uid);
      console.log('Verified synthetic user is the explicit viva platform Owner. Sign out and sign in again.');
    }else{
      console.log('Synthetic Firebase email action redeemed. Sign out and sign in again.');
    }
  }finally{await closeCloud();}
}else{
  const keyFile=resolve(root,'totp.key');
  try{await writeFile(keyFile,randomBytes(32),{flag:'wx',mode:0o600});}
  catch(error){if(error.code!=='EEXIST')throw error;}
  const keyInfo=await lstat(keyFile);
  if(!keyInfo.isFile()||keyInfo.uid!==process.getuid?.()||(keyInfo.mode&0o077)||keyInfo.size!==32)
    throw new Error('Use the owner-only dedicated viva authenticator key.');
  const port=process.env.CS_FIREBASE_VIVA_TEST_PORT?Number(process.env.CS_FIREBASE_VIVA_TEST_PORT):5245;
  if(port!==5245&&(!namespace.startsWith('viva-test-')||!Number.isSafeInteger(port)||port<5250||port>5299))
    throw new Error('Use the loopback viva port or a disposable test port.');
  const origin='http://127.0.0.1:'+port;
  const status=await configuredVivaProviders(app,new URL(origin).hostname).catch(()=>({authorized:false,google:false,github:false}));
  const firebaseWeb=config.web&&status.authorized?{...config.web,google:status.google,github:status.github}:undefined;
  if(firebaseWeb)console.log('Firebase provider configuration checked. Google '+(firebaseWeb.google?'enabled':'unavailable')+
    ', GitHub '+(firebaseWeb.github?'enabled':'unavailable')+'.');
  async function sendAction(data) {
    const endpoint=new URL('https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode');
    endpoint.searchParams.set('key',config.apiKey);
    const response=await fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
      headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,continueUrl:origin+'/signin'})});
    if(!response.ok)throw new Error('Firebase email action could not be sent.');
  }
  async function privateSettings(path) {
    const file=await lstat(path).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
    if(!file)return {};
    if(!file.isFile()||file.uid!==process.getuid?.()||(file.mode&0o077))
      throw new Error('Use an owner-only provider configuration.');
    return parseEnv(await readFile(path,'utf8'));
  }
  const detective=detectiveConfiguration(await privateSettings('.local/groq-evaluation.env'));
  const githubApp=githubAppConfiguration({...await privateSettings('.local/phase8-local-development/github-app.env'),
    CS_GITHUB_APP_PUBLISH:'0',CS_GITHUB_APP_CONTRIBUTIONS:'0'});
  async function validateFirebaseSession({uid,email,provider,authTime}) {
    const user=await auth.getUser(uid).catch(error=>{
      if(error.code==='auth/user-not-found')return null;
      throw error;
    });
    if(!user||user.disabled||user.email?.toLowerCase()!==email||
      authTime*1000<Date.parse(user.tokensValidAfterTime??''))return false;
    if(provider==='password'&&vivaEmail.test(email))return user.customClaims?.[vivaClaim]===true;
    if(!user.emailVerified||!await approved(email))return false;
    return user.providerData.some(item=>item.providerId===provider);
  }
  delete process.env.CS_REGISTRATION_CODE;
  const server=await startServer({origin,host:'127.0.0.1',port,dbPath,
    assets:resolve(process.env.CS_FIREBASE_VIVA_ASSETS??'dist'),
    engine:process.env.CS_SEMGREP??'semgrep',
    registrationCode:undefined,detective,githubApp,github:githubConfiguration(undefined,'ShubhJain09/codesentinel',true),
    studioSocket:process.env.CS_STUDIO_RUNNER_SOCKET,
    operationalStore:operational,accountSecurity:{oauth:{},firebaseLive:true,validateFirebaseSession,totpKey:await readFile(keyFile),
      firebaseWeb,firebaseProviderSubject:async(uid,provider)=>{
        const user=await auth.getUser(uid);
        const target=user.providerData.find(item=>item.providerId===provider+'.com');
        if(!user.disabled&&user.emailVerified&&target?.email&&await approved(target.email))return target.uid;
      },firebasePasswordAllowed:password.allowed,firebasePendingIdentity:token=>verifyVivaIdentity(auth,token,approved,true),
      firebaseVerification:async token=>{
        const identity=await verifyVivaIdentity(auth,token,approved,true);
        if(vivaEmail.test(identity.email)||identity.emailVerified)throw new Error('This verification is unavailable.');
        await sendAction({requestType:'VERIFY_EMAIL',idToken:token});
      },
      firebaseRecovery:async email=>{if(await approved(email))await sendAction({requestType:'PASSWORD_RESET',email});},
      firebasePassword:password.password,firebasePasswordAccounts:password,firebaseIdentity:token=>verifyVivaIdentity(auth,token,approved),platform},
  }).catch(async error=>{await closeCloud();throw error;});
  console.log('CodeSentinel live Firebase viva candidate ready at '+origin);
  let closing;
  const close=()=>closing??=(async()=>{await server.close();await closeCloud();})();
  process.once('SIGTERM',close);
  process.once('SIGINT',close);
}
