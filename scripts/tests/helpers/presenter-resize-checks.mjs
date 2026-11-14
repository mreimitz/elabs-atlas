/** Real pointer/keyboard checks for the presenter's private, session-local workspace. */
import { expect } from "@playwright/test";

const SPLITS = [
  {
    id: "columns",
    label: "Resize slide and notes columns",
    orientation: "vertical",
    dimension: "width",
    grow: "ArrowRight",
    shrink: "ArrowLeft",
    first: "scene-column",
    second: "notes-column",
  },
  {
    id: "current-map",
    label: "Resize current slide and story map",
    orientation: "horizontal",
    dimension: "height",
    grow: "ArrowDown",
    shrink: "ArrowUp",
    first: "current",
    second: "map",
  },
  {
    id: "previews-notes",
    label: "Resize scene previews and notes",
    orientation: "horizontal",
    dimension: "height",
    grow: "ArrowDown",
    shrink: "ArrowUp",
    first: "previews",
    second: "notes",
  },
];

const handleFor = (page, id) => page.locator(`[data-present-resize="${id}"]`);
const panelFor = (page, id) => page.locator(`[data-present-panel="${id}"]`);
const valueOf = async (handle) =>
  Number(await handle.getAttribute("aria-valuenow"));

export async function presenterSplitSizes(page) {
  return Object.fromEntries(
    await Promise.all(
      SPLITS.map(async ({ id }) => [id, await valueOf(handleFor(page, id))]),
    ),
  );
}

export async function expectPresenterSplitSizes(page, expected) {
  for (const { id } of SPLITS)
    await expect
      .poll(async () =>
        Math.abs((await valueOf(handleFor(page, id))) - expected[id]),
      )
      .toBeLessThan(1);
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

async function dragBy(page, split, delta) {
  const handle = handleFor(page, split.id);
  const bounds = await handle.boundingBox();
  expect(bounds, `${split.label} has a real drag surface`).not.toBeNull();
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  try {
    await page.mouse.move(
      x + (split.dimension === "width" ? delta : 0),
      y + (split.dimension === "height" ? delta : 0),
      { steps: 8 },
    );
  } finally {
    await page.mouse.up();
  }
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

/** Leaves deliberately adjusted sizes for navigation/window/fresh-launch retention checks. */
export async function checkPresenterResizing(
  page,
  { check, shot, theme, audience },
) {
  const defaults = await presenterSplitSizes(page);
  const beforeNavigation = await navigationState(page, "presenter-view");
  const beforeAudience = audience ? await audienceState(audience) : null;
  for (const split of SPLITS) {
    const handle = handleFor(page, split.id);
    await expect(handle).toBeVisible();
    await expect(handle).toHaveRole("separator");
    await expect(handle).toHaveAccessibleName(split.label);
    await expect(handle).toHaveAttribute("aria-orientation", split.orientation);
    const before = await presenterSplitSizes(page);
    const firstBefore = await panelFor(page, split.first).boundingBox();
    const secondBefore = await panelFor(page, split.second).boundingBox();
    await dragBy(page, split, 70);
    await expect
      .poll(() => valueOf(handle))
      .toBeGreaterThan(before[split.id] + 2);
    const after = await presenterSplitSizes(page);
    const firstAfter = await panelFor(page, split.first).boundingBox();
    const secondAfter = await panelFor(page, split.second).boundingBox();
    expect(firstAfter[split.dimension]).toBeGreaterThan(
      firstBefore[split.dimension] + 20,
    );
    expect(secondAfter[split.dimension]).toBeLessThan(
      secondBefore[split.dimension] - 20,
    );
    for (const other of SPLITS.filter(({ id }) => id !== split.id))
      expect(Math.abs(after[other.id] - before[other.id])).toBeLessThan(1);
    await dragBy(page, split, -35);
    await expect.poll(() => valueOf(handle)).toBeLessThan(after[split.id] - 1);
    await expectLiveSurfacesFit(page);
    await expectViewportFit(page);
    check(
      `Presenter ${split.id} divider resizes only its own split in both drag directions (${theme})`,
      true,
    );

    await handle.focus();
    const beforeKey = await valueOf(handle);
    await handle.press(split.shrink);
    await expect.poll(() => valueOf(handle)).toBeLessThan(beforeKey);
    await handle.press(split.grow);
    await expect.poll(() => valueOf(handle)).toBeGreaterThan(beforeKey - 1);
    await expect(handle).toBeFocused();
    // A separator owns even keys that are navigation shortcuts elsewhere in the presenter.
    await handle.press("Space");
    await handle.press(
      split.dimension === "width" ? "ArrowDown" : "ArrowRight",
    );
    expect(await navigationState(page, "presenter-view")).toEqual(
      beforeNavigation,
    );
    if (audience) expect(await audienceState(audience)).toEqual(beforeAudience);

    for (const [key, bound] of [
      ["Home", "aria-valuemin"],
      ["End", "aria-valuemax"],
    ]) {
      await handle.press(key);
      const limit = Number(await handle.getAttribute(bound));
      await expect
        .poll(async () => Math.abs((await valueOf(handle)) - limit))
        .toBeLessThan(1);
      const first = await panelFor(page, split.first).boundingBox();
      const second = await panelFor(page, split.second).boundingBox();
      expect(first[split.dimension]).toBeGreaterThan(40);
      expect(second[split.dimension]).toBeGreaterThan(40);
      await expectViewportFit(page);
    }
    await handle.dblclick();
    await expect
      .poll(async () => Math.abs((await valueOf(handle)) - defaults[split.id]))
      .toBeLessThan(1);
    await handle.focus();
    await handle.press(split.grow);
    check(
      `Presenter ${split.id} keyboard resize respects bounds and resets without changing the scene (${theme})`,
      true,
    );
  }
  expect(await navigationState(page, "presenter-view")).toEqual(
    beforeNavigation,
  );
  if (audience) {
    expect(await audienceState(audience)).toEqual(beforeAudience);
    check(
      "Resizing all presenter sections leaves the audience scene, beat and viewport unchanged",
      true,
    );
  }
  await shot(page, `presenter-resized-keyboard-focus-${theme}`);
  return defaults;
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
    for (const { id } of SPLITS) await expect(handleFor(page, id)).toBeHidden();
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
      `Presenter panel sizes survive scene navigation and desktop-phone-desktop resizing without remounting the live stage (${theme})`,
      true,
    );
    await shot(page, `presenter-resized-after-phone-${theme}`);
  } finally {
    await page.setViewportSize(viewport);
    await stage.dispose();
  }
}
