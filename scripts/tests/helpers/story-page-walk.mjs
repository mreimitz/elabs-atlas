/**
 * DG-363 (RS-32 D2 to D6, D8): hosted proof for the storyline story page, in light and dark, on a
 * desktop and a phone. `runStoryPageWalk` checks the page in Edit, where every host draws it
 * today: the route picker finds a route by search, the strip draws two route lines, the picked
 * scene opens its slide editor in one click, the eye control takes a scene off a route and Undo
 * puts it back, the type stays on the ladder, and the page fits one screen without sideways page
 * overflow. `runStoryPageReadingWalk` checks the reader's page; it belongs in the walk once the
 * reader's host draws the storyline layout (the switch is one prop in `explore.tsx`).
 *
 * Follows `story-workflow-walk.mjs`: `deps` are `{ api, check, shot, personalRootId,
 * sessionStatus, wearTheme, openDocumentEditor }`; `people` is `{ admin }` (a signed-in page).
 * Edit is a toggle, so the walk enters it through the walk's `openDocumentEditor`, which waits
 * for the `#m/doc` to `#story/` hop to settle and reads `data-mode` before it clicks.
 */
import { expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { loadOrganizationPack } from "../../../server/organization-pack.mjs";

const PACK = loadOrganizationPack({ log: null });
const LIGHT = PACK.manifest.theme.schemes.light;
const DARK = PACK.manifest.theme.schemes.dark;
const SIZES = [
  ["desktop", { width: 1440, height: 1000 }],
  ["phone", { width: 360, height: 740 }],
];
/** The ladder in px at the default density: 32/20/16/14/13/12. */
const LADDER = [32, 20, 16, 14, 13, 12];

async function createStory(admin, { api, check, personalRootId }, label) {
  const stamp = Date.now();
  const source = readFileSync(
    new URL(
      "../../../tests/fixtures/stories/concept-data-to-decisions.md",
      import.meta.url,
    ),
    "utf8",
  )
    .replace('title: "From data to decisions"', `title: "${label} ${stamp}"`)
    .replace(
      "      stops: [s-open, s-overview, s-value, s-demo, s-evidence, s-next]",
      "      stops: [s-open, s-overview, s-value, s-demo, s-evidence, s-next]\n    - title: Technical tour\n      id: rt-tech\n      stops: [s-arch, s-engine, s-security, s-query]",
    );
  const created = await api(admin, "POST", "/api/v1/stories", {
    folderId: await personalRootId(admin),
    title: `${label} ${stamp}`,
    yaml: source,
  });
  check(
    `${label}: create a two-route story`,
    created.status === 201,
    JSON.stringify(created.body?.error ?? created.status),
  );
  return created.status === 201 ? created.body.id : null;
}

/** The page's font sizes, scaled to the default density by the title (the ladder's 32). */
async function ladderOf(page) {
  return page.evaluate(() => {
    const root = document.querySelector('[data-slot="explore-opening"]');
    const title = root?.querySelector("h1");
    if (!root || !title) return { title: 0, off: ["no page"] };
    const scale = parseFloat(getComputedStyle(title).fontSize) / 32;
    const sizes = new Set();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!node.textContent.trim() || !el || !el.checkVisibility?.()) continue;
      if (el.closest('[data-slot="scene-preview"], [data-preview-state]'))
        continue;
      sizes.add(Math.round(parseFloat(getComputedStyle(el).fontSize) / scale));
    }
    return { title: 32 * scale, sizes: [...sizes] };
  });
}

async function pageChecks(page, check, name) {
  const { sizes = [] } = await ladderOf(page);
  const off = sizes.filter((size) => !LADDER.includes(size));
  check(
    `${name}: every text is on the type ladder (32/20/16/14/13/12)`,
    off.length === 0 && sizes.includes(32),
    `sizes ${sizes.sort((a, b) => b - a).join(", ")}`,
  );
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > innerWidth + 1,
  );
  check(`${name}: no sideways page overflow`, !overflow);
  const lines = await page
    .locator('[data-slot="storyline"] [data-explore="strip-line"]')
    .evaluateAll((els) => [...new Set(els.map((el) => el.dataset.route))]);
  check(
    `${name}: the strip draws the chosen route and one comparison route`,
    lines.length === 2,
    lines.join(", "),
  );
}

export async function runStoryPageWalk(origin, { admin }, deps) {
  const { check, shot, wearTheme, openDocumentEditor } = deps;
  const id = await createStory(admin, deps, "Story page");
  if (!id) return;
  const opening = admin.locator('[data-slot="explore-opening"]');

  for (const theme of [LIGHT, DARK]) {
    await wearTheme(admin, origin, theme);
    for (const [size, viewport] of SIZES) {
      const name = `Story page in Edit, ${size}, ${theme}`;
      await admin.setViewportSize(viewport);
      await admin.goto(`${origin}/#m/doc/${id}`, {
        waitUntil: "domcontentloaded",
      });
      await openDocumentEditor(admin);
      await expect(opening).toHaveAttribute("data-layout", "storyline", {
        timeout: 60000,
      });
      await expect(
        opening.locator('[data-explore-edit="title"]'),
      ).toBeVisible();
      await pageChecks(admin, check, name);
      check(
        `${name}: Undo and Redo, never Confirm or Discard`,
        (await opening.locator('[data-explore-edit="undo"]').count()) === 1 &&
          (await opening
            .getByRole("button", { name: /^(Confirm|Discard)$/ })
            .count()) === 0,
      );

      // The picked scene sits at the top right (on a phone, under the header) with Edit slide.
      const thumb = opening.locator(
        '[data-slot="storyline-scene"][data-scene="s-overview"] [data-explore="scene"]',
      );
      await thumb.scrollIntoViewIfNeeded();
      await thumb.click();
      const inspector = opening.locator('[data-slot="scene-inspector"]');
      await expect(inspector).toHaveAttribute("data-scene", "s-overview");
      await expect(
        inspector.locator('[data-explore-edit="edit-scene"]'),
      ).toHaveText(/Edit slide/);
      if (size === "desktop") {
        const [box, header] = await Promise.all([
          inspector.boundingBox(),
          opening.locator('[data-slot="story-header"]').boundingBox(),
        ]);
        check(
          `${name}: the scene inspector is at the top right`,
          box !== null &&
            header !== null &&
            box.x > header.x + header.width / 2 &&
            box.y < header.y + 80,
          JSON.stringify({ box, header }),
        );
        const strip = await opening
          .locator('[data-slot="storyline"]')
          .boundingBox();
        check(
          `${name}: page and strip fit one screen height`,
          strip !== null && strip.y + strip.height <= viewport.height + 1,
          JSON.stringify(strip),
        );
      }
      await shot(admin, `story-page-edit-${size}-${theme}`);
    }
  }

  // Route search, the eye control and Undo, then one click to the slide editor (desktop, light).
  await wearTheme(admin, origin, LIGHT);
  await admin.setViewportSize(SIZES[0][1]);
  await admin.goto(`${origin}/#m/doc/${id}`, { waitUntil: "domcontentloaded" });
  await openDocumentEditor(admin);
  await expect(opening).toHaveAttribute("data-layout", "storyline", {
    timeout: 60000,
  });
  await opening.locator('[data-explore="route-picker-button"]').click();
  await admin.locator('[data-explore="route-search"]').fill("Technical");
  const choices = admin.locator('[data-explore="route-choice"]');
  await expect(choices).toHaveCount(1);
  await choices.first().click();
  await expect(
    opening.locator('[data-explore="route-picker-button"]'),
  ).toHaveAttribute("data-route", "rt-tech");
  check("Story page: the route picker finds a route by search", true);

  const dot = opening.locator(
    '[data-explore="strip-line"][data-route="rt-tech"][data-scene="s-engine"]',
  );
  const before = await dot.getAttribute("data-state");
  await opening
    .locator(
      '[data-slot="storyline-scene"][data-scene="s-engine"] [data-explore="scene"]',
    )
    .click();
  await opening.locator('[data-explore-edit="eye-off"]').click();
  await expect(dot).not.toHaveAttribute("data-state", before ?? "", {
    timeout: 30000,
  });
  await opening.locator('[data-explore-edit="undo"]').click();
  await expect(dot).toHaveAttribute("data-state", before ?? "", {
    timeout: 30000,
  });
  check(
    "Story page: the eye control takes a scene off the route and one Undo puts it back",
    true,
  );

  await opening
    .locator(
      '[data-slot="storyline-scene"][data-scene="s-engine"] [data-explore="scene"]',
    )
    .click();
  const editScene = opening.locator('[data-explore-edit="edit-scene"]');
  if ((await editScene.textContent())?.includes("Edit slide")) {
    await editScene.click();
    await expect(
      admin.locator('[data-story-view="slides"]').filter({ visible: true }),
    ).toHaveAttribute("data-state", "on", { timeout: 30000 });
    check("Story page: Edit slide opens the slide editor in one click", true);
  } else {
    check(
      "Story page: s-engine is a slide (the walk's fixture changed)",
      false,
      await editScene.textContent(),
    );
  }
}

/** The reader's page; register once the reader's host draws `layout="storyline"`. */
export async function runStoryPageReadingWalk(origin, { admin }, deps) {
  const { check, shot, wearTheme } = deps;
  const id = await createStory(admin, deps, "Story page reading");
  if (!id) return;
  const opening = admin.locator('[data-slot="explore-opening"]');
  for (const theme of [LIGHT, DARK]) {
    await wearTheme(admin, origin, theme);
    for (const [size, viewport] of SIZES) {
      const name = `Story page reading, ${size}, ${theme}`;
      await admin.setViewportSize(viewport);
      await admin.goto(`${origin}/#m/doc/${id}`, {
        waitUntil: "domcontentloaded",
      });
      await expect(opening).toHaveAttribute("data-layout", "storyline", {
        timeout: 60000,
      });
      await pageChecks(admin, check, name);
      const controls = await opening.evaluate(
        (root) =>
          [
            ...root.querySelectorAll(
              'button, a[href], input, select, textarea, [role="combobox"]',
            ),
          ].filter(
            (el) => el.dataset.explore !== "scene" && el.checkVisibility(),
          ).length,
      );
      check(
        `${name}: at most 8 controls besides thumbnails`,
        controls <= 8,
        String(controls),
      );
      await expect(opening.locator('[data-explore="start"]')).toBeVisible();
      await shot(admin, `story-page-reading-${size}-${theme}`);
    }
  }
}
