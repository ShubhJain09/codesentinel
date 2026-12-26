import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

test('institutional workflow: overview, sample PRs, combined filters, evidence, export and reopen', async ({page})=>{
  const failures:string[]=[];
  page.on('pageerror',error=>failures.push(error.message));
  const suffix=randomUUID().slice(0,8);
  const proof=process.env.CS_ACADEMIC_EVIDENCE;
  const main=page.getByRole('main');
  await page.goto('/signup');
  await page.getByLabel('Display name').fill('PRD acceptance');
  await page.getByLabel('Username',{exact:true}).fill('prd-'+suffix);
  await page.getByLabel('Email',{exact:true}).fill('prd-'+suffix+'@example.test');
  await page.getByLabel('Password',{exact:true}).fill('Synthetic-testing-only!');
  await page.getByRole('checkbox',{name:/I acknowledge/}).check();
  await page.getByRole('button',{name:'Create account'}).click();
  await expect(main.getByRole('heading',{name:'Overview · PRD acceptance'})).toBeVisible();
  await expect(main.getByRole('link',{name:'0 Awaiting review'})).toBeVisible();
  await expect(main.getByText('No scans match this view.')).toBeVisible();

  await page.goto('/app/pulls');
  await main.getByText('Curated examples',{exact:true}).click();
  await expect(main.getByText('Render a profile summary',{exact:true})).toBeVisible();
  await main.getByRole('link',{name:'src/config.js',exact:true}).click();
  await expect(main.getByRole('combobox',{name:'Changed file'})).toHaveValue('src/config.js');
  await main.getByRole('button',{name:'Run Semgrep scan'}).click();
  await expect(main.getByRole('heading',{name:'1 finding'})).toBeVisible();
  await expect(main.getByText('Added lines selected')).toBeVisible();
  await expect(main.getByText('Head profile-summary')).toBeVisible();
  await expect(main.getByText('Duration',{exact:true}).locator('..').locator('dd')).toHaveText(/\d+ ms/);
  await expect(main.getByRole('link',{name:'CS-001'})).toBeVisible();
  const original=page.url();
  if(proof) await page.screenshot({path:join(proof,'prd-selected-pr.png'),fullPage:true});

  for (const format of ['JSON','CSV']) {
    const download=page.waitForEvent('download');
    await main.getByRole('button',{name:'Export '+format}).click();
    const parts:Buffer[]=[];
    for await (const chunk of await (await download).createReadStream()) parts.push(Buffer.from(chunk));
    const text=Buffer.concat(parts).toString();
    expect(text).toContain('CS-001');
    expect(text).toContain('[Credential-like assignment redacted]');
    expect(text).not.toContain('SYNTHETIC-FIXTURE-VALUE');
  }
  await page.reload();
  await expect(main.getByRole('link',{name:'CS-001'})).toBeVisible();

  await page.goto('/app/new-scan?pull=profile-summary&path=src/config.js');
  await expect(main.getByRole('combobox',{name:'Changed file'})).toHaveValue('src/config.js');
  await main.getByRole('button',{name:'Run Semgrep scan'}).click();
  await expect(main.getByRole('heading',{name:'1 finding'})).toBeVisible();
  const ids=[original,page.url()].map(url=>new URL(url).pathname.split('/').at(-1)!);
  expect(ids[0]).not.toBe(ids[1]);
  await page.goto('/app/scans/compare?'+new URLSearchParams({base:ids[0]!,head:ids[1]!}));
  await expect(main.getByRole('heading',{name:'Unchanged · 1'})).toBeVisible();
  await expect(main.getByRole('heading',{name:'Introduced · 0'})).toBeVisible();

  await page.goto('/app/new-scan?pull=plain-profile');
  await main.getByRole('button',{name:'Run Semgrep scan'}).click();
  await expect(main.getByRole('heading',{name:'No rule matched'})).toBeVisible();
  await page.goto('/app/new-scan?pull=unsupported-file');
  await main.getByRole('button',{name:'Run Semgrep scan'}).click();
  await expect(main.getByRole('heading',{name:'Failed to scan'})).toBeVisible();
  await expect(main.getByRole('alert')).toContainText('Unsupported changed file');
  await expect(main.getByText('0 files checked')).toBeVisible();

  await page.goto('/app/new-scan');
  await main.getByRole('combobox',{name:'Scan input'}).selectOption('paste');
  await main.getByRole('combobox',{name:'Language'}).selectOption('javascript');
  await main.getByLabel('Source code').fill('card.innerHTML = summary || "<mark data-fixture-inert>Demo</mark>";\nprocess.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";\n');
  await main.getByRole('button',{name:'Run Semgrep scan'}).click();
  await expect(main.getByRole('heading',{name:'2 findings'})).toBeVisible();
  const dom=await main.getByRole('link',{name:'CS-003'}).getAttribute('href');
  await page.goto('/app/findings');
  await main.getByRole('combobox',{name:'Severity'}).selectOption('critical');
  await expect(main.getByRole('link',{name:'CS-005'})).toBeVisible();
  await expect(main.getByRole('link',{name:'CS-003'})).toHaveCount(0);
  await main.getByLabel('Search findings').fill('Process-wide TLS');
  await main.getByText('Rule and file filters',{exact:true}).click();
  await main.getByLabel('File',{exact:true}).fill('source.js');
  await main.getByLabel('Rule',{exact:true}).fill('CS-005');
  await main.getByRole('tab',{name:/^Open/}).click();
  await expect(main.getByRole('link',{name:'CS-005'})).toBeVisible();
  await main.getByLabel('Rule',{exact:true}).fill('CS-003');
  await expect(main.getByText('No findings match these filters.')).toBeVisible();

  await page.setViewportSize({width:390,height:844});
  await page.goto(dom!);
  const evidence=main.getByRole('region',{name:'Scrollable source evidence'});
  await expect(evidence).toContainText('<mark data-fixture-inert>Demo</mark>');
  await expect(page.locator('mark[data-fixture-inert]')).toHaveCount(0);
  await evidence.focus();
  await expect(evidence).toBeFocused();
  await expect(main.getByRole('heading',{name:'Remediation guidance'})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if(proof) await page.screenshot({path:join(proof,'prd-mobile-evidence.png'),fullPage:true});
  await page.goto('/app/scans');
  await expect(main.getByRole('row',{name:/src\/config\.js .*PR #12/})).toHaveCount(2);
  await page.goto('/app');
  await expect(main.locator('.cs-overview-distribution li').filter({hasText:'Critical'})).toHaveText('Critical1');
  await expect(main.getByText('4 findings',{exact:true})).toBeVisible();
  await expect(main.getByText('3 unique issue signatures',{exact:true})).toBeVisible();
  expect(failures).toEqual([]);
});

test('organization owner creates a managed account and the member replaces its temporary password',async({page,browser})=>{
  const suffix=randomUUID().slice(0,8);
  const main=page.getByRole('main');
  await page.goto('/signup');
  await page.getByLabel('Display name').fill('Academic owner');
  await page.getByLabel('Username',{exact:true}).fill('owner-'+suffix);
  await page.getByLabel('Email',{exact:true}).fill('owner-'+suffix+'@example.test');
  await page.getByLabel('Password',{exact:true}).fill('Synthetic-owner-only!');
  await page.getByRole('checkbox',{name:/I acknowledge/}).check();
  await page.getByRole('button',{name:'Create account'}).click();
  await expect(main.getByRole('heading',{name:'Overview · Academic owner'})).toBeVisible();
  await page.goto('/app/org');
  await main.getByLabel('Organization name').fill('PRD teaching workspace');
  await main.getByRole('button',{name:'Create organization',exact:true}).click();
  await expect(main.getByRole('heading',{name:'Managed accounts'})).toBeVisible();
  await main.locator('summary').filter({hasText:'Create managed account'}).click();
  await main.getByLabel('Managed display name').fill('Academic member');
  await main.getByLabel('Managed username').fill('member-'+suffix);
  await main.getByLabel('Managed email').fill('member-'+suffix+'@example.test');
  await main.getByRole('button',{name:'Create managed account'}).click();
  await expect(main.getByRole('heading',{name:'Temporary password'})).toBeVisible();
  const temporary=await main.getByRole('heading',{name:'Temporary password'}).locator('..').locator('code').textContent();
  expect(temporary?.length).toBeGreaterThan(20);
  await main.getByRole('button',{name:'Dismiss password'}).click();
  await expect(main.getByRole('heading',{name:'Temporary password'})).toHaveCount(0);

  const context=await browser.newContext({baseURL:new URL(page.url()).origin,reducedMotion:'reduce'});
  try {
    const member=await context.newPage();
    await member.goto('/signin');
    await member.getByLabel('Email',{exact:true}).fill('member-'+suffix+'@example.test');
    await member.getByLabel('Password',{exact:true}).fill(temporary!);
    await member.getByRole('button',{name:'Sign in',exact:true}).click();
    await expect(member).toHaveURL(/\/auth\/change-password/);
    await member.goto('/app/findings');
    await expect(member).toHaveURL(/\/auth\/change-password/);
    await member.getByLabel('Temporary password',{exact:true}).fill(temporary!);
    await member.getByLabel('New password',{exact:true}).fill('Synthetic-replacement!');
    await member.getByLabel('Confirm new password',{exact:true}).fill('Synthetic-replacement!');
    await member.getByRole('checkbox',{name:/I acknowledge/}).check();
    await member.getByRole('button',{name:'Change password',exact:true}).click();
    await expect(member.getByRole('heading',{name:'Findings',level:1})).toBeVisible();
    await member.goto('/app/integrations');
    await expect(member.getByRole('heading',{name:'Public repository fallback'})).toBeVisible();
  } finally { await context.close(); }
});
