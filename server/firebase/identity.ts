import { legacyPasswordImport, standardScryptImport } from './legacy-password.ts';
import { createHash } from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import type { Auth, UserImportRecord } from 'firebase-admin/auth';
import type { DB } from '../db.ts';

export const firebaseDemoProject = 'demo-codesentinel';
export const firebaseAccountId = /^live_[a-f0-9-]{36}$/;
const providers = {google:'google.com', github:'github.com'} as const;

// Unsigned emulator tokens are accepted only by an explicitly isolated demo process.
export function createFirebaseEmulator() {
  if (process.env.GCLOUD_PROJECT !== firebaseDemoProject ||
      !/^127\.0\.0\.1:\d{1,5}$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '') ||
      !/^127\.0\.0\.1:\d{1,5}$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? '') ||
      process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    throw new Error('Configure both loopback emulators for the CodeSentinel demo project.');
  }
  const app = initializeApp({projectId:firebaseDemoProject}, 'codesentinel-emulator');
  return {app, auth:getAuth(app), firestore:getFirestore(app)};
}

export async function emulatorPasswordToken(email:string,password:string):Promise<string> {
  const host=process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '';
  if(process.env.GCLOUD_PROJECT!==firebaseDemoProject || !/^127\.0\.0\.1:\d{1,5}$/.test(host) ||
      !email.endsWith('@example.test'))throw new Error('Use a synthetic emulator account.');
  const response=await fetch('http://'+host+'/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo',{
    method:'POST', redirect:'error', signal:AbortSignal.timeout(5000), headers:{'Content-Type':'application/json'},
    body:JSON.stringify({email,password,returnSecureToken:true}),
  });
  if(!response.ok)throw new Error('Firebase sign-in failed.');
  const {idToken}=await response.json() as {idToken?:string};
  if(typeof idToken!=='string'||idToken.length>16000)throw new Error('Firebase did not return an ID token.');
  return idToken;
}

export function emulatorPasswordAccounts(auth:Auth) {
  return {
    async create(uid:string,email:string,password:string) {
      if(process.env.GCLOUD_PROJECT!==firebaseDemoProject||!firebaseAccountId.test(uid)||!email.endsWith('@example.test')) {
        throw new Error('Use a synthetic emulator account.');
      }
      await auth.createUser({uid,email,password});
    },
    discard:(uid:string)=>auth.deleteUser(uid),
  };
}

export function syntheticAccounts(db:DB) {
  const accounts = db.prepare('SELECT id,email,name,password,emailVerifiedAt,disabled FROM users ORDER BY id').all();
  if (accounts.length>1000 || accounts.some(row =>
    !firebaseAccountId.test(String(row.id)) || !String(row.email).toLowerCase().endsWith('@example.test'))) {
    throw new Error('Firebase emulator writes require a synthetic fixture database.');
  }
  return accounts;
}

export async function importSyntheticAccounts(auth:Auth,db:DB) {
  const records:UserImportRecord[] = syntheticAccounts(db).map(row=>{
    const uid=String(row.id);
    const identities=db.prepare('SELECT provider,subject FROM oauth_identities WHERE userId=?').all(uid);
    const providerData=identities.map(identity=>{
      const id=providers[String(identity.provider) as keyof typeof providers];
      if(!id)throw new Error('Unsupported synthetic identity provider.');
      return {providerId:id,uid:String(identity.subject)};
    });
    return {uid,email:String(row.email),displayName:String(row.name),disabled:row.disabled===1,
      emailVerified:!!row.emailVerifiedAt,providerData,...legacyPasswordImport(String(row.password))};
  });
  for (const {uid,email,providerData} of records) {
    const identifiers=[{uid},{email:email!}, ...(providerData??[]).map(item=>({providerId:item.providerId,providerUid:item.uid}))];
    if((await auth.getUsers(identifiers)).users.length)throw new Error('The Firebase identity already exists. Start with an empty isolated emulator.');
  }
  if(!records.length)return 0;
  const result=await auth.importUsers(records,{hash:standardScryptImport});
  if(result.failureCount)throw new Error('Firebase import was incomplete. Recreate the isolated emulator before retrying.');
  return result.successCount;
}

export type FirebaseSessionIdentity = {uid:string; email:string; emailVerified:boolean; provider:string; subjects:string[]; projectId?:string; name?:string; authTime?:number; platformRole?:unknown};

export function applicationIdForFirebase(uid:string, projectId=firebaseDemoProject) {
  if(firebaseAccountId.test(uid))return uid;
  const key=createHash('sha256').update(projectId+':identity:'+uid).digest('hex').slice(0,32);
  return 'live_'+[key.slice(0,8),key.slice(8,12),key.slice(12,16),key.slice(16,20),key.slice(20)].join('-');
}

export async function verifyFirebaseIdentity(auth:Auth, token:string, options?:{viva:boolean}):Promise<FirebaseSessionIdentity> {
  const identity = await auth.verifyIdToken(token,true);
  if ((options?.viva&&identity.codeSentinelViva!==true)||!identity.uid||identity.uid.length>128||!identity.email||!identity.email.endsWith('@example.test')||
      !['password','google.com','github.com'].includes(identity.firebase.sign_in_provider) ||
      (identity.firebase.sign_in_provider!=='password'&&!identity.email_verified) ||
      identity.auth_time>Date.now()/1000+30||Date.now()/1000-identity.auth_time>300) {
    throw new Error('Firebase authentication cannot be exchanged for this account.');
  }
  const claimed=identity.firebase.identities?.[identity.firebase.sign_in_provider];
  return {uid:identity.uid,email:identity.email,provider:identity.firebase.sign_in_provider,emailVerified:identity.email_verified===true,
    platformRole:identity.codeSentinelPlatformRole,subjects:Array.isArray(claimed)?claimed.filter((entry):entry is string=>typeof entry==='string'):[]};
}
