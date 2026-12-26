import { getAppCheck } from 'firebase-admin/app-check';
import type { App } from 'firebase-admin/app';
import type { IncomingHttpHeaders } from 'node:http';
import { check } from '../security.ts';

type Mode = 'disabled' | 'observe' | 'enforce';
type Attestation = (token:string)=>Promise<string>;

export function appCheckPolicy(mode:Mode, allowedApp:string, verify:Attestation) {
  check(mode==='disabled'||!!allowedApp,500,'Configure an approved Firebase App ID.');
  const counts={accepted:0,missing:0,rejected:0};
  return {
    counts:()=>({...counts}),
    async verify(headers:IncomingHttpHeaders) {
      if(mode==='disabled')return;
      const token=headers['x-firebase-appcheck'];
      if(token===undefined)counts.missing++;
      else if(typeof token==='string'&&token.length<=4096&&
        (await verify(token).catch(()=>null))===allowedApp) {
        counts.accepted++;
        return;
      } else counts.rejected++;
      check(mode!=='enforce',401,'App attestation is required.');
    },
  };
}

export function firebaseAppCheck(app:App, mode:Mode='disabled', allowedApp='') {
  return appCheckPolicy(mode,allowedApp,async token=>(await getAppCheck(app).verifyToken(token)).appId);
}
