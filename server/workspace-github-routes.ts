import type { IncomingMessage, ServerResponse } from 'node:http';
import { accountFor, id, type DB } from './db.ts';
import { json } from './http-response.ts';
import { check, field, requestSession, type limiter } from './security.ts';
import { canAdmin } from './workspace-authorization.ts';
import { browseGitHub } from './github-browse.ts';
import type { Role, Workspace } from '../shared/types.ts';
import type { createGitHubApp } from './github-app.ts';
import type { githubReader } from './github.ts';

type GitHubApp = ReturnType<typeof createGitHubApp>;
type PublicReader = ReturnType<typeof githubReader>;
export async function workspaceGitHub({req, res, route, method, scope, workspace, urlQuery, db, github, githubApp,
  requireApp, appRecord, requireGitHub, githubRecord, workspaceBody, allowedRecords, revalidate, rates}: {
  req:IncomingMessage; res:ServerResponse; route:string; method:string; scope:{workspace:string;user:string};
  workspace:Workspace; urlQuery:URLSearchParams; db:DB; github:PublicReader|undefined; githubApp:GitHubApp|undefined;
  requireApp:()=>GitHubApp; appRecord:(id:string)=>Parameters<GitHubApp['repository']>[1]|undefined;
  requireGitHub:()=>PublicReader; githubRecord:(id:string)=>string;
  workspaceBody:(role?:'admin'|'owner')=>Promise<Record<string,unknown>>; allowedRecords:()=>Promise<string>;
  revalidate:(role?:'admin'|'owner')=>void; rates:ReturnType<typeof limiter>;
}) {
    const {workspace:w,user}=scope;
    const send=(status:number,data:unknown)=>{json(res,status,data);return true;};
    if(route==='/github-app/start'&&method==='POST') {
      await workspaceBody();
      rates('github-app-start:'+user,8,60_000);
      return send(200,{authorizationUrl:requireApp().start(scope,requestSession(req)!,res)});
    }
    if(route==='/github-app/connection'&&method==='DELETE') {
      revalidate();
      requireApp().disconnect(scope);
      return send(200,{state:'disconnected'});
    }
    if(route==='/github-app/installations'&&method==='GET') {
      rates('github-app:'+user,40,60_000);
      const access=await requireApp().context(scope);
      const installations=await access.installations();
      revalidate();
      return send(200,{items:installations});
    }
    if(route==='/github-app/catalog'&&method==='GET') {
      rates('github-app:'+user,40,60_000);
      const page=Number(urlQuery.get('page')??'1'), installation=Number(urlQuery.get('installation'));
      const search=(urlQuery.get('q')??'').trim().toLowerCase();
      check(Number.isSafeInteger(page)&&page>=1&&page<=20&&search.length<=120,400,'Choose a supported search or page.');
      const access=await requireApp().context(scope);
      const {repos,truncated}=await access.repositories(installation);
      const filtered=repos.filter(repo=>repo.name.toLowerCase().includes(search)).sort((a,b)=>a.name.localeCompare(b.name));
      revalidate();
      return send(200,{items:filtered.slice((page-1)*20,page*20),hasNext:filtered.length>page*20,truncated});
    }
    if(route==='/github-app/repositories'&&method==='POST') {
      const data=await workspaceBody('admin');
      rates('github-app:'+user,40,60_000);
      const record=await requireApp().connectRepository(scope,Number(data.installation),Number(data.repository),()=>revalidate('admin'));
      return send(200,record);
    }
    const appRepo=route.match(/^\/github-app\/repositories\/(live_[a-f0-9-]+)$/);
    if(appRepo&&method==='GET') {
      rates('github-app:'+user,40,60_000);
      const record=appRecord(appRepo[1]!);
      check(record,404,'GitHub App repository not found.');
      const repo=await requireApp().repository(scope,record);
      const result=await browseGitHub(repo,urlQuery);
      revalidate();
      return send(200,result);
    }
    if(method==='GET'&&route==='/github') return send(200,{
      state:github?'configured':'setup-required',
      allowed:canAdmin(workspace.role)?github?.allowed??[]:[],
      app:githubApp?.status(scope)??{state:'unconfigured' as const,login:null},
      canImport:canAdmin(workspace.role),
      appRepositories:db.prepare("SELECT r.id,r.name,r.kind FROM repositories r JOIN github_app_repositories a ON a.repositoryId=r.id WHERE r.workspaceId=? AND r.id IN (SELECT value FROM json_each(?)) ORDER BY r.name")
        .all(w,await allowedRecords()),
      repositories:db.prepare("SELECT r.id,r.name,r.kind FROM repositories r WHERE r.workspaceId=? AND r.kind='github' AND NOT EXISTS (SELECT 1 FROM github_app_repositories a WHERE a.repositoryId=r.id) ORDER BY r.name").all(w),
    });
    if(method==='POST'&&route==='/github/repositories') {
      check(canAdmin(workspace.role),403,'Only administrators may connect repositories.');
      const data=await workspaceBody('admin');
      rates('github:'+user,15,60_000);
      const name=field(data.name,'repository',3,140);
      const verified=await requireGitHub().verify(name);
      const current=accountFor(db,requestSession(req));
      const role=db.prepare('SELECT role FROM memberships WHERE workspaceId=? AND userId=?').get(w,user)?.role;
      check(current?.id===user&&!current.mustChange&&canAdmin(role as Role),403,'Workspace privileges changed.');
      let record=db.prepare('SELECT id,name,kind FROM repositories WHERE workspaceId=? AND name=? COLLATE NOCASE').get(w,verified.name);
      if (!record) {
        record={id:id(),name:verified.name,kind:'github'};
        db.prepare("INSERT INTO repositories VALUES (?,?,?,'github')").run(record.id!,w,verified.name);
      } else if(record.kind!=='github') {
        db.prepare("UPDATE repositories SET kind='github' WHERE id=? AND workspaceId=?").run(record.id!,w);
        record={...record,kind:'github'};
      }
      check(!appRecord(String(record.id)),409,'Use the GitHub App connection for this imported repository.');
      return send(200,{repository:record,verified});
    }
    const githubPull=route.match(/^\/github\/repositories\/(live_[a-f0-9-]+)(?:\/pulls\/([1-9][0-9]{0,9}))?$/);
    if(method==='GET'&&githubPull) {
      rates('github:'+user,15,60_000);
      const reader=requireGitHub();
      const name=githubRecord(githubPull[1]!);
      return send(200,githubPull[2]?(await reader.selection(name,Number(githubPull[2]))).option:await reader.verify(name));
    }
    return false;
}
