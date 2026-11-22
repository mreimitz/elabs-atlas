/**
 * DG-364 (one player), DG-411 (owner ruling 2026-11-22): how a walk starts and ends a
 * presentation. A story page has no Present of its own: Play opens the player, and the player's
 * Presenter view button (S) presents from the scene it shows. A scene being read presents from
 * that same button; End story closes in one step.
 */
import { expect } from "@playwright/test";

export async function openPresenter(page) {
  const presenterView = page
    .locator('[data-story-action="presenter-view"]')
    .filter({ visible: true });
  const play = page
    .locator('[data-story-action="play"]')
    .filter({ visible: true });
  if (!(await presenterView.count()) && (await play.count())) {
    // The story page: Play (the main route), then the player's Presenter view.
    await play.first().click();
    await expect(presenterView.first()).toBeVisible();
  }
  if (await presenterView.count()) await presenterView.first().click();
  else {
    await page.locator('[data-slot="document-file-menu"]').click();
    await page.getByRole("menuitem", { name: /^Present\b/ }).click();
  }
}

export async function endPresentation(page) {
  const end = page.locator('[data-present-control="end"]');
  await expect(end).toHaveAccessibleName("End story");
  await end.click();
  await expect(page.locator('[data-slot="presenter-view"]')).toBeHidden();
}
