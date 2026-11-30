import { expect, test } from '@playwright/test';

test('neprihlaseneho pouzivatela presmeruje na prihlasenie', async ({ page }) => {
  await page.goto('/tabs/tab2');

  await expect(page).toHaveURL(/\/auth$/);

  await expect(
    page.getByRole('heading', {
      name: 'Prihlásenie',
      exact: true,
    }),
  ).toBeVisible();
});

test('umoznuje prepnut medzi prihlasenim a registraciou', async ({ page }) => {
  await page.goto('/auth');

  await page
    .getByRole('button', {
      name: 'Nemám účet — zaregistrovať sa',
      exact: true,
    })
    .click();

  await expect(
    page.getByRole('heading', {
      name: 'Vytvoriť účet',
      exact: true,
    }),
  ).toBeVisible();

  await page
    .getByRole('button', {
      name: 'Už mám účet — prihlásiť sa',
      exact: true,
    })
    .click();

  await expect(
    page.getByRole('heading', {
      name: 'Prihlásenie',
      exact: true,
    }),
  ).toBeVisible();
});
