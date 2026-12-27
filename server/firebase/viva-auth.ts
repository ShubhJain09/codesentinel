import type { Auth } from 'firebase-admin/auth';
import { firebaseAccountId, type FirebaseSessionIdentity } from './identity.ts';
import { liveProject } from './live-config.ts';

import { vivaClaim, vivaEmail } from './viva-policy.ts';
export { vivaClaim, vivaEmail } from './viva-policy.ts';

type FirebaseLoginScope = {projectId:string; passwordClaim:string; allowVivaAccounts:boolean};
const vivaScope = {projectId:liveProject,passwordClaim:vivaClaim,allowVivaAccounts:true};

export async function verifyApprovedFirebaseIdentity(auth:Auth, token:string, approved?:(email:string)=>Promise<boolean>, verificationOnly=false,scope:FirebaseLoginScope=vivaScope):Promise<FirebaseSessionIdentity> {
  const proof=await auth.verifyIdToken(token,true);
  const provider=proof.firebase.sign_in_provider;
  const email=proof.email?.toLowerCase();
  const age=Date.now()/1000-proof.auth_time;
  if(proof.aud!==scope.projectId||!email||email.length>120||!Number.isFinite(age)||age < -30||age>300)
    throw new Error('This identity is outside the approved workspace scope.');
  if(provider==='password'){
    const synthetic=scope.allowVivaAccounts&&vivaEmail.test(email);
    if(proof[scope.passwordClaim]!==true||!firebaseAccountId.test(proof.uid)||
      (!synthetic&&(!approved||!(await approved(email))||!proof.email_verified&&!verificationOnly)))
      throw new Error('This password identity is outside the approved workspace scope.');
    return {uid:proof.uid,email,emailVerified:proof.email_verified===true,provider,subjects:[],projectId:scope.projectId,authTime:proof.auth_time,
      platformRole:proof.codeSentinelPlatformRole};
  }
  const subjects=proof.firebase.identities[provider];
  if(!['google.com','github.com'].includes(provider)||
    !proof.uid||proof.uid.length>128||firebaseAccountId.test(proof.uid)||!email||email.length>120||
    (!proof.email_verified&&!verificationOnly)||!Array.isArray(subjects)||subjects.length!==1||typeof subjects[0]!=='string'||
    age < -30 || age>300 || !approved || !(await approved(email)))throw new Error('This federated identity is not approved for the workspace.');
  return {uid:proof.uid,email,emailVerified:proof.email_verified===true,provider,subjects:[subjects[0]],projectId:scope.projectId,authTime:proof.auth_time,
    ...(typeof proof.name==='string'?{name:proof.name}:{})};
}

export function approvedFirebasePasswordAuth(auth:Auth,apiKey:string,approved:(email:string)=>Promise<boolean>=async()=>false,
  scope:FirebaseLoginScope=vivaScope,request:typeof fetch=fetch) {
  const endpoint=new URL('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword');
  endpoint.searchParams.set('key',apiKey);
  const allowed=async (email:string)=>(scope.allowVivaAccounts&&vivaEmail.test(email))||await approved(email);
  return {
    allowed,
    async password(email:string,password:string) {
      if(!(await allowed(email)))throw new Error('Use an approved workspace account.');
      const response=await request(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
        headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})});
      if(!response.ok)throw new Error('Firebase sign-in failed.');
      const {idToken}=await response.json() as {idToken?:string};
      if(typeof idToken!=='string'||idToken.length>16_000)throw new Error('Firebase sign-in failed.');
      return idToken;
    },
    async create(uid:string,email:string,password:string) {
      if(!firebaseAccountId.test(uid)||!(await allowed(email)))throw new Error('Use an approved password identity.');
      await auth.createUser({uid,email,password});
      try {await auth.setCustomUserClaims(uid,{[scope.passwordClaim]:true});}
      catch(error){
        await auth.deleteUser(uid);
        throw error;
      }
    },
    async discard(uid:string) {
      if(!firebaseAccountId.test(uid))throw new Error('Unexpected synthetic UID.');
      const user=await auth.getUser(uid);
      if(!user.email||!(await allowed(user.email))||user.customClaims?.[scope.passwordClaim]!==true)throw new Error('Unexpected synthetic account.');
      await auth.deleteUser(uid);
    },
  };
}


export {verifyApprovedFirebaseIdentity as verifyVivaIdentity, approvedFirebasePasswordAuth as vivaPasswordAuth};
