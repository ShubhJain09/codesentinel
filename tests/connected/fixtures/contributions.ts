import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { GitHubAppConfiguration } from '../../../server/github-app.ts';
import type { DetectiveProvider } from '../../../server/detective.ts';

export const fixtureRepository='ShubhJain09/codesentinel-integration-test';
export const fixtureRepositoryId=761;
export const installationId=36;
export const fixtureActor='synthetic-reviewer';
export const baseRevision='a'.repeat(40),headRevision='b'.repeat(40),otherRevision='c'.repeat(40);
export const fixtureHead='codesentinel/review-fixture';
export const fixtureSource='export const label = "Reviewed";\n';
const filename='label.js';
const fixtureDiff='@@ -1 +1 @@\n-export const label = "Draft";\n+export const label = "Reviewed";';
const form='name: Bug report\ndescription: Add reproducible steps\nbody:\n  - type: input\n    id: version\n    attributes:\n      label: App version\n    validations:\n      required: true\n  - type: textarea\n    id: steps\n    attributes:\n      label: Steps to reproduce\n';
export function contributionFixture(origin='http://127.0.0.1:5225') {
  const controls={pullWrite:true,issueWrite:true,installed:true,form:true,uncertain:false,ambiguous:false,rateLimit:false,
    actor:fixtureActor,pullAuthor:'fixture-maintainer',head:headRevision};
  const writes:{path:string;payload:Record<string,unknown>}[]=[];
  const opened:Record<string,unknown>[]=[];
  const providerInputs:string[]=[];
  const remote={id:fixtureRepositoryId,full_name:fixtureRepository,private:true,default_branch:'main',fork:false,has_issues:true};
  const commentByReview=new Map<string,{path:string;position:number;body:string}[]>();
  const pull=()=>({number:14,title:'Clarify the profile label',body:'Review a small label improvement.',draft:false,state:'open',
    user:{login:controls.pullAuthor},changed_files:1,base:{ref:'main',sha:baseRevision,repo:remote},head:{ref:fixtureHead,sha:controls.head,repo:remote}});
  function blob(path:string,source:string){
    return {path,type:'file',encoding:'base64',size:Buffer.byteLength(source),content:Buffer.from(source).toString('base64'),
      sha:createHash('sha1').update('blob '+Buffer.byteLength(source)+'\0').update(source).digest('hex')};
  }
  const missing=()=>Response.json({}, {status:404});
  const configuration:GitHubAppConfiguration={
    clientId:'Iv1.SyntheticSubject',secret:'fixture-secret-for-auth',key:Buffer.alloc(32,19),slug:'codesentinel-contribution-fixture',
    publishRepository:fixtureRepository,contributions:true,commitPublishing:false,
    transport:async(raw,request)=>{
      const url=new URL(String(raw));
      if(url.origin==='https://github.com'){
        assert.equal(url.pathname,'/login/oauth/access_token');
        const fields=new URLSearchParams(String(request?.body));
        assert.equal(fields.get('redirect_uri'),origin+'/api/academic/v1/github-app/callback');
        assert.match(fields.get('code_verifier')??'',/^[a-f0-9]{64}$/);
        return Response.json({access_token:'ghu_synthetic_contribution_subject',refresh_token:'ghr_synthetic_contribution_subject',
          token_type:'bearer',scope:'',expires_in:28800,refresh_token_expires_in:15897600});
      }
      assert.equal(url.origin,'https://api.github.com');
      const authorized=new Headers(request?.headers).has('authorization');
      const path=decodeURIComponent(url.pathname);
      const prefix='/repos/'+fixtureRepository;
      if(path==='/user'){assert.ok(authorized);return Response.json({id:45,login:controls.actor});}
      if(path==='/user/installations'){
        assert.ok(authorized);
        return Response.json({installations:[{id:installationId,account:{login:'ShubhJain09',type:'User'},app_slug:configuration.slug,
          permissions:{contents:'write',pull_requests:controls.pullWrite?'write':'read',issues:controls.issueWrite?'write':'read'}}]});
      }
      if(path==='/user/installations/'+installationId+'/repositories'){
        assert.ok(authorized);
        return Response.json({total_count:controls.installed?1:0,repositories:controls.installed?[remote]:[]});
      }
      if(!path.startsWith(prefix))return missing();
      const sub=path.slice(prefix.length);
      if(!authorized)return sub?missing():Response.json({...remote,private:false});
      if(request?.method==='POST'){
        const payload=JSON.parse(String(request.body)) as Record<string,unknown>;
        writes.push({path:sub,payload});
        if(controls.rateLimit)return Response.json({}, {status:403,headers:{'retry-after':'30'}});
        const common={...payload,user:{login:controls.actor},created_at:new Date().toISOString()};
        let result:Record<string,unknown>;
        if(sub==='/issues')result={...common,number:31+writes.length};
        else if(sub==='/pulls')result={...common,number:71,base:pull().base,head:pull().head};
        else if(sub==='/pulls/14/reviews'){
          const id=4_000_000_015;
          const state=payload.event==='APPROVE'?'APPROVED':payload.event==='REQUEST_CHANGES'?'CHANGES_REQUESTED':'COMMENTED';
          result={...common,id,state,submitted_at:common.created_at};
          commentByReview.set(String(id),payload.comments as {path:string;position:number;body:string}[]);
        }else if(sub==='/pulls/14/comments')result={...common,id:4_000_000_016};
        else throw new Error('The test attempted an unexpected external write');
        opened.push({...result,sub});
        if(controls.uncertain)throw new Error('Synthetic response lost after receipt');
        return Response.json(result,{status:sub.endsWith('/reviews')?200:201});
      }
      if(!sub)return Response.json({...remote,permissions:{pull:true,push:true}});
      if(sub==='/branches')return Response.json([{name:'main'},{name:fixtureHead}]);
      if(sub==='/branches/main')return Response.json({name:'main',commit:{sha:baseRevision}});
      if(sub==='/branches/'+fixtureHead)return Response.json({name:fixtureHead,commit:{sha:controls.head}});
      if(sub==='/pulls/14')return Response.json(pull());
      if(sub==='/pulls')return Response.json(opened.filter(item=>item.sub===sub));
      if(sub==='/issues'){
        const items=opened.filter(item=>item.sub===sub);
        if(controls.ambiguous&&items.length)items.push({...items[0],number:99});
        return Response.json([...items,{number:22,title:'Label display issue',body:'Existing report about profile label.',state:'closed'},
          {...pull(),pull_request:{}}]);
      }
      if(sub==='/pulls/14/reviews'||sub==='/pulls/14/comments')return Response.json(opened.filter(item=>item.sub===sub));
      if(/^\/pulls\/14\/reviews\/\d+\/comments$/.test(sub))return Response.json(commentByReview.get(sub.split('/')[4]!)??[]);
      if(sub==='/compare/'+baseRevision+'...'+controls.head)return Response.json({base_commit:{sha:baseRevision},ahead_by:1,
        files:[{filename,sha:blob(filename,fixtureSource).sha,patch:fixtureDiff,status:'modified',additions:1,deletions:1}],
        commits:[{sha:controls.head,commit:{message:'Clarify profile label'},author:{login:'fixture-maintainer'}}]});
      if(sub==='/contents/CONTRIBUTING.md')return Response.json(blob('CONTRIBUTING.md','# Contributions\n\nSummarize the change and describe verification.\n'));
      if(sub==='/contents/.github/PULL_REQUEST_TEMPLATE.md')return Response.json(blob('.github/PULL_REQUEST_TEMPLATE.md','## Summary\n\n## Verification\n'));
      if(sub==='/contents/.github/ISSUE_TEMPLATE'&&controls.form)return Response.json([{path:'.github/ISSUE_TEMPLATE/bug.yml',type:'file',size:form.length}]);
      if(sub==='/contents/.github/ISSUE_TEMPLATE/bug.yml'&&controls.form)return Response.json(blob('.github/ISSUE_TEMPLATE/bug.yml',form));
      if(sub==='/contents/'+filename)return Response.json(blob(filename,fixtureSource));
      return missing();
    },
  };
  const detective:DetectiveProvider={provider:'groq',model:'openai/gpt-oss-120b',apiKey:'synthetic-contribution-review-key',
    transport:async(raw,request)=>{
      assert.equal(String(raw),'https://api.groq.com/openai/v1/chat/completions');
      const params=JSON.parse(String(request?.body));
      providerInputs.push(params.messages[1].content);
      const {body}=JSON.parse(params.messages[1].content) as {body:string};
      return Response.json({model:'openai/gpt-oss-120b',choices:[{finish_reason:'stop',message:{content:JSON.stringify({
        summary:'Evidence: the draft describes the label. Inference: clarify the expected text.',
        suggestions:body.includes('The text changes')?[{original:'The text changes',replacement:'The profile label changes',reason:'Name the affected control.'}]:[],
      })}}]});
    },
  };
  return {controls,configuration,detective,writes,opened,providerInputs};
}
