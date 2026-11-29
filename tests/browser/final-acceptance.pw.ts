import { expect, test, type Page } from '@playwright/test';
import axeCore from 'axe-core';

const demoPassword = 'CodeSentinel-demo-only';
const finding = '/app/scans/scan-0003/findings/h6tj9j';

async function enterSampleAt(page: Page, destination: string) {
  // Let the entry route grant sample access before it follows the destination.
  await page.goto('/app/sample?' + new URLSearchParams({return: destination}));
  await expect(page).toHaveURL(url => url.pathname + url.search + url.hash === destination);
}

async function emailForm(page: Page, username: string, password = demoPassword) {
  await page.getByLabel('Email', {exact:true}).fill(username+'@example.test');
  await page.getByLabel('Password', {exact:true}).fill(password);
}

async function age(page: Page, date: string) {
  await page.getByLabel('Date of birth').fill(date);
  await page.getByRole('button',{name:'Continue',exact:true}).click();
}

async function fullName(page: Page, name: string) {
  await page.getByLabel('Full name').fill(name);
  await page.getByRole('button',{name:'Continue',exact:true}).click();
}

async function username(page: Page, value: string) {
  await page.getByLabel('Username', {exact:true}).fill(value);
  await expect(page.getByRole('status')).toHaveText('Available in this demonstration.');
  await page.getByRole('button',{name:'Confirm username'}).click();
}

async function provider(page: Page, via: 'Google' | 'GitHub') {
  await page.getByRole('link',{name:'Continue with '+via}).click();
  await page.getByRole('checkbox',{name:/I acknowledge/}).check();
  await page.getByRole('button',{name:'Continue with demo identity'}).click();
}

test('all homepage workspace links use the gate and the original specimen stays public', async ({page})=>{
  await page.goto('/');
  const links=page.getByRole('link',{name:'Open workspace',exact:true});
  await expect(links).toHaveCount(4);
  expect(await links.evaluateAll(elements=>elements.map(element=>element.getAttribute('href')))).toEqual(Array(4).fill('/app/enter'));
  await links.first().click();
  await expect(page).toHaveURL(/\/signin$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/signin$/);
  await page.goto(finding);
  await expect(page.getByRole('heading',{name:'Unsafe DOM insertion',level:1})).toBeVisible();
  await page.goto('/app/repositories');
  await expect(page).toHaveURL(/\/signin\?return=/);
  await page.goto('/app/enter?return=//example.test');
  await expect(page).toHaveURL(/\/signin$/);
  await page.getByRole('link',{name:'Explore sample workspace'}).click();
  await expect(page.getByRole('heading',{name:/, Mira\./})).toBeVisible();
  await page.goto('/app/enter');
  await expect(page).toHaveURL(/\/signin$/);
});

test('email registration verifies, requires setup, saves no DOB and ends its session', async ({page})=>{
  await page.goto('/app/profile');
  await page.getByRole('link',{name:'Create account',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Create your account'})).toBeVisible();
  await emailForm(page,'cedar-case');
  await page.getByRole('checkbox',{name:/I acknowledge/}).check();
  await page.getByRole('button',{name:'Create account',exact:true}).click();
  await page.getByLabel('Verification code').fill('123456');
  await page.getByRole('button',{name:'Verify email'}).click();
  await expect(page.getByRole('alert')).toContainText('could not be verified');
  await page.reload();
  await page.getByLabel('Verification code').fill('246810');
  await page.getByRole('button',{name:'Verify email'}).click();
  await age(page,'2095-05-15');
  await expect(page.getByRole('alert')).toContainText('valid fictional date');
  await age(page,'1995-05-15');
  await fullName(page,'1234');
  await expect(page.getByRole('alert')).toContainText('full name');
  await fullName(page,'Cedar Blair');
  await page.goto('/app/profile');
  await expect(page).toHaveURL(/\/onboarding\/username/);
  await username(page,'Cedar-Blair');
  await page.getByRole('button',{name:'Open workspace'}).click();
  await expect(page.getByRole('heading',{name:'Cedar Blair',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>JSON.stringify({...localStorage,...sessionStorage}))).not.toMatch(/1995-05-15|CodeSentinel-demo-only/);
  await expect(page.getByText('No public projects pinned.')).toBeVisible();
  await page.goto('/app/settings?section=sessions');
  await page.getByRole('button',{name:'End demo session'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Confirm',exact:true}).click();
  await expect(page).toHaveURL(/\/signin(?:\?|$)/);
  await page.goto('/signin');
  await emailForm(page,'cedar-case');
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('heading',{name:/, Cedar\./})).toBeVisible();
});

test('GitHub setup preserves the verified draft across refresh and enforces username availability', async ({page})=>{
  await page.goto('/signin');
  await provider(page,'GitHub');
  await age(page,'1995-05-15');
  await expect(page.getByLabel('Full name')).toHaveValue('Robin Vale');
  await fullName(page,'Rowan Vale');
  await page.reload();
  await expect(page.getByLabel('Username',{exact:true})).toHaveValue('');
  for(const [value,status] of [['taken-demo','already taken'],['admin','reserved'],['two__hyphens','single hyphens'],['check-error','could not finish']]) {
    await page.getByLabel('Username',{exact:true}).fill(value!);
    await expect(page.getByRole('status')).toContainText(status!);
    await expect(page.getByRole('button',{name:'Confirm username'})).toBeDisabled();
  }
  await page.goto('/app/enter?return=%2Fapp%2Fsettings');
  await expect(page).toHaveURL(/\/onboarding\/username/);
  await username(page,'rowan-vale');
  await page.getByRole('button',{name:'Open workspace'}).click();
  await expect(page.getByRole('heading',{name:/Rowan Vale.*Settings/})).toBeVisible();
  await page.goto('/');
  await page.getByRole('link',{name:'Open workspace',exact:true}).first().click();
  await expect(page.getByRole('heading',{name:/, Rowan\./})).toBeVisible();
});

test('incomplete and restricted accounts cannot enter through direct workspace routes', async ({page})=>{
  await page.goto('/app/studio');
  await emailForm(page,'incomplete');
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByLabel('Full name')).toHaveValue('Robin Vale');
  await page.goto('/app/enter');
  await expect(page).toHaveURL(/\/onboarding\/profile$/);
  await fullName(page,'Robin Vale');
  await page.goto('/app/scans');
  await expect(page).toHaveURL(/\/onboarding\/username/);
  await page.goto('/signin');
  await emailForm(page,'restricted');
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Account setup is restricted'})).toBeVisible();
  await page.goto('/app/findings');
  await expect(page).toHaveURL(/\/onboarding\/restricted/);
});

test('guardian state blocks workspace and email errors, reset and recovery are demonstrable', async ({page})=>{
  await page.goto('/signin');
  await provider(page,'Google');
  await age(page,new Date(Date.now()-14*365.25*86400000).toISOString().slice(0,10));
  await expect(page.getByText(/Guardian consent is required/)).toBeVisible();
  await page.getByRole('button',{name:'Return to sign in'}).click();
  await expect(page.getByRole('heading',{name:'Sign in to CodeSentinel'})).toBeVisible();
  await emailForm(page,'returning','incorrect');
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('incorrect');
  await emailForm(page,'throttle');
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('Too many attempts');
  await page.getByRole('link',{name:'Forgot password?'}).click();
  await expect(page.getByRole('heading',{name:'Reset your password'})).toBeVisible();
  await page.getByLabel('Email',{exact:true}).fill('returning@example.test');
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Open reset preview'}).click();
  await page.getByLabel('New password',{exact:true}).fill(demoPassword);
  await page.getByLabel('Confirm password',{exact:true}).fill(demoPassword);
  await page.getByRole('button',{name:'Finish password reset preview'}).click();
  await expect(page.getByRole('status')).toHaveText('Password reset preview complete.');
  await emailForm(page,'twofactor');
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.getByRole('link',{name:'Use a recovery code'}).click();
  await page.getByLabel('Recovery code',{exact:true}).fill('DEMO-ONLY');
  await page.getByRole('button',{name:'Recover access'}).click();
  await expect(page.getByRole('heading',{name:/, Ellis\./})).toBeVisible();
});

test('returning account edits identity, changes privacy and can expire and resume', async ({page})=>{
  await page.goto('/signin');
  await emailForm(page,'returning');
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('heading',{name:/, Ellis\./})).toBeVisible();
  await page.goto('/app/profile?edit=1');
  await page.getByLabel('Display name').fill('Ellis Vale');
  await page.getByLabel('Professional role').fill('Security reviewer');
  await page.getByLabel('Website').fill('https://ellis.example.test');
  await page.getByRole('button',{name:'Save profile'}).click();
  await expect(page.getByRole('heading',{name:'Ellis Vale',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Public visitor'}).click();
  await expect(page.getByRole('heading',{name:'Private profile'})).toBeVisible();
  await page.goto('/app/settings?section=privacy');
  await page.getByLabel('Profile visibility').selectOption('Public');
  await page.goto('/app/profile');
  await page.getByRole('button',{name:'Public visitor'}).click();
  await expect(page.getByRole('heading',{name:'Ellis Vale',exact:true})).toBeVisible();
  await expect(page.getByText('returning@example.test')).toHaveCount(0);
  await page.goto('/app/settings?section=sessions');
  await page.getByRole('button',{name:'Preview session expiration'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Confirm',exact:true}).click();
  await expect(page).toHaveURL(/\/auth\/expired(?:\?|$)/);
  await page.goto('/app/settings?section=privacy');
  await expect(page).toHaveURL(/\/auth\/expired\?return=/);
  await page.getByRole('button',{name:'Return to sign in'}).click();
  await emailForm(page,'returning');
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('heading',{name:/Ellis Vale.*Settings/})).toBeVisible();
  await expect(page.getByLabel('Profile visibility')).toHaveValue('Public');
});

test('Studio stages provision a finding-scoped copy and keep edited buffers across navigation and runtime changes', async ({page})=>{
  await enterSampleAt(page,finding);
  await page.getByRole('link',{name:'Open in Studio'}).click();
  const start=page.getByRole('region',{name:'Starting your environment'});
  await expect(start).toBeVisible();
  await expect(start.getByRole('list')).toContainText('Starting language services');
  await expect(page.getByRole('button',{name:'Run',exact:true})).toBeDisabled();
  await expect(page.locator('.cs-studio-state')).toContainText('Environment ready');
  const editor=page.getByRole('textbox',{name:'Edit src/client/profile.js'});
  await expect(editor).toBeEditable();
  await page.getByRole('button',{name:/Go to line/}).click();
  await expect(editor).toBeFocused();
  await editor.fill((await editor.inputValue())+'\n// fictional local edit');
  await page.getByRole('button',{name:'Test',exact:true}).click();
  await expect(page.locator('.cs-studio-output-content')).toContainText(/Failed|Passed/);
  await editor.fill((await editor.inputValue())+'\n// subsequent edit');
  await expect(page.locator('.cs-studio-output-content')).toContainText('have not been run');
  await page.getByRole('navigation',{name:'Primary',exact:true}).getByRole('link',{name:'Overview'}).click();
  await page.goBack();
  await expect(page.locator('.cs-studio-state')).toContainText('Environment ready');
  await expect(editor).toHaveValue(/fictional local edit/);
  await page.getByLabel('Runtime',{exact:true}).selectOption('Python 3.12');
  await expect(start).toContainText('Python 3.12 · pip');
  await expect(page.locator('.cs-studio-state')).toContainText('Environment ready');
  await expect(editor).toHaveValue(/fictional local edit/);
  await page.getByRole('button',{name:'Stop environment'}).click();
  await expect(page.getByRole('region',{name:'Environment stopped'})).toBeVisible();
  await page.getByRole('button',{name:'Start environment'}).click();
  await expect(page.getByRole('region',{name:'Resuming your environment'})).toBeVisible();
  await expect(page.locator('.cs-studio-state')).toContainText('Environment ready');
});

test('Studio initialization retries after failure, supports cancel and carries repository file context', async ({page})=>{
  await enterSampleAt(page,'/app/studio?repo=demo-auth-service&branch=feature%2Fprofile-bios&file=src%2Fclient%2Fprofile.js&environment=fail');
  await expect(page.getByRole('alert')).toContainText('could not be prepared');
  await page.getByRole('button',{name:'Retry startup'}).click();
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(page.getByRole('region',{name:'Initialization cancelled'})).toBeVisible();
  await page.getByRole('button',{name:'Start environment'}).click();
  await expect(page.locator('.cs-studio-state')).toContainText('Environment ready');
  await expect(page.getByRole('textbox',{name:'Edit src/client/profile.js'})).toBeEditable();
  await page.getByLabel('Studio branch').selectOption('main');
  await expect(page.getByRole('region',{name:'Starting your environment'})).toBeVisible();
  await expect(page.locator('.cs-studio-state')).toContainText('Environment ready');
});

test('auth fields and Studio startup meet automated axe checks', async ({page})=>{
  const violations=async()=>{
    await page.addScriptTag({content:axeCore.source});
    return page.evaluate(async()=>(await axe.run(document,{runOnly:['wcag2a','wcag2aa','wcag21aa']})).violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)})));
  };
  await page.setViewportSize({width:320,height:844});
  for(const path of ['/signin','/signup']) {
    await page.goto(path);
    expect(await violations()).toEqual([]);
  }
  await provider(page,'GitHub');
  await expect(page.getByLabel('Date of birth')).toBeVisible();
  expect(await violations()).toEqual([]);
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/app/sample?return=/app/studio');
  await expect(page.getByRole('region',{name:'Starting your environment'})).toBeVisible();
  expect(await violations()).toEqual([]);
});

test('secondary confirmation dialogs support Escape, focus restoration and isolated demo changes',async({page})=>{
  await page.goto('/app/sample?return=%2Fapp%2Forg%2Fmembers');
  await page.getByLabel('Sample display name').fill('Fictional reviewer');
  await page.getByRole('button',{name:'Create demo invitation'}).click();
  const revoke=page.getByRole('button',{name:'Revoke',exact:true});
  await revoke.click();
  await expect(page.getByRole('dialog',{name:'Revoke invitation?'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(revoke).toBeFocused();
  await expect(page.getByRole('region',{name:'Pending invitations'})).toContainText('pending');
  await revoke.click();
  await page.getByRole('button',{name:'Revoke invitation',exact:true}).click();
  await expect(page.getByRole('region',{name:'Pending invitations'})).toContainText('revoked');
  await page.goto('/app/integrations');
  await page.getByRole('button',{name:/Install GitHub App/}).click();
  await page.getByRole('button',{name:'Verify connection'}).click();
  await expect(page.getByText('Verified preview',{exact:true})).toBeVisible();
  await page.reload();
  await expect(page.getByText('Verified preview',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Disconnect preview',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Disconnect preview',exact:true}).click();
  await expect(page.getByRole('button',{name:/Install GitHub App/})).toBeVisible();
});
