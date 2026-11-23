/**
 * Real pointer/keyboard checks of the presenter's layout. DG-412 (RS-32 v2 target-24 to
 * target-26, README "Presenting" point 1): the presenter has no panels and no splitters, so the
 * checks of its three resize handles became checks of the fixed layout the target draws: the
 * scene column two thirds wide (the right column never under 340 px), one hairline between the
 * two, the live stage and the story map filling their places at every desktop size, and keys
 * typed in the story map (the one part that keeps the arrows) staying out of story navigation.
 * The export names stay, so the walks that call them run the translated checks.
 */
import { expect } from "@playwright/test";

/** The scene column's share of the presenter's width, in percent, and the right column's px. */
export async function presenterSplitSizes(page) {
  return page.evaluate(() => {
    const scene = document
      .querySelector('[data-slot="present-scene-column"]')
      .getBoundingClientRect();
    const side = document
      .querySelector('[data-slot="present-side"]')
      .getBoundingClientRect();
    const width = scene.width + side.width;
    return {
      columns: (scene.width / width) * 100,
      side: side.width,
      expectedSide: Math.max(340, width / 3),
    };
  });
}

/** The layout is the target's: the right column a third, 340 px at least; `expected` as before. */
export async function expectPresenterSplitSizes(page, expected) {
  await expect
    .poll(async () => {
      const now = await presenterSplitSizes(page);
      return (
        Math.abs(now.side - now.expectedSide) <= 2 &&
        Math.abs(now.columns - expected.columns) < 1
      );
    })
    .toBe(true);
}

async function expectViewportFit(page) {
  await expect
    .poll(() =>
      page.evaluate(() => ({
        width: document.documentElement.scrollWidth - innerWidth,
        height: document.documentElement.scrollHeight - innerHeight,
      })),
    )
    .toEqual({ width: 0, height: 0 });
}

async function navigationState(page, slot) {
  return page.locator(`[data-slot="${slot}"]`).evaluate((element) => ({
    hash: location.hash,
    scene: element.getAttribute("data-scene"),
    beat: element.getAttribute("data-beat"),
  }));
}

async function audienceState(page) {
  const state = await navigationState(page, "audience-window");
  const bounds = await page
    .locator('[data-slot="audience-window"]')
    .boundingBox();
  return { ...state, bounds };
}

async function expectLiveSurfacesFit(page) {
  for (const [host, parent] of [
    ["present-stage-host", "present-stage"],
    ["present-story-map", "present-map-panel"],
  ]) {
    await expect
      .poll(async () => {
        const inner = await page.locator(`[data-slot="${host}"]`).boundingBox();
        const outer = await page
          .locator(`[data-slot="${parent}"]`)
          .boundingBox();
        if (!inner || !outer) return false;
        return (
          inner.width > 0 &&
          inner.height > 0 &&
          Math.abs(inner.width - outer.width) <= 3 &&
          Math.abs(inner.height - outer.height) <= 3
        );
      })
      .toBe(true);
  }
}

/** No splitter; the target's two columns and one hairline; the map keeps its letters, its arrows move the story (DG-413). */
export async function checkPresenterResizing(
  page,
  { check, shot, theme, audience },
) {
  const presenter = page.locator('[data-slot="presenter-view"]');
  const beforeNavigation = await navigationState(page, "presenter-view");
  const beforeAudience = audience ? await audienceState(audience) : null;
  await expect(presenter.locator("[data-present-resize]")).toHaveCount(0);
  await expect(presenter.getByRole("separator")).toHaveCount(0);
  const sizes = await presenterSplitSizes(page);
  expect(Math.abs(sizes.side - sizes.expectedSide)).toBeLessThanOrEqual(2);
  const hairline = await page
    .locator('[data-slot="present-side"]')
    .evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        left: style.borderLeftWidth,
        right: style.borderRightWidth,
        top: style.borderTopWidth,
      };
    });
  expect(hairline).toEqual({ left: "1px", right: "0px", top: "0px" });
  await expectLiveSurfacesFit(page);
  await expectViewportFit(page);
  check(
    `Presenter has no splitter: the scene two thirds, one hairline, the right column ${Math.round(sizes.side)} px (${theme})`,
    true,
  );

  // The story map keeps its own letters (B does not blank the screen from inside it). DG-413:
  // the map is the story's navigator, so the arrows move the story from it as from the stage;
  // Right then Left comes back to the scene and beat it started on. (A card, as presentWalk
  // focuses it; Space would open the card.)
  const card = page
    .locator('[data-slot="present-story-map"] .react-flow__node')
    .first();
  await card.focus();
  await expect(card).toBeFocused();
  await page.keyboard.press("b");
  expect(await navigationState(page, "presenter-view")).toEqual(
    beforeNavigation,
  );
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(() => navigationState(page, "presenter-view"))
    .not.toEqual(beforeNavigation);
  await page.keyboard.press("ArrowLeft");
  await expect
    .poll(() => navigationState(page, "presenter-view"))
    .toEqual(beforeNavigation);
  if (audience) {
    await expect.poll(() => audienceState(audience)).toEqual(beforeAudience);
    check(
      "Keys typed in the presenter's story map: B stays with the map, Right and Left move the story and the audience follows back to the same scene, beat and viewport (DG-413)",
      true,
    );
  }
  await expect(
    page.locator('[data-slot="present-waiting-overlay"]'),
  ).toHaveCount(0);
  check(
    `Presenter story map keeps its letters, and its arrows move the story as the navigator's (${theme})`,
    true,
  );
  await shot(page, `presenter-resized-keyboard-focus-${theme}`);
  return sizes;
}

export async function checkPresenterResizeRetention(
  page,
  { check, shot, theme },
) {
  const sizes = await presenterSplitSizes(page);
  const viewport = page.viewportSize();
  const state = await navigationState(page, "presenter-view");
  const stage = await page
    .locator('[data-slot="present-stage-host"]')
    .elementHandle();
  expect(stage).not.toBeNull();
  try {
    for (const dimensions of [
      { width: 1840, height: 1100 },
      { width: 1024, height: 640 },
    ]) {
      await page.setViewportSize(dimensions);
      await expectPresenterSplitSizes(page, sizes);
      await expectViewportFit(page);
      await expectLiveSurfacesFit(page);
    }
    await page.setViewportSize({ width: 360, height: 740 });
    await expect(page.locator("[data-present-resize]")).toHaveCount(0);
    await expectViewportFit(page);
    expect(await stage.evaluate((element) => element.isConnected)).toBe(true);
    await page.setViewportSize(viewport);
    await expectPresenterSplitSizes(page, sizes);
    await expectLiveSurfacesFit(page);
    expect(await stage.evaluate((element) => element.isConnected)).toBe(true);
    expect(await navigationState(page, "presenter-view")).toEqual(state);

    await page.locator('[data-present-control="continue"]').click();
    await expect(
      page.locator('[data-slot="presenter-view"]'),
    ).not.toHaveAttribute("data-scene", state.scene);
    await expectPresenterSplitSizes(page, sizes);
    await page.locator('[data-present-control="back"]').click();
    await expect(page.locator('[data-slot="presenter-view"]')).toHaveAttribute(
      "data-scene",
      state.scene,
    );
    await expectPresenterSplitSizes(page, sizes);
    await expectViewportFit(page);
    check(
      `Presenter layout holds through scene navigation and desktop-phone-desktop resizing without remounting the live stage (${theme})`,
      true,
    );
    await shot(page, `presenter-resized-after-phone-${theme}`);
  } finally {
    await page.setViewportSize(viewport);
    await stage.dispose();
  }
}
