/**
 * DG-364 (one player): how a walk starts and ends a presentation. A story page opens the
 * presenter from Play's menu ("Play with presenter view"), a scene being read from its
 * Presenter view button (S); End story closes in one step.
 */
import { expect } from "@playwright/test";

export async function openPresenter(page) {
  const playMenu = page
    .locator('[data-story-action="play-menu"]')
    .filter({ visible: true });
  const presenterView = page
    .locator('[data-story-action="presenter-view"]')
    .filter({ visible: true });
  if (await playMenu.count()) {
    await playMenu.click();
    await page.locator('[data-story-menu="present"]').click();
  } else if (await presenterView.count()) await presenterView.click();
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
