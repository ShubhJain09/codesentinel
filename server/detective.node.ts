import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectiveConfiguration, investigate, type DetectiveProvider } from './detective.ts';
import { applyProposal, sameProposal } from '../shared/proposals.ts';
import type { Finding, Scan } from '../shared/types.ts';
import { HttpError } from './security.ts';

const line='  node.innerHTML = summary;';
const finding={id:'live_f1',fileName:'source.js',ruleId:'CS-003',line:2,severity:'medium',evidence:line,
  message:'Unsafe HTML insertion',guidance:'Use textContent.'} as Finding;
const scan={id:'live_a1',fileName:'source.js',sha256:'a'.repeat(64),state:'completed',language:'javascript',profile:'uploaded',context:null} as Scan;
const question={finding,scan,source:'// Synthetic\n'+line,topic:'correct',useProvider:true,shareExample:false} as const;
const groq:DetectiveProvider={provider:'groq',apiKey:'local-transport-fixture',model:'openai/gpt-oss-120b'};

function providerReply(content:unknown,finish_reason='stop') {
  return Response.json({model:groq.model,choices:[{finish_reason,message:{
    reasoning:'Private reasoning must be ignored',content,
  }}]});
}

test('Groq sends the pinned model and medium effort without requesting raw reasoning',async()=>{
  const captured:Record<string,unknown>[]=[];
  const transport:typeof fetch=async (input,options)=>{
    assert.equal(String(input),'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(options?.redirect,'error');
    assert.equal(new Headers(options?.headers).get('authorization'),'Bearer '+groq.apiKey);
    const request=JSON.parse(String(options?.body));
    assert.equal(request.model,groq.model);
    assert.equal(request.reasoning_effort,'medium');
    assert.equal(request.include_reasoning,false);
    assert.equal(Object.hasOwn(request,'reasoning_format'),false);
    assert.equal(Object.hasOwn(request,'store'),false);
    assert.equal(request.response_format.json_schema.strict,true);
    captured.push(JSON.parse(request.messages[1].content));
    return providerReply(JSON.stringify({answer:'Use plain text for this field.',edit:'use_text_content'}));
  };
  const config={...groq,transport};
  const remote=await investigate(config,question);
  assert.equal(remote.mode,'provider');
  if(remote.mode==='provider') {
    assert.equal(remote.provider,'groq');
    assert.equal(remote.model,groq.model);
  }
  assert.equal(remote.proposal?.after,'  node.textContent = summary;');
  assert.ok(remote.proposal&&sameProposal(remote.proposal,remote.proposal));
  assert.equal(remote.proposal.sourceRevision,scan.sha256);
  assert.equal(remote.proposal.fileName,scan.fileName);
  assert.equal(remote.proposal.scanId,scan.id);
  assert.equal(remote.proposal.findingId,finding.id);
  assert.equal(sameProposal({...remote.proposal,fileName:'another.js'},remote.proposal),false);
  assert.equal(sameProposal({...remote.proposal,sourceRevision:'other'},remote.proposal),false);
  assert.equal(applyProposal('// Preserved\n'+line+'\n// Tail',remote.proposal),'// Preserved\n  node.textContent = summary;\n// Tail');
  assert.equal(applyProposal('// Synthetic\n  node.innerHTML = existing;',remote.proposal),undefined);
  assert.ok(!JSON.stringify(remote).includes('Private reasoning'));
  assert.ok(!JSON.stringify(captured[0]).includes(line));
  await assert.rejects(investigate(config,{...question,shareExample:true}),/Only curated synthetic/);
  assert.equal(captured.length,1);
  await investigate(config,{...question,scan:{...scan,context:{origin:'sample-pr'} as Scan['context']},shareExample:true});
  assert.equal(captured[1]?.syntheticExcerpt,line);
});

test('provider errors are sanitized and do not fall back silently or repeat requests',async()=>{
  let requests=0;
  for (const [status,http,message] of [
    [401,502,/rejected its server credential/],[429,429,/rate limit or quota/],[404,502,/configured AI model/],
  ] as const) {
    await assert.rejects(investigate({...groq,transport:async()=>{
      requests++;
      return new Response('Provider private diagnostic',{status});
    }},question),(error:unknown)=>error instanceof HttpError&&error.status===http
      &&message.test(error.message)&&!error.message.includes('private diagnostic'));
  }
  assert.equal(requests,3);
  await assert.rejects(investigate({...groq,transport:async()=>Response.json({model:'different-model',
    choices:[{message:{content:'{"answer":"test","edit":"none"}'}}]})},question),/did not confirm the configured model/);
  const malformed=['unparseable','{"answer":"unsafe edit","edit":{"file":"another.js"}}',
    '{"answer":"<think>internal trace</think>","edit":"none"}'];
  for(const value of malformed) {
    await assert.rejects(investigate({...groq,transport:async()=>providerReply(value)},question),/malformed|no usable final answer/);
  }
  await assert.rejects(investigate({...groq,transport:async()=>Response.json({choices:[{message:{refusal:'test'}}]})},question),/declined/);
  await assert.rejects(investigate({...groq,transport:async()=>providerReply('{}','length')},question),/incomplete/);
  await assert.rejects(investigate({...groq,transport:async()=>{throw new Error('network fixture');}},question),/timed out or could not/);
});

test('missing provider, deterministic guidance, and OpenAI compatibility remain independent',async()=>{
  await assert.rejects(investigate(undefined,question),/provider unavailable/);
  const local=await investigate(undefined,{...question,useProvider:false});
  assert.equal(local.mode,'rules');
  assert.equal(local.proposal?.after,'  node.textContent = summary;');
  await assert.rejects(investigate(undefined,{...question,useProvider:false,shareExample:true}),/requires a provider/);
  assert.equal(detectiveConfiguration({GROQ_API_KEY:'test-only'})?.model,groq.model);
  assert.equal(detectiveConfiguration({GROQ_API_KEY:'test-only',CS_DETECTIVE_MODEL:'different-model'}),undefined);
  const openai=detectiveConfiguration({OPENAI_API_KEY:'test-only',CS_DETECTIVE_MODEL:'approved-model'});
  assert.equal(openai?.provider,'openai');
  const answer=await investigate({...openai!,transport:async(input,options)=>{
    assert.equal(String(input),'https://api.openai.com/v1/chat/completions');
    const request=JSON.parse(String(options?.body));
    assert.equal(request.store,false);
    assert.equal(Object.hasOwn(request,'include_reasoning'),false);
    return Response.json({model:'approved-model',choices:[{message:{content:'Review whether the value is plain text.'}}]});
  }},question);
  assert.equal(answer.mode,'provider');
  if(answer.mode==='provider')assert.equal(answer.provider,'openai');
});
