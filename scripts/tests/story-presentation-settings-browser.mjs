/** Hosted save/reload proof of a Story design's Presentation settings. Run in an isolated checkout. */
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
const THEME_PREFERENCE_KEY = `${ORGANIZATION_PACK.manifest.theme.storagePrefix}-theme-preference`;

const out =
  process.env.ATLAS_EVIDENCE ?? ".local/evidence/story-presentation-settings";
mkdirSync(out, { recursive: true });
const harness = process.env.ATLAS_TEST_ORIGIN
  ? null
  : startDevManagedHarness([], { logFile: join(out, "server.log") });
const report = { checks: [], visuals: [] };
const visualOnly = process.argv.includes("--visual-only");
let browser;
const check = (name) => {
  report.checks.push({ name, ok: true });
  console.log(`ok ${name}`);
};

async function api(page, method, path, body) {
  return page.evaluate(
    async ({ method, path, body }) => {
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
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    },
    { method, path, body },
  );
}

async function savedText(page, id) {
  const doc = await api(page, "GET", `/api/v1/documents/${id}`);
  const revision = await api(
    page,
    "GET",
    `/api/v1/documents/${id}/revisions/${doc.body.headRevisionId}`,
  );
  return revision.body.yaml;
}

async function saved(page, id, test) {
  await expect
    .poll(async () => test(parse(await savedText(page, id))), {
      timeout: 30000,
      intervals: [250],
    })
    .toBe(true);
}

async function choose(page, label, value) {
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: value, exact: true }).click();
}

/** The transition picker's group (DG-367: thumbnails, not a select) and its tile by name. */
const transitionGroup = (page) =>
  page.getByRole("radiogroup", { name: "Slide transition", exact: true });
const transitionTile = (page, name) =>
  transitionGroup(page).getByRole("radio", { name, exact: true });
async function chooseTransition(page, name) {
  await transitionTile(page, name).click();
}

async function open(page, origin, id, edit) {
  await page.goto(`${origin}/#m/doc/${id}`, { waitUntil: "domcontentloaded" });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(
    page.locator('[data-design-draft="story-template"][data-design-ready]'),
  ).toBeVisible({ timeout: 30000 });
  const button = page.locator('button[aria-keyshortcuts="E"]').first();
  if (edit && (await button.getAttribute("aria-label")) === "Edit")
    await button.click();
  if (
    !edit &&
    (await button.count()) &&
    (await button.isVisible()) &&
    (await button.getAttribute("aria-label")) === "Done"
  )
    await button.click();
  await page.getByRole("tab", { name: "Presentation", exact: true }).click();
  await expect(
    page.locator("[data-story-presentation-settings]"),
  ).toBeVisible();
}

try {
  const origin =
    process.env.ATLAS_TEST_ORIGIN ??
    (
      await waitForHarnessEvent(
        harness,
        (event) => event.event === "dev-managed-ready",
        "ready",
      )
    ).origin;
  browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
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
        if (status.body.state !== "complete" && status.body.canAdd)
          await api(page, "POST", "/api/v1/admin/starter-content");
        return status.body.state;
      },
      { timeout: 240000, intervals: [2000] },
    )
    .toBe("complete");
  await api(page, "GET", "/api/v1/public");
  const area = await api(page, "GET", "/api/v1/design-area?limit=50");
  const folder = area.body.children.items.find(
    (entry) => entry.slot === "design-stories",
  );
  let design;
  await expect
    .poll(
      async () => {
        const library = await api(
          page,
          "GET",
          `/api/v1/library?folderId=${folder.id}&limit=100`,
        );
        design = library.body.items.find(
          (entry) =>
            entry.kind === "story-template" && /corporate/i.test(entry.title),
        );
        return Boolean(design);
      },
      { timeout: 120000, intervals: [1000] },
    )
    .toBe(true);
  const source = await api(page, "GET", `/api/v1/documents/${design.id}`);
  const made = await api(page, "POST", "/api/v1/design-drafts", {
    sourcePublicationId: source.body.publicationId,
  });
  assert.equal(made.status, 201);
  const id = made.body.documentId ?? made.body.id;
  const original = await savedText(page, id);
  if (visualOnly) {
    await open(page, origin, id, true);
    await choose(page, "Background", "Gradient");
    await choose(page, "Starting colour", "Accent");
    await saved(page, id, (value) => value.stage?.background.from === "accent");
  } else {
    await open(page, origin, id, true);
    await expect(transitionTile(page, "Gentle fade")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    check("old design opens with default gentle fade and dark surround");

    await choose(page, "Background colour", "Surface alt");
    await saved(
      page,
      id,
      (value) => value.stage?.background.colour === "surface-alt",
    );
    check("colour background autosaves");
    await choose(page, "Background", "Gradient");
    await choose(page, "Starting colour", "Accent");
    await chooseTransition(page, "Slide");
    await saved(
      page,
      id,
      (value) =>
        value.stage?.background.kind === "gradient" &&
        value.stage.background.from === "accent" &&
        value.stage.transition === "slide",
    );
    check("gradient and transition autosave together");
    await page.getByRole("button", { name: /^Undo/ }).click();
    await saved(page, id, (value) => value.stage?.transition === undefined);
    await page.getByRole("button", { name: /^Redo/ }).click();
    await saved(page, id, (value) => value.stage?.transition === "slide");
    check("transition undo and redo preserve background");

    await open(page, origin, id, true);
    await expect(
      page.getByRole("combobox", { name: "Starting colour", exact: true }),
    ).toHaveText("Accent");
    await expect(transitionTile(page, "Slide")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expect(transitionTile(page, "Gentle fade")).toHaveAttribute(
      "aria-checked",
      "false",
    );
    const preview = page.locator("[data-story-stage-preview]");
    assert.match(
      await preview.evaluate((el) => getComputedStyle(el).backgroundImage),
      /linear-gradient/,
    );
    const bounds = await preview.evaluate((el) => {
      const frame = el.getBoundingClientRect();
      const slide = el.firstElementChild.getBoundingClientRect();
      return {
        margin: slide.left - frame.left,
        right: frame.right - slide.right,
        shadow: getComputedStyle(el.firstElementChild).boxShadow,
      };
    });
    assert.ok(bounds.margin >= 20 && bounds.right >= 20);
    assert.notEqual(bounds.shadow, "none");
    check("saved settings reload with preview margin and soft shadow");

    await choose(page, "Background", "Image");
    await saved(page, id, (value) => value.stage?.background.kind === "image");
    assert.match(
      await page
        .locator("[data-story-stage-preview]")
        .evaluate((el) => getComputedStyle(el).backgroundImage),
      /\/icons\/design\//,
    );
    await choose(page, "Fallback colour", "Surface dark");
    await saved(
      page,
      id,
      (value) => value.stage?.background.colour === "surface-dark",
    );
    check(
      "existing design artwork can be selected with a saved fallback colour",
    );
    const finalText = await savedText(page, id);
    const before = parse(original);
    const after = parse(finalText);
    delete after.stage;
    assert.deepEqual(after, before);
    for (const comment of original.match(/(?:^|\s)(#[^\n]*)/g) ?? [])
      assert.ok(finalText.includes(comment.trim()), comment);
    check("settings preserve all other source values and comments");
    await open(page, origin, id, false);
    assert.equal(
      await page
        .locator("[data-story-presentation-settings]")
        .getByRole("combobox")
        .count(),
      0,
    );
    assert.equal(
      await page
        .locator("[data-story-presentation-settings]")
        .getByRole("radio")
        .count(),
      0,
      "the transition picker is no control for a reader",
    );
    check("View shows settings without editing controls");
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, origin, id, false);
    assert.equal(
      await page
        .locator("[data-story-presentation-settings]")
        .getByRole("combobox")
        .count(),
      0,
    );
    assert.equal(
      await page
        .locator("[data-story-presentation-settings]")
        .getByRole("radio")
        .count(),
      0,
      "the transition picker is no control for a reader",
    );
    assert.ok(
      await page
        .locator("[data-story-presentation-settings]")
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    check(
      "phone presentation settings remain readable without editing or overflow",
    );
  }
  for (const theme of ["light", "dark"]) {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
      await page.evaluate(
        ([key, value]) => localStorage.setItem(key, value),
        [THEME_PREFERENCE_KEY, THEME_NAMES[theme]],
      );
      await open(page, origin, id, width > 390);
      await expect(page.locator("html")).toHaveAttribute(
        "data-theme",
        THEME_NAMES[theme],
      );
      await page.evaluate(() => document.fonts.ready);
      await expect
        .poll(
          () =>
            page.evaluate(
              () =>
                document
                  .getAnimations()
                  .filter(
                    (animation) =>
                      animation.playState === "running" &&
                      animation.effect?.getTiming().iterations !== Infinity,
                  ).length,
            ),
          { timeout: 10000 },
        )
        .toBe(0);
      const surface = page.locator("[data-story-presentation-settings]");
      await expect
        .poll(
          () =>
            surface.evaluate((el) => {
              for (let current = el; current; current = current.parentElement)
                if (Number(getComputedStyle(current).opacity) < 1) return false;
              return true;
            }),
          { timeout: 10000 },
        )
        .toBe(true);
      const resolved = await page.evaluate(() => ({
        theme: document.documentElement.dataset.theme,
        background: getComputedStyle(document.body).backgroundColor,
      }));
      report.visuals.push({ width, ...resolved });
      await page.screenshot({
        path: join(out, `presentation-${theme}-${width}.png`),
        animations: "disabled",
      });
      check(
        `${theme} ${width}: resolved theme verified and entrance animations complete`,
      );
    }
  }
  assert.deepEqual(errors, []);
  check("no browser errors");
} catch (error) {
  report.checks.push({
    name: "run",
    ok: false,
    detail: error.stack ?? String(error),
  });
  console.error(error);
  process.exitCode = 1;
} finally {
  writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
  await browser?.close();
  if (harness) await stopDevManagedHarness(harness);
}
