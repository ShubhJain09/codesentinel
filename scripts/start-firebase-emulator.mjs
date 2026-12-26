import { firebaseAppCheck } from '../server/firebase/app-check.ts';
import { createOperationalStore, operationalNamespace } from '../server/firebase/operational.ts';
import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readFile,writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { deleteApp } from 'firebase-admin/app';
import { createFirebaseEmulator, emulatorPasswordAccounts, emulatorPasswordToken, verifyFirebaseIdentity } from '../server/firebase/identity.ts';
import { createPlatformDirectory } from '../server/firebase/platform.ts';
import { startServer } from '../server/main.ts';

process.umask(0o077);
const root=resolve('.local/phase10bf-emulator');
await mkdir(root,{recursive:true,mode:0o700});
const dir=await lstat(root);
if(!dir.isDirectory()||dir.uid!==process.getuid?.()||(dir.mode&0o077))throw new Error('Use an owner-only emulator directory.');
const {app,auth,firestore}=createFirebaseEmulator();
const keyFile=resolve(root,'synthetic-totp.key');
try {await writeFile(keyFile,randomBytes(32),{flag:'wx',mode:0o600});}
catch(error){if(error.code!=='EEXIST')throw error;}
const keyInfo=await lstat(keyFile);
if(!keyInfo.isFile()||keyInfo.uid!==process.getuid?.()||(keyInfo.mode&0o077)||keyInfo.size!==32) {
  throw new Error('The emulator TOTP key has an invalid format or permissions.');
}
const totpKey=await readFile(keyFile);
const port=Number(process.env.CS_FIREBASE_PREVIEW_PORT??5244);
if(!Number.isSafeInteger(port)||port<1024||port>65535)throw new Error('Use a non-privileged loopback port for the emulator preview.');
const origin='http://127.0.0.1:'+port;
const namespace=process.env.CS_FIREBASE_PREVIEW_NAMESPACE??operationalNamespace;
if(namespace!==operationalNamespace&&(!/^promoted-[a-z0-9-]{5,42}$/.test(namespace)||
    (await firestore.collection('operational').doc(namespace).get()).get('status')!=='promoted'))
  throw new Error('Select a validated synthetic promotion namespace.');

const server=await startServer({operationalStore:createOperationalStore(firestore,namespace),appCheck:firebaseAppCheck(app),origin,host:'127.0.0.1',port,dbPath:resolve(root,'synthetic.sqlite'),
  assets:resolve(process.env.CS_FIREBASE_PREVIEW_ASSETS??'dist'),engine:process.env.CS_SEMGREP??'semgrep',
  detective:undefined,github:undefined,githubApp:undefined,studioSocket:undefined,
  accountSecurity:{oauth:{},totpKey,firebasePassword:emulatorPasswordToken,firebasePasswordAccounts:emulatorPasswordAccounts(auth),firebaseIdentity:token=>verifyFirebaseIdentity(auth,token),
    platform:createPlatformDirectory(auth,firestore,'roles',namespace)}});
console.log('CodeSentinel isolated Firebase preview at '+origin);
let closing;
const shutdown=()=>closing??=(async()=>{
  await server.close();await firestore.terminate();await deleteApp(app);
})();
process.once('SIGTERM',shutdown);
process.once('SIGINT',shutdown);
