import { expect, test } from '@playwright/test';

test('confirming a revoke that removes its trigger moves focus to the People section',async({page})=>{
  await page.goto('/app/sample');
  await expect(page).toHaveURL(/\/app$/);
  await page.goto('/app/org/members');
  await page.getByLabel('Sample display name').fill('Focus reviewer');
  await page.getByRole('button',{name:'Create demo invitation'}).click();
  await page.getByRole('button',{name:'Revoke',exact:true}).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').getByRole('button',{name:'Revoke invitation'}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const active=await page.evaluate(()=>document.activeElement?.className??'');
  expect(active).toContain('cs-org-section');
});
