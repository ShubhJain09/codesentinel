import type { IncomingMessage, ServerResponse } from 'node:http';
import { accountFor, digest, transaction } from './db.ts';
import { body, check, normalizedEmail, requestSession } from './security.ts';
import { authorization, exchange, oauthCheck, OAuthFailure, randomToken, type OAuthProvider } from './oauth.ts';
import { allowedAvatar } from './accounts.ts';
import { ttl, fresh, flowCookie, signupCookie, signupKind, readCookie, type Flow, type Signup, type AccountSecurityOptions, type AccountSession } from './account-session.ts';

export function createOAuthAccountRoutes(options:AccountSecurityOptions, context:AccountSession) {
  const {db, origin, oauth}=options;
  const {rates, userById, userByEmail, identityFor, active, event, session, sensitive, ephemeral, cookies, send, redirect, ticket, findTicket, consume, destination, registration, createUser, beginLogin, useFactor}=context;
  async function oauthRoute(req:IncomingMessage,res:ServerResponse,url:URL,provider:OAuthProvider,action:string) {
    const current=requestSession(req), account=accountFor(db,current);
    if(action==='start'&&req.method==='POST') {
      rates('oauth:'+req.socket.remoteAddress,16,60_000);
      check(oauth[provider],503,'This sign-in provider is unconfigured.');
      const data=await body(req);
      const mode=data.mode;
      check(mode==='login'||mode==='register'||mode==='link'||mode==='reauth',400,'Choose a sign-in action.');
      const browser=randomToken();
      const flow:Flow={provider,browserHash:digest(browser),verifier:randomToken(),nonce:randomToken(),mode,destination:destination(data.returnTo)};
      if(mode==='link'||mode==='reauth') {
        check(account&&current&&!account.mustChange,401,'Sign in to your existing account first.');
        const user=userById(account.id)!;
        flow.sessionHash=digest(current);
        check(session(flow.sessionHash,user.id),401,'Your session has ended.');
        if(mode==='link')sensitive(user.id,flow.sessionHash);
        else {
          check(db.prepare('SELECT 1 FROM oauth_identities WHERE userId=? AND provider=?').get(user.id,provider),403,'Select a linked provider.');
          if(user.totpSecret)useFactor(user,data.code);
        }
      }
      const state=ticket('oauth',mode==='link'||mode==='reauth'?account!.id:null,flow);
      cookies(res,ephemeral(flowCookie,browser,600,'Lax'));
      return send(res,200,{authorizationUrl:authorization(oauth,provider,origin,state,flow)});
    }
    if(action==='callback'&&req.method==='GET') {
      const state=url.searchParams.get('state');
      const stored=findTicket(state,'oauth');
      const browser=readCookie(req,flowCookie);
      const flow=stored?JSON.parse(stored.data) as Flow:undefined;
      if(!stored||!flow||!browser||flow.provider!==provider||flow.browserHash!==digest(browser)||!consume(state!,'oauth')) {
        console.warn('[oauth] '+JSON.stringify({provider,result:'rejected',reason:'state_rejected'}));
        return redirect(res,'/auth/oauth-return?problem=state');
      }
      cookies(res,ephemeral(flowCookie,'',0,'Lax'));
      const accountOperation=flow.mode==='link'||flow.mode==='reauth';
      const next='/auth/oauth-return?'+new URLSearchParams(accountOperation
        ? {return:'/app/settings',operation:flow.mode,provider}
        : {return:flow.destination});
      const recordResult=(result:'succeeded'|'rejected',reason:string)=>{
        const message='[oauth] '+JSON.stringify({provider,mode:flow.mode,result,reason});
        if(result==='rejected')console.warn(message);
        else console.info(message);
      };
      try {
        const code=url.searchParams.get('code');
        oauthCheck(!url.searchParams.has('error'),'authorization_declined');
        oauthCheck(code&&code.length<=2048,'code_invalid');
        const identity=await exchange(oauth,provider,origin,code,flow,subject=>
          flow.mode==='link'||(!accountOperation&&!identityFor(provider,subject)));
        if(provider==='google'||flow.mode==='link')oauthCheck(identity.email,'verified_email_required');
        const existing=identityFor(provider,identity.subject);
        if(flow.mode==='link'||flow.mode==='reauth') {
          oauthCheck(stored.userId&&flow.sessionHash,'session_expired');
          const user=userById(stored.userId);
          oauthCheck(active(user)&&!user.mustChange,'session_expired');
          // The cross-site return may lack the Strict session cookie. Recheck the session bound to the consumed flow.
          const activeSession=session(flow.sessionHash,user.id);
          oauthCheck(activeSession,'session_expired');
          if(flow.mode==='reauth') {
            oauthCheck(existing?.userId===user.id,'identity_mismatch');
            db.prepare('UPDATE sessions SET reauth=? WHERE token=?').run(Date.now(),flow.sessionHash);
            event(user.id,'Reauthenticated via '+provider);
            recordResult('succeeded','reauthenticated');
          } else {
            oauthCheck(Number(activeSession.reauth)>=Date.now()-fresh,'reauth_required');
            oauthCheck(!existing&&!db.prepare('SELECT 1 FROM oauth_identities WHERE provider=? AND userId=?').get(provider,user.id),
              'identity_already_linked');
            transaction(db,()=>{
              db.prepare('INSERT INTO oauth_identities VALUES (?,?,?)').run(provider,identity.subject,user.id);
              event(user.id,'Linked '+provider);
            });
            recordResult('succeeded','linked');
          }
          return redirect(res,next);
        }
        if(!existing) {
          oauthCheck(identity.email,'verified_email_required');
          let email:string;
          try {email=normalizedEmail(identity.email);}
          catch {throw new OAuthFailure('identity_invalid');}
          oauthCheck(!userByEmail(email),'email_conflict');
          const name=typeof identity.name==='string' ? identity.name.trim() : '';
          const signup:Signup={provider,subject:identity.subject,email,destination:flow.destination,
            name:name.length>=2&&name.length<=80&&!/[\x00-\x1f\x7f]/.test(name)?name:'',
            avatar:typeof identity.picture==='string'&&allowedAvatar(identity.picture)?identity.picture:''};
          const previous=readCookie(req,signupCookie);
          if(previous)consume(previous,signupKind);
          cookies(res,ephemeral(signupCookie,ticket(signupKind,null,signup),ttl/1000));
          recordResult('succeeded','onboarding_ready');
          return redirect(res,'/auth/oauth-signup');
        }
        const user=userById(String(existing.userId));
        oauthCheck(active(user)&&!user.mustChange,'account_unavailable');
        beginLogin(res,user);
        recordResult('succeeded',user.totpSecret?'factor_required':'signed_in');
        return redirect(res,next);
      } catch(error) {
        const reason=error instanceof OAuthFailure?error.reason:'unexpected';
        recordResult('rejected',reason);
        return redirect(res,next+'&'+new URLSearchParams({problem:'identity',reason}));
      }
    }
    return false;
  }

  async function completeOAuthSignup(req:IncomingMessage,res:ServerResponse,current:string|undefined) {
    check(!accountFor(db,current),409,'Sign out before creating a separate account.');
    const token=readCookie(req,signupCookie);
    const pending=findTicket(token,signupKind);
    check(token&&pending,401,'This provider setup expired. Continue with your provider again.');
    const signup=JSON.parse(pending.data) as Signup;
    if(req.method==='GET') {
      const {provider,name,email,avatar,destination}=signup;
      return send(res,200,{provider,name,email,avatar,destination,inviteRequired:!!options.registrationCode});
    }
    check(req.method==='POST',405,'Method not allowed.');
    rates('oauth-signup:'+req.socket.remoteAddress,20,60_000);
    const profile=registration(await body(req));
    const user=transaction(db,()=>{
      check(consume(token,signupKind),401,'This provider setup expired. Continue with your provider again.');
      check(!identityFor(signup.provider,signup.subject),409,'This provider is already connected. Sign in with it.');
      check(!userByEmail(signup.email),409,'An account with this email already exists. Sign in to it and connect the provider in Account security.');
      check(!db.prepare('SELECT 1 FROM users WHERE username=?').get(profile.username),409,'This username is taken. Choose another.');
      const created=createUser(signup.email,'',profile,true,signup.avatar);
      db.prepare('INSERT INTO oauth_identities VALUES (?,?,?)').run(signup.provider,signup.subject,created.id);
      event(created.id,'Linked '+signup.provider);
      return created;
    });
    cookies(res,ephemeral(signupCookie,'',0));
    console.info('[oauth] '+JSON.stringify({provider:signup.provider,mode:'register',result:'succeeded',reason:'registered'}));
    return send(res,201,beginLogin(res,user));
  }

  return async (req:IncomingMessage,res:ServerResponse,url:URL,path:string,current:string|undefined):Promise<boolean> => {
    if(path==='/oauth/signup')return completeOAuthSignup(req,res,current);
    const oauthMatch=/^\/oauth\/(google|github)\/(start|callback)$/.exec(path);
    if(oauthMatch)return oauthRoute(req,res,url,oauthMatch[1] as OAuthProvider,oauthMatch[2]!);
    return false;
  };
}
