import { expect, test } from '@playwright/test';

test('a fresh preview starts you with an empty room and no cabinets', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/room');
  await expect(page.getByRole('button', { name: /Start a game shelf/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Add 5 games to join draws')).toBeVisible();
  await expect(page.locator('.game-case')).toHaveCount(0);
});
