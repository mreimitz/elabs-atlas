/**
 * DG-327 step 1b: a design draft's document page draws the Design area's own editor.
 *
 * Opens a theme draft and a story design draft (made from the published starters, with one value
 * changed in the saved text) on their document pages and checks that:
 * - the editor draws the draft's text (the changed value shows),
 * - there is no second bar and no second Propose (the File menu opens the package draft, DG-547),
 * - the Form (Edit) makes the editor editable, the page to read (View) does not,
 * - a phone (390 px) draws no editing control, even in Edit,
 * - DG-552: Preview (the bar's icon, in More on a phone) draws the draft and names the version it
 *   needs; the draft's owner adds a sample, sees it drawn, and takes it off again; Escape closes
 *   the topmost dialog only and focus goes back to what opened it.
 * Screenshots, light and dark at 1280 and 390, go to ATLAS_EVIDENCE (default
 * `.local/review/DG-327/step1b`).
 *
 * Starts its own throwaway hosted server unless ATLAS_TEST_ORIGIN names a running one.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import {
  startDevManagedHarness,
  waitForHarnessEvent,
  stopDevManagedHarness,
} from "./helpers/managed-dev-harness.mjs";
import { fileURLToPath } from "node:url";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";

const out = process.env.ATLAS_EVIDENCE ?? ".local/review/DG-327/step1b";
mkdirSync(out, { recursive: true });
const harness = process.env.ATLAS_TEST_ORIGIN
  ? null
  : startDevManagedHarness([], { logFile: join(out, "server.log") });
const THEME_ACCENT = "#7A3EF0";
// The active pack's app theme names and the key the app keeps the theme preference under.
const APP_THEME = loadOrganizationPack({
  root: fileURLToPath(new URL("../../", import.meta.url)),
}).manifest.theme;
const THEME_PREFERENCE_KEY = `${APP_THEME.storagePrefix}-theme-preference`;
const report = { checks: [] };
const check = (name, ok, detail = "") => {
  report.checks.push({ name, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
};
let browser;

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

/** A draft of the first published design of `kind` in the Design area's `slot`, with its text changed. */
async function draftOf(page, slot, kind, change) {
  const area = await api(page, "GET", "/api/v1/design-area?limit=50");
  const folder = (area.body?.children?.items ?? []).find(
    (f) => f.slot === slot,
  );
  let items = [];
  // The release's designs are seeded on an administrator's first Public read (see below).
  await expect
    .poll(
      async () => {
        const library = await api(
          page,
          "GET",
          `/api/v1/library?folderId=${folder?.id}&limit=100`,
        );
        items = (library.body?.items ?? []).filter((i) => i.kind === kind);
        return items.length;
      },
      { timeout: 120000, intervals: [1000] },
    )
    .toBeGreaterThan(0)
    .catch(() => {});
  const listed =
    items.find((i) => /corporate/i.test(i.title)) ?? items[0] ?? null;
  assert.ok(listed, `${slot} lists a published ${kind}`);
  const source = await api(page, "GET", `/api/v1/documents/${listed.id}`);
  const made = await api(page, "POST", "/api/v1/design-drafts", {
    sourcePublicationId: source.body?.publicationId,
  });
  check(
    `a draft of the ${kind} is made (201)`,
    made.status === 201,
    made.status,
  );
  const id = made.body?.documentId ?? made.body?.id;
  const current = await api(page, "GET", `/api/v1/documents/${id}`);
  const revision = await api(
    page,
    "GET",
    `/api/v1/documents/${id}/revisions/${current.body?.headRevisionId}`,
  );
  const before = revision.body?.yaml ?? "";
  const after = change(before);
  assert.notEqual(after, before, `the ${kind} fixture change applies`);
  const saved = await api(
    page,
    "POST",
    `/api/v1/documents/${id}/revisions`,
    {
      expectedRevisionId: current.body?.headRevisionId,
      yaml: after,
      schemaVersion: "1",
      summary: "DG-327 step 1b proof",
    },
    { "If-Match": current.etag },
  );
  check(`the ${kind} draft saves (201)`, saved.status === 201, saved.status);
  return id;
}

async function setTheme(page, theme) {
  await page.evaluate(({ key, value }) => localStorage.setItem(key, value), {
    key: THEME_PREFERENCE_KEY,
    value: theme,
  });
}

async function openDraft(page, origin, id, kind) {
  await page.goto(`${origin}/#m/doc/${id}`, { waitUntil: "domcontentloaded" });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(
    page.locator(`[data-design-draft="${kind}"][data-design-ready]`),
  ).toBeVisible({ timeout: 30000 });
}

async function setEdit(page, on) {
  const button = page.locator('button[aria-keyshortcuts="E"]').first();
  if ((await button.count()) === 0) return false;
  const label = await button.getAttribute("aria-label");
  if (on ? label === "Edit" : label === "Done") await button.click();
  await expect(button).toHaveAttribute("aria-label", on ? "Done" : "Edit", {
    timeout: 15000,
  });
  return true;
}

/** Whether `kind`'s draft shows its fixture value. */
async function showsFixture(page, kind) {
  if (kind === "theme")
    return page.evaluate(
      (accent) =>
        [
          ...document.querySelectorAll(
            '[data-design-draft] li[data-role="brand.accent"] [aria-label]',
          ),
        ].some((el) =>
          (el.getAttribute("aria-label") ?? "")
            .toLowerCase()
            .includes(accent.toLowerCase()),
        ),
      THEME_ACCENT,
    );
  return page.evaluate(() =>
    [
      ...document.querySelectorAll(
        '[data-design-draft] [data-zone-box="title"], [data-design-draft] [data-zone="title"]',
      ),
    ].some((el) => el.style.left === "171px"),
  );
}

async function noSecondPropose(page, kind) {
  const bar = await page.locator("[data-design-bar]").count();
  const propose = await page
    .locator("[data-design-draft]")
    .getByRole("button", { name: /propose/i })
    .count();
  const discard = await page
    .locator("[data-design-draft]")
    .getByRole("button", { name: /discard draft/i })
    .count();
  check(
    `${kind}: no editor bar, Propose or Discard draft on the page`,
    bar === 0 && propose === 0 && discard === 0,
    `bar ${bar}, propose ${propose}, discard ${discard}`,
  );
}

/** Editing controls inside the editor: zone handles, movable zones, colour and text inputs. */
async function editControls(page) {
  return page.evaluate(() => {
    const root = document.querySelector("[data-design-draft]");
    if (!root) return ["no editor"];
    return [
      ...root.querySelectorAll(
        [
          // A zone's resize handle and the zone that moves; a pane splitter (also
          // data-resize-handle) only changes the layout, as on the page to read anywhere.
          "[data-zone] [data-resize-handle]",
          "[data-box-handle]",
          "[data-zone]",
          "input:not([type=hidden]):not([disabled])",
          "textarea:not([disabled])",
          '[role="slider"]',
        ].join(","),
      ),
    ].map(
      (el) =>
        `${el.tagName.toLowerCase()}${el.getAttribute("aria-label") ? `[${el.getAttribute("aria-label")}]` : ""}${el.dataset.zone ? `#${el.dataset.zone}` : ""}`,
    );
  });
}

/**
 * A theme's colour fields show in its open role: open Accent from the keyboard (its row is a
 * button), so the count below sees the fields the Form offers there, or their absence.
 */
async function openAccent(page, kind) {
  if (kind !== "theme") return;
  const row = page
    .locator('[data-design-draft] li[data-role="brand.accent"] > button')
    .first();
  if ((await row.getAttribute("aria-expanded")) === "true") return;
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(row).toHaveAttribute("aria-expanded", "true");
}

/** Waits until the page's editor has its published designs (after a mount or a mode change). */
async function ready(page, kind) {
  await expect(
    page.locator(`[data-design-draft="${kind}"][data-design-ready]`),
  ).toBeVisible({ timeout: 30000 });
}

const PREVIEW = '[data-slot="design-draft-preview"]';

/** Opens the draft's Preview from the bar, or on a phone from More; the dialog. */
async function openPreview(page, phone) {
  const toolbar = page.locator('[data-slot="diagram-toolbar"]');
  const icon = toolbar.locator('[data-slot="design-draft-preview-open"]');
  if (phone) {
    await toolbar.locator('[data-slot="document-file-menu"]').click();
    const item = page
      .getByRole("menu")
      .locator('[data-slot="design-draft-preview-open"]');
    await expect(item).toBeVisible({ timeout: 10000 });
    // One entry on one screen: the menu's, never the bar's icon as well.
    await expect(icon).toHaveCount(0);
    await item.click();
  } else await icon.click();
  const dialog = page.locator(PREVIEW);
  await expect(dialog).toBeVisible({ timeout: 15000 });
  await expect(
    dialog.locator('[data-slot="design-preview-design"]').first(),
  ).toBeVisible({ timeout: 60000 });
  return dialog;
}

/** Preview draws the draft in both schemes, says which version it needs, and fits the window. */
async function previewChecks(page, { kind, tone, phone, short }) {
  const size = phone ? 390 : 1280;
  const dialog = await openPreview(page, phone);
  const advice = await dialog
    .locator('[data-slot="design-draft-advice"]')
    .innerText();
  check(
    `${kind} ${tone} ${size}: Preview names the version the draft needs`,
    /version \d+\.\d+\.\d+/i.test(advice),
    advice,
  );
  await page.screenshot({
    path: join(out, `${short}-preview-${tone}-${size}.png`),
  });
  await dialog.getByRole("radio", { name: "Dark", exact: true }).click();
  await expect(dialog.locator('[data-slot="design-preview"]')).toHaveAttribute(
    "data-scheme",
    "dark",
  );
  const wide = await dialog.evaluate((box) => ({
    inside:
      box.getBoundingClientRect().left >= 0 &&
      box.getBoundingClientRect().right <= window.innerWidth,
    page: document.documentElement.scrollWidth <= window.innerWidth,
  }));
  check(
    `${kind} ${tone} ${size}: the preview stays inside the window`,
    wide.inside && wide.page,
    JSON.stringify(wide),
  );
  await page.screenshot({
    path: join(out, `${short}-preview-drawn-dark-${tone}-${size}.png`),
  });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0, { timeout: 10000 });
  const back = await page.evaluate(
    () => document.activeElement?.getAttribute("data-slot") ?? "",
  );
  check(
    `${kind} ${tone} ${size}: focus goes back to what opened the preview`,
    back === (phone ? "document-file-menu" : "design-draft-preview-open"),
    back,
  );
}

/** The draft's owner keeps a document as a sample, sees it drawn, and takes it off again. */
async function sampleChecks(page, kind, { id: sampleId, title }) {
  const dialog = await openPreview(page, false);
  const rows = dialog.locator('[data-slot="design-sample"]');
  const add = dialog.locator('[data-slot="design-sample-add"]');
  const picker = page.locator('[data-slot="reference-picker"]');
  await expect(rows).toHaveCount(0);
  await add.click();
  await expect(picker).toBeVisible({ timeout: 15000 });
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0, { timeout: 10000 });
  await expect(add).toBeFocused();
  check(
    `${kind}: Escape closes the picker and leaves the preview open`,
    (await dialog.count()) === 1,
  );
  await add.click();
  // The picker's question goes to the search window's choose-only mode (DG-485): its row,
  // clicked, is chosen at once and the picker closes.
  await picker.locator('[data-slot="reference-search"]').fill(title);
  await page
    .locator(
      `[data-slot="search-modal"][data-search-mode="reference"] [data-search-row="reference"][data-search-id="${sampleId}"][data-search-part="asset"]`,
    )
    .click({ timeout: 30000 });
  await expect(picker).toHaveCount(0, { timeout: 10000 });
  await expect(rows).toHaveCount(1, { timeout: 30000 });
  await expect(rows).toContainText(title);
  await expect(add).toBeFocused();
  await expect(
    dialog
      .locator('[data-slot="design-preview-design"]')
      .getByText(title)
      .first(),
  ).toBeVisible({ timeout: 60000 });
  check(`${kind}: a kept sample is listed and drawn`, true);
  await page.screenshot({ path: join(out, "preview-sample-1280.png") });
  await rows.locator('[data-slot="design-sample-remove"]').click();
  await expect(rows).toHaveCount(0, { timeout: 30000 });
  await expect(add).toBeFocused();
  check(`${kind}: a sample can be taken off again`, true);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0, { timeout: 10000 });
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

  // The release's designs arrive with the starter content (Home's Add starter content, as the
  // walk does it); a database that has it already keeps it.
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
  const themeDraft = await draftOf(page, "design-themes", "theme", (text) =>
    // The brand's accent, whatever colour the shipped theme gives it (DG-357 recoloured it).
    text.replace(/^(\s*accent:)[ \t]+\S.*$/m, `$1 "${THEME_ACCENT}"`),
  );
  const storyDraft = await draftOf(
    page,
    "design-stories",
    "story-template",
    // The first zone (the cover's title), moved to x 171 from wherever the shipped design puts it.
    (text) => text.replace(/at:\s*\{\s*x:\s*(?!171,)\d+,/, "at: { x: 171,"),
  );

  const personal = await api(page, "GET", "/api/v1/personal");
  // A theme is tried out on diagrams and illustrations, so its sample is a diagram.
  const sampleTitle = "Preview sample flow";
  const sampleDocument = await api(page, "POST", "/api/v1/documents", {
    folderId: personal.body?.root?.id,
    title: sampleTitle,
    kind: "diagram",
    yaml: `diagram: "1"\ntitle: ${sampleTitle}\nnodes:\n  - { id: api, title: API }\n  - { id: store, title: Store }\nedges:\n  - { from: api, to: store }\n`,
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    "a diagram to keep as a sample is made (201)",
    sampleDocument.status === 201,
    sampleDocument.status,
  );

  for (const [kind, id, short] of [
    ["theme", themeDraft, "theme"],
    ["story-template", storyDraft, "story"],
  ]) {
    for (const tone of ["light", "dark"]) {
      const theme = APP_THEME.schemes[tone];
      await page.setViewportSize({ width: 1280, height: 900 });
      await setTheme(page, theme);
      await openDraft(page, origin, id, kind);
      await setEdit(page, false);
      await ready(page, kind);
      await openAccent(page, kind);
      const viewControls = await editControls(page);
      check(
        `${kind} ${tone}: View draws the draft's fixture value`,
        await showsFixture(page, kind),
      );
      check(
        `${kind} ${tone}: View is read only`,
        (await page.locator("[data-design-draft-editable]").count()) === 0 &&
          viewControls.length === 0,
        `controls ${viewControls.join(", ")}`,
      );
      if (kind === "story-template")
        check(
          `${kind} ${tone}: View tells the draft's owner to choose Edit, not to ask a design owner`,
          (await page
            .locator("[data-design-draft] [data-inspector-note]")
            .innerText()) === "Choose Edit to place parts.",
        );
      await noSecondPropose(page, kind);
      await page.screenshot({
        path: join(out, `${short}-view-${tone}-1280.png`),
      });
      await previewChecks(page, { kind, tone, phone: false, short });
      if (kind === "theme" && tone === "light")
        await sampleChecks(page, kind, {
          id: sampleDocument.body?.id,
          title: sampleTitle,
        });

      check(`${kind} ${tone}: the bar offers Edit`, await setEdit(page, true));
      await expect(page.locator("[data-design-draft-editable]")).toBeVisible({
        timeout: 15000,
      });
      // The Form is a mount of its own: the last read draws at once, no skeleton.
      check(
        `${kind} ${tone}: Edit draws the editor at once (no loading skeleton)`,
        (await page
          .locator(`[data-design-draft="${kind}"][data-design-ready]`)
          .count()) === 1,
      );
      await ready(page, kind);
      check(
        `${kind} ${tone}: Edit shows the Form/Source switch`,
        (await page
          .locator('[data-slot="profile-editor-toggle"] [data-editor="visual"]')
          .count()) === 1,
      );
      await openAccent(page, kind);
      const formControls = await editControls(page);
      check(
        `${kind} ${tone}: Edit draws editing controls and still the fixture value`,
        formControls.length > 0 && (await showsFixture(page, kind)),
        formControls.join(", "),
      );
      await noSecondPropose(page, kind);
      await page.screenshot({
        path: join(out, `${short}-edit-${tone}-1280.png`),
      });
      await setEdit(page, false);

      await page.setViewportSize({ width: 390, height: 844 });
      await openDraft(page, origin, id, kind);
      check(
        `${kind} ${tone}: a phone draws the fixture value`,
        await showsFixture(page, kind),
      );
      await previewChecks(page, { kind, tone, phone: true, short });
      // A phone reads only, whatever the mode: try Edit where the bar offers it.
      const offered = await setEdit(page, true).catch(() => false);
      if ((await page.locator("[data-design-draft]").count()) > 0) {
        await ready(page, kind);
        await openAccent(page, kind);
      }
      const phoneControls = await editControls(page);
      check(
        `${kind} ${tone}: a phone draws no editing control, in View or Edit`,
        (await page.locator("[data-design-draft-editable]").count()) === 0 &&
          (phoneControls.length === 0 || phoneControls[0] === "no editor"),
        `Edit offered ${offered}; ${phoneControls.join(", ") || "no controls"}`,
      );
      // DG-327 (critic round 6): on a phone the Accent line's last chip and "on Surface"
      // share one line; the phrase never sits alone.
      if (kind === "theme") {
        const tail = await page
          .locator('li[data-role="brand.accent"] [data-contrast-tail]')
          .first()
          .evaluate((el) => {
            const chip = el
              .querySelector("[data-contrast]")
              ?.getBoundingClientRect();
            const box = el.getBoundingClientRect();
            return chip
              ? {
                  extra: Math.round(box.height - chip.height),
                  inside: box.right <= window.innerWidth,
                  text: (el.textContent ?? "").trim(),
                }
              : null;
          })
          .catch(() => null);
        check(
          `${kind} ${tone}: a phone keeps "on Surface" on its chip's line`,
          tail !== null &&
            tail.extra <= 2 &&
            tail.inside &&
            /on Surface$/.test(tail.text),
          JSON.stringify(tail),
        );
      }
      await noSecondPropose(page, kind);
      await page.screenshot({ path: join(out, `${short}-${tone}-390.png`) });
      if (offered) await setEdit(page, false).catch(() => {});
    }

    // The page's own proposal: File › Suggest changes… opens the one submit dialog.
    await page.setViewportSize({ width: 1280, height: 900 });
    await openDraft(page, origin, id, kind);
    await expect(async () => {
      if ((await page.getByRole("menu").count()) === 0)
        await page
          .locator(
            '[data-slot="diagram-toolbar"] [data-slot="document-file-menu"]',
          )
          .click();
      await expect(page.getByRole("menu")).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 20000 });
    // DG-547: every shipped design is in a theme package, so its draft is proposed with the
    // package: the File menu opens the package draft and offers no submit of its own.
    await expect(
      page.getByRole("menuitem", { name: "Open package draft" }),
    ).toBeVisible({ timeout: 15000 });
    check(
      `${kind}: File offers the package draft, not a submit of its own`,
      (await page
        .getByRole("menuitem", { name: "Suggest changes…" })
        .count()) === 0,
    );
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0, { timeout: 10000 });
    check(`${kind}: Escape closes the File menu`, true);
  }

  check("no page error", errors.length === 0, errors.join(" | "));
} catch (error) {
  check("run", false, error?.stack ?? error);
  // What the page showed when the run stopped.
  for (const open of browser?.contexts().flatMap((c) => c.pages()) ?? [])
    await open.screenshot({ path: join(out, "failure.png") }).catch(() => {});
} finally {
  writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
  await browser?.close();
  if (harness) await stopDevManagedHarness(harness);
}
const failed = report.checks.filter((c) => !c.ok);
console.log(
  `${report.checks.length - failed.length} pass, ${failed.length} fail`,
);
process.exitCode = failed.length ? 1 : 0;
