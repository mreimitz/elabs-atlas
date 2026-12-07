/**
 * DG-327 step 1b: a design draft's document page draws the Design area's own editor.
 *
 * Opens a theme draft and a story design draft (made from the published starters, with one value
 * changed in the saved text) on their document pages and checks that:
 * - the editor draws the draft's text (the changed value shows),
 * - there is no second bar and no second Propose (the File menu's Suggest changes… proposes),
 * - the Form (Edit) makes the editor editable, the page to read (View) does not,
 * - a phone (390 px) draws no editing control, even in Edit.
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
    text.replace(/accent:\s*"#009845"/, `accent: "${THEME_ACCENT}"`),
  );
  const storyDraft = await draftOf(
    page,
    "design-stories",
    "story-template",
    (text) => text.replace(/at:\s*\{\s*x:\s*71,/, "at: { x: 171,"),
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
    await page.getByRole("menuitem", { name: "Suggest changes…" }).click();
    const dialog = page.locator('[data-slot="managed-submit"]');
    await expect(dialog).toBeVisible({ timeout: 15000 });
    check(`${kind}: File › Suggest changes… opens the submit dialog`, true);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0, { timeout: 10000 });
    check(`${kind}: Escape closes the submit dialog`, true);
  }

  check("no page error", errors.length === 0, errors.join(" | "));
} catch (error) {
  check("run", false, error?.stack ?? error);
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
