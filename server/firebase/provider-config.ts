import type { App } from 'firebase-admin/app';
import { liveProject } from './live-config.ts';
export async function configuredVivaProviders(app:App, hostname:string, allowMissingProviders=false) {
  const token=await app.options.credential?.getAccessToken();
  if(!token)throw new Error('Firebase provider configuration requires the dedicated credential.');
  const accessToken=token.access_token;
  const base='https://identitytoolkit.googleapis.com/admin/v2/projects/'+liveProject+'/';
  async function get(path:string,fields:string,optional=false) {
    const endpoint=new URL(base+path);
    endpoint.searchParams.set('fields',fields);
    const response=await fetch(endpoint,{headers:{Authorization:'Bearer '+accessToken},redirect:'error',signal:AbortSignal.timeout(4500)});
    if(optional&&allowMissingProviders&&response.status===404)return {};
    if(!response.ok)throw new Error('Firebase provider configuration returned HTTP '+response.status+'.');
    return await response.json() as Record<string,unknown>;
  }
  const [config,google,github]=await Promise.all([get('config','authorizedDomains'),get('defaultSupportedIdpConfigs/google.com','enabled,clientId',true),
    get('defaultSupportedIdpConfigs/github.com','enabled,clientId',true)]);
  const authorized=Array.isArray(config.authorizedDomains)&&config.authorizedDomains.includes(hostname);
  return {authorized,google:google.enabled===true&&typeof google.clientId==='string'&&!!google.clientId,
    github:github.enabled===true&&typeof github.clientId==='string'&&!!github.clientId,
    localhostAuthorized:Array.isArray(config.authorizedDomains)&&config.authorizedDomains.includes('localhost')};
}
