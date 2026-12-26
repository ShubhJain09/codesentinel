import { expect, test, type Page } from '@playwright/test';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { startServer } from '../../server/main.ts';
import { generateKeyPair, SignJWT } from 'jose';
import { verifierChallenge, type OAuthProvider } from '../../server/oauth.ts';

const password = 'Synthetic linking regression password';

async function simulateProvider(page:Page, provider:OAuthProvider) {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const address = listener.address();
  if (!address || typeof address === 'string') throw new Error('Loopback port unavailable');
  const { port } = address;
  listener.close();
  await once(listener, 'close');

  const oauthPath = '/api/academic/v1/oauth/' + provider;
  const origin = 'http://127.0.0.1:' + port;
  const providerOrigin = 'http://localhost:' + port;
  const providerUrl = providerOrigin + '/synthetic-oauth';
  const google = provider==='google' ? await generateKeyPair('RS256') : null;
  const providerName=provider==='google'?'Google':'GitHub';
  const name='Synthetic '+providerName+' Profile';
  const email='synthetic-'+provider+'@example.test';
  const avatar=provider==='google'?'https://lh3.googleusercontent.com/a/synthetic=s96-c':'https://avatars.githubusercontent.com/u/401?v=4';
  let nonce:string|null=null;
  let challenge: string | null = null;
  let emailRequests = 0;
  let exchanges = 0;
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === '/login/oauth/access_token'||url.pathname==='/token') {
      const data = new URLSearchParams(String(init?.body));
      expect(data.get('redirect_uri')).toBe(origin + oauthPath + '/callback');
      expect(verifierChallenge(data.get('code_verifier')!)).toBe(challenge);
      exchanges++;
      if(google) {
        const idToken=await new SignJWT({nonce,email,email_verified:true,name,picture:avatar})
          .setProtectedHeader({alg:'RS256'}).setSubject('synthetic-google-subject').setIssuedAt().setExpirationTime('5m')
          .setIssuer('https://accounts.google.com').setAudience('synthetic-client').sign(google.privateKey);
        return Response.json({id_token:idToken});
      }
      return Response.json({ access_token:'synthetic-access-token', token_type:'bearer' });
    }
    if (url.pathname === '/user') return Response.json({id:401,email:null,name,avatar_url:avatar});
    if (url.pathname === '/user/emails') {
      emailRequests++;
      return Response.json([{ email, verified:true, primary:true }]);
    }
    throw new Error('Unexpected provider request');
  };
  const app = await startServer({
    dbPath:':memory:', port, origin, engine:'/nonexistent/semgrep',
    accountSecurity:{oauth:{[provider]:{id:'synthetic-client',secret:'synthetic-secret'},transport,...(google?{googleKeys:google.publicKey}:{})}},
  });
  const stop=async()=> {
    const closed=app.close();
    app.server.closeAllConnections();
    await closed;
  };
  try {
    await page.route(avatar,route=>route.fulfill({
      contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="19" fill="#b4b9c6"/></svg>',
    }));
    await page.route(origin + oauthPath + '/start', async route => {
      const response = await route.fetch();
      const { authorizationUrl } = await response.json();
      const query = new URL(authorizationUrl).searchParams;
      challenge = query.get('code_challenge');
      nonce = query.get('nonce');
      await route.fulfill({ response, json:{ authorizationUrl:providerUrl + '?' + query } });
    });
    await page.route(providerUrl + '?*', async route => {
      const query = new URL(route.request().url()).searchParams;
      const state = query.get('state')!;
      const callback = origin + oauthPath + '/callback';
      await route.fulfill({ contentType:'text/html', body:`<!doctype html><title>Synthetic provider authorization</title>
        <p><a href="${callback}?state=${state}&amp;code=synthetic-code">Authorize synthetic provider</a></p>
        <p><a href="${callback}?state=${state}&amp;error=access_denied">Decline synthetic provider</a></p>` });
    });
    return {origin,oauthPath,name,email,stop,counts:()=>({exchanges,emailRequests})};
  } catch(error) {
    await stop();
    throw error;
  }
}

test('links a GitHub identity across a browser redirect, then signs in to the same account', async ({page})=>{
  const {origin,oauthPath,counts,stop}=await simulateProvider(page,'github');
  try {
    await page.goto(origin + '/signup');
    await page.getByLabel('Display name').fill('Synthetic Link Reviewer');
    await page.getByLabel('Username', { exact:true }).fill('synthetic-link');
    await page.getByLabel('Email', { exact:true }).fill('synthetic-link@example.test');
    await page.getByLabel('Password', { exact:true }).fill(password);
    await page.getByRole('checkbox', { name:/I acknowledge/ }).check();
    await page.getByRole('button', { name:'Create account', exact:true }).click();
    await expect(page.getByRole('heading', { name:'Overview · Synthetic Link Reviewer' })).toBeVisible();

    await page.goto(origin + '/app/settings');
    const security = page.getByRole('region', { name:'Account security' });
    await security.getByRole('button', { name:'Connect GitHub', exact:true }).click();
    const callback = page.waitForRequest(request => request.url().startsWith(origin + oauthPath + '/callback?'));
    await page.getByRole('link', { name:'Authorize synthetic provider' }).click();
    const sent = await (await callback).headerValue('cookie') ?? '';
    expect(sent.includes('cs_oauth_flow=')).toBe(true);
    expect(sent.includes('cs_academic_session=')).toBe(false);
    const notice = security.getByRole('status').filter({ hasText:'GitHub is now connected.' });
    await expect(notice).toBeVisible();
    await expect(notice).toBeFocused();
    await expect(security.getByRole('listitem').filter({hasText:'GitHub'}).getByText('Connected',{exact:true})).toBeVisible();

    await page.reload();
    await expect(security.getByRole('listitem').filter({hasText:'GitHub'}).getByText('Connected',{exact:true})).toBeVisible();
    await page.getByRole('button', { name:'Account menu' }).click();
    await page.getByRole('menuitem', { name:'Sign out' }).click();
    await page.goto(origin + '/signin');
    await page.getByRole('button', { name:'Sign in with GitHub' }).click();
    await page.getByRole('link', { name:'Authorize synthetic provider' }).click();
    await expect(page.getByRole('heading', { name:'Overview · Synthetic Link Reviewer' })).toBeVisible();
    expect(counts().exchanges).toBe(2);
    expect(counts().emailRequests).toBe(1);

    await page.goto(origin + '/app/settings');
    await security.getByRole('button', { name:'Disconnect GitHub', exact:true }).click();
    await security.getByRole('button', { name:'Connect GitHub', exact:true }).click();
    await page.getByRole('link', { name:'Decline synthetic provider' }).click();
    await expect(security.getByRole('alert')).toContainText('GitHub could not be connected.');
    await expect(security.getByRole('listitem').filter({hasText:'GitHub'}).getByText('Not connected',{exact:true})).toBeVisible();
    expect(counts().exchanges).toBe(2);
  } finally {
    await stop();
  }
});

for (const provider of ['google','github'] as const) {
  const label=provider==='google'?'Google':'GitHub';
  test(label+' starts passwordless signup, persists a new workspace and signs back in',async ({page},testInfo)=>{
    const {origin,name,email,stop}=await simulateProvider(page,provider);
    const errors:string[]=[];
    page.on('pageerror',error=>errors.push(error.message));
    try {
      await page.goto(origin+'/signup');
      await page.getByRole('button',{name:'Continue with '+label,exact:true}).click();
      await page.getByRole('link',{name:'Authorize synthetic provider'}).click();
      await expect(page).toHaveURL(origin+'/auth/oauth-signup');
      const setup=page.getByRole('region',{name:'Finish setting up your account'});
      const verified=setup.getByLabel('Verified email from '+label);
      await expect(verified).toHaveValue(email);
      await expect(verified).not.toBeEditable();
      await expect(setup.getByLabel('Display name')).toHaveValue(name);
      await expect(setup.locator('[name="password"]')).toHaveCount(0);
      await expect.poll(()=>setup.locator('img').evaluate((img:HTMLImageElement)=>img.naturalWidth)).toBeGreaterThan(0);
      await page.reload();
      await expect(verified).toHaveValue(email);
      for (const width of [1440,1024,768,390]) {
        await page.setViewportSize({width,height:900});
        expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
        if(width===1440||width===390)await page.screenshot({path:testInfo.outputPath('oauth-signup-'+width+'.png'),fullPage:true});
      }
      await verified.focus();
      await page.keyboard.press('Tab');
      await expect(setup.getByLabel('Display name')).toBeFocused();
      await setup.getByLabel('Username').fill('synthetic-'+provider);
      await setup.getByRole('checkbox',{name:/I acknowledge/}).check();
      await setup.getByRole('button',{name:'Create account',exact:true}).click();
      const expected=page.getByRole('heading',{name:'Overview · '+name});
      await expect(expected).toBeVisible();
      await expect(page.getByRole('button',{name:'Switch workspace'})).toContainText(name+' / Personal');

      await page.getByRole('button',{name:'Account menu'}).click();
      await page.getByRole('menuitem',{name:'Sign out'}).click();
      await page.goto(origin+'/signin');
      await page.getByRole('button',{name:'Sign in with '+label,exact:true}).click();
      await page.getByRole('link',{name:'Authorize synthetic provider'}).click();
      await expect(expected).toBeVisible();
      await page.goto(origin+'/app/settings');
      const settings=page.getByRole('region',{name:'Account security'});
      await expect(settings.getByRole('listitem').filter({hasText:label}).getByText('Connected',{exact:true})).toBeVisible();
      await expect(page.getByRole('heading',{name:'Set a password',exact:true})).toBeVisible();
      expect(errors).toEqual([]);
    } finally {await stop();}
  });
}
