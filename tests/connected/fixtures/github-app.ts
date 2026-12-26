import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import type {GitHubAppConfiguration} from '../../../server/github-app.ts';

export const repoId=701;
export const installationId=419;
export const repoName='fixture-org/security-review';
export const source='export function renderProfile(field, label) {\n  // Render the supplied profile label.\n  field.innerHTML = label;\n}\n';
const base='a'.repeat(40), head='b'.repeat(40);
export {base,head};
const blob=createHash('sha1').update('blob '+Buffer.byteLength(source)+'\0').update(source).digest('hex');
const repo={id:repoId,full_name:repoName,private:true,visibility:'private',default_branch:'main',fork:true,description:'Synthetic review repository.'};
const pull={number:12,title:'Update profile rendering',state:'open',draft:true,body:'Synthetic pull request body.',
  changed_files:1,base:{ref:'main',sha:base,repo:{full_name:repoName}},head:{ref:'review',sha:head},user:{login:'fixture-author'}};
const file={filename:'profile.js',sha:blob,status:'modified',additions:1,deletions:1,
  patch:'@@ -1,4 +1,4 @@\n export function renderProfile(field, label) {\n   // Render the supplied profile label.\n-  field.textContent = label;\n+  field.innerHTML = label;\n }'};
const access='ghu_fixture_access_valid', updatedAccess='ghu_fixture_access_updated', refresh='ghr_fixture_refresh_valid';
const missing=()=>Response.json({}, {status:404});

export function fixtureGitHubApp() {
  const controls={installed:true,read:true,suspended:false,revoked:false,rateLimited:false,fail:false,brokenBlob:false,branchSha:head};
  const exchangeCalls:string[]=[];
  const reads:string[]=[];
  let pauseRepositoryList:(()=>Promise<void>)|undefined;
  let verifyPKCE:((verifier:string)=>void)|undefined;
  const configuration:GitHubAppConfiguration={
    clientId:'Iv1.EvaluationFixture',secret:'synthetic-app-client-secret-fixture',slug:'codesentinel-repository-fixture',
    key:Buffer.alloc(32,13),transport:async(input,options)=>{
      const url=new URL(String(input));
      assert.equal(options?.redirect,'error');
      if(url.origin==='https://github.com'){
        assert.equal(url.pathname,'/login/oauth/access_token');
        assert.equal(options?.method,'POST');
        const data=new URLSearchParams(String(options.body));
        assert.equal(data.get('client_id'),configuration.clientId);
        assert.equal(data.get('client_secret'),configuration.secret);
        const refreshing=data.get('grant_type')==='refresh_token';
        if(refreshing)assert.equal(data.get('refresh_token'),refresh);
        else {
          assert.match(data.get('redirect_uri')??'',/^http:\/\/127\.0\.0\.1:\d+\/api\/academic\/v1\/github-app\/callback$/);
          verifyPKCE?.(data.get('code_verifier')??'');
        }
        exchangeCalls.push(refreshing?'refresh':'authorize');
        if(data.get('code')==='denied')return Response.json({error:'bad_verification_code'});
        return Response.json({access_token:refreshing?updatedAccess:access,refresh_token:refresh,token_type:'bearer',scope:'',
          expires_in:data.get('code')==='short'?1:28800,refresh_token_expires_in:15897600});
      }
      assert.equal(url.origin,'https://api.github.com');
      assert.equal(options?.method,'GET');
      const authorization=new Headers(options?.headers).get('Authorization');
      assert.ok(authorization==='Bearer '+access||authorization==='Bearer '+updatedAccess);
      reads.push(url.pathname);
      if(controls.fail)throw new Error('Synthetic provider unavailable.');
      if(controls.rateLimited)return Response.json({message:'private provider value'}, {status:403,headers:{'x-ratelimit-remaining':'0'}});
      if(controls.revoked)return Response.json({}, {status:401});
      if(url.pathname==='/user')return Response.json({id:42,login:'fixture-author'});
      if(url.pathname==='/user/installations')return Response.json({total_count:1,installations:[{
        id:installationId,account:{login:'fixture-org',type:'Organization'},suspended_at:controls.suspended?'2026-01-01':null,
        permissions:{contents:controls.read?'read':'none'},app_slug:configuration.slug,
      }]});
      if(url.pathname==='/user/installations/'+installationId+'/repositories'){
        await pauseRepositoryList?.();
        return Response.json({total_count:controls.installed?1:0,repositories:controls.installed?[repo]:[]});
      }
      const prefix='/repos/'+repoName;
      assert.ok(url.pathname===prefix||url.pathname.startsWith(prefix+'/'));
      const sub=url.pathname.slice(prefix.length);
      if(!sub)return Response.json({...repo,parent:{full_name:'fixture-parent/demo'}});
      if(sub==='/branches')return Response.json([{name:'main',protected:true,commit:{sha:controls.branchSha}}],
        {headers:{link:'<https://api.github.com/api>; rel="next"'}});
      if(sub==='/branches/main')return Response.json({name:'main',commit:{sha:controls.branchSha}});
      if(sub==='/commits'){
        assert.equal(url.searchParams.get('sha'),controls.branchSha);
        return Response.json([{sha:head,commit:{message:'Review profile change',author:{name:'Synthetic Contributor',date:'2026-01-01T00:00:00Z'}}}]);
      }
      if(sub==='/contributors')return Response.json([{login:'fixture-author',contributions:1}]);
      if(sub==='/pulls')return Response.json(url.searchParams.get('state')==='closed'?[]:[pull]);
      if(sub==='/pulls/12')return Response.json(pull);
      if(sub==='/issues')return Response.json([{number:18,title:'Accessibility follow-up',state:'closed',user:{login:'fixture-author'}},{...pull,pull_request:{}}]);
      if(sub==='/issues/18')return Response.json({number:18,title:'Accessibility follow-up',body:'Check keyboard focus.',state:'closed',user:{login:'fixture-author'}});
      if(sub==='/compare/'+base+'...'+head)return Response.json({files:[file]});
      if(sub==='/contents'){
        assert.equal(url.searchParams.get('ref'),controls.branchSha);
        return Response.json([{path:'profile.js',type:'file',size:Buffer.byteLength(source)}]);
      }
      if(sub==='/contents/profile.js') {
        assert.ok([head,controls.branchSha].includes(url.searchParams.get('ref')??''));
        return Response.json({type:'file',path:'profile.js',encoding:'base64',size:Buffer.byteLength(source),
          content:Buffer.from(controls.brokenBlob?source.replace('profile label','changed label'):source).toString('base64'),sha:blob});
      }
      if(sub==='/contents/CONTRIBUTING.md'){
        const book='Review the exact source revision before proposing changes.\n';
        return Response.json({type:'file',path:'CONTRIBUTING.md',encoding:'base64',size:Buffer.byteLength(book),content:Buffer.from(book).toString('base64'),
          sha:createHash('sha1').update('blob '+Buffer.byteLength(book)+'\0').update(book).digest('hex')});
      }
      return missing();
    },
  };
  return {configuration,controls,reads,exchangeCalls,pauseRepositoryList:(pause?:()=>Promise<void>)=>{pauseRepositoryList=pause;},expectVerifier:(callback:(verifier:string)=>void)=>{verifyPKCE=callback;}};
}
