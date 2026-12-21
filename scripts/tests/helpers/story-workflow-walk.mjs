/** Focused hosted proof for the owner-approved Storyline/view/edit/present workflow. */
import { expect } from "@playwright/test";
import { endPresentation, openPresenter } from "./story-present.mjs";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import {
  checkPresenterResizing,
  checkPresenterResizeRetention,
  checkPresenterStageFills,
  expectPresenterSplitSizes,
  resetPresenterLayout,
} from "./presenter-resize-checks.mjs";
import { loadOrganizationPack } from "../../../server/organization-pack.mjs";

/** The active organization pack's stored theme names (`ATLAS_PACK`; the default pack when unset). */
const PACK = loadOrganizationPack({ log: null });
const LIGHT = PACK.manifest.theme.schemes.light;
const DARK = PACK.manifest.theme.schemes.dark;

/**
 * DG-413 (owner decision 2026-11-24): the free story map, from the story page in Edit: the board's
 * Flow tab, then its route chooser's "Whole story" (the same helper as `managed-e2e-browser.mjs`).
 */
async function openFlowWholeStory(page) {
  const map = page.locator('[data-slot="studio-map"]');
  const flow = page
    .locator('[data-board-tab="flow"]')
    .filter({ visible: true });
  await expect(flow).toHaveCount(1, { timeout: 60000 });
  await flow.click();
  const chooser = page.locator("[data-flow-route]").filter({ visible: true });
  await expect(chooser).toHaveCount(1, { timeout: 30000 });
  await chooser.click();
  const whole = page
    .locator('[data-flow-route-value="__whole"]')
    .filter({ visible: true });
  await expect(whole).toHaveCount(1, { timeout: 15000 });
  await whole.click();
  await expect(map).toBeVisible({ timeout: 60000 });
}

/**
 * DG-411 (story page v2, `scripts/spikes/rs32/design/v2/`): the page shows every route as its own
 * row, one under the other (no route picker). `routeRows` reads the rows in page order, each with
 * the routes its frames play; `showTab` brings the Routes or Scenes tab to the front.
 */
async function routeRows(page) {
  return page
    .locator('[data-slot="explore-opening"] [data-board-route]')
    .evaluateAll((rows) =>
      rows.map((row) => [
        row.dataset.boardRoute,
        [
          ...new Set(
            [...row.querySelectorAll("[data-board-frame]")].map(
              (frame) => frame.dataset.route,
            ),
          ),
        ],
      ]),
    );
}
async function showTab(page, tab) {
  const opening = page.locator('[data-slot="explore-opening"]');
  const view = opening.locator(`[data-board-view="${tab}"]`);
  if (!(await view.isVisible())) {
    await opening.locator(`[data-board-tab="${tab}"]`).click();
    await expect(view).toBeVisible();
  }
}

/**
 * DG-284: shows an open tab by its title (`hasText`: a string matches part of it, a RegExp as
 * written). The strip shows a contiguous window of the open tabs, Home included, so after a run
 * has opened many tabs the one wanted may be in the More menu rather than in the strip.
 */
async function selectOpenTab(page, hasText) {
  const tab = page.locator('[data-slot="doc-tabs"] [role="tab"]').filter({
    has: page.locator('[data-slot="document-tab-title"]', { hasText }),
  });
  const more = page.getByRole("button", { name: /^More open tabs \(\d+\)$/ });
  await expect(tab.or(more).first()).toBeVisible();
  if ((await tab.count()) > 0) await tab.click();
  else {
    await more.click();
    await page.getByRole("menuitem").filter({ hasText }).click();
  }
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

/** The Technical tour's stops in the walk's source. */
const TECH_STOPS = ["s-arch", "s-engine", "s-security", "s-query"];
/**
 * DG-363 (RS-32 D4: a scene's number is its position on its route), DG-411: a route's row as
 * drawn, its numbered scenes in number order, and the routes its frames play.
 */
async function storyRow(page, routeId) {
  return page
    .locator(`[data-slot="explore-opening"] [data-board-route="${routeId}"]`)
    .evaluate((row) => {
      const cells = [...row.querySelectorAll("[data-board-cell]")];
      return {
        route: row.dataset.boardRoute ?? null,
        numbered: cells
          .flatMap((cell) => {
            const n = cell.querySelector(".sb-st")?.textContent.trim() ?? "";
            return /^\d+$/.test(n) ? [[cell.dataset.boardCell, Number(n)]] : [];
          })
          .sort((a, b) => a[1] - b[1]),
        lines: [
          ...new Set(
            [...row.querySelectorAll("[data-board-frame]")].map(
              (frame) => frame.dataset.route ?? null,
            ),
          ),
        ],
      };
    });
}
/** The row draws `routeId`: its own line, its stops numbered 1 to n in order. */
function rowDrawsRoute(drawn, routeId, stops) {
  return (
    drawn.route === routeId &&
    drawn.lines.length === 1 &&
    drawn.lines[0] === routeId &&
    JSON.stringify(drawn.numbered) ===
      JSON.stringify(stops.map((scene, index) => [scene, index + 1]))
  );
}
/**
 * Opens a route's story map (DG-360) by its address. The story reads the address when it loads,
 * so the address is loaded afresh. Whether readers keep the route map at all is the owner's call
 * (RS-32 D4 merges it into the strip).
 */
async function openRouteMapAt(page, routeId) {
  await page.evaluate((routeId) => {
    location.hash = `${location.hash}&route=${routeId}`;
  }, routeId);
  await page.reload({ waitUntil: "domcontentloaded" });
}

/**
 * DG-411 (design README, Scenes tab rule 9: "Clicking a card opens that scene on its own"): a
 * scene is opened on its own from its card on the Scenes tab, by Enter or a click. The keyboard
 * reaches the Scenes tab with the arrow key from the Routes tab ("Left and Right switch tabs").
 * A frame on a route's row plays that route instead (reading rule 2).
 */
async function openAlone(page, scene, { keyboard = false } = {}) {
  const opening = page.locator('[data-slot="explore-opening"]');
  const scenes = opening.locator('[data-board-view="scenes"]');
  const card = opening.locator(
    `[data-board-card="${scene}"] [data-explore="scene"]`,
  );
  if (keyboard) {
    if (!(await scenes.isVisible())) {
      await opening.locator('[data-board-tab="routes"]').focus();
      await page.keyboard.press("ArrowRight");
      await expect(scenes).toBeVisible();
    }
    await card.focus();
    await page.keyboard.press("Enter");
  } else {
    await showTab(page, "scenes");
    await card.scrollIntoViewIfNeeded();
    await card.click();
  }
}

/**
 * Owner reports 2026-11-24: the Play view fills its whole area. The stage spans the row between
 * the bar and the told line edge to edge (no frame or shadow), and the story's own surround (the
 * slide scene's stage, not the app background) paints all of it. Second report the same day
 * ("make the scene a little smaller so it doesn't fill the space"): the surround keeps a modest
 * inset, 16 to 40 px (`clamp(16px, 3vmin, 40px)`), the same on every side, and the slide keeps
 * its 16:9 canvas, centred and as large as fits inside it. Third ("the white overlay from the
 * top"): the document bar's fade below itself (its `::after`) is not drawn over the scene.
 */
async function readerStageFill(page) {
  return page.evaluate(() => {
    const rect = (el) => {
      const r = el?.getBoundingClientRect();
      return r
        ? {
            l: r.left,
            t: r.top,
            r: r.right,
            b: r.bottom,
            w: r.width,
            h: r.height,
          }
        : null;
    };
    const view = document.querySelector('[data-slot="explore-scene"]');
    const row = view?.querySelector('[data-story-scroll="reader"]');
    const stage = view?.querySelector('[data-explore="stage"]');
    const layer = stage?.querySelector(
      '[data-story-stage]:not([hidden]):not([data-stage-layer="leave"]):not([inert])',
    );
    const surround = layer?.querySelector('[data-slot="slide-scene-stage"]');
    const slide = surround?.querySelector('[aria-roledescription="slide"]');
    const style = surround ? getComputedStyle(surround) : null;
    return {
      view: rect(view),
      row: rect(row),
      stage: rect(stage),
      surround: rect(surround),
      slide: rect(slide),
      padding: style
        ? ["Top", "Right", "Bottom", "Left"].map((side) =>
            parseFloat(style[`padding${side}`]),
          )
        : null,
      surroundColour: style?.backgroundColor ?? null,
      slideShadow: slide ? getComputedStyle(slide).boxShadow : null,
      barFade: (() => {
        const bar = document.querySelector("header[data-asset-bar]");
        return bar ? getComputedStyle(bar, "::after").display : null;
      })(),
    };
  });
}

function readerStageFills(m) {
  const near = (a, b, px = 1.5) => Math.abs(a - b) <= px;
  const same = (a, b) =>
    Boolean(a && b) &&
    near(a.l, b.l) &&
    near(a.t, b.t) &&
    near(a.r, b.r) &&
    near(a.b, b.b);
  if (!m.view || !m.row || !m.stage || !m.surround || !m.slide) return false;
  const { stage, slide } = m;
  const [top, right, bottom, left] = m.padding ?? [];
  const fitsWidth = near(slide.w, stage.w - left - right, 2);
  const fitsHeight = near(slide.h, stage.h - top - bottom, 2);
  return (
    // The row spans the reader's width and the stage fills the row.
    near(m.row.l, m.view.l) &&
    near(m.row.r, m.view.r) &&
    same(m.stage, m.row) &&
    // The story's surround paints the whole stage, with a modest inset the same on every side.
    same(m.surround, m.stage) &&
    m.padding.every((value) => value >= 16 && value <= 40 && value === top) &&
    m.surroundColour !== "rgba(0, 0, 0, 0)" &&
    m.slideShadow === "none" &&
    // The slide keeps its ratio, centred, as large as fits.
    Math.abs(slide.w / slide.h - 16 / 9) <= 0.01 &&
    (fitsWidth || fitsHeight) &&
    slide.w <= stage.w - left - right + 1 &&
    slide.h <= stage.h - top - bottom + 1 &&
    near(slide.l - stage.l, stage.r - slide.r, 2) &&
    near(slide.t - stage.t, stage.b - slide.b, 2) &&
    // No fade from the document bar over the scene.
    m.barFade === "none"
  );
}

async function checkReaderStageFills(page, { check, shot, size, theme }) {
  let measured = null;
  const ok = await expect
    .poll(
      async () => {
        measured = await readerStageFill(page);
        return readerStageFills(measured);
      },
      { timeout: 15000 },
    )
    .toBe(true)
    .then(
      () => true,
      () => false,
    );
  check(
    `The ${size} Play view fills its row with the story's surround, a 16 to 40 px inset round the slide and no fade from the bar above; the slide keeps 16:9, centred and as large as fits (${theme}, owner 2026-11-24)`,
    ok,
    JSON.stringify(measured),
  );
  await shot(page, `story-workflow-${size}-${theme}-reader-fill`);
}

export async function runStoryWorkflowWalk(origin, { admin, reader }, helpers) {
  const {
    api,
    check,
    shot,
    personalRootId,
    sessionStatus,
    wearTheme,
    routedFailureHeader,
  } = helpers;
  const stamp = Date.now();
  const fixture = readFileSync(
    new URL(
      "../../../tests/fixtures/stories/concept-data-to-decisions.md",
      import.meta.url,
    ),
    "utf8",
  );
  const source = fixture
    .replace(
      'title: "From data to decisions"',
      `title: "Story workflow ${stamp}"`,
    )
    .replace("# Opening\n", "# ==Opening==\n")
    .replace(
      'explanation: "How access and data stay governed."',
      `explanation: ${JSON.stringify(Array.from({ length: 45 }, (_, n) => `Governance detail ${n + 1}. Access follows the person, and every read is recorded for review.`).join("\n\n"))}`,
    )
    .replace(
      "      stops: [s-open, s-overview, s-value, s-demo, s-evidence, s-next]",
      "      stops: [s-open, s-overview, s-value, s-demo, s-evidence, s-next]\n    - title: Technical tour\n      id: rt-tech\n      stops: [s-arch, s-engine, s-security, s-query]",
    );
  check(
    "Story workflow: in-memory test source includes the unique title, alternate route and highlighted label",
    source.includes(`title: "Story workflow ${stamp}"`) &&
      source.includes("id: rt-tech") &&
      source.includes("# ==Opening=="),
  );
  const created = await api(admin, "POST", "/api/v1/stories", {
    folderId: await personalRootId(admin),
    title: `Story workflow ${stamp}`,
    yaml: source,
  });
  check(
    "Story workflow: create a two-route story",
    created.status === 201,
    JSON.stringify(created.body?.error ?? created.status),
  );
  if (created.status !== 201) return;
  const id = created.body.id;
  const opening = admin.locator('[data-slot="explore-opening"]');
  const workspace = admin.locator('[data-slot="markdown-document-workspace"]');
  const mode = admin.locator('[data-slot="managed-document-edit"]');
  const presenter = admin.locator('[data-slot="presenter-view"]');
  const startPresentation = async () => {
    await openPresenter(admin);
  };
  const currentHash = () => admin.evaluate(() => location.hash);
  const settledSceneHash = async (scene) => {
    await expect(admin.locator('[data-slot="explore-scene"]')).toHaveAttribute(
      "data-scene",
      scene,
    );
    // A card enters its adapter asynchronously; the visible scene precedes its saved location.
    await expect
      .poll(async () => (await currentHash()).split("&")[0])
      .toBe(`#story/${id}/${scene}`);
    return currentHash();
  };
  const expectStoryTab = async () => {
    const tab = admin
      .locator('[data-slot="doc-tabs"] [role="tab"]')
      .filter({ hasText: `Story workflow ${stamp}` });
    await expect(tab).toHaveCount(1);
    await expect(tab).toHaveAttribute("aria-selected", "true");
  };
  const closePresentation = async () => {
    await endPresentation(admin);
  };
  // DG-411 (owner ruling 2026-11-22): a story's bar draws no Present. In Edit, where no Play is
  // drawn (the studio map, Source), the page's `P` key still presents the story (`keymap.ts`,
  // `presentStory`), through the same save flush the bar's Present had.
  const presentByKey = async () => {
    await admin.evaluate(() => document.activeElement?.blur());
    await admin.keyboard.press("p");
  };
  // DG-411: the story page presents through Play, so End returns to the player Play opened (the
  // scene it showed); the player's Overview leads back to the story page.
  const closeToPage = async () => {
    await closePresentation();
    await expect(admin.locator('[data-slot="explore-scene"]')).toBeVisible({
      timeout: 30000,
    });
    await admin
      .locator('[data-explore="storyline"]')
      .filter({ visible: true })
      .click();
  };
  const writes = [];
  const onRequest = (request) => {
    const pathname = new URL(request.url()).pathname;
    // Opening the asset records a recent visit; it does not save content or acquire editing.
    if (
      request.method() === "POST" &&
      pathname === `/api/v1/documents/${id}/visit`
    )
      return;
    if (request.method() !== "GET" && pathname.startsWith("/api/v1/"))
      writes.push(request.url());
  };
  admin.on("request", onRequest);
  try {
    await admin.goto(`${origin}/#m/doc/${id}`, {
      waitUntil: "domcontentloaded",
    });
    await expect(opening).toBeVisible({ timeout: 60000 });
    await expect(
      opening.locator('[data-preview-state="ready"]').first(),
    ).toBeVisible({ timeout: 60000 });
    await expect(mode).toHaveAccessibleName("Edit story");
    await expect(workspace).toHaveCount(0);
    await expectStoryTab();
    await expect(
      admin.locator('[data-slot="document-file-menu"]'),
    ).toBeVisible();
    // DG-361: the story page shows a header, one choice per route and every scene of the story.
    // DG-411 (story page v2): the design draws no cover (`scripts/spikes/rs32/design/v2/`
    // target-01: the title block heads the page), so the header is read by its title. Every
    // route is its own row, main first, each drawing its own line (no route picker); every
    // scene is a card on the Scenes tab (rule 9), reached below with the keyboard.
    await expect(opening.locator('h1[data-explore="title"]')).toHaveText(
      `Story workflow ${stamp}`,
    );
    expect(await routeRows(admin)).toEqual([
      ["rt-exec", ["rt-exec"]],
      ["rt-tech", ["rt-tech"]],
    ]);
    await expect(
      opening.locator("[data-board-route][data-main]"),
    ).toHaveAttribute("data-board-route", "rt-exec");
    await expect(opening).not.toContainText("==Opening==");

    const backToStory = admin.locator('[data-explore="back-to-story"]');
    // DG-361: a scene opens on its own; DG-411: from its card on the Scenes tab.
    const value = opening.locator(
      '[data-board-card="s-arch"] [data-explore="scene"]',
    );
    await opening.locator('[data-board-tab="routes"]').focus();
    await admin.keyboard.press("ArrowRight");
    await expect(opening.locator('[data-board-view="scenes"]')).toBeVisible();
    await expect(opening.locator("[data-board-card]")).toHaveCount(10);
    await expect(opening).not.toContainText("==Opening==");
    check(
      "Opening an existing story shows its title, both routes and every scene, one selected asset tab and File (DG-411: no cover)",
      true,
    );
    await openAlone(admin, "s-arch", { keyboard: true });
    await expect(admin.locator('[data-slot="explore-scene"]')).toHaveAttribute(
      "data-scene",
      "s-arch",
    );
    await expect(backToStory).toBeVisible();
    await expect(admin.locator('[data-explore="storyline"]')).toHaveCount(0);
    await expect(admin.locator('[data-explore="continue"]')).toHaveCount(0);
    await expectStoryTab();
    await backToStory.click();
    await expect(opening).toBeVisible();
    // DG-411: Back to story returns to the Scenes tab and the focus to the scene's card.
    await expect(opening.locator('[data-board-view="scenes"]')).toBeVisible();
    await expect(value).toBeFocused();
    check(
      "Keyboard selection opens a scene on its own, and Back to story restores its card's focus",
      true,
    );

    await openAlone(admin, "s-engine");
    await expect(admin.locator('[data-slot="explore-scene"]')).toHaveAttribute(
      "data-scene",
      "s-engine",
    );
    const fifthSceneHash = await settledSceneHash("s-engine");
    await selectOpenTab(admin, /^Home$/);
    await expect(admin.locator('[data-slot="explore-scene"]')).toHaveCount(0);
    await selectOpenTab(admin, `Story workflow ${stamp}`);
    await expect(admin.locator('[data-slot="explore-scene"]')).toHaveAttribute(
      "data-scene",
      "s-engine",
      { timeout: 30000 },
    );
    await expect.poll(currentHash).toBe(fifthSceneHash);
    await expect(backToStory).toBeVisible();
    await expectStoryTab();
    check(
      "Switching Home and back restores the scene in the same story tab, still on its own",
      true,
    );
    await backToStory.click();
    await expect(opening).toBeVisible();

    const routeMap = admin.locator('[data-slot="explore-route-map"]');
    // DG-411: no route picker; the Technical tour's own row draws its line and numbering.
    await showTab(admin, "routes");
    const drawn = await storyRow(admin, "rt-tech");
    check(
      "The Technical tour's row draws that route, its numbering and its line (DG-411)",
      rowDrawsRoute(drawn, "rt-tech", TECH_STOPS),
      JSON.stringify(drawn),
    );
    await openRouteMapAt(admin, "rt-tech");
    await expect(routeMap).toHaveAttribute("data-route", "rt-tech");
    await expect(
      routeMap.locator('[data-slot="explore-route-map-canvas"]'),
    ).toBeVisible({ timeout: 30000 });
    await expect.poll(currentHash).toContain("route=rt-tech");
    const storylineHash = await currentHash();
    // DG-411 (owner ruling 2026-11-22): the route map has no Present of its own. Its Start route
    // plays that route; the player's Presenter view presents from the scene it shows, and End
    // returns to reading that scene. Nothing in the player leads back to a route map, so the walk
    // reopens the map by its address before the scene steps below.
    await routeMap.locator('[data-explore="start"]').click();
    await settledSceneHash("s-arch");
    const playingHash = await currentHash();
    await startPresentation();
    await expect(presenter).toBeVisible({ timeout: 60000 });
    await expect(presenter).toHaveAttribute("data-scene", "s-arch");
    expect(
      new URLSearchParams(
        (await currentHash()).split("&").slice(1).join("&"),
      ).get("session"),
    ).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(
      new URLSearchParams(
        (await currentHash()).split("&").slice(1).join("&"),
      ).get("view"),
    ).toBe("revision-live");
    await expect(admin.locator('[data-slot="story-version"]')).toHaveCount(0);
    await closePresentation();
    await expect(admin.locator('[data-slot="explore-scene"]')).toHaveAttribute(
      "data-scene",
      "s-arch",
    );
    await expect.poll(currentHash).toBe(playingHash);
    check(
      "Start route from a route map plays that route; presenting it returns to reading the same scene (DG-411: the map has no Present)",
      true,
    );
    await admin.evaluate((hash) => {
      location.hash = hash;
    }, storylineHash);
    await admin.reload({ waitUntil: "domcontentloaded" });
    await expect(routeMap).toHaveAttribute("data-route", "rt-tech", {
      timeout: 60000,
    });

    await routeMap
      .getByRole("button", { name: "Fit view", exact: true })
      .click();
    await routeMap
      .locator('[data-slot="studio-scene-card"][data-scene-id="s-security"]')
      .click();
    const sceneHash = await settledSceneHash("s-security");
    await startPresentation();
    await expect(presenter).toHaveAttribute("data-scene", "s-security", {
      timeout: 60000,
    });
    await closePresentation();
    await expect(admin.locator('[data-slot="explore-scene"]')).toHaveAttribute(
      "data-scene",
      "s-security",
    );
    await expect.poll(currentHash).toBe(sceneHash);
    check(
      "Present from a scene preserves that scene and returns to reading it",
      true,
    );

    await startPresentation();
    await expect(presenter).toBeVisible({ timeout: 60000 });
    const audienceOpened = admin.context().waitForEvent("page");
    await admin.locator('[data-present-control="open-audience"]').click();
    const audience = await audienceOpened;
    try {
      await expect(
        audience.locator('[data-slot="audience-window"]'),
      ).toHaveAttribute("data-scene", "s-security", { timeout: 60000 });
      await checkPresenterResizing(admin, {
        check,
        shot,
        theme: "audience-linked",
        audience,
      });
      // Forget the sizes chosen here, so the later presentations start fitted (DG-439).
      await resetPresenterLayout(admin);
      await closePresentation();
      await expect(
        admin.locator('[data-slot="explore-scene"]'),
      ).toHaveAttribute("data-scene", "s-security");
      await expect.poll(currentHash).toBe(sceneHash);
      await expect(
        audience.locator('[data-slot="audience-ending"]'),
      ).toBeVisible({ timeout: 15000 });
      check(
        "End story returns to the reading scene in one step and ends the open audience window",
        true,
      );
      await admin.locator('[data-explore="storyline"]').click();
      await expect(opening).toBeVisible();
    } finally {
      await audience.close();
    }
  } finally {
    admin.off("request", onRequest);
  }
  check(
    "Story opening, route selection, reading and presentation do not write story content",
    writes.length === 0,
    writes.join(", "),
  );

  await mode.click();
  await expect(workspace).toHaveAttribute("data-mode", "edit", {
    timeout: 30000,
  });
  // DG-360 (owner decision 2026-11-19): Edit lands on the editable story page; the map is one click away.
  // DG-411: the Edit board's in-place title (`story-board.tsx`, `data-board-edit="title"`).
  await expect(
    admin.locator('[data-slot="explore-opening"] [data-board-edit="title"]'),
  ).toBeVisible({ timeout: 60000 });
  // DG-411 (owner ruling 2026-11-22): the Map switch left the story's bar. DG-413 milestone 8:
  // the More menu's "Story map" line left too; the map is the Flow tab's "Whole story".
  await expect(
    admin
      .locator('[data-slot="story-view-controls"]')
      .filter({ visible: true }),
  ).toBeVisible({ timeout: 60000 });
  await expect(
    admin.locator('[data-story-view="map"]').filter({ visible: true }),
  ).toHaveCount(0);
  await openFlowWholeStory(admin);
  await expectStoryTab();
  await expect
    .poll(currentHash)
    .toMatch(new RegExp(`^#m/doc/${id}&edit-story(?:&|$)`));
  const editingHash = await currentHash();
  await presentByKey();
  await expect(presenter).toBeVisible({ timeout: 60000 });
  await closePresentation();
  await expect(workspace).toHaveAttribute("data-mode", "edit");
  await expect.poll(currentHash).toBe(editingHash);
  check(
    "Explicit Edit enters authoring, and presentation returns to that authoring context",
    true,
  );

  // Deterministic test-only network fault: a failed save must block presentation and retain edits.
  await admin
    .locator('[data-story-view="source"]')
    .filter({ visible: true })
    .click();
  const textarea = admin
    .locator('[data-slot="markdown-source-editor"] .monaco-editor textarea')
    .first();
  await expect(textarea).toBeVisible({ timeout: 30000 });
  const isSave = (url) => url.pathname === `/api/v1/documents/${id}/revisions`;
  let refused = 0;
  const failSave = (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    refused++;
    return route.fulfill({
      status: 500,
      contentType: "application/json",
      headers: { [routedFailureHeader]: "1" },
      body: JSON.stringify({
        error: {
          code: "internal",
          message: "Story workflow injected save failure",
        },
        requestId: `story-workflow-${stamp}`,
      }),
    });
  };
  await admin.route(isSave, failSave);
  try {
    await textarea.focus();
    await admin.keyboard.press(
      process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End",
    );
    await admin.keyboard.insertText(`\n\nStory workflow unsaved ${stamp}\n`);
    await expect.poll(() => refused, { timeout: 30000 }).toBeGreaterThan(0);
    await presentByKey();
    await expect(
      admin.getByText("Presentation could not start", { exact: true }),
    ).toBeVisible({ timeout: 15000 });
    await expect(workspace).toHaveAttribute("data-mode", "edit");
    await expect(presenter).toHaveCount(0);
    check(
      "An injected failed save blocks Present and keeps the authoring surface and unsaved changes",
      true,
    );
  } finally {
    await admin.unroute(isSave, failSave);
  }
  // Retry through Present's real save flush; the resulting presenter must use that saved revision.
  await presentByKey();
  await expect(presenter).toBeVisible({ timeout: 60000 });
  const doc = await api(admin, "GET", `/api/v1/documents/${id}`);
  const revision = new URLSearchParams(
    (await currentHash()).split("&").slice(1).join("&"),
  ).get("revision");
  check(
    "Present waits for recovery save and identifies the resulting head revision",
    revision === doc.body?.headRevisionId,
    `${revision} / ${doc.body?.headRevisionId}`,
  );
  await closePresentation();
  await mode.click();
  await expect(opening).toBeVisible({ timeout: 30000 });
  await expect(mode).toHaveAccessibleName("Edit story");
  await expectStoryTab();
  check("Done returns to Storyline viewing mode in the same asset tab", true);

  // Direct presentation links have no launch context: Close falls back to Storyline.
  const direct = await admin.context().newPage();
  try {
    await direct.goto(
      `${origin}/#story/${id}/s-value&present&view=revision-live`,
      { waitUntil: "domcontentloaded" },
    );
    const end = direct.locator('[data-present-control="end"]');
    await expect(end).toBeVisible({ timeout: 60000 });
    await expect(end).toHaveAccessibleName("End story");
    await end.click();
    await expect(direct.locator('[data-slot="explore-opening"]')).toBeVisible({
      timeout: 30000,
    });
    check("Closing a direct presentation link returns to Storyline", true);
  } finally {
    await direct.close();
  }

  for (const theme of [LIGHT, DARK]) {
    await wearTheme(admin, origin, theme);
    for (const [size, viewport] of [
      ["desktop", { width: 1440, height: 1000 }],
      ["phone", { width: 360, height: 740 }],
    ]) {
      await admin.setViewportSize(viewport);
      await admin.goto(`${origin}/#m/doc/${id}`, {
        waitUntil: "domcontentloaded",
      });
      await expect(opening).toBeVisible({ timeout: 60000 });
      await expect(opening.locator("[data-board-route]")).toHaveCount(2, {
        timeout: 60000,
      });
      await expect(
        opening.locator('[data-preview-state="ready"]').first(),
      ).toBeVisible({ timeout: 60000 });
      const overflow = await admin.evaluate(
        () => document.documentElement.scrollWidth > innerWidth + 1,
      );
      check(
        `Storyline has no horizontal page overflow at ${size} in ${theme}`,
        !overflow,
      );
      await shot(admin, `story-workflow-${size}-${theme}`);
      await startPresentation();
      await expect(presenter).toBeVisible({ timeout: 60000 });
      await expect(admin.locator('[data-slot="story-version"]')).toHaveCount(0);
      await expect(
        admin.locator('[data-story-action="storyline"]'),
      ).toHaveCount(0);
      const chosenSizes =
        size === "desktop"
          ? await checkPresenterResizing(admin, { check, shot, theme })
          : null;
      if (size === "desktop")
        await checkPresenterResizeRetention(admin, { check, shot, theme });
      else
        await expect(
          admin.locator("[data-present-resize]:visible"),
        ).toHaveCount(0);
      const sizes =
        size === "desktop"
          ? [
              viewport,
              { width: 1840, height: 1100 },
              { width: 1024, height: 640 },
            ]
          : [viewport];
      for (const dimensions of sizes) {
        await admin.setViewportSize(dimensions);
        await expect
          .poll(async () =>
            presenter.evaluate((element) => {
              const bounds = element.getBoundingClientRect();
              return {
                top: Math.round(bounds.top),
                bottom: Math.round(bounds.bottom),
                width: Math.round(bounds.width),
                viewportHeight: innerHeight,
                viewportWidth: innerWidth,
                pageWidth: document.documentElement.scrollWidth,
                pageHeight: document.documentElement.scrollHeight,
              };
            }),
          )
          .toEqual({
            top: 0,
            bottom: dimensions.height,
            width: dimensions.width,
            viewportHeight: dimensions.height,
            viewportWidth: dimensions.width,
            pageWidth: dimensions.width,
            pageHeight: dimensions.height,
          });
        check(
          `Presenter fills ${dimensions.width}×${dimensions.height} without document overflow or an extra top row in ${theme}`,
          true,
        );
        await shot(
          admin,
          `story-workflow-presenter-${dimensions.width}x${dimensions.height}-${theme}`,
        );
      }
      await admin.setViewportSize(viewport);
      await closeToPage();
      await expect(opening).toBeVisible({ timeout: 30000 });
      if (chosenSizes) {
        await startPresentation();
        await expect(presenter).toBeVisible({ timeout: 60000 });
        await expectPresenterSplitSizes(admin, chosenSizes);
        check(
          `A fresh presentation keeps the sizes this viewer chose (${theme}, DG-439)`,
          true,
        );
        await resetPresenterLayout(admin);
        await checkPresenterStageFills(admin, { check, shot, theme });
        await closeToPage();
        await expect(opening).toBeVisible();
      }
      if (theme === LIGHT) {
        const routeMap = admin.locator('[data-slot="explore-route-map"]');
        // DG-361: below md the route list gave way to a segmented chooser; DG-411: one row per
        // route at every width.
        const drawn = await storyRow(admin, "rt-tech");
        check(
          `The Technical tour's row draws that route, its numbering and its line (${size}, DG-411)`,
          rowDrawsRoute(drawn, "rt-tech", TECH_STOPS),
          JSON.stringify(drawn),
        );
        await openRouteMapAt(admin, "rt-tech");
        await expect(routeMap).toHaveAttribute("data-route", "rt-tech");
        await routeMap
          .getByRole("button", { name: "Fit view", exact: true })
          .click();
        // The map lays out again when the story's structure arrives and fits once more after
        // it; a card clicked mid-move is missed (only hovered). Wait until the card stands still.
        const securityCard = routeMap.locator(
          '[data-slot="studio-scene-card"][data-scene-id="s-security"]',
        );
        let lastBox = "";
        await expect
          .poll(
            async () => {
              const box = await securityCard.boundingBox();
              const now = box
                ? [box.x, box.y, box.width, box.height]
                    .map((value) => Math.round(value))
                    .join(",")
                : "";
              const still = now !== "" && now === lastBox;
              lastBox = now;
              return still;
            },
            { timeout: 30000, intervals: [300] },
          )
          .toBe(true);
        await securityCard.click();
        // DG-412: the reader draws the scene to fit, with one told line under it, at every
        // width; the desktop's scrolling explanation panel is gone. So nothing scrolls, and
        // Present comes back to the same scene and address. The reader shows once the scene has
        // loaded, which in a long walk takes longer than the default wait.
        const scroll = admin.locator('[data-story-scroll="reader"]');
        await expect(scroll).toBeVisible({ timeout: 30000 });
        const overflow = await scroll.evaluate(
          (element) => element.scrollHeight - element.clientHeight,
        );
        check(
          `The ${size} reader fits its scene without a scroll (DG-412)`,
          overflow <= 1,
          String(overflow),
        );
        await checkReaderStageFills(admin, { check, shot, size, theme });
        const beforePresentation = await settledSceneHash("s-security");
        await startPresentation();
        await expect(presenter).toHaveAttribute("data-scene", "s-security", {
          timeout: 60000,
        });
        await closePresentation();
        await expect(
          admin.locator('[data-slot="explore-scene"]'),
        ).toHaveAttribute("data-scene", "s-security");
        await expect.poll(currentHash).toBe(beforePresentation);
        check(
          `Present returns the ${size} reader to the same scene and address`,
          true,
        );
        await shot(admin, `story-workflow-${size}-reading-return`);
      } else {
        // The same scene in the dark theme: the surround is the story's, whatever the theme.
        await admin.goto(`${origin}/#story/${id}/s-security`, {
          waitUntil: "domcontentloaded",
        });
        await expect(
          admin.locator('[data-slot="explore-scene"]'),
        ).toHaveAttribute("data-scene", "s-security", { timeout: 60000 });
        await checkReaderStageFills(admin, { check, shot, size, theme });
      }
    }
  }
  await admin.setViewportSize({ width: 1440, height: 1000 });
  await wearTheme(admin, origin, LIGHT);

  // A real publication and a newer private head must retain distinct rendered content in Present.
  const publishedText = `Published opening content ${stamp}`;
  const draftText = `Draft opening content ${stamp}`;
  const publishedSource = source.replace(
    "Decisions wait for answers. Answers wait for data.",
    publishedText,
  );
  const versioned = await api(admin, "POST", "/api/v1/stories", {
    folderId: await personalRootId(admin),
    title: `Versioned story workflow ${stamp}`,
    yaml: publishedSource,
  });
  expect(versioned.status).toBe(201);
  const versionedId = versioned.body.id;
  const first = await api(admin, "GET", `/api/v1/documents/${versionedId}`);
  const publishedRevision = first.body.headRevisionId;
  const proposal = await api(admin, "POST", "/api/v1/proposals", {
    targetDocumentId: versionedId,
    submittedDocumentId: versionedId,
    submittedRevisionId: publishedRevision,
    expectedPublicationId: null,
    summary: "Story workflow publication versus draft proof.",
  });
  expect(proposal.status).toBe(201);
  const proposalRead = await api(
    admin,
    "GET",
    `/api/v1/proposals/${proposal.body.id}`,
  );
  const approved = await api(
    admin,
    "POST",
    `/api/v1/proposals/${proposal.body.id}/approve`,
    {
      expectedPublicationId: null,
      submittedRevisionId: publishedRevision,
      comment: "Approved for end-to-end story version proof.",
    },
    { "If-Match": proposalRead.etag, "Idempotency-Key": randomUUID() },
  );
  expect(approved.status).toBeLessThan(300);
  const publishedHead = await api(
    admin,
    "GET",
    `/api/v1/documents/${versionedId}`,
  );
  expect(publishedHead.body.publicationId).toBeTruthy();
  const draftSaved = await api(
    admin,
    "POST",
    `/api/v1/documents/${versionedId}/revisions`,
    {
      expectedRevisionId: publishedRevision,
      yaml: publishedSource.replace(publishedText, draftText),
      schemaVersion: "1",
      summary: "A newer draft after publication.",
      reviewBasePublicationId: publishedHead.body.publicationId,
    },
    { "If-Match": publishedHead.etag },
  );
  expect(draftSaved.status).toBe(201);
  const draftHead = await api(admin, "GET", `/api/v1/documents/${versionedId}`);
  expect(draftHead.body.publicationId).toBe(publishedHead.body.publicationId);
  expect(draftHead.body.headRevisionId).not.toBe(publishedRevision);
  const originalDraft = await api(
    admin,
    "GET",
    `/api/v1/documents/${versionedId}/revisions/${draftHead.body.headRevisionId}`,
  );
  expect(originalDraft.body.yaml).toBe(
    publishedSource.replace(publishedText, draftText),
  );
  const versionWrites = [];
  const onVersionRequest = (request) => {
    const pathname = new URL(request.url()).pathname;
    if (
      request.method() === "POST" &&
      pathname === `/api/v1/documents/${versionedId}/visit`
    )
      return;
    if (request.method() !== "GET" && pathname.startsWith("/api/v1/"))
      versionWrites.push(`${request.method()} ${pathname}`);
  };
  const expectDraftUnchanged = async () => {
    const current = await api(admin, "GET", `/api/v1/documents/${versionedId}`);
    expect(current.body.headRevisionId).toBe(draftHead.body.headRevisionId);
    expect(current.body.publicationId).toBe(publishedHead.body.publicationId);
    const revision = await api(
      admin,
      "GET",
      `/api/v1/documents/${versionedId}/revisions/${current.body.headRevisionId}`,
    );
    expect(revision.body.yaml).toBe(originalDraft.body.yaml);
    expect(versionWrites).toEqual([]);
  };
  admin.on("request", onVersionRequest);
  try {
    await admin.goto(
      `${origin}/#story/${versionedId}/s-open&view=revision-live&revision=${publishedRevision}`,
      { waitUntil: "domcontentloaded" },
    );
    const changed = admin.locator(
      '[data-slot="story-route"][data-state="failed"]',
    );
    await expect(changed).toContainText(
      "This story changed since you opened it.",
      { timeout: 60000 },
    );
    const refresh = changed.getByRole("button", {
      name: "Refresh story",
      exact: true,
    });
    await expect(refresh).toBeVisible();
    const refreshedManifest = admin.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        response.request().method() === "GET" &&
        url.pathname === `/api/v1/stories/${versionedId}/manifest` &&
        url.searchParams.get("view") === "revision-live" &&
        response.ok()
      );
    });
    await refresh.click();
    expect((await (await refreshedManifest).json()).revisionId).toBe(
      draftHead.body.headRevisionId,
    );
    await expect(admin.locator('[data-slot="explore-scene"]')).toHaveAttribute(
      "data-scene",
      "s-open",
      { timeout: 60000 },
    );
    await expect(admin.locator('[data-explore="stage"]')).toContainText(
      draftText,
      { timeout: 60000 },
    );
    expect(await currentHash()).toBe(
      `#story/${versionedId}/s-open&view=revision-live`,
    );
    await expect(changed).toHaveCount(0);
    await expect(presenter).toHaveCount(0);
    check(
      "Explicit Refresh story recovers an old draft link to the current root without changing its scene or entering presentation",
      true,
    );
    await expectDraftUnchanged();
    for (const [view, text, absent, expectedRevision, label] of [
      [
        "publication-live",
        publishedText,
        draftText,
        publishedRevision,
        "Published version",
      ],
      [
        "revision-live",
        draftText,
        publishedText,
        draftHead.body.headRevisionId,
        "Current saved version",
      ],
    ]) {
      await admin.goto(`${origin}/#story/${versionedId}/s-open&view=${view}`, {
        waitUntil: "domcontentloaded",
      });
      const stage = admin.locator('[data-explore="stage"]');
      await expect(stage).toContainText(text, { timeout: 60000 });
      await expect(stage).not.toContainText(absent);
      // DG-411 (fix round 1): the version read is named once, in the document bar; visual
      // review 2026-11-22: only when it is not the page's default (this story is published, so
      // its publication is the default and draws no badge, as target-01 draws none).
      if (view === "publication-live")
        await expect(admin.locator('[data-slot="story-version"]')).toHaveCount(
          0,
        );
      else {
        await expect(
          admin.locator(
            '[data-slot="diagram-toolbar-location"] [data-slot="story-version"]',
          ),
        ).toContainText(label);
        await expect(admin.locator('[data-slot="story-version"]')).toHaveCount(
          1,
        );
      }
      await expectDraftUnchanged();
      const viewedHash = await currentHash();
      await startPresentation();
      await expect(presenter).toBeVisible({ timeout: 60000 });
      const shown = admin.locator('[data-slot="present-stage"]');
      await expect(shown).toContainText(text, { timeout: 60000 });
      await expect(shown).not.toContainText(absent);
      await expect(admin.locator('[data-slot="story-version"]')).toHaveCount(0);
      expect(
        new URLSearchParams(
          (await currentHash()).split("&").slice(1).join("&"),
        ).get("view"),
      ).toBe(view);
      expect(
        new URLSearchParams(
          (await currentHash()).split("&").slice(1).join("&"),
        ).get("revision"),
      ).toBe(expectedRevision);
      await closePresentation();
      await expect.poll(currentHash).toBe(viewedHash);
      await expect(stage).toContainText(text, { timeout: 60000 });
      await expectDraftUnchanged();
      check(
        `Present preserves ${view} rendered content and exact root revision with a newer draft available`,
        true,
      );
    }
    await expectDraftUnchanged();
    check(
      "Refreshing and switching published/draft reading and presentation never saves or changes the draft head or source",
      true,
    );
  } finally {
    admin.off("request", onVersionRequest);
  }

  // A real permission boundary: a story owner loses access to its referenced shared diagram.
  // Public publishing is unsuitable here: DG-315 publishes Personal dependencies together.
  const secret = `Private architecture ${stamp}`;
  const adminRoot = await personalRootId(admin);
  const principalOf = async (page) => {
    const displayName = (await sessionStatus(page)).body?.subject?.displayName;
    const found = await api(
      admin,
      "GET",
      `/api/v1/folders/${adminRoot}/principals?query=${encodeURIComponent(displayName)}&type=user`,
    );
    const hit = found.body?.items?.find(
      (principal) => principal.displayName === displayName,
    );
    expect(hit).toBeTruthy();
    return { type: "user", tenantId: hit.tenantId, objectId: hit.objectId };
  };
  const owner = await principalOf(admin);
  const author = await principalOf(reader);
  const sharedFolder = await api(admin, "POST", "/api/v1/folders", {
    parentId: null,
    name: `Story workflow referenced content ${stamp}`,
    accessMode: "restricted",
    owners: [owner],
    grants: [
      { principal: owner, role: "folder-owner" },
      { principal: author, role: "contributor" },
    ],
  });
  expect(sharedFolder.status).toBe(201);
  const privateDiagram = await api(admin, "POST", "/api/v1/documents", {
    folderId: sharedFolder.body.id,
    title: secret,
    kind: "diagram",
    yaml: `diagram: "1"\ntitle: ${secret}\nnodes:\n  - { id: private, title: Private detail }\n`,
    schemaVersion: "1",
    dependencySelections: [],
  });
  expect(privateDiagram.status).toBe(201);
  const sharedSource = source.replace(
    "  connections:\n",
    `    - id: sc-private\n      type: diagram\n      title: ${secret}\n      ref: ws/${privateDiagram.body?.id}\n      lens: technical\n  connections:\n`,
  );
  const shared = await api(reader, "POST", "/api/v1/stories", {
    folderId: await personalRootId(reader),
    title: `Revoked reference story workflow ${stamp}`,
    yaml: sharedSource,
  });
  check(
    "Story workflow: story owner creates a story referencing shared content",
    privateDiagram.status === 201 && shared.status === 201,
    JSON.stringify(shared.body?.error ?? shared.status),
  );
  if (shared.status !== 201) return;
  const manifestPath = `/api/v1/stories/${shared.body.id}/manifest?view=revision-live&mode=explore`;
  const beforeRevoke = await api(reader, "GET", manifestPath);
  expect(beforeRevoke.status).toBe(200);
  expect(
    beforeRevoke.body.scenes.find((scene) => scene.id === "sc-private")?.status,
  ).toBe("ok");
  const grants = await api(
    admin,
    "GET",
    `/api/v1/folders/${sharedFolder.body.id}/grants`,
  );
  const revoked = await api(
    admin,
    "PUT",
    `/api/v1/folders/${sharedFolder.body.id}/grants`,
    {
      accessMode: "restricted",
      owners: [owner],
      grants: [{ principal: owner, role: "folder-owner" }],
      acknowledgeLockout: true,
    },
    { "If-Match": grants.etag },
  );
  expect(revoked.status).toBe(200);
  const denied = await api(
    reader,
    "GET",
    `/api/v1/documents/${privateDiagram.body.id}`,
  );
  expect([403, 404]).toContain(denied.status);
  const restricted = await api(reader, "GET", manifestPath);
  expect(restricted.status).toBe(200);
  expect(
    restricted.body.scenes.find((scene) => scene.id === "sc-private"),
  ).toEqual({ id: "sc-private", status: "restricted", fallback: "" });
  check(
    "Revoking referenced-content access denies its direct read and returns a neutral restricted manifest scene",
    true,
  );
  await reader.goto(`${origin}/#story/${shared.body.id}&view=revision-live`, {
    waitUntil: "domcontentloaded",
  });
  const reading = reader.locator('[data-slot="explore-opening"]');
  await expect(reading).toBeVisible({ timeout: 60000 });
  // DG-360: every scene of the story, readable or not, is listed; DG-411: on the Scenes tab
  // (sc-private is on no route, so the Routes tab does not repeat it, rule 10).
  await showTab(reader, "scenes");
  await expect(reading.locator('[data-board-card="sc-private"]')).toContainText(
    "Content unavailable",
  );
  await expect(reading).not.toContainText(secret);
  await expect(
    reader.locator('[data-slot="story-slot-editor"], [data-slot="studio-map"]'),
  ).toHaveCount(0);
  check(
    "A story owner reading revoked referenced content sees neutral scenes without private titles or active authoring controls",
    true,
  );
}
