import { expect, test, type Page } from '@playwright/test';
import axeCore from 'axe-core';

const surface=(page:Page,name:string)=>page.locator(`[data-character-surface="${name}"]`);
const canvases=(page:Page)=>page.locator('canvas[data-cs-character-canvas]');
const sample=(path:string)=>'/app/sample?'+new URLSearchParams({return:path});
const live=async(page:Page,name:string)=>{
  const portrait=surface(page,name);
  await expect(portrait).toHaveAttribute('data-character','ready',{timeout:15000});
  await expect(canvases(page)).toHaveCount(1);
  return portrait;
};

test.use({reducedMotion:'no-preference'});

test('original character follows sign-in focus and preserves its canvas across onboarding steps',async({page})=>{
  await page.goto('/signin');
  const portrait=await live(page,'auth');
  await page.getByLabel('Password',{exact:true}).focus();
  await expect(portrait).toHaveAttribute('data-character-activity','privacy');
  await expect(portrait).toHaveAttribute('data-character-clip','Auth Privacy');
  await page.getByLabel('Password',{exact:true}).fill('fictional-test-only');
  await expect(portrait).toHaveAttribute('data-character-activity','privacy');
  expect(await portrait.evaluate(node=>JSON.stringify(node.dataset))).not.toContain('fictional-test-only');
  await page.getByRole('link',{name:'Continue with Google'}).click();
  await page.getByRole('checkbox',{name:/I acknowledge/}).check();
  await page.getByRole('button',{name:'Continue with demo identity'}).click();
  await live(page,'onboarding');
  await canvases(page).evaluate(node=>node.setAttribute('data-identity-check','first'));
  await page.getByLabel('Date of birth').fill('1995-05-15');
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await expect(page.getByLabel('Full name')).toHaveValue('Avery Chen');
  await expect(canvases(page)).toHaveAttribute('data-identity-check','first');
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await expect(page.getByLabel('Username',{exact:true})).toHaveValue('');
  await expect(canvases(page)).toHaveAttribute('data-identity-check','first');
});

test('Overview relinquishes its WebGL context and Detective can collapse and recreate the presentation',async({page})=>{
  await page.goto(sample('/app'));
  await live(page,'overview');
  const first=await canvases(page).elementHandle();
  await page.getByRole('textbox',{name:'Ask Code Detective'}).focus();
  await expect(surface(page,'overview')).toHaveAttribute('data-character-activity','attention');
  await page.getByRole('navigation',{name:'Primary',exact:true}).getByRole('link',{name:'Detective',exact:true}).click();
  const portrait=await live(page,'detective');
  expect(await first?.evaluate(node=>(node as HTMLCanvasElement).getContext('webgl2')?.isContextLost())).toBe(true);
  await page.getByRole('heading',{name:'Context',exact:true}).waitFor();
  const button=page.getByRole('button',{name:'Collapse character'});
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(portrait).toHaveCount(0);
  await expect(canvases(page)).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Show character'})).toBeFocused();
  await page.keyboard.press('Enter');
  await live(page,'detective');
  await expect(page.getByRole('textbox',{name:'Ask Code Detective'})).toBeEditable();
  await page.getByRole('navigation',{name:'Primary',exact:true}).getByRole('link',{name:'Repositories',exact:true}).click();
  await expect(canvases(page)).toHaveCount(0);
});

test('Detective cues distinguish investigation and approval from verification',async({page})=>{
  await page.goto(sample('/app/detective?scan=scan-0003&finding=h6tj9j'));
  const portrait=await live(page,'detective');
  const prompt=page.getByRole('textbox',{name:'Ask Code Detective'});
  await prompt.fill('Explain the sample rule evidence.');
  await page.getByRole('button',{name:'Send prompt'}).click();
  await expect(portrait).toHaveAttribute('data-character-activity','investigating');
  await expect(portrait).toHaveAttribute('data-character-activity','risk');
  await page.getByRole('button',{name:'Build',exact:true}).click();
  await prompt.fill('Prepare a local proposal for this finding.');
  await page.getByRole('button',{name:'Send prompt'}).click();
  await expect(portrait).toHaveAttribute('data-character-activity','preparing');
  await expect(portrait).toHaveAttribute('data-character-activity','approval');
  await page.getByRole('button',{name:'Approve proposal'}).click();
  await expect(portrait).not.toHaveAttribute('data-character-activity','verified');
  await expect(page.getByRole('link',{name:'Review in Studio'})).toBeVisible();
});

test('Studio opens its stage by default and reports local verification and failures through the character',async({page})=>{
  await page.goto(sample('/app/studio'));
  const portrait=await live(page,'studio');
  await expect(page.getByRole('region',{name:'Starting your environment'})).toBeVisible();
  await expect(portrait).toHaveAttribute('data-character-activity','attention');
  await expect(page.locator('.cs-studio-state')).toContainText('Environment ready');
  await expect(portrait).toHaveCSS('height','218px');
  await page.getByRole('button',{name:'Test',exact:true}).click();
  await expect(portrait).toHaveAttribute('data-character-activity','verifying');
  await expect(portrait).toHaveAttribute('data-character-activity','interrupted');
  const editor=page.getByRole('textbox',{name:'Edit src/client/profile.js'});
  const code=await editor.inputValue();
  await editor.fill(code.replace('innerHTML = profile.bio','textContent = profile.bio'));
  await page.getByRole('button',{name:'Test',exact:true}).click();
  await expect(portrait).toHaveAttribute('data-character-activity','verified');
  await page.getByRole('button',{name:'Toggle Detective'}).click();
  await expect(canvases(page)).toHaveCount(0);
  await expect(editor).toBeEditable();
  await page.getByRole('button',{name:'Toggle Detective'}).click();
  await live(page,'studio');
  await expect(page.locator('.cs-studio-state')).toContainText('Environment ready');
});

test('offscreen and hidden-tab character stops submitting frames and resumes',async({page})=>{
  await page.addInitScript(()=>{
    const state={draws:0,hidden:false};
    Object.defineProperty(window,'csCharacterTest',{value:state});
    const original=WebGL2RenderingContext.prototype.clear;
    WebGL2RenderingContext.prototype.clear=function(...args){
      if (this.canvas instanceof HTMLCanvasElement&&this.canvas.dataset.csCharacterCanvas) state.draws++;
      return original.apply(this,args);
    };
    Object.defineProperty(document,'visibilityState',{get:()=>state.hidden?'hidden':'visible'});
  });
  await page.setViewportSize({width:800,height:650});
  await page.goto('/signin');
  const portrait=surface(page,'auth');
  await expect(canvases(page)).toHaveCount(0);
  await portrait.scrollIntoViewIfNeeded();
  await live(page,'auth');
  const drawCount=()=>page.evaluate(()=>Reflect.get(window,'csCharacterTest').draws as number);
  await page.evaluate(()=>window.scrollTo(0,0));
  await expect(portrait).toHaveAttribute('data-character-active','false');
  const offscreen=await drawCount();
  await page.waitForTimeout(140);
  expect(await drawCount()).toBe(offscreen);
  await portrait.scrollIntoViewIfNeeded();
  await expect(portrait).toHaveAttribute('data-character-active','true');
  await expect.poll(drawCount).toBeGreaterThan(offscreen);
  await page.evaluate(()=>{
    Reflect.get(window,'csCharacterTest').hidden=true;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(portrait).toHaveAttribute('data-character-active','false');
  const hidden=await drawCount();
  await page.waitForTimeout(140);
  expect(await drawCount()).toBe(hidden);
  await page.evaluate(()=>{
    Reflect.get(window,'csCharacterTest').hidden=false;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(drawCount).toBeGreaterThan(hidden);
});

test('WebGL context loss falls back and recovers on the same canvas',async({page})=>{
  await page.goto('/signin');
  const portrait=await live(page,'auth');
  await canvases(page).evaluate(node=>{
    const ext=(node as HTMLCanvasElement).getContext('webgl2')?.getExtension('WEBGL_lose_context');
    if(!ext)throw new Error('WEBGL_lose_context is required for this regression');
    Object.defineProperty(window,'csContextExtension',{value:ext});
    ext.loseContext();
    node.setAttribute('data-same-context','first');
  });
  await expect(portrait).toHaveAttribute('data-character','fallback');
  await expect(page.getByLabel('Password',{exact:true})).toBeEditable();
  await page.evaluate(()=>Reflect.get(window,'csContextExtension').restoreContext());
  await expect(portrait).toHaveAttribute('data-character','ready',{timeout:15000});
  await expect(canvases(page)).toHaveAttribute('data-same-context','first');
});

test('data-saving phone, reduced motion, and unavailable WebGL retain the original static fallback',async({page})=>{
  const downloaded:string[]=[];
  page.on('request',r=>{if(r.url().includes('.glb'))downloaded.push(r.url());});
  await page.addInitScript(()=>{
    if (innerWidth>=600) return;
    const mock=Object.assign(new EventTarget(),{saveData:true});
    Object.defineProperty(navigator,'connection',{value:mock});
  });
  await page.setViewportSize({width:390,height:844});
  await page.goto('/signin');
  await surface(page,'auth').scrollIntoViewIfNeeded();
  await expect(surface(page,'auth')).toHaveAttribute('data-character','fallback');
  await expect(canvases(page)).toHaveCount(0);
  await page.addScriptTag({content:axeCore.source});
  expect(await page.evaluate(async()=>{
    const result=await axe.run(document,{runOnly:['wcag2a','wcag2aa','wcag21aa']});
    return result.violations.map(issue=>issue.id);
  })).toEqual([]);
  await page.setViewportSize({width:1440,height:900});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.reload();
  await expect(surface(page,'auth')).toHaveAttribute('data-character','fallback');
  await expect(canvases(page)).toHaveCount(0);
  await page.addInitScript(()=>{
    const native=HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype,'getContext',{value:function(this:HTMLCanvasElement,name:string,...args:unknown[]){
      return name==='webgl2'?null:Reflect.apply(native,this,[name,...args]);
    }});
  });
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.reload();
  await expect(surface(page,'auth')).toHaveAttribute('data-character','fallback');
  await expect(page.getByRole('button',{name:'Sign in',exact:true})).toBeEnabled();
  await expect(canvases(page)).toHaveCount(0);
  expect(downloaded).toEqual([]);
});

test('finding and profile use lightweight avatars and settings identify unavailable themes',async({page})=>{
  await page.goto(sample('/app/scans/scan-0003/findings/h6tj9j'));
  await expect(page.getByRole('link',{name:'Investigate with Detective'}).locator('img')).toBeVisible();
  await expect(canvases(page)).toHaveCount(0);
  await page.goto('/app/profile?edit=1');
  await page.getByLabel('Sample avatar image').setInputFiles({name:'fictional-avatar.png',mimeType:'image/png',
    buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jtl8AAAAASUVORK5CYII=','base64')});
  await expect(page.locator('.cs-profile-avatar img')).toHaveJSProperty('naturalWidth',1);
  await page.getByRole('button',{name:'Save profile'}).click();
  await expect(page.locator('.cs-profile-avatar img')).toBeVisible();
  await page.getByRole('button',{name:'Edit profile'}).click();
  await page.getByRole('button',{name:'Use initials'}).click();
  await page.getByRole('button',{name:'Save profile'}).click();
  await expect(page.locator('.cs-profile-avatar')).toHaveCSS('width','184px');
  await page.goto('/app/settings?section=appearance');
  for (const name of ['Light','System']) await expect(page.getByRole('radio',{name,exact:true})).toBeDisabled();
  await expect(page.getByText('Unavailable · preview')).toHaveCount(2);
});

test('failed model transfer keeps the static character and starts no unrelated tier request',async({page})=>{
  const models:string[]=[];
  await page.route('**/*.glb',route=>{
    models.push(route.request().url());
    return route.fulfill({status:503,body:'Fixture response for model transfer failure'});
  });
  await page.goto('/signin');
  await expect.poll(()=>models.length).toBe(1);
  const portrait=surface(page,'auth');
  await expect(portrait).toHaveAttribute('data-character','fallback');
  await expect(page.getByLabel('Email',{exact:true})).toBeEditable();
  expect(models[0]).toContain('detective-efficient');
  await expect(canvases(page)).toHaveCount(0);
  await page.waitForTimeout(250);
  expect(models).toHaveLength(1);
});

test('workspace Reduce motion preference keeps the character static on return',async({page})=>{
  await page.goto(sample('/app/settings?section=appearance'));
  await page.getByRole('switch',{name:/Reduce motion/}).check();
  await page.getByRole('navigation',{name:'Primary',exact:true}).getByRole('link',{name:'Overview'}).click();
  await expect(surface(page,'overview')).toHaveAttribute('data-character','fallback');
  await expect(canvases(page)).toHaveCount(0);
  await page.goto('/app/settings?section=appearance');
  await page.getByRole('switch',{name:/Reduce motion/}).uncheck();
  await page.getByRole('navigation',{name:'Primary',exact:true}).getByRole('link',{name:'Overview'}).click();
  await live(page,'overview');
});


test('capable narrow viewport draws a live portrait and focus settles at a distinct held pose',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto('/signin');
  const host=surface(page,'auth');
  await host.scrollIntoViewIfNeeded();
  await live(page,'auth');
  await page.getByLabel('Password',{exact:true}).focus();
  await expect(host).toHaveAttribute('data-character-clip','Auth Privacy');
  await host.scrollIntoViewIfNeeded();
  await page.waitForTimeout(1050);
  const held=await host.screenshot();
  await page.waitForTimeout(280);
  expect(await host.screenshot()).toEqual(held);
  await page.getByLabel('Email',{exact:true}).focus();
  await expect(host).toHaveAttribute('data-character-clip','Auth Listen');
  await host.scrollIntoViewIfNeeded();
  await page.waitForTimeout(330);
  expect(await host.screenshot()).not.toEqual(held);
  await expect(host).toHaveAttribute('data-character-clip','Auth Rest');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(390);
});

test('Studio expands on the same renderer and transfers an observed failed check to Detective',async({page})=>{
  await page.goto(sample('/app/studio'));
  const host=await live(page,'studio');
  const canvas=await canvases(page).elementHandle();
  await page.locator('.cs-studio-state[data-ready=true]').waitFor();
  await expect(host).toHaveCSS('height','218px');
  const editor=page.getByRole('textbox',{name:'Edit src/client/profile.js'});
  const editorWidth=await editor.evaluate(node=>node.getBoundingClientRect().width);
  await page.getByRole('button',{name:'Collapse character'}).press('Enter');
  await expect(host).toBeHidden();
  await expect(host).toHaveAttribute('data-character-active','false');
  await page.getByRole('button',{name:'Expand character'}).press('Enter');
  await expect(host).toBeVisible();
  await expect(host).toHaveAttribute('data-character-active','true');
  expect(await editor.evaluate(node=>node.getBoundingClientRect().width)).toBe(editorWidth);
  expect(await canvas?.evaluate(node=>node.isConnected)).toBe(true);
  await page.getByRole('button',{name:'Propose fix'}).click();
  await expect(host).toHaveAttribute('data-character-clip','Studio Draft');
  await expect(host).toHaveAttribute('data-character-clip','Studio Wait');
  await page.getByRole('button',{name:'Test',exact:true}).click();
  await expect(host).toHaveAttribute('data-character-clip','Studio Verify');
  await expect(host).toHaveAttribute('data-character-clip','Studio Result Fail');
  await expect(host).toHaveAttribute('data-character-clip','Studio Wait');
  await page.getByRole('link',{name:'Review verification in Detective'}).click();
  const detective=await live(page,'detective');
  await expect(detective).toHaveAttribute('data-character-clip','Detective Result Fail');
  expect(await canvas?.evaluate(node=>(node as HTMLCanvasElement).getContext('webgl2')?.isContextLost())).toBe(true);
});

test('sign-in animation follows the form without using the field content',async({page})=>{
  await page.goto('/signin');
  const host=await live(page,'auth');
  await expect(host).toHaveAttribute('data-character-clip','Auth Welcome');
  const email=page.getByLabel('Email',{exact:true});
  const password=page.getByLabel('Password',{exact:true});
  await email.fill('returning@example.test');
  await expect(host).toHaveAttribute('data-character-clip','Auth Listen');
  await password.fill('incorrect-demo-input');
  await expect(host).toHaveAttribute('data-character-clip','Auth Privacy');
  const submit=page.getByRole('button',{name:'Sign in',exact:true});
  await submit.click();
  await expect(host).toHaveAttribute('data-character-clip','Auth Wait');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(host).toHaveAttribute('data-character-clip','Auth Concern');
  await password.fill('CodeSentinel-demo-only');
  await submit.click();
  await expect(host).toHaveAttribute('data-character-clip','Auth Confirm');
  await expect(page).toHaveURL(/\/app$/);
});


test('the visible login sequence loops and its keyboard pause holds the rendered pose',async({page})=>{
  const ci = process.env.CI === 'true';
  // CPU-rendered WebGL can take longer to advance through the full sequence.
  if (ci) test.setTimeout(75000);
  await page.goto('/signin');
  const host=await live(page,'auth');
  await expect(host).toHaveAttribute('data-character-ambient','true');
  await expect(host).toHaveCSS('height','333px');
  await page.getByRole('button',{name:'Pause character animation'}).press('Enter');
  await expect(host).toHaveAttribute('data-character-motion','paused');
  const stopped=await host.screenshot();
  await page.waitForTimeout(500);
  expect(await host.screenshot()).toEqual(stopped);
  await page.getByRole('button',{name:'Resume character animation'}).press('Enter');
  await expect(host).toHaveAttribute('data-character-cycle','1',{timeout:ci?60000:24000});
  await expect(host).toHaveAttribute('data-character-motion','running');
});

test('Overview acknowledges a real local scan outcome and keeps its neutral ambient loop',async({page})=>{
  await page.goto(sample('/app'));
  const host=await live(page,'overview');
  await expect(host).toHaveAttribute('data-character-clip','Overview Forward');
  await page.getByRole('link',{name:/demo-auth-service Accounts/}).focus();
  await expect(host).toHaveAttribute('data-character-activity','selected');
  await page.getByRole('link',{name:'New scan',exact:true}).click();
  await page.getByRole('radio',{name:/Paste code/}).check();
  await page.getByRole('button',{name:'Insert sample'}).click();
  await page.getByRole('button',{name:'Run scan',exact:true}).click();
  await expect(page.getByText('No rule matched',{exact:true})).toBeVisible();
  await page.goBack();
  await live(page,'overview');
  await expect(host).toHaveAttribute('data-character-activity','scanComplete');
  await expect(page.locator('.cs-overview-idle')).toContainText('Scan complete');
  await expect(host).toHaveAttribute('data-character-ambient','true',{timeout:4500});
});
