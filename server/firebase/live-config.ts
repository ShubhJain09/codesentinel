import { lstat, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { applicationDefault, initializeApp } from 'firebase-admin/app';

export const liveProject = 'codesentinel-d67ca';
const serviceAccount = process.env.CS_FIREBASE_SERVICE_ACCOUNT_EMAIL ?? '';
const directory = join(homedir(), '.config/codesentinel/firebase');
export const liveCredentialPath = join(directory, 'admin-service-account.json');

async function privateFile(path:string) {
  const stat=await lstat(path);
  if(!stat.isFile()||stat.uid!==process.getuid?.()||(stat.mode&0o077))throw new Error('Use an owner-only Firebase configuration.');
  return readFile(path,'utf8');
}

export async function liveConfiguration() {
  if(process.env.FIREBASE_AUTH_EMULATOR_HOST||process.env.FIRESTORE_EMULATOR_HOST||
    process.env.GOOGLE_APPLICATION_CREDENTIALS!==liveCredentialPath)
    throw new Error('Use the dedicated cloud ADC with emulator hosts unset.');
  const config=await privateFile(join(directory,'web-config.txt'));
  const project=/["']?projectId["']?\s*:\s*["']([a-z][a-z0-9-]{4,28}[a-z0-9])["']/.exec(config)?.[1];
  const apiKey=/["']?apiKey["']?\s*:\s*["']([A-Za-z0-9_-]{20,100})["']/.exec(config)?.[1];
  const authDomain=/["']?authDomain["']?\s*:\s*["']([a-z0-9.-]+)["']/.exec(config)?.[1];
  const appId=/["']?appId["']?\s*:\s*["'](1:[0-9]+:web:[a-z0-9]+)["']/.exec(config)?.[1];
  const key=JSON.parse(await privateFile(liveCredentialPath));
  if(!apiKey||project!==liveProject||key.type!=='service_account'||key.project_id!==liveProject||
      key.client_email!==serviceAccount||typeof key.private_key!=='string')
    throw new Error('The cloud project and dedicated key must match.');
  return {apiKey,web:authDomain===liveProject+'.firebaseapp.com'&&appId?{apiKey,projectId:liveProject,authDomain,appId}:undefined,app:(name:string)=>initializeApp({projectId:liveProject,credential:applicationDefault()},name)};
}
