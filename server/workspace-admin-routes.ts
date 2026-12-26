import type { IncomingMessage, ServerResponse } from 'node:http';
import { audit, activeOwnerCount, createManagedAccount, changeManagedAccount } from './accounts.ts';
import { canAdmin } from './workspace-authorization.ts';
import { check, normalizedUsername, requestSession, type limiter } from './security.ts';
import { transaction, type DB } from './db.ts';
import { json } from './http-response.ts';
import { visibleRepository } from './scan-records.ts';
import { SEMGREP_VERSION } from './scanner.ts';
import type { Role, Workspace } from '../shared/types.ts';
import type { workspaceInsights } from './workspace-insights.ts';

const roles = new Set<Role>(['owner','admin','member']);

export async function workspaceAdministration({db, req, res, workspace, user, route, method, firebaseBound, rates, workspaceBody,
  allowedRecords, revalidate, overview, engineReady}: {
  db:DB; req:IncomingMessage; res:ServerResponse; workspace:Workspace; user:string; route:string; method:string; firebaseBound:boolean;
  rates:ReturnType<typeof limiter>; workspaceBody:(role?:'admin'|'owner')=>Promise<Record<string, unknown>>;
  allowedRecords:()=>Promise<string>; revalidate:(role?:'admin'|'owner')=>void;
  overview:ReturnType<typeof workspaceInsights>['overview']; engineReady:boolean;
}) {
  const w=workspace.id;
  const send=(status:number,data:unknown)=>{json(res,status,data);return true;};
    if (method === 'GET' && route === '/members') {
      const members=db.prepare('SELECT u.id,u.username,u.name,m.role,u.disabled,u.mustChange,(u.managedBy=m.workspaceId) AS managed FROM memberships m JOIN users u ON u.id=m.userId WHERE m.workspaceId=? ORDER BY u.username').all(w);
      return send(200,members.map(member=>({...member,disabled:!!member.disabled,managed:!!member.managed,mustChange:!!member.mustChange})));
    }
    if (method === 'POST' && route === '/members') {
      check(workspace.kind === 'organization' && canAdmin(workspace.role), 403, 'Only organization administrators can add a member.');
      const data = await workspaceBody('admin');
      const username = normalizedUsername(data.username);
      const target = db.prepare('SELECT id FROM users WHERE username=? AND disabled=0 AND (managedBy IS NULL OR managedBy=?)').get(username,w);
      check(target, 404, 'Account not found.');
      transaction(db,()=>{
        const result=db.prepare("INSERT OR IGNORE INTO memberships VALUES (?,?,'member')").run(w,target.id!);
        check(result.changes===1,409,'Account already belongs to this organization.');
        audit(db,w,user,String(target.id),'membership.add');
      });
      return send( 201, {added:true});
    }
    const memberPath = route.match(/^\/members\/(live_[a-f0-9-]+)$/);
    if (method === 'PATCH' && memberPath) {
      check(workspace.kind === 'organization' && workspace.role === 'owner', 403, 'Only an organization owner can change roles.');
      const data = await workspaceBody('owner');
      const role = data.role as Role;
      check(roles.has(role), 400, 'Choose a valid role.');
      transaction(db, () => {
        const member = db.prepare('SELECT m.role,u.disabled,u.mustChange FROM memberships m JOIN users u ON u.id=m.userId WHERE m.workspaceId=? AND u.id=?').get(w,memberPath[1]!);
        check(member, 404, 'Member not found.');
        if(member.role==='owner'&&member.disabled===0&&member.mustChange===0&&role!=='owner') {
          check(activeOwnerCount(db,w)>1,409,'Keep at least one active owner.');
        }
        if(role==='owner') check(member.disabled===0&&member.mustChange===0,409,'Activate the account before assigning an owner.');
        if (member.role!==role) {
          db.prepare('UPDATE memberships SET role=? WHERE workspaceId=? AND userId=?').run(role,w,memberPath[1]!);
          audit(db,w,user,memberPath[1]!,'membership.role.'+role);
        }
      });
      return send( 200, {updated:true});
    }
    if (method==='POST' && route==='/managed-accounts') {
      check(!firebaseBound,403,'Add an existing CodeSentinel account to this organization.');
      check(workspace.kind==='organization'&&workspace.role==='owner',403,'Only an organization owner can create managed accounts.');
      rates('managed:'+user,10,60_000);
      return send(201,await createManagedAccount(db,w,user,requestSession(req),await workspaceBody('owner')));
    }
    const managed=route.match(/^\/managed-accounts\/(live_[a-f0-9-]+)$/);
    if (method==='PATCH'&&managed) {
      check(!firebaseBound,403,'Managed passwords are unavailable for this workspace.');
      check(workspace.kind==='organization'&&workspace.role==='owner',403,'Only an organization owner can manage these accounts.');
      rates('managed:'+user,10,60_000);
      const data=await workspaceBody('owner');
      return send(200,await changeManagedAccount(db,w,user,requestSession(req),managed[1]!,data.action));
    }
    if(method==='GET'&&route==='/audit') {
      check(canAdmin(workspace.role),403,'This route requires workspace administrator access.');
      return send(200,db.prepare([
        'SELECT a.id,actor.username AS actor,subject.username AS subject,a.action,a.at FROM privileged_audit a',
        'JOIN users actor ON actor.id=a.actorId JOIN users subject ON subject.id=a.subjectId',
        'WHERE a.workspaceId=? ORDER BY a.at DESC,a.id DESC LIMIT 100',
      ].join(' ')).all(w));
    }
    if (method === 'GET' && route === '/admin') {
      check(canAdmin(workspace.role), 403, 'This route requires workspace administrator access.');
      const allowed=await allowedRecords();
      revalidate('admin');
      const summary = overview(w,allowed,user);
      return send( 200, {
        role:workspace.role, scanner:engineReady ? SEMGREP_VERSION : 'unavailable',
        members:Number(db.prepare('SELECT COUNT(*) AS total FROM memberships WHERE workspaceId=?').get(w)?.total),
        repositories:Number(db.prepare('SELECT COUNT(*) AS total FROM repositories WHERE workspaceId=? AND '+visibleRepository('repositories.id')).get(w,allowed)?.total),
        scans:summary.scans, failed:summary.failed,
      });
    }
  return false;
}
