import { parsePublicationCommand } from './beta-publication.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { accountFor, digest, transaction } from './db.ts';
import { body, check, field, validPassword } from './security.ts';
import { type AccountSecurityOptions, type AccountSession } from './account-session.ts';

export function createPlatformRoutes(options:AccountSecurityOptions, context:AccountSession) {
  const {db}=options;
  const {rates, userById, active, event, sensitive, send, invalidate}=context;
  return async (req:IncomingMessage,res:ServerResponse,path:string,current:string|undefined):Promise<boolean> => {
    const method=req.method;
    if(path==='/platform'||path==='/platform/access'||path==='/platform/view'||path==='/platform/roles'||path==='/platform/accounts'||path==='/platform/publication'){
      check(options.platform,404,'Platform administration is unavailable.');
      const actor=accountFor(db,current);
      check(actor&&current&&!actor.mustChange,401,'Sign in before using platform administration.');
      const authenticator=userById(actor.id)?.totpSecret;
      const hash=digest(current);
      if(method==='GET'&&path==='/platform/access'){
        const role=authenticator?await options.platform.roleFor(actor.id):null;
        check(accountFor(db,current)?.id===actor.id,401,'Your session has ended.');
        return send(res,200,{role});
      }
      check(authenticator,403,'Platform administration requires an authenticator.');
      sensitive(actor.id,hash);
      const passwordProof=method==='POST'&&(path==='/platform/view'||path==='/platform/roles'||path==='/platform/accounts'||path==='/platform/publication');
      const command=passwordProof?await body(req):null;
      const signIn=options.firebasePassword;
      let token:string|null=null;
      if(command){
        check(signIn,404,'Firebase password confirmation is unavailable.');
        rates((path==='/platform/accounts'?'platform-account-proof:':path==='/platform/publication'?'platform-publication-proof:':'platform-proof:')+actor.id,7,60_000);
        token=await signIn(actor.email,validPassword(command.password,1)).catch(()=>null);
        check(token,403,'Firebase password confirmation failed.');
        check(accountFor(db,current)?.id===actor.id,401,'Your session has ended.');
        sensitive(actor.id,hash);
      }
      const proof=token??/^Bearer ([A-Za-z0-9_.-]{1,16000})$/.exec(req.headers.authorization??'')?.[1];
      check(proof,401,'Provide verified Firebase identity proof for platform administration.');
      if(method==='GET'&&path==='/platform'||method==='POST'&&path==='/platform/view') {
        const result=await options.platform.view(proof,actor.id);
        const [firestoreCounts,firestoreOrganizations]=await Promise.all([
          options.validateFirebaseSession?undefined:options.firestoreMetrics?.(),
          options.firebaseLive&&!options.validateFirebaseSession?options.firestoreOrganizations?.():undefined,
        ]);
        if(firestoreCounts)await options.platform.confirm(proof,actor.id);
        sensitive(actor.id,hash);
        const counts={
          accounts:Number(db.prepare('SELECT COUNT(*) AS n FROM users').get()?.n),
          organizations:Number(db.prepare("SELECT COUNT(*) AS n FROM workspaces WHERE kind='organization'").get()?.n),
          scans:Number(db.prepare('SELECT COUNT(*) AS n FROM scans').get()?.n),
        };
        const accounts=db.prepare('SELECT id,username,name,disabled,emailVerifiedAt FROM users ORDER BY username LIMIT 100').all()
          .map(row=>({id:row.id,username:row.username,name:row.name,disabled:row.disabled===1,verified:!!row.emailVerifiedAt}));
        const organizations=db.prepare("SELECT w.id,w.name,COUNT(m.userId) AS members FROM workspaces w LEFT JOIN memberships m ON w.id=m.workspaceId WHERE w.kind='organization' GROUP BY w.id,w.name ORDER BY w.name LIMIT 100").all();
        return send(res,200,{...result,counts,accounts,organizations:firestoreOrganizations??organizations,...(firestoreCounts?{firestoreCounts}:{})});
      }
      if(path==='/platform/accounts'&&method==='POST'&&command){
        const action=command.action;
        check(action==='suspend'||action==='reactivate'||action==='revoke',400,'Choose a supported account action.');
        const target=field(command.target,'account identifier',41,41);
        const recheck=()=>{
          check(accountFor(db,current)?.id===actor.id&&userById(actor.id)?.totpSecret,403,'Platform access changed.');
          sensitive(actor.id,hash);
          const recipient=userById(target);
          check(recipient?.email.endsWith('@example.test'),404,'Synthetic app account not found.');
          if(action==='suspend'){
            const soleOwner=db.prepare(`
              SELECT 1 FROM memberships m JOIN workspaces w ON w.id=m.workspaceId
              WHERE m.userId=? AND m.role='owner' AND w.kind='organization' AND NOT EXISTS (
                SELECT 1 FROM memberships peer JOIN users u ON peer.userId=u.id
                WHERE peer.workspaceId=m.workspaceId AND peer.userId<>m.userId AND peer.role='owner'
                  AND u.disabled=0 AND u.mustChange=0 AND (u.emailRequired=0 OR u.emailVerifiedAt IS NOT NULL)
              ) LIMIT 1`).get(target);
            check(!soleOwner,409,'Transfer ownership of the organization before suspending this account.');
          }
        };
        recheck();
        await options.platform.changeAccount(proof,actor.id,target,action,recheck,disabled=>transaction(db,()=>{
          recheck();
          if(disabled!==undefined)db.prepare('UPDATE users SET disabled=? WHERE id=?').run(Number(disabled),target);
          invalidate(target);
          event(target,'Platform account '+action);
        }));
        return send(res,200,{updated:true});
      }
      if(path==='/platform/publication'&&method==='POST'&&command) {
        const publication=parsePublicationCommand(command);
        const recheck=()=>{
          check(accountFor(db,current)?.id===actor.id&&userById(actor.id)?.totpSecret,403,'Platform access changed.');
          sensitive(actor.id,hash);
          if(publication.action==='grant') {
            const {user,workspace,repository,installation}=publication.target;
            const eligible=db.prepare(`
              SELECT 1 FROM users u JOIN memberships m ON m.userId=u.id JOIN workspaces w ON w.id=m.workspaceId
              JOIN repositories r ON r.workspaceId=w.id JOIN github_app_repositories a ON a.repositoryId=r.id
              WHERE u.id=? AND u.disabled=0 AND u.mustChange=0 AND u.emailVerifiedAt IS NOT NULL
                AND w.id=? AND w.kind='organization' AND m.role IN ('admin','owner') AND a.remoteId=? AND a.installation=?
            `).get(user,workspace,repository,installation);
            check(eligible,403,'Choose a verified organization administrator and an imported repository in that organization.');
          }
        };
        recheck();
        return send(res,200,await options.platform.managePublication(proof,actor.id,publication,recheck));
      }
      check(method==='POST'&&path==='/platform/roles'&&command,405,'Method not allowed.');
      const target=field(command.target,'account identifier',41,41);
      const next=command.role;
      check(next===null||next==='platform-owner'||next==='platform-admin',400,'Choose a valid platform role.');
      const recheck=()=>{
        check(accountFor(db,current)?.id===actor.id&&userById(actor.id)?.totpSecret,403,'Platform access changed.');
        sensitive(actor.id,hash);
        const recipient=userById(target);
        if(next)check(active(recipient)&&recipient.emailVerifiedAt&&!recipient.mustChange,403,'Select a verified active account.');
      };
      recheck();
      await options.platform.changeRole(proof,actor.id,target,next,recheck);
      return send(res,200,{updated:true});
    }
    return false;
  };
}
