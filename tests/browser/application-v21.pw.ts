import { test, expect, type Page } from '@playwright/test';
import axeCore from 'axe-core';

const finding='/app/scans/scan-0003/findings/h6tj9j';

test('homepage workspace entry connects to sign-in, provider registration and onboarding', async ({page})=>{
  await page.goto('/');
  await page.getByRole('link',{name:'Open workspace',exact:true}).first().click();
  await expect(page.getByRole('heading',{name:'Sign in to CodeSentinel'})).toBeVisible();
  await expect(page.getByRole('textbox',{name:'Email',exact:true})).toHaveValue('');
  await expect(page.getByLabel('Password',{exact:true})).toHaveValue('');
  await page.getByRole('link',{name:'Continue with Google'}).click();
  await expect(page.getByRole('heading',{name:'Confirm your Google identity'})).toBeVisible();
  await page.getByRole('checkbox',{name:/I acknowledge/}).check();
  await page.getByRole('button',{name:'Continue with demo identity'}).click();
  await page.getByLabel('Date of birth').fill('1995-05-15');
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await expect(page.getByLabel('Full name')).toHaveValue('Avery Chen');
  await page.getByLabel('Full name').fill('Avery Demo');
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByLabel('Username',{exact:true}).fill('avery-demo');
  await expect(page.getByRole('status')).toContainText('Available');
  await page.getByRole('button',{name:'Confirm username'}).click();
  await page.getByRole('link',{name:'Set up GitHub access'}).click();
  await page.getByRole('button',{name:'Preview connection'}).click();
  await expect(page.getByRole('heading',{name:'Choose repositories'})).toBeVisible();
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Open workspace'}).click();
  await expect(page.getByRole('heading',{name:/Good (morning|afternoon|evening), Avery\./})).toBeVisible();
  await expect(page.getByRole('navigation',{name:'Repository navigation'}).getByRole('link',{name:/billing-api/})).toHaveCount(0);
  await page.getByRole('button',{name:'Account menu'}).click();
  await expect(page.getByRole('menu',{name:'Account menu'})).toContainText('@avery-demo');
  await page.getByRole('menuitem',{name:'Sign out'}).click();
  await expect(page).toHaveURL(/\/signin$/);
});

test.describe('explicit sample workspace',()=>{
test.beforeEach(async({page})=>{
  await page.goto('/app/sample');
  await expect(page).toHaveURL(/\/app$/);
});

test('overview connects to repositories, branches, source and pull request tabs',async({page})=>{
  await page.goto('/app');
  await page.getByLabel('Date range').selectOption('14');
  await expect(page.getByRole('link',{name:/Scans · 14 days/})).toBeVisible();
  await page.getByRole('link',{name:'Browse',exact:true}).click();
  await page.getByRole('main').getByRole('link',{name:'demo-auth-service',exact:true}).click();
  await expect(page.getByRole('heading',{name:'demo-auth-service',level:1})).toBeVisible();
  await page.getByLabel('Branch',{exact:true}).selectOption('main');
  await expect(page.getByText(/Viewing base-side content/)).toBeVisible();
  await page.getByLabel('Branch',{exact:true}).selectOption('feature/profile-bios');
  const explorer=page.getByRole('region',{name:'File explorer'});
  await explorer.getByRole('button',{name:/^src/}).click();
  await explorer.getByRole('button',{name:/^client/}).click();
  await explorer.getByRole('button',{name:/^profile\.js/}).click();
  await expect(page.getByRole('region',{name:'Scrollable repository source'})).toContainText('innerHTML = profile.bio');
  await page.getByRole('navigation',{name:'Repository sections'}).getByRole('link',{name:'Pull requests'}).click();
  await page.getByRole('main').getByRole('link',{name:/Render profile bios/}).click();
  await page.getByRole('tab',{name:/Conversation/}).click();
  await page.getByLabel('Local review note').fill('Review sample source');
  await page.getByRole('button',{name:'Add note'}).click();
  await expect(page.getByText('Review sample source',{exact:true})).toBeVisible();
  await page.getByRole('tab',{name:/Files changed/}).click();
  await expect(page.getByRole('navigation',{name:'Changed files'})).toBeVisible();
  await page.getByRole('tab',{name:/Checks/}).click();
  await expect(page.getByRole('link',{name:'Open report scan-0003'})).toBeVisible();
});

test('scan preview, persistent report, redacted export and compatible comparison',async({page})=>{
  await page.goto('/app/new-scan');
  await page.getByRole('radio',{name:/Paste code/}).check();
  await page.getByRole('button',{name:'Insert sample'}).click();
  await page.getByRole('button',{name:'Run scan'}).click();
  await expect(page.getByText('No rule matched',{exact:true})).toBeVisible();
  await page.goto('/app/new-scan?repo=demo-auth-service&pr=12');
  await page.getByRole('button',{name:'Run scan'}).click();
  await expect(page).toHaveURL(/\/app\/scans\/scan-0004$/);
  const downloadPromise=page.waitForEvent('download');
  await page.getByRole('button',{name:'Export JSON'}).click();
  const file=await downloadPromise;
  const stream=await file.createReadStream();
  const chunks=[];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  expect(data.outcome).toBe('findings');
  expect(data.findings).toHaveLength(5);
  expect(data.findings.find((x:{rule:string})=>x.rule==='CS-001').evidence).toContain('••••••');
  await page.goto('/app/scans/compare?base=scan-0003&head=scan-0004');
  await expect(page.getByRole('heading',{name:'Recurring matches · 5'})).toBeVisible();
});

test('Detective proposal is handed to Studio and verified only in the local copy',async({page})=>{
  await page.goto(finding);
  await page.getByRole('link',{name:'Investigate with Detective'}).click();
  await page.getByRole('button',{name:'Build',exact:true}).click();
  await page.getByRole('textbox',{name:'Ask Code Detective'}).fill('Draft the suggested correction');
  await page.getByRole('button',{name:'Send prompt'}).click();
  await expect(page.getByRole('heading',{name:'Proposed correction'})).toBeVisible();
  await page.getByRole('button',{name:'Approve proposal'}).click();
  await page.getByRole('link',{name:'Review in Studio'}).click();
  const editor=page.getByRole('textbox',{name:'Edit src/client/profile.js'});
  await expect(editor).toHaveValue(/innerHTML = profile.bio/);
  await page.getByRole('button',{name:'Apply to local buffer'}).click();
  await expect(editor).toHaveValue(/textContent = profile.bio/);
  await page.getByRole('button',{name:'Test',exact:true}).click();
  await expect(page.locator('.cs-studio-output-content')).toContainText('Passed the sample DOM-insertion assertion');
  await page.getByRole('button',{name:'Rescan',exact:true}).click();
  await expect(page.locator('.cs-studio-output-content')).toContainText('Whole-copy preview');
  await page.getByRole('link',{name:'Review verification in Detective'}).click();
  await expect(page.getByRole('heading',{name:'Studio verification'})).toBeVisible();
  await page.getByRole('link',{name:'Return to finding'}).click();
  await expect(page.getByRole('region',{name:'Scrollable source evidence'})).toContainText('innerHTML = profile.bio');
  await expect(page.getByRole('radio',{name:'Open',exact:true})).toBeChecked();
});

test('profile visibility and organization state stay local and drive resource context',async({page})=>{
  await page.goto('/app/profile');
  await page.getByRole('button',{name:'Public visitor'}).click();
  await expect(page.getByRole('heading',{name:'Private profile'})).toBeVisible();
  await expect(page.getByText('Ran a scan on demo-auth-service #12')).toHaveCount(0);
  await page.getByRole('button',{name:'You',exact:true}).click();
  await page.getByRole('button',{name:'Edit profile'}).click();
  await page.getByLabel('Display name').fill('New demo name');
  await page.getByRole('button',{name:'Save profile'}).click();
  await page.reload();
  await expect(page.getByRole('heading',{name:'New demo name'})).toBeVisible();
  await page.goto('/app/org/members');
  await page.getByLabel('Role for New demo name').selectOption('Member');
  await expect(page.getByRole('status')).toContainText('Keep at least one organization owner');
  await page.getByLabel('Sample display name').fill('Invited reviewer');
  await page.getByRole('button',{name:'Create demo invitation'}).click();
  await page.getByRole('button',{name:'Simulate acceptance'}).click();
  await expect(page.getByRole('region',{name:'Members',exact:true})).toContainText('Invited reviewer');
  await page.getByRole('button',{name:'Switch workspace'}).click();
  await page.getByRole('menuitemradio',{name:/Northstar Docs/}).click();
  await expect(page.getByRole('navigation',{name:'Repository navigation'})).toContainText('docs-site');
  await expect(page.getByRole('navigation',{name:'Repository navigation'})).not.toContainText('demo-auth-service');
  await page.getByRole('navigation',{name:'Primary',exact:true}).getByRole('link',{name:'Scans',exact:true}).click();
  await expect(page.getByRole('table',{name:'Scan history'})).toContainText('scan-0001');
  await expect(page.getByRole('table',{name:'Scan history'})).not.toContainText('scan-0003');
});

test('integrations, platform demo roles, account preferences and legal destinations',async({page})=>{
  await page.goto('/app/integrations');
  await page.getByRole('button',{name:/Install GitHub App/}).click();
  await expect(page.getByText('Installed preview',{exact:true})).toBeVisible();
  await page.getByRole('link',{name:'CI/CD'}).click();
  await expect(page.getByRole('heading',{name:/GitHub Actions/})).toBeVisible();
  await page.goto('/app/settings?section=notifications');
  await page.getByRole('switch',{name:'Scan completed'}).check();
  await page.reload();
  await expect(page.getByRole('switch',{name:'Scan completed'})).toBeChecked();
  await page.goto('/console/admin');
  await expect(page.getByRole('link',{name:'Open admin demonstration'})).toBeVisible();
  await page.getByRole('link',{name:'Open admin demonstration'}).click();
  await page.getByRole('button',{name:'Suspend',exact:true}).first().click();
  await page.getByRole('dialog').getByRole('button',{name:'Suspend demo account'}).click();
  await expect(page.getByRole('region',{name:'Demo users'})).toContainText('Suspended');
  await page.getByRole('link',{name:'Owner',exact:true}).click();
  await page.getByRole('button',{name:'Add administrator'}).click();
  await expect(page.getByRole('region',{name:'Preview administrators'})).toContainText('@casey-demo');
  await page.goto('/terms');
  await expect(page.getByRole('heading',{name:'Terms of Service',exact:true})).toBeVisible();
  await page.getByRole('navigation',{name:'Legal and support navigation'}).getByRole('link',{name:'Contact support'}).click();
  await page.getByRole('button',{name:'Preview request'}).click();
  await expect(page.getByRole('status')).toContainText('did not send a message');
});

const sampleRoutes=['/app','/app/repositories','/app/repositories/demo-auth-service','/app/pulls','/app/scans',finding,
  '/signin','/signup','/onboarding/workspace','/app/profile','/app/settings','/app/detective','/app/studio','/app/org','/app/orgs',
  '/app/integrations','/console/admin?preview=admin','/console/owner?preview=owner','/terms','/help','/status/404'];

for(const width of [320,390,768,1024,1280,1440,1920]) {
  test(`major routes have contained layouts and a clean console at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:width<500?844:900});
    const errors: string[]=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('console',message=>{if(message.type()==='error') errors.push(message.text());});
    for(const route of sampleRoutes) {
      await page.goto(route);
      await expect(page.getByRole('heading',{level:1}).first()).toBeVisible();
      const overflow=await page.evaluate(()=>[document.documentElement, ...document.querySelectorAll('.cs-main,.cs-auth-layout,.cs-header')]
        .filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className||el.tagName));
      expect(overflow,route).toEqual([]);
    }
    expect(errors).toEqual([]);
  });
}

test('axe across the expanded application',async({page})=>{
  const failures: unknown[]=[];
  for(const route of ['/app','/app/repositories/demo-auth-service','/app/detective','/app/studio','/signin','/app/profile','/app/settings',
    '/app/org','/console/admin?preview=admin','/terms']) {
    await page.goto(route);
    await expect(page.getByRole('main').getByRole('heading',{level:1}).first()).toBeVisible();
    await page.addScriptTag({content:axeCore.source});
    const issues=await page.evaluate(async()=>{
      const results=await axe.run(document,{runOnly:['wcag2a','wcag2aa','wcag21aa','best-practice']});
      return results.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)}));
    });
    if(issues.length)failures.push({route,issues});
  }
  expect(failures).toEqual([]);
});

});
