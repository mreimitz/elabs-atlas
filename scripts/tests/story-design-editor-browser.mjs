/**
 * DG-327 step 3: the story design editor on a story design draft's page writes the draft's text
 * through the span splices (src/spec/design-splice.mjs, src/design/story-design-text.mjs).
 *
 * Makes a draft of the published corporate story design and, in the Form (Edit):
 * - moves and resizes a master part by keyboard (and Undo/Redo it) and by mouse (Escape cancels a
 *   drag first), changes a colour and a font weight;
 * - moves a layout's region by keyboard and resizes another by mouse;
 * - places a master part on one layout (an override) and resets it, duplicates that layout;
 * - reads the saved revision through the API: the parsed value is exactly the expected one, every
 *   comment survives and only the changed lines differ;
 * - edits the source meanwhile (via the hidden part's "Open in Source"): the Form redraws it, its
 *   Undo empties, and its next write keeps the source's edit;
 * - shows the aliased layout's parts locked with their note, the hidden part's note, a text that
 *   does not read (no crash), the loading skeleton, View, a phone (390 px) in View and Edit, and a
 *   reader of the published design in the Design area;
 * - measures drag frames, layout switches and the repaint after an edit.
 * Screenshots, light and dark, go to ATLAS_EVIDENCE (default `.local/review/DG-327/story`).
 *
 * Starts its own throwaway hosted server unless ATLAS_TEST_ORIGIN names a running one.
 */
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { parse } from "yaml";
import {
  startDevManagedHarness,
  waitForHarnessEvent,
  stopDevManagedHarness,
} from "./helpers/managed-dev-harness.mjs";
// The active organization pack's values (docs/organization-pack.md): its theme names, storage
// key and files, so the scenario runs against whichever pack the server serves.
const ORGANIZATION_PACK = loadOrganizationPack();
const THEME_NAMES = ORGANIZATION_PACK.manifest.theme.schemes;
const LIGHT_THEME = THEME_NAMES.light;
const DARK_THEME = THEME_NAMES.dark;
const THEME_PREFERENCE_KEY = `${ORGANIZATION_PACK.manifest.theme.storagePrefix}-theme-preference`;

const out = process.env.ATLAS_EVIDENCE ?? ".local/review/DG-327/story";
mkdirSync(out, { recursive: true });
const harness = process.env.ATLAS_TEST_ORIGIN
  ? null
  : startDevManagedHarness([], { logFile: join(out, "server.log") });
const report = { checks: [], latency: {} };
const check = (name, ok, detail = "") => {
  report.checks.push({ name, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
};
const PHONE_NOTE =
  "Arrange layouts on a larger screen. Here you can look through them.";
let browser;
// A stray rejection (a route a navigation dropped) fails a check, never the server's clean stop.
process.on("unhandledRejection", (error) =>
  check("no stray rejection", false, error?.message ?? error),
);

async function api(page, method, path, body, headers = {}) {
  return page.evaluate(
    async ({ method, path, body, headers }) => {
      const csrf =
        method === "GET"
          ? null
          : (
              await (
                await fetch("/api/auth/csrf", { cache: "no-store" })
              ).json()
            ).token;
      const response = await fetch(path, {
        method,
        cache: "no-store",
        headers: {
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          ...(csrf ? { "X-CSRF-Token": csrf } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      let parsed = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = text;
      }
      return {
        status: response.status,
        etag: response.headers.get("etag"),
        body: parsed,
      };
    },
    { method, path, body, headers },
  );
}

/** The published corporate story design (its library id) and a new draft of it. */
async function draftOfCorporate(page) {
  const area = await api(page, "GET", "/api/v1/design-area?limit=50");
  const folder = (area.body?.children?.items ?? []).find(
    (f) => f.slot === "design-stories",
  );
  let items = [];
  await expect
    .poll(
      async () => {
        const library = await api(
          page,
          "GET",
          `/api/v1/library?folderId=${folder?.id}&limit=100`,
        );
        items = (library.body?.items ?? []).filter(
          (i) => i.kind === "story-template",
        );
        return items.length;
      },
      { timeout: 120000, intervals: [1000] },
    )
    .toBeGreaterThan(0)
    .catch(() => {});
  const listed = items.find((i) => /corporate/i.test(i.title)) ?? items[0];
  assert.ok(listed, "Design › Story designs lists a published story design");
  const source = await api(page, "GET", `/api/v1/documents/${listed.id}`);
  const made = await api(page, "POST", "/api/v1/design-drafts", {
    sourcePublicationId: source.body?.publicationId,
  });
  check(
    "a draft of the corporate story design is made (201)",
    made.status === 201,
    made.status,
  );
  return {
    published: listed.id,
    draft: made.body?.documentId ?? made.body?.id,
  };
}

async function savedText(page, id) {
  const current = await api(page, "GET", `/api/v1/documents/${id}`);
  const revision = await api(
    page,
    "GET",
    `/api/v1/documents/${id}/revisions/${current.body?.headRevisionId}`,
  );
  return revision.body?.yaml ?? "";
}

/** Waits for the autosave to store a text `accept` takes; returns it (or the last one read). */
async function saved(page, id, accept, timeout = 30000) {
  let text = "";
  await expect
    .poll(
      async () => {
        text = await savedText(page, id);
        return accept(text);
      },
      { timeout, intervals: [500] },
    )
    .toBe(true)
    .catch(() => {});
  return text;
}

const comments = (text) =>
  text
    .split("\n")
    .map((line) => line.match(/(?:^|\s)(#.*)$/)?.[1])
    .filter(Boolean);

/** Lines only `a` has and lines only `b` has (a longest common subsequence of lines). */
function lineDiff(a, b) {
  const x = a.split("\n");
  const y = b.split("\n");
  const table = Array.from({ length: x.length + 1 }, () =>
    new Array(y.length + 1).fill(0),
  );
  for (let i = x.length - 1; i >= 0; i -= 1)
    for (let j = y.length - 1; j >= 0; j -= 1)
      table[i][j] =
        x[i] === y[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
  const removed = [];
  const added = [];
  let i = 0;
  let j = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) {
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) removed.push(x[i++]);
    else added.push(y[j++]);
  }
  removed.push(...x.slice(i));
  added.push(...y.slice(j));
  return { removed, added };
}

async function setTheme(page, theme) {
  await page.evaluate(
    ([key, value]) => localStorage.setItem(key, value),
    [THEME_PREFERENCE_KEY, theme],
  );
}

async function openDraft(page, origin, id) {
  await page.goto(`${origin}/#m/doc/${id}`, { waitUntil: "domcontentloaded" });
  await page.reload({ waitUntil: "domcontentloaded" });
  await ready(page);
}

async function ready(page) {
  await expect(
    page.locator('[data-design-draft="story-template"][data-design-ready]'),
  ).toBeVisible({ timeout: 30000 });
}

async function setEdit(page, on) {
  const button = page.locator('button[aria-keyshortcuts="E"]').first();
  if ((await button.count()) === 0 || !(await button.isVisible())) return false;
  const label = await button.getAttribute("aria-label");
  if (on ? label === "Edit" : label === "Done") await button.click();
  await expect(button).toHaveAttribute("aria-label", on ? "Done" : "Edit", {
    timeout: 15000,
  });
  return true;
}

const editor = (page) => page.locator("[data-design-draft]");
const frame = (page, zone) =>
  editor(page).locator(`[data-box-frame][data-zone="${zone}"]`);
const railButton = (page, scope) =>
  editor(page).locator(
    `nav[aria-label="Master and layouts"] [data-layout="${scope}"]`,
  );

/** The rectangle a frame names in its label ("Title: left 71, top 285, 889 by 364"). */
async function rectOf(page, zone) {
  const label = (await frame(page, zone).getAttribute("aria-label")) ?? "";
  const m = label.match(/left (-?\d+), top (-?\d+), (\d+) by (\d+)/);
  return m ? { x: +m[1], y: +m[2], w: +m[3], h: +m[4] } : null;
}

async function openScope(page, scope) {
  await railButton(page, scope).click();
  await expect(railButton(page, scope)).toHaveAttribute("aria-current", "true");
  await expect(
    editor(page).locator(`[data-canvas-pane] [data-canvas="${scope}"]`),
  ).toBeVisible();
}

/** Editing controls inside the editor (as the step 1b page proof counts them). */
async function editControls(page) {
  return page.evaluate(() => {
    const root = document.querySelector("[data-design-draft]");
    if (!root) return ["no editor"];
    return [
      ...root.querySelectorAll(
        [
          "[data-box-frame]",
          "[data-box-handle]",
          "input:not([type=hidden]):not([disabled])",
          "textarea:not([disabled])",
          '[role="slider"]',
        ].join(","),
      ),
    ].map((el) => el.tagName.toLowerCase());
  });
}

const sorted = (values) => [...values].sort((a, b) => a - b);
const percentile = (values, p) => {
  const list = sorted(values);
  return list[
    Math.min(list.length - 1, Math.ceil((p / 100) * list.length) - 1)
  ];
};

/** Drags `locator` (or a point in it) by dx, dy screen pixels; returns the frame times if asked. */
async function drag(
  page,
  locator,
  dx,
  dy,
  { steps = 40, cancel = false, at = 0.5 } = {},
) {
  const box = await locator.boundingBox();
  assert.ok(box, "the dragged element has a box");
  // `at`: how far across the element the press lands. A selected thin part's middle is its
  // top and bottom resize handles, so a move presses beside them.
  const x = box.x + box.width * at;
  const y = box.y + box.height / 2;
  await page.evaluate(() => {
    window.__frames = [];
    window.__framing = true;
    const tick = (time) => {
      window.__frames.push(time);
      if (window.__framing) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= steps; step += 1)
    await page.mouse.move(x + (dx * step) / steps, y + (dy * step) / steps);
  if (cancel) await page.keyboard.press("Escape");
  await page.mouse.up();
  const frames = await page.evaluate(() => {
    window.__framing = false;
    return window.__frames;
  });
  // Two callbacks in one frame share a timestamp; only real frame gaps count.
  return frames
    .slice(1)
    .map((time, index) => time - frames[index])
    .filter((gap) => gap > 0);
}

/** Moves the cursor of the page's Source editor, then replaces the rest of its line. */
async function typeInSource(page, text, { newLine = false } = {}) {
  const input = page.locator(".monaco-editor textarea").first();
  await input.focus();
  if (newLine) {
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
  } else await page.keyboard.press("Shift+End");
  await page.keyboard.insertText(text);
}

async function backToForm(page) {
  await page
    .locator('[data-slot="profile-editor-toggle"] [data-editor="visual"]')
    .click();
  await ready(page);
  await expect(page.locator("[data-design-draft-editable]")).toBeVisible({
    timeout: 15000,
  });
}

/** Waits until every running animation (a panel's entrance) has finished, for a true screenshot. */
async function settled(page) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        // A looping animation (a spinner) never finishes; only entrances are waited for.
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => {})),
    ),
  );
}

async function shot(page, name) {
  await page.mouse.move(0, 0);
  await settled(page);
  await page.screenshot({ path: join(out, `${name}.png`) });
}

/** DG-327 (critic round 2): the page scrolls sideways when anything reaches past its right edge. */
async function overflow(page, selector) {
  return page.evaluate((selector) => {
    const root = document.documentElement;
    const surface = document.querySelector(selector);
    const right = surface ? surface.getBoundingClientRect().right : 0;
    const past = [...(surface?.querySelectorAll("*") ?? [])].filter(
      (node) => node.getBoundingClientRect().right > window.innerWidth + 1,
    ).length;
    return {
      // The Design area's main clips what spills, so the surface's own edge is the proof.
      fits:
        root.scrollWidth <= root.clientWidth && right <= window.innerWidth + 1,
      detail: `scrollWidth ${root.scrollWidth}, clientWidth ${root.clientWidth}, surface right ${Math.round(right)}, past the edge ${past}`,
    };
  }, selector);
}

try {
  const origin =
    process.env.ATLAS_TEST_ORIGIN ??
    (
      await waitForHarnessEvent(
        harness,
        (e) => e.event === "dev-managed-ready",
        "ready",
      )
    ).origin;
  browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origin}/#home`);
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.getByRole("button", { name: /Alex Admin/ }).click();
  await expect(page.getByText("Welcome, Alex Admin")).toBeVisible({
    timeout: 120000,
  });
  await expect
    .poll(
      async () => {
        const status = await api(page, "GET", "/api/v1/admin/starter-content");
        const state = status.body?.state;
        if (state !== "complete" && status.body?.canAdd)
          await api(page, "POST", "/api/v1/admin/starter-content");
        return state;
      },
      { timeout: 240000, intervals: [2000] },
    )
    .toBe("complete");
  await api(page, "GET", "/api/v1/public");
  const { published, draft } = await draftOfCorporate(page);
  const original = await savedText(page, draft);
  const expected = parse(original);
  check(
    "the draft starts as the corporate design",
    expected?.template === "corporate" && expected.layouts?.cover,
  );

  // The loading state: the published designs the draft builds on are still on their way.
  await setTheme(page, LIGHT_THEME);
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  await page.route("**/api/v1/design-area**", async (route) => {
    await held;
    // The first navigation's request is gone after the reload: nothing to continue.
    await route.continue().catch(() => {});
  });
  await page.goto(`${origin}/#m/doc/${draft}`, {
    waitUntil: "domcontentloaded",
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  const skeleton = page.locator("[data-design-draft] [data-editor-skeleton]");
  const loading = await skeleton
    .waitFor({ timeout: 20000 })
    .then(() => true)
    .catch(() => false);
  check("the page draws the editor's skeleton while it loads", loading);
  if (loading) await shot(page, "loading-light-1280");
  release();
  await page.unroute("**/api/v1/design-area**");
  await ready(page);

  // View: read only, the owner is told to choose Edit.
  check(
    "View draws no editing control",
    (await editControls(page)).length === 0,
  );
  check(
    "View tells the owner to choose Edit",
    (await editor(page).locator("[data-inspector-note]").innerText()) ===
      "Choose Edit to place parts.",
  );
  await shot(page, "view-light-1280");

  // ---- Edit: the master. ----
  check("the bar offers Edit", await setEdit(page, true));
  await expect(page.locator("[data-design-draft-editable]")).toBeVisible();
  check(
    'the first tab stays "Layouts" in Edit',
    (await editor(page).getByRole("tab").first().innerText()).trim() ===
      "Layouts",
  );
  await openScope(page, "master");
  const pageNumber = frame(page, "page-number");
  const startPn = await rectOf(page, "page-number");
  check(
    "the master's page number is placed as published",
    JSON.stringify(startPn) ===
      JSON.stringify({ x: 1417, y: 1003, w: 432, h: 57 }),
    JSON.stringify(startPn),
  );

  // The repaint after an edit, from the key to the next painted frame (a nudge up, then down).
  await pageNumber.focus();
  await page.evaluate(() => {
    window.__repaints = [];
    const pane = document.querySelector("[data-canvas-pane]");
    let started = null;
    const observer = new MutationObserver(() => {
      if (started === null) return;
      const from = started;
      started = null;
      requestAnimationFrame(() =>
        window.__repaints.push(performance.now() - from),
      );
    });
    observer.observe(pane, {
      attributes: true,
      subtree: true,
      attributeFilter: ["style", "aria-label"],
    });
    window.addEventListener(
      "keydown",
      (event) => {
        if (event.key.startsWith("Arrow")) started = performance.now();
      },
      true,
    );
  });
  for (let round = 0; round < 10; round += 1) {
    await page.keyboard.press("ArrowUp");
    await page.waitForTimeout(60);
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(60);
  }
  const repaints = await page.evaluate(() => window.__repaints);
  report.latency.editRepaintMs = {
    count: repaints.length,
    p50: percentile(repaints, 50),
    p95: percentile(repaints, 95),
    max: Math.max(...repaints),
  };
  check(
    "an edit repaints under 100 ms (p95)",
    repaints.length >= 15 && percentile(repaints, 95) < 100,
    JSON.stringify(report.latency.editRepaintMs),
  );

  // Keyboard: up 3, wider by 2 (Alt and an arrow).
  for (let n = 0; n < 3; n += 1) await page.keyboard.press("ArrowUp");
  for (let n = 0; n < 2; n += 1) await page.keyboard.press("Alt+ArrowRight");
  const movedPn = { x: 1417, y: 1000, w: 434, h: 57 };
  await expect.poll(() => rectOf(page, "page-number")).toEqual(movedPn);
  check("the keyboard moves and resizes a master part", true);
  await shot(page, "edit-master-light-1280");
  await page.waitForTimeout(1200);
  const undo = editor(page).locator("[data-undo]");
  check("Undo is offered after a change", await undo.isEnabled());
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => rectOf(page, "page-number")).toEqual(startPn);
  check("Cmd/Ctrl+Z undoes the nudges", true);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(() => rectOf(page, "page-number")).toEqual(movedPn);
  check("Shift+Cmd/Ctrl+Z redoes them", true);
  expected.fixed["page-number"] = {
    ...expected.fixed["page-number"],
    ...movedPn,
  };
  // Escape at rest clears the selection; focus stays on the part, and the page stays in Edit.
  await frame(page, "page-number").focus();
  await expect(frame(page, "page-number")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.keyboard.press("Escape");
  await expect(frame(page, "page-number")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  check(
    "Escape at rest clears the selection, keeps focus and Edit",
    (await page.evaluate(
      () => document.activeElement?.getAttribute("data-zone") ?? "",
    )) === "page-number" &&
      (await page
        .locator('button[aria-keyshortcuts="E"]')
        .first()
        .getAttribute("aria-label")) === "Done",
  );

  // Mouse: Escape cancels a drag; then a real move, its frames measured.
  const footnote = frame(page, "footnote");
  const startFn = await rectOf(page, "footnote");
  await drag(page, footnote, -30, -20, { steps: 8, cancel: true });
  check(
    "Escape cancels a drag (the part stays, focus stays on it)",
    JSON.stringify(await rectOf(page, "footnote")) ===
      JSON.stringify(startFn) &&
      (await footnote.evaluate((el) => el === document.activeElement)),
  );
  await page.evaluate(() => {
    window.__pointer = [];
    for (const type of [
      "pointerdown",
      "pointerup",
      "lostpointercapture",
      "pointercancel",
    ])
      document.addEventListener(
        type,
        (event) =>
          window.__pointer.push(
            `${type}:${event.target?.dataset?.boxHandle ?? event.target?.dataset?.zone ?? event.target?.tagName}`,
          ),
        true,
      );
  });
  const frames = await drag(page, footnote, -40, -60, {
    steps: 60,
    at: 0.25,
  });
  await expect
    .poll(() => rectOf(page, "footnote"))
    .not.toEqual(startFn)
    .catch(async (error) => {
      await shot(page, "debug-drag");
      const said = await editor(page)
        .locator("[data-box-notice], [data-splice-note]")
        .allInnerTexts();
      const pointer = await page.evaluate(() => window.__pointer.join(","));
      const box = await footnote.boundingBox();
      throw new Error(
        `${error.message.split("\n")[0]}; notes: ${said.join(" | ")}; pointer ${pointer}; box ${JSON.stringify(box)}; frames ${frames.length}`,
      );
    });
  const movedFn = await rectOf(page, "footnote");
  report.latency.dragFrameMs = {
    frames: frames.length,
    p50: percentile(frames, 50),
    p95: percentile(frames, 95),
    fps: Math.round(1000 / percentile(frames, 50)),
  };
  check(
    "a drag runs at 60 fps (median frame under 17.5 ms)",
    percentile(frames, 50) < 17.5,
    JSON.stringify(report.latency.dragFrameMs),
  );
  check(
    "the mouse moves a master part",
    movedFn.x !== startFn.x && movedFn.y !== startFn.y,
    `${JSON.stringify(startFn)} to ${JSON.stringify(movedFn)}`,
  );
  expected.fixed.footnote = { ...expected.fixed.footnote, ...movedFn };

  // The design's colours and type, with nothing selected.
  await railButton(page, "master").click();
  const accent = editor(page).locator("#token-accent");
  await accent.fill("#00AA55");
  await accent.press("Enter");
  const bold = editor(page).locator("#font-bold");
  await bold.fill("700");
  await bold.press("Enter");
  await expect(
    editor(page).locator('[data-token="accent"] [aria-label]').first(),
  ).toBeVisible();
  expected.tokens.accent = "#00AA55";
  expected.fonts.weights.bold = 700;
  await shot(page, "edit-tokens-light-1280");

  // ---- Layout switches. ----
  const switches = [];
  for (const scope of [
    "cover",
    "section",
    "agenda",
    "title-content",
    "title-content-light",
    "master",
    "cover",
    "section",
    "agenda",
    "master",
  ])
    switches.push(
      await page.evaluate(async (scope) => {
        const button = document.querySelector(
          `nav[aria-label="Master and layouts"] [data-layout="${scope}"]`,
        );
        const from = performance.now();
        button.click();
        await new Promise((resolve) => {
          const tick = () =>
            document.querySelector(
              `[data-canvas-pane] [data-canvas="${scope}"]`,
            )
              ? requestAnimationFrame(() => resolve())
              : requestAnimationFrame(tick);
          tick();
        });
        return performance.now() - from;
      }, scope),
    );
  report.latency.layoutSwitchMs = {
    count: switches.length,
    p50: percentile(switches, 50),
    max: Math.max(...switches),
  };
  check(
    "switching layouts takes under 150 ms",
    Math.max(...switches) < 150,
    JSON.stringify(report.latency.layoutSwitchMs),
  );

  // ---- The cover: a region by keyboard and by mouse; its hidden part; its own logo. ----
  await openScope(page, "cover");
  check(
    "the cover names its hidden part with a way to the source",
    /Contrail/.test(
      (await editor(page).locator("[data-hidden-note]").innerText()) ?? "",
    ) &&
      (await editor(page)
        .locator("[data-hidden-note] [data-open-source]")
        .count()) === 1,
  );
  await shot(page, "edit-cover-hidden-light-1280");
  await frame(page, "title").focus();
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Alt+ArrowDown");
  const movedTitle = { x: 81, y: 285, w: 889, h: 365 };
  await expect.poll(() => rectOf(page, "title")).toEqual(movedTitle);
  check("the keyboard moves and resizes a layout's region", true);
  expected.layouts.cover.regions.title.at = movedTitle;
  const subtitle = frame(page, "subtitle");
  const startSub = await rectOf(page, "subtitle");
  await subtitle.click();
  await drag(page, subtitle.locator('[data-box-handle="e"]'), 60, 0, {
    steps: 20,
  });
  await expect.poll(() => rectOf(page, "subtitle")).not.toEqual(startSub);
  const movedSub = await rectOf(page, "subtitle");
  check(
    "the mouse resizes a layout's region by its handle",
    movedSub.w > startSub.w && movedSub.x === startSub.x,
    `${JSON.stringify(startSub)} to ${JSON.stringify(movedSub)}`,
  );
  expected.layouts.cover.regions.subtitle.at = movedSub;
  await frame(page, "logo").click();
  check(
    "a master part the cover places itself offers the master's place",
    /places itself/.test(
      await editor(page).locator("[data-override]").innerText(),
    ) && (await editor(page).locator("[data-reset-part]").count()) === 1,
  );
  await shot(page, "edit-cover-override-light-1280");

  // ---- The section: an override of a master part, its reset, then a copy. ----
  await openScope(page, "section");
  await frame(page, "footnote").focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect
    .poll(() => rectOf(page, "footnote"))
    .toEqual({ ...movedFn, y: movedFn.y + 2 });
  await expect(editor(page).locator("[data-reset-part]")).toBeVisible();
  const overridden = await saved(
    page,
    draft,
    (text) =>
      JSON.stringify(parse(text)?.layouts?.section?.fixed?.footnote) ===
      JSON.stringify({ y: movedFn.y + 2 }),
  );
  check(
    "moving a master part on one layout saves that layout's override (only the moved key)",
    JSON.stringify(parse(overridden).layouts.section.fixed.footnote) ===
      JSON.stringify({ y: movedFn.y + 2 }),
    JSON.stringify(parse(overridden).layouts.section.fixed),
  );
  await shot(page, "edit-section-override-light-1280");
  await editor(page).locator("[data-reset-part]").click();
  await expect.poll(() => rectOf(page, "footnote")).toEqual(movedFn);
  const reset = await saved(
    page,
    draft,
    (text) => parse(text)?.layouts?.section?.fixed?.footnote === undefined,
  );
  check(
    "Use the master's place drops the override and keeps the layout's other entries",
    parse(reset).layouts.section.fixed.footnote === undefined &&
      parse(reset).layouts.section.fixed.contrail === false,
    JSON.stringify(parse(reset).layouts.section.fixed),
  );
  await editor(page).getByRole("button", { name: "Duplicate layout" }).click();
  await expect(railButton(page, "section-copy")).toHaveAttribute(
    "aria-current",
    "true",
  );
  check("Duplicate layout opens the copy", true);
  expected.layouts["section-copy"] = structuredClone(expected.layouts.section);
  await shot(page, "edit-duplicated-light-1280");

  // ---- The aliased layout: its shared regions are the source's. ----
  await openScope(page, "title-content-light");
  check(
    "the aliased layout names its shared parts and the way to Source",
    /shared with Title content in the source/.test(
      await editor(page).locator("[data-shared-note]").innerText(),
    ),
    await editor(page).locator("[data-shared-note]").innerText(),
  );
  check(
    "the aliased layout cannot be duplicated in the Form",
    await editor(page)
      .getByRole("button", { name: "Duplicate layout" })
      .isDisabled(),
  );
  await shot(page, "edit-aliased-light-1280");
  // A shared region is drawn locked: no frame to focus or drag, a press says why.
  const locked = editor(page).locator('[data-locked][data-zone="title"]');
  const lockedBefore = await locked.boundingBox();
  check(
    "a shared region is drawn locked, without a movable frame",
    lockedBefore !== null && (await frame(page, "title").count()) === 0,
  );
  await page.mouse.move(
    lockedBefore.x + lockedBefore.width / 2,
    lockedBefore.y + lockedBefore.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    lockedBefore.x + lockedBefore.width / 2 + 40,
    lockedBefore.y + lockedBefore.height / 2 + 40,
    { steps: 4 },
  );
  await page.mouse.up();
  await page.waitForTimeout(300);
  check(
    "a shared region does not move, and says why",
    JSON.stringify(await locked.boundingBox()) ===
      JSON.stringify(lockedBefore) &&
      /Shared with .* in the source\. Change it in Source\./.test(
        await editor(page).locator('[data-box-notice="chrome"]').innerText(),
      ),
    await editor(page)
      .locator("[data-box-notice]")
      .innerText()
      .catch(() => "no notice"),
  );
  await shot(page, "edit-aliased-locked-light-1280");

  // ---- The saved text: exactly the expected value, every comment, only changed lines. ----
  const after = await saved(page, draft, (text) => {
    try {
      assert.deepStrictEqual(parse(text), expected);
      return true;
    } catch {
      return false;
    }
  });
  let same = true;
  let why = "";
  try {
    assert.deepStrictEqual(parse(after), expected);
  } catch (error) {
    same = false;
    why = error.message.slice(0, 600);
  }
  check("the saved text holds exactly the Form's changes", same, why);
  const lost = comments(original).filter((c) => !comments(after).includes(c));
  check(
    "every comment of the design survives",
    lost.length === 0,
    lost.join(" | "),
  );
  const diff = lineDiff(original, after);
  report.diff = diff;
  // page number, footnote, accent, weights, cover title and subtitle: one line each; the copy
  // adds the section's lines.
  const copyLines = after.split("\n").filter((line, index, lines) => {
    const start = lines.findIndex((l) => /^ {2}section-copy:/.test(l));
    return start >= 0 && index >= start;
  }).length;
  check(
    "only the changed lines differ",
    diff.removed.length === 6 &&
      diff.added.length >= 7 &&
      diff.added.length <= 6 + copyLines,
    `removed ${diff.removed.length}, added ${diff.added.length}`,
  );

  // ---- The source changes meanwhile: the Form redraws, never overwrites. ----
  await openScope(page, "cover");
  // The line in the text as saved now (the Form's edits above it moved it).
  const hiddenLine =
    after
      .split("\n")
      .findIndex(
        (line, index, lines) =>
          /^\s+contrail: false/.test(line) &&
          lines.slice(0, index).some((l) => /^ {2}cover:/.test(l)),
      ) + 1;
  await editor(page).locator("[data-hidden-note] [data-open-source]").click();
  await expect(
    page.locator('[data-slot="profile-editor-toggle"] [data-editor="source"]'),
  ).toHaveAttribute("data-state", "on");
  await expect(page.locator(".monaco-editor").first()).toBeVisible();
  await expect
    .poll(() =>
      page
        .locator(".monaco-editor .line-numbers.active-line-number")
        .first()
        .innerText()
        .catch(() => ""),
    )
    .toBe(String(hiddenLine));
  check("Open in Source puts the cursor on the hidden part", true);
  await shot(page, "source-open-light-1280");
  await typeInSource(page, "contrail: { y: 4 }");
  await backToForm(page);
  await openScope(page, "cover");
  await expect(
    editor(page).locator('[data-canvas-pane] [data-zone-box="contrail"]'),
  ).toHaveCount(1);
  check(
    "the Form draws the source's edit (the contrail shows again, 4 px down)",
    (await editor(page)
      .locator('[data-canvas-pane] [data-zone-box="contrail"]')
      .evaluate((el) => el.style.top)) === "4px" &&
      (await editor(page).locator("[data-hidden-note]").count()) === 0,
  );
  check(
    "the Form's Undo empties after the source's edit",
    await editor(page).locator("[data-undo]").isDisabled(),
  );
  await frame(page, "title").focus();
  await page.keyboard.press("ArrowRight");
  const kept = await saved(page, draft, (text) => {
    const value = parse(text);
    return (
      value?.layouts?.cover?.regions?.title?.at?.x === 82 &&
      value?.layouts?.cover?.fixed?.contrail?.y === 4
    );
  });
  check(
    "the Form's next write keeps the source's edit",
    parse(kept).layouts.cover.fixed.contrail?.y === 4 &&
      parse(kept).layouts.cover.regions.title.at.x === 82 &&
      kept.includes("contrail: { y: 4 }"),
  );

  // ---- Preview: the draft's own colours. ----
  await editor(page).getByRole("tab", { name: "Preview" }).click();
  await expect(
    editor(page).locator('[aria-label="Every layout"]'),
  ).toBeVisible();
  const previewAccent = await editor(page).evaluate((root) => {
    const styled = [...root.querySelectorAll("[style]")].find((el) =>
      el.getAttribute("style").includes("--atlas-brand-accent"),
    );
    return styled
      ? getComputedStyle(styled).getPropertyValue("--atlas-brand-accent").trim()
      : "";
  });
  check(
    "Preview draws with the draft's colours",
    previewAccent.toLowerCase() === "#00aa55",
    previewAccent,
  );
  await shot(page, "preview-light-1280");
  await editor(page).getByRole("tab", { name: "Layouts" }).click();

  // ---- Dark, and View in both themes. ----
  for (const theme of [DARK_THEME, LIGHT_THEME]) {
    const tone = theme === DARK_THEME ? "dark" : "light";
    await setTheme(page, theme);
    await openDraft(page, origin, draft);
    const applied = await page.evaluate(
      () => document.documentElement.getAttribute("data-theme") ?? "",
    );
    check(
      `${tone}: the theme applies`,
      tone === "dark" ? /dark/.test(applied) : !/dark/.test(applied),
      applied,
    );
    await setEdit(page, true);
    await ready(page);
    if (tone === "dark") {
      await openScope(page, "master");
      await frame(page, "page-number").focus();
      await shot(page, "edit-master-dark-1280");
      await railButton(page, "master").click();
      await shot(page, "edit-tokens-dark-1280");
      await openScope(page, "title-content-light");
      await shot(page, "edit-aliased-dark-1280");
      await openScope(page, "agenda");
      await frame(page, "logo").click();
      await shot(page, "edit-agenda-logo-dark-1280");
    }
    await setEdit(page, false);
    await ready(page);
    if (tone === "dark") await shot(page, "view-dark-1280");

    // A phone reads only, and says so in View and in Edit.
    await page.setViewportSize({ width: 390, height: 844 });
    await openDraft(page, origin, draft);
    const viewNote = await editor(page)
      .locator("[data-phone-edit] > p")
      .first()
      .innerText();
    check(
      `${tone} phone: View says where to arrange layouts`,
      viewNote === PHONE_NOTE,
      viewNote,
    );
    check(
      `${tone} phone: View draws no editing control`,
      (await editControls(page)).length === 0,
    );
    await shot(page, `phone-view-${tone}-390`);
    const offered = await setEdit(page, true).catch(() => false);
    await ready(page);
    check(
      `${tone} phone: Edit draws no editing control and the same note`,
      (await editControls(page)).length === 0 &&
        (await editor(page)
          .locator("[data-phone-edit] > p")
          .first()
          .innerText()) === PHONE_NOTE,
      `Edit offered ${offered}`,
    );
    check(
      `${tone} phone: a design draft offers no Edit`,
      offered === false,
      `Edit offered ${offered}`,
    );
    await shot(page, `phone-edit-${tone}-390`);
    if (offered) await setEdit(page, false).catch(() => {});
    await page.setViewportSize({ width: 1280, height: 900 });
  }

  // ---- A reader of the published design in the Design area. ----
  for (const theme of [LIGHT_THEME, DARK_THEME]) {
    const tone = theme === DARK_THEME ? "dark" : "light";
    const readerContext = await browser.newContext({
      viewport: { width: 1280, height: 900 },
    });
    const reader = await readerContext.newPage();
    reader.on("pageerror", (error) => errors.push(`reader: ${error.message}`));
    await reader.goto(`${origin}/#home`);
    await reader.getByRole("button", { name: /sign in/i }).click();
    await reader.getByRole("button", { name: /Chris Colleague/ }).click();
    await expect(reader.getByText("Welcome, Chris")).toBeVisible({
      timeout: 120000,
    });
    await setTheme(reader, theme);
    await reader.goto(`${origin}/#m/design/stories/${published}`);
    await reader.reload();
    const surface = reader.locator('[data-surface="story-design-editor"]');
    await expect(surface).toBeVisible({ timeout: 30000 });
    await expect(
      surface.locator("[data-canvas-pane] [data-canvas]"),
    ).toBeVisible({
      timeout: 30000,
    });
    const note = await surface.locator("[data-inspector-note]").innerText();
    check(
      `${tone}: a reader of the published design reads it, with no editing control`,
      (await surface.locator("[data-box-frame], [data-box-handle]").count()) ===
        0 &&
        (await surface
          .locator("input:not([type=hidden]):not([disabled])")
          .count()) === 0 &&
        /read-only|Only design owners/.test(note),
      note,
    );
    const fit = await overflow(reader, '[data-surface="story-design-editor"]');
    check(
      `${tone}: the reader's page fits its window, nothing past the right edge`,
      fit.fits,
      fit.detail,
    );
    await shot(reader, `reader-${tone}-1280`);
    await readerContext.close();
  }

  // ---- A text that does not read: the Form says so and changes nothing. ----
  await setTheme(page, LIGHT_THEME);
  await openDraft(page, origin, draft);
  await setEdit(page, true);
  await page
    .locator('[data-slot="profile-editor-toggle"] [data-editor="source"]')
    .click();
  await expect(page.locator(".monaco-editor").first()).toBeVisible();
  await page.locator(".monaco-editor textarea").first().focus();
  await page.keyboard.press("ControlOrMeta+ArrowUp");
  await typeInSource(page, "a: b: c", { newLine: true });
  await backToForm(page);
  // Back from Source the Form mounts again, on a text it never read: it says so, offers the
  // way back and draws nothing to edit.
  const unread = editor(page).locator('[data-source-broken="unread"]');
  await expect(unread).toBeVisible();
  check(
    "a text that does not read shows the Form's note and no editing frame",
    /does not read/.test(await unread.innerText()) &&
      !/did not load|design store/.test(await editor(page).innerText()) &&
      (await editor(page).locator("[data-box-frame]").count()) === 0 &&
      (await editControls(page)).length === 0,
    await unread.innerText(),
  );
  await shot(page, "edit-invalid-light-1280");
  await unread.getByRole("button", { name: "Fix it in Source" }).click();
  await expect(
    page.locator('[data-slot="profile-editor-toggle"] [data-editor="source"]'),
  ).toHaveAttribute("data-state", "on");
  check("Fix it in Source opens the page's Source", true);

  check("no page error", errors.length === 0, errors.join(" | "));
} catch (error) {
  check("run", false, error?.stack ?? error);
} finally {
  writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
  await browser?.close();
  if (harness) await stopDevManagedHarness(harness);
}
const failed = report.checks.filter((c) => !c.ok);
console.log(JSON.stringify(report.latency));
console.log(
  `${report.checks.length - failed.length} pass, ${failed.length} fail`,
);
process.exitCode = failed.length ? 1 : 0;
