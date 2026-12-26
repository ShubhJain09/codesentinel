import { createHash, randomBytes } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { check, HttpError } from './security.ts';

export type OAuthProvider='google'|'github';
type Client={id:string;secret:string};
export type OAuthIdentity={subject:string; email:string|null; name?:unknown; picture?:unknown};
export type OAuthProof={verifier:string;nonce:string};
export type OAuthConfiguration=Partial<Record<OAuthProvider,Client>> & {transport?:typeof fetch;googleKeys?:Parameters<typeof jwtVerify>[1]};
export type OAuthReason =
  | 'authorization_declined' | 'setup_required' | 'code_invalid' | 'verified_email_required'
  | 'exchange_failed' | 'token_rejected' | 'account_lookup_failed' | 'email_lookup_failed'
  | 'identity_invalid' | 'not_linked' | 'account_unavailable' | 'identity_already_linked'
  | 'email_conflict' | 'username_conflict' | 'session_expired' | 'reauth_required'
  | 'identity_mismatch' | 'unexpected';
type ProviderStage='exchange_failed'|'account_lookup_failed'|'email_lookup_failed';

export class OAuthFailure extends HttpError {
  readonly reason:OAuthReason;
  constructor(reason:OAuthReason) {
    super(502,'The provider could not complete the requested sign-in operation.');
    this.reason=reason;
  }
}
export function oauthCheck(condition:unknown,reason:OAuthReason):asserts condition {
  if(!condition)throw new OAuthFailure(reason);
}

function exchangeError(body:unknown):OAuthReason|undefined {
  const error=body&&typeof body==='object'&&'error' in body?body.error:undefined;
  if(error==='incorrect_client_credentials'||error==='redirect_uri_mismatch')return 'setup_required';
  if(error==='bad_verification_code'||error==='invalid_grant'||error==='bad_code_verifier')return 'code_invalid';
  if(error==='unverified_user_email')return 'verified_email_required';
  return error?'exchange_failed':undefined;
}
const googleIssuer=['https://accounts.google.com','accounts.google.com'];
const googleKeys=createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'),{timeoutDuration:5000});

export function oauthConfiguration(env:NodeJS.ProcessEnv):OAuthConfiguration {
  const client=(id?:string,secret?:string)=>id?.trim()&&secret?.trim()?{id:id.trim(),secret:secret.trim()}:undefined;
  const google=client(env.GOOGLE_OAUTH_CLIENT_ID,env.GOOGLE_OAUTH_CLIENT_SECRET);
  const github=client(env.GITHUB_OAUTH_CLIENT_ID,env.GITHUB_OAUTH_CLIENT_SECRET);
  return {...(google?{google}:{}),...(github?{github}:{})};
}

export const oauthCallback=(origin:string,provider:OAuthProvider)=>origin+'/api/academic/v1/oauth/'+provider+'/callback';
export const randomToken=()=>randomBytes(32).toString('base64url');
export const verifierChallenge=(value:string)=>createHash('sha256').update(value).digest('base64url');

export function authorization(config:OAuthConfiguration, provider:OAuthProvider,origin:string,state:string,proof:OAuthProof) {
  const client=config[provider];
  check(client,503,'This sign-in provider is unconfigured.');
  const url=new URL(provider==='google'?'https://accounts.google.com/o/oauth2/v2/auth':'https://github.com/login/oauth/authorize');
  for(const [name,value] of Object.entries({
    client_id:client.id,redirect_uri:oauthCallback(origin,provider),response_type:'code',state,
    code_challenge:verifierChallenge(proof.verifier),code_challenge_method:'S256',
    scope:provider==='google'?'openid email profile':'user:email',
  }))url.searchParams.set(name,value);
  if(provider==='google') {url.searchParams.set('nonce',proof.nonce);url.searchParams.set('prompt','select_account');}
  return url.toString();
}

async function providerJson(transport:typeof fetch,url:string,options:RequestInit,stage:ProviderStage) {
  try {
    const response=await transport(url,{...options,redirect:'error',signal:AbortSignal.timeout(7000)});
    if(!response.ok&&stage!=='exchange_failed') {
      await response.body?.cancel().catch(()=>{});
      throw new OAuthFailure(response.status===401?'token_rejected':stage);
    }
    oauthCheck(response.body,stage);
    const reader=response.body.getReader();
    const chunks:Buffer[]=[];
    let length=0;
    try {
      for(;;) {
        const {done,value}=await reader.read();
        if(done) break;
        length+=value?.byteLength??0;
        oauthCheck(length<=128*1024,stage);
        if(value)chunks.push(Buffer.from(value));
      }
      const data=JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
      if(stage==='exchange_failed'){
        const reason=exchangeError(data);
        if(reason)throw new OAuthFailure(reason);
      }
      oauthCheck(response.ok,stage);
      return data;
    } finally {await reader.cancel().catch(()=>{});}
  } catch(error) {
    if(error instanceof OAuthFailure)throw error;
    throw new OAuthFailure(stage);
  }
}

export async function exchange(config:OAuthConfiguration,provider:OAuthProvider,origin:string,code:string,proof:OAuthProof,needsEmail:(subject:string)=>boolean):Promise<OAuthIdentity> {
  const client=config[provider];
  check(client,503,'This sign-in provider is unconfigured.');
  const transport=config.transport??fetch;
  const response=await providerJson(transport,provider==='google'?'https://oauth2.googleapis.com/token':'https://github.com/login/oauth/access_token',{
    method:'POST',headers:{Accept:'application/json','Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({client_id:client.id,client_secret:client.secret,code,redirect_uri:oauthCallback(origin,provider),
      code_verifier:proof.verifier,grant_type:'authorization_code'}),
  },'exchange_failed') as {id_token?:unknown;access_token?:unknown;token_type?:unknown}|null;
  oauthCheck(response,'exchange_failed');
  if(provider==='google') {
    oauthCheck(typeof response.id_token==='string','exchange_failed');
    const verifyOptions={issuer:googleIssuer,audience:client.id,algorithms:['RS256'],maxTokenAge:'10m',clockTolerance:5,requiredClaims:['sub','exp','iat','nonce']};
    const keys=config.googleKeys;
    const claims=(await (typeof keys==='function'?jwtVerify(response.id_token,keys,verifyOptions):
      keys?jwtVerify(response.id_token,keys,verifyOptions):jwtVerify(response.id_token,googleKeys,verifyOptions))
      .catch(()=>{throw new OAuthFailure('identity_invalid');})).payload;
    oauthCheck(claims.nonce===proof.nonce&&typeof claims.sub==='string'&&claims.sub.length>0&&claims.sub.length<=255
      &&(claims.azp===undefined||claims.azp===client.id)&&(!Array.isArray(claims.aud)||claims.aud.length===1||claims.azp===client.id)
      &&typeof claims.iat==='number'&&claims.iat<=Math.floor(Date.now()/1000)+30,'identity_invalid');
    return {subject:claims.sub,email:claims.email_verified===true&&typeof claims.email==='string'?claims.email:null,
      name:claims.name,picture:claims.picture};
  }
  oauthCheck(typeof response.access_token==='string'&&response.access_token.length>0&&response.access_token.length<=1024
    &&String(response.token_type).toLowerCase()==='bearer','exchange_failed');
  const headers={Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28',Authorization:'Bearer '+response.access_token};
  const profile=await providerJson(transport,'https://api.github.com/user',{headers},'account_lookup_failed') as {id?:unknown;name?:unknown;login?:unknown;avatar_url?:unknown}|null;
  oauthCheck(profile&&Number.isSafeInteger(profile.id)&&Number(profile.id)>0,'identity_invalid');
  const subject=String(profile.id);
  // Returning users prove the linked subject. New accounts and linking require verified email.
  if(!needsEmail(subject))return {subject,email:null};
  const emails=await providerJson(transport,'https://api.github.com/user/emails',{headers},'email_lookup_failed');
  oauthCheck(Array.isArray(emails),'email_lookup_failed');
  const primary=emails.find(item=>item&&item.verified===true&&item.primary===true&&typeof item.email==='string');
  return {subject,email:primary?.email??null,name:profile.name??profile.login,picture:profile.avatar_url};
}
