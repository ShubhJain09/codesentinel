import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { githubConfiguration, githubReader } from './github.ts';

test('GitHub reader verifies repository scope, complete diff and pinned source with GET only',async()=>{
  const base='a'.repeat(40),head='b'.repeat(40);
  const source='const mode = "local";\nconst label = "example";\n';
  const sha=createHash('sha1').update('blob '+Buffer.byteLength(source)+'\0').update(source).digest('hex');
  const selection='https://api.github.com/repos/example/fixture';
  const pull={number:3,title:'Add a fixture label',changed_files:1,base:{ref:'main',sha:base,repo:{full_name:'example/fixture'}},head:{ref:'fixture',sha:head}};
  const requests:string[]=[];
  let broken=false;
  const transport:typeof fetch=async(input,options)=>{
    const url=String(input);requests.push(url);
    assert.equal(options?.method,'GET');assert.equal(options?.redirect,'error');
    assert.ok(url.startsWith(selection));
    if(url===selection)return Response.json({full_name:'example/fixture',private:false,default_branch:'main'});
    if(url.includes('/pulls?'))return Response.json([pull]);
    if(url.includes('/branches?'))return Response.json([{name:'main',commit:{sha:base}}]);
    if(url.endsWith('/pulls/3'))return Response.json(pull);
    if(url.includes('/compare/'))return Response.json({files:[{
      filename:'src/read.js',sha,status:'modified',additions:1,deletions:1,
      patch:broken?'@@ -1,2 +1,2 @@\n const mode = "local";':'@@ -1,2 +1,2 @@\n const mode = "local";\n-const label = "before";\n+const label = "example";',
    }]});
    assert.equal(url,selection+'/contents/src/read.js?ref='+head);
    return Response.json({path:'src/read.js',type:'file',encoding:'base64',content:Buffer.from(source).toString('base64'),size:Buffer.byteLength(source),sha});
  };
  const reader=githubReader(githubConfiguration('synthetic-fixture','example/fixture')!,transport);
  await assert.rejects(reader.verify('other/fixture'),/outside the approved/);
  assert.equal(requests.length,0);
  assert.equal((await reader.verify('example/fixture')).defaultBranch,'main');
  assert.deepEqual((await reader.verify('example/fixture')).branches,[{name:'main',sha:base}]);
  assert.equal(githubConfiguration(undefined,'example/fixture'),undefined);
  const anonymous=githubReader(githubConfiguration(undefined,'example/fixture',true)!,async(input,options)=>{
    assert.equal(new Headers(options?.headers).has('Authorization'),false);
    return transport(input,options);
  });
  assert.equal((await anonymous.verify('example/fixture')).name,'example/fixture');
  assert.deepEqual((await reader.file('example/fixture',3,'src/read.js',base,head)).context.addedLines,[2]);
  assert.ok(requests.some(url=>url.includes('/compare/'+base+'...'+head)));
  await assert.rejects(reader.file('example/fixture',3,'src/read.js',base,'c'.repeat(40)),/changed/);
  broken=true;
  await assert.rejects(reader.file('example/fixture',3,'src/read.js',base,head),/incomplete/);
});
