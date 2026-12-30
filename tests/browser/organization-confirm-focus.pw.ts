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
  await expect(page.locator('.cs-org-section')).toBeFocused();
});

test('confirming a member removal that removes its trigger moves focus to the People section',async({page})=>{
  await page.goto('/app/sample');
  await expect(page).toHaveURL(/\/app$/);
  await page.goto('/app/org/members');
  await page.getByRole('row').filter({hasText:'Jordan'}).getByRole('button',{name:'Remove',exact:true}).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').getByRole('button',{name:'Remove member'}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.cs-org-section')).toBeFocused();
});

test('removing a non-final member keeps the remaining rows and moves focus to the People section',async({page})=>{
  await page.goto('/app/sample');
  await expect(page).toHaveURL(/\/app$/);
  await page.goto('/app/org/members');
  await page.getByLabel('Sample display name').fill('Focus reviewer');
  await page.getByRole('button',{name:'Create demo invitation'}).click();
  await page.getByRole('button',{name:'Simulate acceptance',exact:true}).first().click();
  await expect(page.getByRole('row').filter({hasText:'Focus reviewer'})).toHaveCount(1);
  await page.getByRole('row').filter({hasText:'Jordan'}).getByRole('button',{name:'Remove',exact:true}).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').getByRole('button',{name:'Remove member'}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('row').filter({hasText:'Jordan'})).toHaveCount(0);
  await expect(page.getByRole('row').filter({hasText:'Focus reviewer'})).toHaveCount(1);
  await expect(page.getByRole('row').filter({hasText:'Focus reviewer'}).getByRole('button',{name:'Remove',exact:true})).toBeEnabled();
  await expect(page.locator('.cs-org-section')).toBeFocused();
});

test('cancelling a revoke returns focus to the Revoke button',async({page})=>{
  await page.goto('/app/sample');
  await expect(page).toHaveURL(/\/app$/);
  await page.goto('/app/org/members');
  await page.getByLabel('Sample display name').fill('Focus reviewer');
  await page.getByRole('button',{name:'Create demo invitation'}).click();
  await page.getByRole('button',{name:'Revoke',exact:true}).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Revoke',exact:true}).first()).toBeFocused();
});

test('cancelling a member removal returns focus to the Remove button',async({page})=>{
  await page.goto('/app/sample');
  await expect(page).toHaveURL(/\/app$/);
  await page.goto('/app/org/members');
  await page.getByRole('row').filter({hasText:'Jordan'}).getByRole('button',{name:'Remove',exact:true}).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('row').filter({hasText:'Jordan'}).getByRole('button',{name:'Remove',exact:true})).toBeFocused();
});
