import { publicationOperations, type PublicationOperation, type SyntheticPublication } from './beta-publication.ts';
import {createCipheriv,createDecipheriv,createHash,randomBytes} from 'node:crypto';
import type {IncomingMessage,ServerResponse} from 'node:http';
import type {GitHubBranchContext,GitHubInstallation,GitHubRepository} from '../shared/types.ts';
import {digest,id,transaction,type DB} from './db.ts';
import {filePath,githubGet,languageOf,objectId,pinnedSource,repoPath,repositoryReader,validRepo} from './github.ts';
import {redact} from './scanner.ts';
import {check,cookieName,HttpError,readScopedCookie,requestSession} from './security.ts';
import type {WriteRequest} from './prepush-publish.ts';

export const githubAppCallback='/api/academic/v1/github-app/callback';
const flowCookie='cs_github_repository_flow';
const secretPattern=/^[a-f0-9]{64}$/;
const maxPages=4;
const installLimit=4;
const opaque=()=>randomBytes(32).toString('hex');
const usable=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0;
const matching=(value:unknown,prefix:string):value is string=>typeof value==='string'&&value.startsWith(prefix)&&/^[\w-]{12,256}$/.test(value);

export type GitHubAppConfiguration={clientId:string;secret:string;slug:string;key:Buffer;publishRepository?:string;commitPublishing?:boolean;contributions?:boolean;transport?:typeof fetch;betaPublication?:SyntheticPublication};
export function githubAppConfiguration(env:NodeJS.ProcessEnv):GitHubAppConfiguration|undefined {
  const {CS_GITHUB_APP_CLIENT_ID:clientId,CS_GITHUB_APP_CLIENT_SECRET:secret,CS_GITHUB_APP_SLUG:slug,CS_GITHUB_APP_TOKEN_KEY:key}=env;
  if(!clientId&&!secret&&!slug&&!key)return;
  if(!clientId||!/^[A-Za-z0-9_.-]{8,100}$/.test(clientId)||!secret||!/^[-A-Za-z0-9_]{20,200}$/.test(secret)
    ||!slug||!/^[a-z0-9][a-z0-9-]{1,99}$/.test(slug)||!key||!secretPattern.test(key))
    throw new Error('Configure all GitHub App credentials and a dedicated 32-byte hexadecimal token key.');
  const publishRepository=env.CS_GITHUB_APP_PUBLISH_REPOSITORY;
  if((env.CS_GITHUB_APP_PUBLISH==='1'||env.CS_GITHUB_APP_CONTRIBUTIONS==='1')&&(!publishRepository||!validRepo(publishRepository)))
    throw new Error('Enable GitHub publishing only for one explicitly approved repository.');
  return {clientId,secret,slug,key:Buffer.from(key,'hex'),
    commitPublishing:env.CS_GITHUB_APP_PUBLISH==='1',contributions:env.CS_GITHUB_APP_CONTRIBUTIONS==='1',
    ...(env.CS_GITHUB_APP_PUBLISH==='1'||env.CS_GITHUB_APP_CONTRIBUTIONS==='1'?{publishRepository}: {})};
}

type Flow={userId:string;workspaceId:string;sessionHash:string;browserHash:string;verifier:string;expires:number};
type Tokens={access:string;refresh:string;expires:number;refreshExpires:number};
type Grant={generation:string;sealed:string|null;login:string};
type Access={workspace:string;user:string};
type InstallationWire={id:number;account?:{login:string;type:string};suspended_at?:string|null;app_slug?:string;permissions?:{contents?:string;pull_requests?:string;issues?:string}};
type RepositoryWire={id:number;full_name:string;description:string|null;private:boolean;visibility?:string;default_branch:string;fork:boolean};
type Import={id:string;name:string;remoteId:number;installation:number};
type Api=ReturnType<typeof githubGet>;

function publicRepository(repo:RepositoryWire):GitHubRepository {
  check(repo&&usable(repo.id)&&typeof repo.full_name==='string'&&validRepo(repo.full_name)
    &&typeof repo.private==='boolean'&&typeof repo.default_branch==='string',502,'GitHub returned invalid repository details.');
  return {id:repo.id,name:repo.full_name,description:redact(repo.description??'').slice(0,500),
    visibility:repo.visibility==='internal'?'internal':repo.private?'private':'public',defaultBranch:repo.default_branch,fork:repo.fork===true};
}

// Manage repository authorization separately from the user’s GitHub sign-in identity.
export function createGitHubApp(db:DB,config:GitHubAppConfiguration,origin:string) {
  const {clientId,secret,key,slug,transport=fetch,betaPublication}=config;
  check(!betaPublication||(betaPublication.mode==='synthetic'&&transport!==fetch),403,'Beta publication requires a synthetic provider transport.');
  const secure=new URL(origin).protocol==='https:';
  const callback=origin+githubAppCallback;
  const refreshes=new Map<string,Promise<Tokens>>();
  const storageKey=(scope:Access)=>JSON.stringify([clientId,scope.workspace,scope.user]);
  const read=(scope:Access)=>db.prepare('SELECT generation,sealed,login FROM github_app_grants WHERE workspaceId=? AND userId=?')
    .get(scope.workspace,scope.user) as Grant|undefined;
  const live=(scope:Access,generation:string)=>{
    const grant=read(scope);
    check(grant?.generation===generation&&grant.sealed,403,'GitHub repository authorization changed. Reconnect and refresh.');
  };
  const revoke=(scope:Access,generation:string)=>db.prepare('UPDATE github_app_grants SET sealed=NULL WHERE workspaceId=? AND userId=? AND generation=?')
    .run(scope.workspace,scope.user,generation);

  function seal(scope:Access,tokens:Tokens) {
    const iv=randomBytes(12);
    const cipher=createCipheriv('aes-256-gcm',key,iv).setAAD(Buffer.from(storageKey(scope)));
    return Buffer.concat([iv,cipher.update(JSON.stringify(tokens)),cipher.final(),cipher.getAuthTag()]).toString('base64');
  }
  function unseal(scope:Access,sealed:string) {
    const row=Buffer.from(sealed,'base64');
    const decipher=createDecipheriv('aes-256-gcm',key,row.subarray(0,12)).setAAD(Buffer.from(storageKey(scope))).setAuthTag(row.subarray(-16));
    return JSON.parse(Buffer.concat([decipher.update(row.subarray(12,-16)),decipher.final()]).toString()) as Tokens;
  }

  async function exchange(fields:Record<string,string>):Promise<Tokens> {
    let response:Response;
    try {
      response=await transport('https://github.com/login/oauth/access_token',{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
        headers:{Accept:'application/json','Content-Type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams({client_id:clientId,client_secret:secret,...fields}),
      });
    } catch {throw new HttpError(502,'GitHub authorization is temporarily unreachable.');}
    check(response.status!==429&&!response.headers.has('retry-after'),429,'GitHub rate limited authorization. Try again later.');
    check(response.ok&&response.body,502,'GitHub could not complete repository authorization.');
    const reader=response.body.getReader();
    let size=0, value:{access_token?:string;refresh_token?:string;expires_in?:number;refresh_token_expires_in?:number;token_type?:string;scope?:string};
    const parts:Uint8Array[]=[];
    try {
      for(;;) {
        const result=await reader.read();
        if(result.done)break;
        size+=result.value.length;
        check(size<=64*1024,502,'GitHub returned an incomplete authorization response.');
        parts.push(result.value);
      }
      value=JSON.parse(Buffer.concat(parts).toString());
    } catch {throw new HttpError(502,'GitHub returned an incomplete authorization response.');}
    finally {await reader.cancel().catch(()=>{});}
    check(value&&matching(value.access_token,'ghu_')&&matching(value.refresh_token,'ghr_')
      &&value.token_type==='bearer'&&value.scope===''&&usable(value.expires_in)&&value.expires_in<=28800
      &&usable(value.refresh_token_expires_in)&&value.refresh_token_expires_in<=15897600,403,
      'GitHub did not grant expiring repository access. Reauthorize the GitHub App.');
    const now=Date.now();
    return {access:value.access_token,refresh:value.refresh_token,expires:now+value.expires_in*1000,refreshExpires:now+value.refresh_token_expires_in*1000};
  }

  async function accessToken(scope:Access,grant:Grant) {
    check(grant.sealed,403,'Reauthorize the GitHub App to restore repository access.');
    let tokens:Tokens;
    try {tokens=unseal(scope,grant.sealed);}
    catch {revoke(scope,grant.generation);throw new HttpError(403,'Reauthorize the GitHub App to restore repository access.');}
    if(tokens.expires>Date.now()+30_000)return tokens.access;
    if(tokens.refreshExpires<=Date.now()) {
      revoke(scope,grant.generation);
      throw new HttpError(403,'GitHub authorization expired. Reauthorize repository access.');
    }
    const cacheKey=storageKey(scope)+grant.generation;
    let pending=refreshes.get(cacheKey);
    if(!pending) {
      pending=exchange({grant_type:'refresh_token',refresh_token:tokens.refresh}).then(updated=>{
        const number=db.prepare('UPDATE github_app_grants SET sealed=? WHERE workspaceId=? AND userId=? AND generation=? AND sealed=?')
          .run(seal(scope,updated),scope.workspace,scope.user,grant.generation,grant.sealed);
        check(number.changes===1,403,'GitHub authorization changed. Refresh the connection.');
        return updated;
      }).catch(error=>{
        if(error instanceof HttpError&&error.status===403)revoke(scope,grant.generation);
        throw error;
      }).finally(()=>refreshes.delete(cacheKey));
      refreshes.set(cacheKey,pending);
    }
    return (await pending).access;
  }

  function cookie(res:ServerResponse,value:string,age:number) {
    res.setHeader('Set-Cookie',cookieName(flowCookie)+'='+value+'; Path='+githubAppCallback+'; HttpOnly; SameSite=Lax; Max-Age='+age+(secure?'; Secure':''));
  }
  function start(scope:Access,sessionToken:string,res:ServerResponse) {
    const state=opaque(),browser=opaque(),verifier=opaque(),now=Date.now();
    transaction(db,()=>{
      db.prepare('DELETE FROM github_app_flows WHERE expires<=? OR (workspaceId=? AND userId=?)').run(now,scope.workspace,scope.user);
      db.prepare('INSERT INTO github_app_flows (stateHash,userId,workspaceId,sessionHash,browserHash,verifier,expires) VALUES (?,?,?,?,?,?,?)')
        .run(digest(state),scope.user,scope.workspace,digest(sessionToken),digest(browser),verifier,now+600_000);
    });
    cookie(res,browser,600);
    const params=new URLSearchParams({client_id:clientId,redirect_uri:callback,state,code_challenge_method:'S256',
      code_challenge:createHash('sha256').update(verifier).digest('base64url')});
    return 'https://github.com/login/oauth/authorize?'+params;
  }

  async function finish(req:IncomingMessage,res:ServerResponse,url:URL,gated:(userId:string)=>boolean,validateSession?:(hash:string,user:string)=>Promise<boolean>) {
    const state=url.searchParams.get('state')??'';
    const browser=readScopedCookie(req,flowCookie)??'';
    const sessionToken=requestSession(req);
    const result=(status:string,workspace?:string)=>{
      const params=new URLSearchParams({githubApp:status,...(workspace?{githubWorkspace:workspace}:{})});
      res.writeHead(303,{Location:'/app/integrations?'+params,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}).end();
    };
    if(!secretPattern.test(state)||!secretPattern.test(browser))return result('state');
    const stateHash=digest(state);
    const flow=db.prepare('UPDATE github_app_flows SET claimed=1 WHERE stateHash=? AND browserHash=? AND expires>? AND claimed=0 RETURNING *')
      .get(stateHash,digest(browser),Date.now()) as Flow|undefined;
    if(!flow)return result('state');
    cookie(res,'',0);
    const stillAllowed=()=>db.prepare([
      'SELECT 1 FROM sessions s JOIN users u ON u.id=s.userId JOIN memberships m ON m.userId=u.id',
      'WHERE s.token=? AND s.userId=? AND s.expires>? AND m.workspaceId=? AND u.disabled=0 AND u.mustChange=0',
      'AND (u.emailRequired=0 OR u.emailVerifiedAt IS NOT NULL)',
    ].join(' ')).get(flow.sessionHash,flow.userId,Date.now(),flow.workspaceId)&&!gated(flow.userId)
      &&db.prepare('SELECT 1 FROM github_app_flows WHERE stateHash=? AND expires>?').get(stateHash,Date.now());
    const scope={workspace:flow.workspaceId,user:flow.userId};
    try {
      if((sessionToken&&digest(sessionToken)!==flow.sessionHash)||!stillAllowed())return result('session',flow.workspaceId);
      if(validateSession&&!await validateSession(flow.sessionHash,flow.userId))return result('session',flow.workspaceId);
      const code=url.searchParams.get('code');
      if(url.searchParams.has('error')||!code||code.length>2048)return result('declined',flow.workspaceId);
      const tokens=await exchange({code,redirect_uri:callback,code_verifier:flow.verifier});
      const {data:actor}=await githubGet(tokens.access,transport)<{id:number;login:string}>('/user');
      check(usable(actor?.id)&&/^[a-z0-9][a-z0-9-]{0,38}$/i.test(actor.login),502,'GitHub did not identify the authorizing account.');
      if((validateSession&&!await validateSession(flow.sessionHash,flow.userId))||!stillAllowed())return result('session',flow.workspaceId);
      db.prepare([
        'INSERT INTO github_app_grants (workspaceId,userId,generation,sealed,login) VALUES (?,?,?,?,?)',
        'ON CONFLICT(workspaceId,userId) DO UPDATE SET generation=excluded.generation,sealed=excluded.sealed,login=excluded.login',
      ].join(' ')).run(scope.workspace,scope.user,opaque(),seal(scope,tokens),actor.login);
      return result('connected',flow.workspaceId);
    } catch {return result('provider',flow.workspaceId);}
    finally {db.prepare('DELETE FROM github_app_flows WHERE stateHash=?').run(stateHash);}
  }

  function disconnect(scope:Access) {
    transaction(db,()=>{
      db.prepare('DELETE FROM github_app_flows WHERE workspaceId=? AND userId=?').run(scope.workspace,scope.user);
      db.prepare('DELETE FROM github_app_grants WHERE workspaceId=? AND userId=?').run(scope.workspace,scope.user);
    });
  }

  async function context(scope:Access) {
    const grant=read(scope);
    check(grant?.sealed,403,'Authorize GitHub repository access for this account and workspace first.');
    const token=await accessToken(scope,grant);
    const upstream=githubGet(token,transport,AbortSignal.timeout(15_000));
    const get:Api=async <T>(path:string)=>{
      live(scope,grant.generation);
      try {
        const response=await upstream<T>(path);
        live(scope,grant.generation);
        return response;
      } catch(error) {
        if(error instanceof HttpError&&error.status===401){
          revoke(scope,grant.generation);
          throw new HttpError(403,'GitHub repository authorization was revoked or expired. Reauthorize repository access.');
        }
        throw error;
      }
    };
    let list:Promise<GitHubInstallation[]>|undefined;
    const installations=()=>list??=(async()=>{
      const {data}=await get<{installations:InstallationWire[]}>('/user/installations?per_page=100&page=1');
      check(Array.isArray(data?.installations),502,'GitHub did not return an installation inventory.');
      return data.installations.filter(entry=>usable(entry.id)&&entry.app_slug===slug&&typeof entry.account?.login==='string').map(entry=>({
        id:entry.id,account:entry.account!.login,type:entry.account!.type==='Organization'?'organization':'personal',suspended:!!entry.suspended_at,contentsWrite:entry.permissions?.contents==='write',pullWrite:entry.permissions?.pull_requests==='write',issueWrite:entry.permissions?.issues==='write',contents:['read','write'].includes(entry.permissions?.contents??''),
      }));
    })();
    async function repositories(installation:number) {
      check(usable(installation),400,'Select a GitHub installation.');
      const entry=(await installations()).find(item=>item.id===installation);
      check(entry&&!entry.suspended&&entry.contents,403,'This installation is suspended, missing Contents access, or outside your authorized scope.');
      const repos:GitHubRepository[]=[];
      for(let page=1;page<=maxPages;page++){
        const {data,hasNext}=await get<{total_count:number;repositories:RepositoryWire[]}>(
          '/user/installations/'+installation+'/repositories?per_page=100&page='+page);
        check(Array.isArray(data?.repositories),502,'GitHub did not return a repository inventory.');
        repos.push(...data.repositories.map(publicRepository));
        if(!hasNext&&data.total_count<=repos.length)return {repos,truncated:false};
      }
      return {repos,truncated:true};
    }
    const post:WriteRequest=async(path,payload)=>{
      live(scope,grant.generation);
      const response=await transport('https://api.github.com'+path,{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(10_000),
        headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json','X-GitHub-Api-Version':'2022-11-28'},
        body:JSON.stringify(payload),
      });
      if(response.status===401)revoke(scope,grant.generation);
      const limited=response.headers.get('x-ratelimit-remaining')==='0'||response.headers.has('retry-after');
      if(!response.ok){await response.body?.cancel().catch(()=>{});return {status:response.status,data:null,limited};}
      const reader=response.body?.getReader();
      const chunks:Uint8Array[]=[];
      let length=0;
      try {
        while(reader){
          const chunk=await reader.read();
          if(chunk.done)break;
          length+=chunk.value.length;
          check(length<=128*1024,502,'Unexpected GitHub write response size.');
          chunks.push(chunk.value);
        }
        return {status:response.status,data:JSON.parse(Buffer.concat(chunks).toString()),limited};
      } finally {await reader?.cancel().catch(()=>{});}
    };
    return {get,installations,repositories,post,generation:grant.generation,login:grant.login};
  }

  const imports=(workspace:string)=>db.prepare([
    'SELECT r.id,r.name,a.remoteId,a.installation FROM github_app_repositories a JOIN repositories r ON r.id=a.repositoryId',
    'WHERE r.workspaceId=? ORDER BY r.id',
  ].join(' ')).all(workspace) as Import[];
  async function authorizedRecords(scope:Access) {
    const records=imports(scope.workspace);
    if(!records.length||!read(scope)?.sealed)return [];
    try {
      const access=await context(scope);
      const allowed:string[]=[];
      for(const installation of new Set(records.map(record=>record.installation))){
        try {
          const {repos}=await access.repositories(installation);
          for(const record of records)if(record.installation===installation&&repos.some(repo=>repo.id===record.remoteId))allowed.push(record.id);
        } catch(error) {
          if(!(error instanceof HttpError&&[403,404].includes(error.status)))throw error;
        }
      }
      live(scope,access.generation);
      return allowed;
    } catch(error) {
      if(error instanceof HttpError&&[401,403,404].includes(error.status))return [];
      throw error;
    }
  }

  async function connectRepository(scope:Access,installation:number,remoteId:number,revalidate:()=>void) {
    check(usable(remoteId),400,'Select an authorized repository.');
    const access=await context(scope);
    const repo=(await access.repositories(installation)).repos.find(item=>item.id===remoteId);
    check(repo,403,'This repository is outside the authorized installation scope.');
    revalidate();
    live(scope,access.generation);
    return transaction(db,()=>{
      const existing=imports(scope.workspace);
      const same=existing.find(item=>item.remoteId===remoteId);
      if(same) {
        check(same.installation===installation,409,'Choose the installation already associated with this repository.');
        return {id:same.id,name:repo.name,kind:'github' as const};
      }
      check(existing.length<24&&(existing.some(item=>item.installation===installation)||new Set(existing.map(item=>item.installation)).size<installLimit),
        409,'This workspace reached its GitHub import limit.');
      const record=db.prepare('SELECT id,kind FROM repositories WHERE workspaceId=? AND name=?').get(scope.workspace,repo.name);
      check(!record||repo.visibility==='public'&&record.kind==='github'&&!existing.some(item=>item.id===record.id),
        409,'A repository record already uses this name. Select a different repository or use the existing record.');
      const recordId=record?String(record.id):id();
      if(!record)db.prepare("INSERT INTO repositories VALUES (?,?,?,'github')").run(recordId,scope.workspace,repo.name);
      db.prepare('INSERT INTO github_app_repositories VALUES (?,?,?)').run(recordId,remoteId,installation);
      return {id:recordId,name:repo.name,kind:'github' as const};
    });
  }

  async function repository(scope:Access,record:Import,publisher?:{verifySession:()=>Promise<void>; checkWorkspace:()=>void}) {
    const access=await context(scope);
    const {repos}=await access.repositories(record.installation);
    const selected=repos.find(item=>item.id===record.remoteId);
    check(selected,403,'This repository is outside the authorized installation scope.');
    const repo=selected;
    const page=<T>(path:string)=>access.get<T>(repoPath(repo.name)+path);
    const get=<T>(path:string)=>page<T>(path).then(response=>response.data);
    const reader=repositoryReader(repo.name,get,repo.id);
    const info=await reader.verifyIdentity();
    async function branch(name:string) {
      check(name.length>0&&name.length<=250&&!/[\x00-\x20\x7f]/.test(name)&&!['.','..'].includes(name),400,'Select a valid branch.');
      const result=await get<{name:string;commit:{sha:string}}>('/branches/'+encodeURIComponent(name));
      check(result?.name===name&&objectId.test(result.commit?.sha),422,'GitHub did not return an exact branch revision.');
      return result.commit.sha;
    }
    async function branchFile(ref:string,revision:string,path:string) {
      const language=languageOf(path);
      check(language&&filePath(path)&&objectId.test(revision),400,'Select a supported file and pinned branch revision.');
      check(await branch(ref)===revision,409,'The branch changed. Refresh its pinned file list.');
      const source=await pinnedSource(get,path,revision);
      const context:GitHubBranchContext={id:'github:'+repo.id+':'+ref,origin:'github-branch',repository:repo.name,path,headRef:ref,headRevision:revision};
      return {language,source,context};
    }
    const install=(await access.installations()).find(item=>item.id===record.installation);
    const target={...scope,repository:repo.id,installation:record.installation};
    const revisions=new Map<PublicationOperation,string>();
    if(betaPublication&&publisher){
      await publisher.verifySession();
      for(const operation of publicationOperations) {
        const revision=await betaPublication.revision(target,operation);
        if(revision)revisions.set(operation,revision);
      }
      publisher.checkWorkspace();
    }
    const publicationRevision=(operation:PublicationOperation)=>revisions.get(operation);
    const guardedPost: (operation:PublicationOperation,path:string,body:object)=>ReturnType<WriteRequest> = async(operation,path,body)=>{
      if(betaPublication) {
        const expected=publicationRevision(operation);
        try {
          check(publisher&&expected,403,'Beta publication has not been granted.');
          await publisher.verifySession();
          const current=await context(scope);
          check(current.generation===access.generation,403,'GitHub repository authorization changed.');
          const {repos:eligible}=await current.repositories(record.installation);
          const replacement=eligible.find(item=>item.id===repo.id&&item.name.toLowerCase()===repo.name.toLowerCase());
          const permissions=(await current.installations()).find(item=>item.id===record.installation);
          check(replacement&&(operation==='commit'?permissions?.contentsWrite:
            operation==='issue'?permissions?.issueWrite:permissions?.pullWrite),403,'GitHub installation permissions changed.');
          const confirmed=await repositoryReader(repo.name,async <T>(path:string)=>(await current.get<T>(repoPath(repo.name)+path)).data,repo.id).verifyIdentity();
          check(!confirmed.disabled&&!confirmed.archived&&(operation==='commit'?confirmed.permissions?.push:
            confirmed.permissions?.push||confirmed.permissions?.pull),403,'GitHub repository permissions changed.');
          check(await betaPublication.revision(target,operation)===expected,403,'Beta publication permission changed.');
          publisher.checkWorkspace();
          live(scope,access.generation);
        } catch {
          // All denials in this block precede transport dispatch.
          return {status:403,data:null,limited:false};
        }
      }
      return access.post(path,body);
    };
    const canPublish=install?.contentsWrite===true&&(betaPublication?!!publicationRevision('commit'):
      config.commitPublishing!==false&&config.publishRepository?.toLowerCase()===repo.name.toLowerCase());
    const write:WriteRequest=(path,body)=>{
      check(canPublish&&info.permissions?.push===true,403,'GitHub publishing is disabled for this repository.');
      check(path==='/git/refs'||path==='/graphql',403,'Unsupported GitHub publication operation.');
      return guardedPost('commit',path==='/graphql'?path:repoPath(repo.name)+path,body);
    };
    const contributionPermission=(kind:'pull'|'issue'|'review')=>{
      const scoped=betaPublication?!!publicationRevision(kind):
        config.contributions&&origin==='http://127.0.0.1:5225'&&config.publishRepository?.toLowerCase()===repo.name.toLowerCase()
        &&repo.name.toLowerCase()==='shubhjain09/codesentinel-integration-test';
      if(!scoped)return 'Contribution publishing is disabled for this repository. Use GitHub to finish.';
      if(kind==='issue'?install?.issueWrite!==true:install?.pullWrite!==true)
        return kind==='issue'?'The GitHub App needs Issues write access.':'The GitHub App needs Pull requests write access.';
      if((betaPublication||kind!=='review')&&info.permissions?.pull!==true&&info.permissions?.push!==true)
        return 'The connected GitHub account does not have repository access.';
      return '';
    };
    const writeContribution:WriteRequest=(path,body)=>{
      const kind=path==='/issues'?'issue':path==='/pulls'?'pull':/^\/pulls\/[1-9]\d{0,9}\/(reviews|comments)$/.test(path)?'review':null;
      check(kind,403,'Unsupported GitHub contribution operation.');
      if(betaPublication&&kind==='review')check(path.endsWith('/comments'),403,'The beta grant supports inline review comments only.');
      const restriction=contributionPermission(kind);
      check(!restriction,403,restriction);
      return guardedPost(kind,repoPath(repo.name)+path,body);
    };
    return {repo,info,page,get,reader,branch,branchFile,canPublish,write,contributionPermission,writeContribution,
      actor:access.login,grant:access.generation,publicationRevision};
  }

  function status(scope:Access) {
    const grant=read(scope);
    return {state:grant?.sealed?'authorized' as const:grant?'reauthorize' as const:'disconnected' as const,
      login:grant?.sealed?grant.login:null,installUrl:'https://github.com/apps/'+slug+'/installations/new'};
  }
  return {status,start,finish,disconnect,context,imports,repository,authorizedRecords,connectRepository};
}

export type GitHubAppRepository=Awaited<ReturnType<ReturnType<typeof createGitHubApp>['repository']>>;
