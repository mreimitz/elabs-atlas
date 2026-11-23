/**
 * Real pointer and keyboard checks of the presenter's layout (DG-439, owner report 2026-11-23:
 * "we lost the ability to resize the areas in the presenter view"). DG-412 took the three
 * splitters out for the RS-32 v2 target; DG-439 brings two back without chrome: the hairline
 * between the scene column and the right column, and the story map's top edge. The checks:
 * both edges drag and take arrow keys (Home and End at their limits), a focused edge keeps its
 * keys out of story navigation, the sizes start where the stage fills its area, a double-click
 * fits again and forgets the remembered sizes, the sizes are remembered per viewer, and the map
 * keeps its letters while its arrows move the story (DG-413).
 */
import { expect } from "@playwright/test";

/** The browser storage key of the presenter's sizes (`src/story-player/present/presenter-layout.ts`). */
const LAYOUT_KEY = "atlas.presenter.layout.v1";

const SPLITS = [
  {
    id: "columns",
    label: "Resize the scene and the notes column",
    orientation: "vertical",
    dimension: "width",
    grow: "ArrowRight",
    shrink: "ArrowLeft",
    first: "scene",
    second: "side",
  },
  {
    id: "rows",
    label: "Resize the scene and the story map",
    orientation: "horizontal",
    dimension: "height",
    grow: "ArrowDown",
    shrink: "ArrowUp",
    first: "current",
    second: "map",
  },
];

const handleFor = (page, id) => page.locator(`[data-present-resize="${id}"]`);
const panelFor = (page, id) => page.locator(`[data-present-panel="${id}"]`);
const valueOf = async (handle) =>
  Number(await handle.getAttribute("aria-valuenow"));

/** Each edge's first panel share, in percent: `{ columns, rows }`. */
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

/** The empty page left beside and under the stage in its area, in px (0 when it fills). */
async function stageGap(page) {
  return page.evaluate(() => {
    const box = (slot) =>
      document.querySelector(`[data-slot="${slot}"]`).getBoundingClientRect();
    const area = box("present-scene-area");
    const stage = box("present-stage-frame");
    // The area keeps 24 px each side, 20 px above and the 52 px position and pad row.
    return {
      beside: Math.round(area.width - 48 - stage.width),
      under: Math.round(area.height - 20 - 52 - stage.height),
    };
  });
}

/** The stage fills its area: no strip of empty page beside or under it (DG-439). */
export async function expectStageFills(page) {
  await expect
    .poll(async () => {
      const gap = await stageGap(page);
      return Math.max(Math.abs(gap.beside), Math.abs(gap.under)) <= 4;
    })
    .toBe(true);
}

const savedLayout = (page) =>
  page.evaluate((key) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return "blocked";
    }
  }, LAYOUT_KEY);

/** Double-click the hairline: the stage fits its area again and the remembered sizes go. */
export async function resetPresenterLayout(page) {
  await handleFor(page, "columns").dblclick();
  await expectStageFills(page);
  await expect.poll(() => savedLayout(page)).toBeNull();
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

/** The edges look like the target: the hairline is one 1 px line, the map's edge draws nothing. */
async function edgeLook(page) {
  return page.evaluate(() => {
    const look = (id) => {
      const edge = document.querySelector(`[data-present-resize="${id}"]`);
      const box = edge.getBoundingClientRect();
      return {
        width: Math.round(box.width),
        height: Math.round(box.height),
        painted: getComputedStyle(edge).backgroundColor !== "rgba(0, 0, 0, 0)",
        children: edge.children.length,
      };
    };
    const side = getComputedStyle(
      document.querySelector('[data-slot="present-side"]'),
    );
    return {
      columns: look("columns"),
      rows: look("rows"),
      sideBorder: side.borderLeftWidth,
    };
  });
}

/**
 * Both edges drag and take keys, a double-click fits the stage again, the sizes are remembered;
 * the map keeps its letters, its arrows move the story (DG-413). Returns the sizes it leaves
 * (chosen by keys, so remembered) for `checkPresenterResizeRetention` and a fresh presentation.
 */
export async function checkPresenterResizing(
  page,
  { check, shot, theme, audience },
) {
  const beforeNavigation = await navigationState(page, "presenter-view");
  const beforeAudience = audience ? await audienceState(audience) : null;
  // A first presentation in this browser: nothing remembered, the stage fills its area.
  expect(await savedLayout(page)).toBeNull();
  await expectStageFills(page);
  const look = await page.mouse.move(0, 0).then(() => edgeLook(page));
  expect(look.columns).toMatchObject({ width: 1, painted: true, children: 0 });
  expect(look.rows).toMatchObject({ height: 1, painted: false, children: 0 });
  expect(look.sideBorder).toBe("0px");
  const fitted = await presenterSplitSizes(page);
  check(
    `Presenter starts with the stage filling its area, one hairline and no splitter chrome (${theme})`,
    true,
  );

  for (const split of SPLITS) {
    const handle = handleFor(page, split.id);
    await expect(handle).toBeVisible();
    await expect(handle).toHaveRole("separator");
    await expect(handle).toHaveAccessibleName(split.label);
    await expect(handle).toHaveAttribute("aria-orientation", split.orientation);
    const before = await presenterSplitSizes(page);
    const firstBefore = await panelFor(page, split.first).boundingBox();
    const secondBefore = await panelFor(page, split.second).boundingBox();
    await dragBy(page, split, -70);
    await expect.poll(() => valueOf(handle)).toBeLessThan(before[split.id] - 2);
    const after = await presenterSplitSizes(page);
    const firstAfter = await panelFor(page, split.first).boundingBox();
    const secondAfter = await panelFor(page, split.second).boundingBox();
    expect(firstAfter[split.dimension]).toBeLessThan(
      firstBefore[split.dimension] - 20,
    );
    expect(secondAfter[split.dimension]).toBeGreaterThan(
      secondBefore[split.dimension] + 20,
    );
    for (const other of SPLITS.filter(({ id }) => id !== split.id))
      expect(Math.abs(after[other.id] - before[other.id])).toBeLessThan(1);
    await dragBy(page, split, 35);
    await expect
      .poll(() => valueOf(handle))
      .toBeGreaterThan(after[split.id] + 1);
    await expectLiveSurfacesFit(page);
    await expectViewportFit(page);
    // A drag is this viewer's choice: remembered for the next presentation.
    await expect.poll(() => savedLayout(page)).not.toBeNull();
    check(
      `Presenter ${split.id} edge resizes only its own split in both drag directions, and the size is remembered (${theme})`,
      true,
    );

    await handle.focus();
    await expect(handle).toBeFocused();
    const beforeKey = await valueOf(handle);
    await handle.press(split.shrink);
    await expect.poll(() => valueOf(handle)).toBeLessThan(beforeKey);
    // After a key, the edge shows the focus ring (brand-ui `focus-ring`).
    expect(
      await handle.evaluate((el) => el.matches(":focus-visible")),
      `${split.label} shows the focus ring`,
    ).toBe(true);
    await handle.press(split.grow);
    await expect.poll(() => valueOf(handle)).toBeGreaterThan(beforeKey - 1);
    await expect(handle).toBeFocused();
    // A focused edge owns its keys, even ones that move the story elsewhere in the presenter.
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
    check(
      `Presenter ${split.id} edge resizes from the keyboard within its limits without moving the story (${theme})`,
      true,
    );
  }

  // Double-click: both edges back to where the stage fills, and nothing remembered.
  await resetPresenterLayout(page);
  await expectPresenterSplitSizes(page, fitted);
  check(
    `Double-clicking the presenter's hairline fits the stage again and forgets the sizes (${theme})`,
    true,
  );
  // Leave one keyboard choice, so retention and a fresh presentation have sizes to keep.
  for (const split of SPLITS) {
    await handleFor(page, split.id).focus();
    await handleFor(page, split.id).press(split.shrink);
  }
  await expect.poll(() => savedLayout(page)).not.toBeNull();
  const chosen = await presenterSplitSizes(page);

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
      "Resizing the presenter and keys typed in its story map leave the audience on the same scene, beat and viewport; Right and Left from the map move both and come back (DG-413, DG-439)",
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
  return chosen;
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
      `Presenter sizes hold through scene navigation and desktop-phone-desktop resizing without remounting the live stage (${theme})`,
      true,
    );
    await shot(page, `presenter-resized-after-phone-${theme}`);
  } finally {
    await page.setViewportSize(viewport);
    await stage.dispose();
  }
}

/**
 * Without a remembered size the stage fills its area at every desktop width, the owner's wide
 * screen among them (2157 px, DG-439), and the sizes follow the window.
 */
export async function checkPresenterStageFills(page, { check, shot, theme }) {
  const viewport = page.viewportSize();
  expect(await savedLayout(page)).toBeNull();
  try {
    for (const dimensions of [
      { width: 2157, height: 1180 },
      { width: 1840, height: 1100 },
      { width: 1280, height: 800 },
      { width: 1024, height: 640 },
    ]) {
      await page.setViewportSize(dimensions);
      await expectStageFills(page);
      await expectViewportFit(page);
      await expectLiveSurfacesFit(page);
      check(
        `Presenter stage fills its area at ${dimensions.width}×${dimensions.height} (${theme}, DG-439)`,
        true,
      );
      await shot(
        page,
        `presenter-fit-${dimensions.width}x${dimensions.height}-${theme}`,
      );
    }
  } finally {
    await page.setViewportSize(viewport);
  }
}
