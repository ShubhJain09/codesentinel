import { expect,test,type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { AcademicSession,Scan,ScanDetail } from '../../shared/types';

const api='/api/academic/v1';
function headers(page:Page){return {Origin:new URL(page.url()).origin};}
async function account(page:Page){
  await page.goto('/signup');
  const handle='studio-'+randomUUID().slice(0,8);
  await page.getByLabel('Display name').fill('Synthetic Studio reviewer');
  await page.getByLabel('Username',{exact:true}).fill(handle);
  await page.getByLabel('Email',{exact:true}).fill(handle+'@example.test');
  await page.getByLabel('Password',{exact:true}).fill('Synthesized only for Studio testing');
  await page.getByRole('checkbox',{name:/I acknowledge/}).check();
  await page.getByRole('button',{name:'Create account',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Overview · Synthetic Studio reviewer'})).toBeVisible();
  const session=await page.request.get(api+'/session').then(response=>response.json()) as AcademicSession;
  return api+'/workspaces/'+session.workspaces[0]!.id;
}
async function sample(page:Page,path:string){
  const response=await page.request.post(path+'/scans',{headers:{...headers(page),'Idempotency-Key':randomUUID()},
    data:{pullId:'profile-summary',path:'src/profile.js'}});
  expect(response.status()).toBe(202);
  const scan=await response.json() as Scan;
  await expect.poll(async()=>{
    const report=await page.request.get(path+'/scans/'+scan.id).then(response=>response.json()) as ScanDetail;
    return report.scan.state;
  }).toBe('completed');
  return scan.id;
}
test('Studio runs saved source, reports real stderr, cancels, persists history and enforces account scope',async({page,browser})=>{
  const jsErrors:string[]=[];
  page.on('pageerror',error=>jsErrors.push(error.message));
  await page.setViewportSize({width:390,height:844});
  const root=await account(page);
  const scan=await sample(page,root);
  const studio='/app/studio?scan='+scan;
  await page.goto(studio);
  const terminal=page.getByRole('region',{name:'Studio terminal'});
  const editor=page.getByRole('textbox',{name:'Edit src/profile.js'});
  await expect(terminal.getByText('Local isolated runner ready')).toBeVisible();
  await editor.fill('console.log("Studio stdout"); console.error("Studio stderr"); process.exitCode=3;');
  await terminal.getByRole('button',{name:'Run current file'}).click();
  await expect(terminal.getByRole('region',{name:'Standard output'})).toContainText('Studio stdout');
  await expect(terminal.getByRole('region',{name:'Standard error'})).toContainText('Studio stderr');
  await expect(terminal.getByText(/failed · exit 3/)).toBeVisible();
  await page.reload();
  await expect(terminal.getByText(/failed · exit 3/)).toBeVisible();
  expect(await editor.inputValue()).toContain('Studio stdout');
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Export edited source'}).click()]);
  expect(download.suggestedFilename()).toBe('profile.js');
  const contents=await download.createReadStream();
  const chunks:Buffer[]=[];
  for await(const chunk of contents)chunks.push(Buffer.from(chunk));
  expect(Buffer.concat(chunks).toString('utf8')).toBe(await editor.inputValue());

  await terminal.getByRole('button',{name:'File information'}).click();
  await expect(terminal.getByText(/src\/profile.js · javascript · \d+ bytes/)).toBeVisible();
  await terminal.getByRole('button',{name:'Clear terminal'}).click();
  await expect(terminal.getByRole('region',{name:'Standard output'})).toHaveCount(0);
  await editor.fill('setTimeout(()=>console.log("unexpected"),60000);');
  await terminal.getByRole('button',{name:'Run current file'}).click();
  await expect(terminal.getByText(/Environment running/)).toBeVisible();
  const detail=root+'/scans/'+scan+'/executions';
  const listing=await page.request.get(detail).then(response=>response.json());
  const execution=listing.runs[0].id as string;
  const stranger=await browser.newContext();
  try{
    expect((await stranger.request.get(detail+'/'+execution)).status()).toBe(401);
    const second=await stranger.newPage();
    const other=await account(second);
    expect((await second.request.get(detail+'/'+execution)).status()).toBe(404);
    expect((await second.request.post(detail+'/'+execution+'/cancel',{headers:headers(second),data:{}})).status()).toBe(404);
    expect((await second.request.get(other+'/scans/'+scan+'/executions')).status()).toBe(404);
  }finally{await stranger.close();}
  await terminal.getByRole('button',{name:'Stop execution'}).click();
  await expect(terminal.getByRole('status').filter({hasText:/revision 2 · cancelled/})).toBeVisible();
  await terminal.getByRole('button',{name:'Compare with previous execution'}).click();
  await expect(terminal.getByRole('region',{name:'Output diff'})).toContainText('Studio stdout');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(jsErrors).toEqual([]);
  if(process.env.CS_ACADEMIC_EVIDENCE){
    await terminal.getByRole('region',{name:'Output diff'}).scrollIntoViewIfNeeded();
    await page.screenshot({path:process.env.CS_ACADEMIC_EVIDENCE+'/studio-mobile-history.png'});
  }
});

if(process.env.CS_STUDIO_LIVE_CHECK==='1'){
  test('live Groq diagnoses a synthetic error, proposes an edit and waits for approval before rerun and Semgrep',async({page})=>{
    const root=await account(page);
    const scan=await sample(page,root);
    const studio='/app/studio?scan='+scan;
    await page.goto(studio);
    const terminal=page.getByRole('region',{name:'Studio terminal'});
    const editor=page.getByRole('textbox',{name:'Edit src/profile.js'});
    const failing='const total = 40 + 2;\nconsole.log("Studio total: " + total\n';
    await editor.fill(failing);
    await terminal.getByRole('button',{name:'Run current file'}).click();
    await expect(terminal.getByRole('region',{name:'Standard error'})).toContainText('SyntaxError');
    const debug=terminal.getByRole('region',{name:'Debug execution with Detective'});
    await expect(debug.getByRole('button',{name:'Propose a correction'})).toBeDisabled();
    await debug.getByRole('checkbox').check();
    await debug.getByRole('button',{name:'Propose a correction'}).click();
    await expect(debug.getByRole('heading',{name:'groq · openai/gpt-oss-120b'})).toBeVisible({timeout:22_000});
    await expect(debug.getByRole('region',{name:'Debug proposal diff'})).toContainText('console.log');
    await expect(editor).toHaveValue(failing);
    await debug.getByRole('button',{name:'Approve and save debug edit'}).click();
    await expect(page.getByText('Approved debug edit saved.',{exact:false})).toBeVisible();
    await terminal.getByRole('button',{name:'Run current file'}).click();
    await expect(terminal.getByRole('region',{name:'Standard output'})).toContainText('Studio total: 42');
    await expect(terminal.getByText(/completed · exit 0/)).toBeVisible();
    await terminal.getByRole('button',{name:'Compare with previous execution'}).click();
    await expect(terminal.getByRole('region',{name:'Output diff'})).toContainText('Studio total: 42');
    if(process.env.CS_ACADEMIC_EVIDENCE){
      await page.getByRole('slider',{name:'Terminal panel height'}).focus();
      await page.keyboard.press('End');
      await terminal.getByRole('region',{name:'Standard output'}).scrollIntoViewIfNeeded();
      await page.screenshot({path:process.env.CS_ACADEMIC_EVIDENCE+'/verified-studio-run.png'});
    }
    await page.getByRole('button',{name:'Rescan working copy'}).click();
    await expect(page.getByRole('heading',{name:'No rule matched'})).toBeVisible();
    await page.goto(studio);
    await expect(terminal.getByRole('link',{name:'Open Semgrep rescan'})).toBeVisible();
  });
}
