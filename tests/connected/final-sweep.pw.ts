import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

async function register(page:Page, options:{fromHomepage:boolean}={fromHomepage:false}) {
  if(options.fromHomepage) {
    await page.goto('/');
    await page.getByRole('link',{name:'Open workspace',exact:true}).first().click();
    await expect(page).toHaveURL(/\/signin$/);
    await page.getByRole('link',{name:'Forgot password?'}).click();
    await expect(page.getByRole('heading',{name:'Recover account access'})).toBeVisible();
    await page.getByRole('link',{name:'Back to sign in'}).click();
    await page.getByRole('link',{name:'Create account',exact:true}).click();
  } else await page.goto('/signup');
  const user='sweep-'+randomUUID().slice(0,8);
  await page.getByLabel('Display name').fill('Phase 8C reviewer');
  await page.getByLabel('Username',{exact:true}).fill(user);
  await page.getByLabel('Email',{exact:true}).fill(user+'@example.test');
  await page.getByLabel('Password',{exact:true}).fill('Only a synthetic review password!');
  await page.getByRole('checkbox',{name:/I acknowledge/}).check();
  await page.getByRole('button',{name:'Create account',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Overview · Phase 8C reviewer'})).toBeVisible();
}

test('connected page sweep reaches real Scan history, Profile, Settings, roles and evaluation help',async({page})=>{
  const errors:string[]=[];
  const badRequests:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('response',response=>{
    if(response.status()>=400&&response.url().startsWith(new URL(page.url()).origin+'/'))badRequests.push(new URL(response.url()).pathname);
  });
  await register(page,{fromHomepage:true});
  const main=page.getByRole('main');
  const primary=page.getByRole('navigation',{name:'Primary',exact:true});
  for(const [link,heading] of [
    ['Scans and builds','Scans and builds'],['Repositories','Repositories'],['Pull requests','Pull requests'],
    ['Findings','Findings'],['Detective','Code Detective'],['Studio','CodeSentinel Studio'],
  ]) {
    await primary.getByRole('link',{name:link,exact:true}).click();
    await expect(main.getByRole('heading',{name:heading,level:1})).toBeVisible();
    await expect(primary.getByRole('link',{name:link,exact:true})).toHaveAttribute('aria-current','page');
  }
  await page.goto('/app/builds');
  await expect(page).toHaveURL(/\/app\/scans\?view=builds/);
  await expect(main.getByText('Build and test execution are unavailable',{exact:false})).toBeVisible();
  await main.getByRole('link',{name:'New scan'}).click();
  await expect(main.getByRole('combobox',{name:'Scan input'})).toBeVisible();
  await page.goto('/app/repositories');
  await main.getByLabel('Repository name').fill('synthetic/8c');
  await main.getByRole('button',{name:'Add repository'}).click();
  await main.getByRole('link',{name:'synthetic/8c',exact:true}).click();
  await expect(main.getByRole('heading',{name:'synthetic/8c'})).toBeVisible();

  await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:/^Account menu\b/}).click();
  await page.getByRole('menuitem',{name:'Profile',exact:true}).click();
  await expect(main.getByRole('heading',{name:'Profile',level:1})).toBeVisible();
  await main.getByRole('button',{name:'Edit profile'}).click();
  await main.getByLabel('Bio').fill('Academic browser sweep.');
  await main.getByRole('button',{name:'Save profile'}).click();
  await expect(main.getByRole('status')).toHaveText('Profile saved.');
  await page.reload();
  await expect(main.getByText('Academic browser sweep.',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const proof=process.env.CS_ACADEMIC_EVIDENCE;
  if(proof)await page.screenshot({path:join(proof,'phase8c-mobile-profile.png'),fullPage:true});
  await page.getByRole('button',{name:/^Account menu\b/}).click();
  await page.getByRole('menuitem',{name:'Settings',exact:true}).click();
  await expect(main.getByRole('heading',{name:'Change password'})).toBeVisible();
  await page.getByRole('button',{name:/^Account menu\b/}).click();
  await page.getByRole('menuitem',{name:'Workspace help'}).click();
  await expect(main.getByRole('heading',{name:'Workspace help'})).toBeVisible();
  await page.getByRole('button',{name:'Open workspace menu'}).click();
  const drawer=page.getByRole('dialog',{name:'Workspace navigation'});
  await drawer.getByRole('link',{name:'Organization and members'}).click();
  await expect(drawer).toHaveCount(0);
  await expect(main.getByRole('heading',{name:'Organizations and members'})).toBeVisible();
  await page.goto('/console/admin');
  await expect(main.getByRole('heading',{name:'Personal workspace settings'})).toBeVisible();
  await expect(main.getByRole('heading',{name:'Privileged changes'})).toBeVisible();
  await page.goto('/console/owner');
  await expect(page).toHaveURL(/\/console\/admin$/);
  await expect(main.getByRole('heading',{name:'Personal workspace settings'})).toBeVisible();
  await page.goto('/app/rules?rule=CS-003');
  await expect(main.getByRole('heading',{name:'Unsafe HTML insertion'})).toBeVisible();
  await main.getByRole('combobox',{name:'Language'}).selectOption('python');
  await expect(main.getByRole('navigation',{name:'Rule catalog'}).getByRole('link')).toHaveCount(4);
  await main.getByRole('searchbox',{name:'Search rules'}).fill('CWE-no-result');
  await expect(main.getByText('No rules match.',{exact:true})).toBeVisible();
  await main.getByRole('button',{name:'Clear filters'}).click();
  await expect(main.getByRole('navigation',{name:'Rule catalog'}).getByRole('link')).toHaveCount(8);
  expect(errors).toEqual([]);
  expect(badRequests).toEqual([]);
});

test('Detective proposal requires explicit Studio approval, and restored code really rescans',async({page})=>{
  await register(page);
  const main=page.getByRole('main');
  await page.goto('/app/new-scan?pull=profile-summary&path=src%2Fprofile.js');
  await main.getByRole('button',{name:'Run Semgrep scan'}).click();
  await expect(main.getByRole('heading',{name:'1 finding'})).toBeVisible();
  const original=page.url();
  await main.getByRole('link',{name:'CS-003'}).click();
  await main.getByRole('link',{name:'Investigate with Detective'}).click();
  await expect(main.getByText(/External AI is unavailable/)).toBeVisible();
  await main.getByRole('combobox',{name:'Finding question'}).selectOption('scope');
  await main.getByRole('button',{name:'Explain finding'}).click();
  await expect(main.getByRole('heading',{name:'Rule catalog guidance'})).toBeVisible();
  await main.getByRole('combobox',{name:'Finding question'}).selectOption('correct');
  await main.getByRole('button',{name:'Explain finding'}).click();
  await main.getByRole('button',{name:'Review proposed edit in Studio'}).click();
  const studio=page.url();
  const editor=main.getByRole('textbox',{name:'Edit src/profile.js'});
  await expect(editor).toHaveValue(/card\.innerHTML/);
  await expect(main.getByRole('region',{name:'Proposed diff'})).toContainText('card.textContent');
  await main.getByRole('button',{name:'Save checkpoint'}).click();
  await expect(main.getByText('Saved revision 1')).toBeVisible();
  await expect(editor).toHaveValue(/card\.innerHTML/);
  await main.getByRole('button',{name:'Accept into working copy'}).click();
  await expect(editor).toHaveValue(/card\.textContent/);
  await expect(main.getByRole('heading',{name:'Diff against stored source'})).toBeVisible();
  const proof=process.env.CS_ACADEMIC_EVIDENCE;
  if(proof)await page.screenshot({path:join(proof,'phase8c-studio-approved-diff.png'),fullPage:true});
  await main.getByRole('button',{name:'Rescan working copy'}).click();
  await expect(main.getByRole('heading',{name:'No rule matched'})).toBeVisible();
  await expect(main.getByText('The selected rule did not match the working copy.')).toBeVisible();
  await expect(main.getByRole('link',{name:'Compare with original'})).toHaveCount(0);
  await page.goto(studio);
  await main.getByRole('combobox',{name:'Checkpoint to restore'}).selectOption('1');
  await main.getByRole('button',{name:'Load into editor'}).click();
  await expect(editor).toHaveValue(/card\.innerHTML/);
  await main.getByRole('button',{name:'Rescan working copy'}).click();
  await expect(main.getByText('The selected rule still matched 1 time.')).toBeVisible();
  await page.goto(original);
  await expect(main.getByRole('link',{name:'CS-003'})).toBeVisible();
});
