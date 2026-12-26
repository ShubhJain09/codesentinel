import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { chromium } from 'playwright';

const origin=process.env.CS_GROQ_SMOKE_ORIGIN??'http://127.0.0.1:5216';
const configured=await (await fetch(origin+'/api/academic/v1/session')).json();
assert.equal(configured.detectiveIdentity?.provider,'groq','Load the private Groq environment into this server first.');
assert.equal(configured.detectiveIdentity?.model,'openai/gpt-oss-120b');
const browser=await chromium.launch({channel:process.env.CI==='true'?'chromium':'chrome'});
try {
  const page=await browser.newPage({baseURL:origin,viewport:{width:1440,height:900},reducedMotion:'reduce'});
  const user='groq-smoke-'+randomUUID().slice(0,8);
  await page.goto('/signup');
  await page.getByLabel('Display name').fill('Synthetic Groq review');
  await page.getByLabel('Username',{exact:true}).fill(user);
  await page.getByLabel('Email',{exact:true}).fill(user+'@example.test');
  await page.getByLabel('Password',{exact:true}).fill(randomUUID());
  const gate=page.getByLabel('Evaluation access code');
  if(await gate.count())await gate.fill(process.env.CS_REGISTRATION_CODE??'');
  await page.getByRole('checkbox',{name:/I acknowledge/}).check();
  await page.getByRole('button',{name:'Create account',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Overview · Synthetic Groq review'})).toBeVisible();

  await page.goto('/app/new-scan?pull=profile-summary&path=src%2Fprofile.js');
  const main=page.getByRole('main');
  await main.getByRole('button',{name:'Run Semgrep scan'}).click();
  await expect(main.getByRole('heading',{name:'1 finding'})).toBeVisible();
  const original=page.url();
  await main.getByRole('link',{name:'CS-003'}).click();
  await main.getByRole('link',{name:'Investigate with Detective'}).click();
  await main.getByRole('combobox',{name:'Finding question'}).selectOption('correct');
  await main.getByRole('checkbox',{name:/Ask Groq.*openai\/gpt-oss-120b/}).check();
  await main.getByRole('checkbox',{name:/Also share this redacted synthetic excerpt/}).check();
  const pending=page.waitForResponse(response=>response.url().endsWith('/detective')&&response.request().method()==='POST',{timeout:25000});
  await main.getByRole('button',{name:'Explain finding'}).click();
  const response=await pending;
  const result=await response.json();
  assert.ok(response.ok,typeof result.error==='string'?result.error:'Provider HTTP '+response.status());
  assert.equal(result.mode,'provider');
  assert.equal(result.provider,'groq');
  assert.equal(result.model,'openai/gpt-oss-120b');
  assert.ok(!Object.hasOwn(result,'reasoning'));
  await expect(main.getByRole('heading',{name:'Groq response · openai/gpt-oss-120b'})).toBeVisible();

  let verified=false;
  let restored=false;
  if (result.proposal) {
    await main.getByRole('button',{name:'Review proposed edit in Studio'}).click();
    const studio=page.url();
    const editor=main.getByRole('textbox',{name:'Edit src/profile.js'});
    await expect(editor).toHaveValue(/card\.innerHTML/);
    await expect(main.getByRole('region',{name:'Proposed diff'})).toContainText('card.textContent');
    await main.getByRole('button',{name:'Accept into working copy'}).click();
    await expect(editor).toHaveValue(/card\.textContent/);
    await expect(main.getByText('Saved revision 2')).toBeVisible();
    await main.getByRole('button',{name:'Rescan working copy'}).click();
    await expect(main.getByText('The selected rule did not match the working copy.')).toBeVisible();
    await expect(main.getByRole('heading',{name:'No rule matched',exact:true})).toBeVisible();
    verified=true;
    await page.goto(studio);
    await expect(editor).toHaveValue(/card\.textContent/);
    await main.getByRole('combobox',{name:'Checkpoint to restore'}).selectOption('1');
    await main.getByRole('button',{name:'Load into editor'}).click();
    await expect(editor).toHaveValue(/card\.innerHTML/);
    restored=true;
    await page.goto(original);
    await expect(main.getByRole('heading',{name:'1 finding',exact:true})).toBeVisible();
    await expect(main.getByRole('link',{name:'CS-003'})).toBeVisible();
  }
  console.log(JSON.stringify({provider:result.provider,model:result.model,providerRequests:1,studioProposalReturned:!!result.proposal,
    studioApprovalCheckpointAndRescan:verified,originalCheckpointRestored:restored,
    ...(verified?{beforeFindings:1,afterFindings:0}:{})},null,2));
} finally {await browser.close();}
