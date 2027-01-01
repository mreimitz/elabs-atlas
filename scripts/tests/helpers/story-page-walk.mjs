/**
 * DG-411 (story page v2, design target `scripts/spikes/rs32/design/v2/`): hosted proof for the
 * story page board, in light and dark. It replaces the DG-363 storyline walk, whose route picker,
 * strip lines, eye control and in-page Undo the board no longer draws.
 *
 * `runStoryPageReadingWalk` checks the reader's page on a desktop and a phone: one row per route
 * with the main route marked, one accent control (Play on the main route), the Routes and Scenes
 * tabs, no control besides the tabs, each row's Play, More and pager and the detour toggles
 * (frames are the scenes, not controls), the detour toggle on `s-overview` opening its two
 * detours, the type on the design's ladder, and no sideways page overflow.
 *
 * `runStoryPageWalk` checks Edit on a desktop only (edit on a phone is not designed: the design
 * README, "Not designed here"): the same rows beside the inspector at the right, which shows the
 * story until a frame is picked and then that scene; no Confirm or Discard and no accent on the
 * board; the Stop / Optional / Off control takes `s-next` off Technical tour and the document
 * bar's Undo puts it back; Done leaves Edit; Edit slide opens the slide editor in one click.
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
/** The design's type sizes in px at the default density (README, "Type sizes on the page"). */
const LADDER = [32, 20, 16, 14, 13, 12];
/** The one size off the ladder: the number inside a route line's station. */
const STATION = 11;
/**
 * The page title's sizes on a phone: the design draws the phone h1 at 24/32
 * (`scripts/spikes/rs32/design/v2/story-page.html` line 353, inside `@media (max-width:720px)`;
 * target-10 shows it), and the ladder's 32 stays allowed. Only the h1 takes this exception.
 */
const PHONE_TITLE = [24, 32];
/** The two routes of the walk's story, main first. */
const ROUTES = ["rt-exec", "rt-tech"];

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
      "      stops: [s-open, s-overview, s-value, s-demo, s-evidence, s-next]\n    - title: Technical tour\n      id: rt-tech\n      stops: [s-arch, s-engine, s-security, s-query, s-next]",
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

/**
 * The page's font sizes, scaled to the default density. The scale is read from the title (the
 * ladder's 32) on a desktop and passed in for a phone, where the board draws its title smaller:
 * a phone title off the ladder is reported, not absorbed into the scale.
 */
async function ladderOf(page, given) {
  return page.evaluate(
    ({ given, station }) => {
      const root = document.querySelector('[data-slot="explore-opening"]');
      const title = root?.querySelector("h1");
      if (!root || !title)
        return { scale: 1, sizes: [], titles: [], off: ["no page"] };
      const scale = given ?? parseFloat(getComputedStyle(title).fontSize) / 32;
      const sizes = new Set();
      const titles = new Set();
      const off = [];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const el = node.parentElement;
        if (!node.textContent.trim() || !el || !el.checkVisibility?.())
          continue;
        if (el.closest('[data-slot="scene-preview"], [data-preview-state]'))
          continue;
        // Initials inside a face are part of the picture, not page text.
        if (el.closest('[data-slot="person-avatar"]')) continue;
        const size = Math.round(
          parseFloat(getComputedStyle(el).fontSize) / scale,
        );
        if (size === station && el.closest(".sb-st")) continue;
        // The page title is judged on its own (a phone draws it at 24, PHONE_TITLE).
        if (title.contains(el)) {
          titles.add(size);
          continue;
        }
        sizes.add(size);
        if (size === station) off.push(`${size} outside a station`);
      }
      return { scale, sizes: [...sizes], titles: [...titles], off };
    },
    { given: given ?? null, station: STATION },
  );
}

/** Visible accent-filled controls: the brand Button's default variant fills with the primary. */
async function accentsOf(page) {
  return page.evaluate(() => {
    const probe = document.createElement("span");
    probe.className = "bg-primary";
    document.body.append(probe);
    const fill = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return [...document.querySelectorAll("button, a")]
      .filter(
        (el) =>
          el.getClientRects().length &&
          getComputedStyle(el).backgroundColor === fill,
      )
      .map((el) => ({
        label: el.getAttribute("aria-label") ?? el.textContent.trim(),
        onBoard: Boolean(el.closest('[data-slot="explore-opening"]')),
        mainPlay:
          el.dataset.boardAction === "play" &&
          Boolean(el.closest("[data-board-route][data-main]")),
      }));
  });
}

/**
 * Ladder, overflow and the rows; returns the scale it measured. `phone`: the title may be 24
 * (PHONE_TITLE); every other text is held to the ladder at every size.
 */
async function pageChecks(page, check, name, scale, { phone = false } = {}) {
  const measured = await ladderOf(page, scale);
  const sizes = measured.sizes;
  const off = sizes.filter((size) => !LADDER.includes(size));
  const titleSizes = phone ? PHONE_TITLE : LADDER;
  const titleOff = measured.titles.filter((size) => !titleSizes.includes(size));
  check(
    `${name}: every text is on the type ladder (32/20/16/14/13/12, 11 only inside a station${phone ? "; the phone title 24 or 32" : ""})`,
    off.length === 0 &&
      measured.titles.length > 0 &&
      titleOff.length === 0 &&
      measured.off.length === 0,
    `sizes ${sizes.sort((a, b) => b - a).join(", ")}; title ${measured.titles.join(", ") || "none"}${measured.off.length ? `; ${measured.off.join(", ")}` : ""}`,
  );
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > innerWidth + 1,
  );
  check(`${name}: no sideways page overflow`, !overflow);
  const rows = await page
    .locator('[data-slot="explore-opening"] [data-board-route]')
    .evaluateAll((els) =>
      els.map((el) => ({
        id: el.dataset.boardRoute,
        main: el.hasAttribute("data-main"),
      })),
    );
  check(
    `${name}: one row per route, the main route first and marked`,
    JSON.stringify(rows.map((row) => row.id)) === JSON.stringify(ROUTES) &&
      rows
        .filter((row) => row.main)
        .map((row) => row.id)
        .join() === ROUTES[0],
    JSON.stringify(rows),
  );
  return measured.scale;
}

const frameOf = (opening, route, scene) =>
  opening.locator(
    `[data-board-route="${route}"] [data-board-frame][data-scene="${scene}"]`,
  );

export async function runStoryPageWalk(origin, { admin }, deps) {
  const { check, shot, wearTheme, openDocumentEditor } = deps;
  const id = await createStory(admin, deps, "Story page");
  if (!id) return;
  const opening = admin.locator('[data-slot="explore-opening"]');
  const inspector = admin.locator('[data-board="inspector"]');
  const done = admin.locator(
    '[data-slot="managed-document-edit"][aria-label="Done"]',
  );
  const undo = admin.getByRole("button", { name: "Undo", exact: true });
  const [, viewport] = SIZES[0];
  await admin.setViewportSize(viewport);

  for (const theme of [LIGHT, DARK]) {
    await wearTheme(admin, origin, theme);
    const name = `Story page in Edit, desktop, ${theme}`;
    await admin.goto(`${origin}/#m/doc/${id}`, {
      waitUntil: "domcontentloaded",
    });
    await openDocumentEditor(admin);
    await expect(admin.locator('[data-board="edit"]')).toBeVisible({
      timeout: 60000,
    });
    await expect(opening.locator('[data-board-edit="title"]')).toBeVisible();
    await pageChecks(admin, check, name);
    check(
      `${name}: Done and Undo in the document bar, never Confirm or Discard`,
      (await done.count()) === 1 &&
        (await undo.count()) === 1 &&
        (await admin
          .getByRole("button", { name: /^(Confirm|Discard)$/ })
          .count()) === 0,
      `Done ${await done.count()}, Undo ${await undo.count()}`,
    );
    const accents = await accentsOf(admin);
    check(
      `${name}: no accent on the board, at most one on the screen`,
      accents.every((accent) => !accent.onBoard) && accents.length <= 1,
      JSON.stringify(accents),
    );
    check(
      `${name}: the inspector shows the story until a frame is picked`,
      (await inspector.getAttribute("data-inspecting")) === "story",
    );
    const [box, page] = await Promise.all([
      inspector.boundingBox(),
      opening.boundingBox(),
    ]);
    check(
      `${name}: the inspector is at the right of the rows`,
      box !== null && page !== null && box.x > page.x + page.width / 2,
      JSON.stringify({ box, page }),
    );

    // A picked frame turns the inspector to that scene, with Edit slide first.
    const overview = frameOf(opening, ROUTES[0], "s-overview");
    await overview.scrollIntoViewIfNeeded();
    await overview.click();
    await expect(inspector).toHaveAttribute("data-inspecting", "scene");
    await expect(overview).toHaveAttribute("aria-pressed", "true");
    await expect(
      inspector.locator('[data-board-action="edit-scene"]'),
    ).toHaveText(/Edit slide/);
    await shot(admin, `story-page-edit-desktop-${theme}`);
  }

  // Stop / Optional / Off on s-next, a stop of both routes: Off takes it off Technical tour only,
  // the document bar's Undo puts it back, and Done leaves Edit (desktop, light).
  await wearTheme(admin, origin, LIGHT);
  await admin.goto(`${origin}/#m/doc/${id}`, { waitUntil: "domcontentloaded" });
  await openDocumentEditor(admin);
  await expect(admin.locator('[data-board="edit"]')).toBeVisible({
    timeout: 60000,
  });
  const techNext = frameOf(opening, "rt-tech", "s-next");
  const mainNext = frameOf(opening, ROUTES[0], "s-next");
  await expect(techNext).toHaveCount(1);
  await techNext.scrollIntoViewIfNeeded();
  await techNext.click();
  await expect(inspector).toHaveAttribute("data-inspecting", "scene");
  const states = inspector.locator('[data-board="visibility"]');
  await expect(states.locator('[data-board-state="stop"]')).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await states.locator('[data-board-state="off"]').click();
  await expect(techNext).toHaveCount(0, { timeout: 30000 });
  await expect(mainNext).toHaveCount(1);
  check(
    "Story page: Off takes a scene off the one route and leaves the other route's stop",
    true,
  );
  await undo.click();
  await expect(techNext).toHaveCount(1, { timeout: 30000 });
  check("Story page: one Undo in the document bar puts the stop back", true);

  await done.click();
  await expect(admin.locator('[data-board="edit"]')).toHaveCount(0, {
    timeout: 30000,
  });
  await expect(opening).toHaveAttribute("data-layout", "storyline");
  await expect(admin.locator('[data-board="inspector"]')).toHaveCount(0);
  check("Story page: Done leaves Edit for the reading page", true);

  // Edit slide opens the slide editor on that slide in one click.
  await admin.goto(`${origin}/#m/doc/${id}`, { waitUntil: "domcontentloaded" });
  await openDocumentEditor(admin);
  await expect(admin.locator('[data-board="edit"]')).toBeVisible({
    timeout: 60000,
  });
  const engine = frameOf(opening, "rt-tech", "s-engine");
  await engine.scrollIntoViewIfNeeded();
  await engine.click();
  const editScene = inspector.locator('[data-board-action="edit-scene"]');
  if ((await editScene.textContent())?.includes("Edit slide")) {
    await editScene.click();
    // The view switch is also a tooltip trigger, whose `data-state` (open/closed) replaces the
    // toggle's on/off, so the chosen view is read from `aria-checked`, and the editor from the
    // slide it opened on.
    await expect(
      admin.locator('[data-story-view="slides"]').filter({ visible: true }),
    ).toHaveAttribute("aria-checked", "true", { timeout: 30000 });
    await expect(admin.locator('[data-slot="story-slides"]')).toHaveAttribute(
      "data-slide-id",
      "s-engine",
      { timeout: 30000 },
    );
    check("Story page: Edit slide opens the slide editor in one click", true);
  } else {
    check(
      "Story page: s-engine is a slide (the walk's fixture changed)",
      false,
      await editScene.textContent(),
    );
  }
}

/** The reader's page (the reader's host draws the board). */
export async function runStoryPageReadingWalk(origin, { admin }, deps) {
  const { wearTheme } = deps;
  const id = await createStory(admin, deps, "Story page reading");
  if (!id) return;
  const opening = admin.locator('[data-slot="explore-opening"]');
  // The walk's next steps share this page: leave it at the size and scheme it was given, not on
  // the phone in dark (the presenter's Open audience window is hidden below the sm breakpoint).
  const given = admin.viewportSize();
  try {
    await readingPages(origin, admin, deps, id, opening);
  } finally {
    if (given) await admin.setViewportSize(given);
    await wearTheme(admin, origin, LIGHT);
  }
}

/** Every visible control on the page that is not a frame, by kind; `other` lists strays. */
async function controlsOf(opening) {
  return opening.evaluate((root) => {
    const kinds = {
      tab: 0,
      play: 0,
      more: 0,
      pager: 0,
      detours: 0,
      other: [],
    };
    for (const el of root.querySelectorAll(
      'button, a[href], input, select, textarea, [role="combobox"], [role="tab"]',
    )) {
      if (!el.checkVisibility()) continue;
      if (el.closest("[data-board-frame], [data-board-detour]")) continue;
      if (el.closest("[data-board-tab]")) kinds.tab += 1;
      else if (el.dataset.boardAction === "play") kinds.play += 1;
      else if (el.dataset.boardAction === "more") kinds.more += 1;
      else if (el.hasAttribute("data-board-page")) kinds.pager += 1;
      else if (el.hasAttribute("data-board-detours")) kinds.detours += 1;
      else
        kinds.other.push(
          el.getAttribute("aria-label") || el.textContent.trim() || el.tagName,
        );
    }
    return kinds;
  });
}

async function readingPages(
  origin,
  admin,
  { check, shot, wearTheme },
  id,
  opening,
) {
  for (const theme of [LIGHT, DARK]) {
    await wearTheme(admin, origin, theme);
    let scale;
    for (const [size, viewport] of SIZES) {
      const name = `Story page reading, ${size}, ${theme}`;
      await admin.setViewportSize(viewport);
      await admin.goto(`${origin}/#m/doc/${id}`, {
        waitUntil: "domcontentloaded",
      });
      await expect(opening).toHaveAttribute("data-layout", "storyline", {
        timeout: 60000,
      });
      await expect(opening.locator('[data-board-view="routes"]')).toBeVisible();
      const measured = await pageChecks(admin, check, name, scale, {
        phone: size === "phone",
      });
      if (size === "desktop") scale = measured;
      const accents = await accentsOf(admin);
      check(
        `${name}: one accent control, Play on the main route`,
        accents.length === 1 && accents[0].mainPlay,
        JSON.stringify(accents),
      );
      const controls = await controlsOf(opening);
      // DG-413 (README "Flow tab", agreed 2026-11-24): Flow is the third tab next to Routes and
      // Scenes, reading and editing alike (target-13).
      check(
        `${name}: besides frames, only the three tabs (Routes, Scenes, Flow) and each row's Play, More, pager and detour toggles`,
        controls.tab === 3 &&
          controls.play === ROUTES.length &&
          controls.more === ROUTES.length &&
          controls.other.length === 0,
        JSON.stringify(controls),
      );
      if (size === "phone") {
        // Visual review 2026-11-22: the reading page had no scroller of its own, so a wheel or a
        // swipe never reached the routes below the first screen. The phone page is taller than
        // its view; a wheel over it moves it.
        const scroller = admin.locator('[data-story-scroll="board"]');
        const before = await scroller
          .evaluate((el) => ({
            top: el.scrollTop,
            room: el.scrollHeight - el.clientHeight,
          }))
          .catch(() => null);
        const box = await opening.boundingBox();
        if (box) {
          await admin.mouse.move(box.x + box.width / 2, box.y + 200);
          await admin.mouse.wheel(0, 400);
        }
        const moved = await expect
          .poll(() => scroller.evaluate((el) => el.scrollTop).catch(() => 0), {
            timeout: 5000,
          })
          .toBeGreaterThan(0)
          .then(() => true)
          .catch(() => false);
        check(
          `${name}: the page scrolls with the wheel to the routes below`,
          before !== null && before.room > 0 && moved,
          JSON.stringify(before),
        );
        await scroller.evaluate((el) => (el.scrollTop = 0)).catch(() => {});
      }
      if (size === "phone")
        check(
          `${name}: the phone hides the pager`,
          controls.pager === 0,
          String(controls.pager),
        );

      // The detour toggle opens s-overview's two detours under it, and closes them again.
      const toggle = opening.locator(
        `[data-board-detours="${ROUTES[0]}:s-overview"]`,
      );
      const detours = opening.locator(
        `[data-board-route="${ROUTES[0]}"] [data-board-cell="s-overview"] [data-board-detour]`,
      );
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await toggle.scrollIntoViewIfNeeded();
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(detours.filter({ visible: true })).toHaveCount(2);
      check(`${name}: the detour toggle opens s-overview's 2 detours`, true);
      await shot(admin, `story-page-reading-${size}-${theme}`);
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "false");

      // The Scenes tab replaces the rows with the scene groups, and Routes brings them back.
      await opening.locator('[data-board-tab="scenes"]').click();
      await expect(opening.locator('[data-board-view="scenes"]')).toBeVisible();
      await expect(opening.locator('[data-board-view="routes"]')).toBeHidden();
      await shot(admin, `story-page-reading-scenes-${size}-${theme}`);
      await opening.locator('[data-board-tab="routes"]').click();
      await expect(opening.locator('[data-board-view="routes"]')).toBeVisible();
      check(`${name}: the Scenes and Routes tabs switch the view`, true);
      await expect(opening.locator('[data-explore="start"]')).toBeVisible();
    }
  }
}
