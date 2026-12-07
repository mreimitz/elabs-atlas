/** Hosted proof: global Design draft and story waiting override use the real slide editor and autosave. */
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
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
  process.env.ATLAS_EVIDENCE ?? ".local/evidence/story-waiting-authoring";
mkdirSync(out, { recursive: true });
const harness = process.env.ATLAS_TEST_ORIGIN
  ? null
  : startDevManagedHarness([], { logFile: join(out, "server.log") });
const report = { checks: [], visuals: [] };

let browser;
let activePage;
let activeStoryId;
const storyOnly = process.argv.includes("--story-only");
const check = (name) => {
  report.checks.push({ name, ok: true });
  console.log(`ok ${name}`);
};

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
      return {
        status: response.status,
        body: await response.json(),
        etag: response.headers.get("etag"),
      };
    },
    { method, path, body, headers },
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
  await page
    .getByRole("tab", { name: "Atlas waiting screen", exact: true })
    .click();
  await expect(
    page.locator('[data-slot="design-waiting-screen"]'),
  ).toBeVisible();
}

async function title(page, value) {
  await page
    .locator('[data-slot="waiting-screen-editor"] [data-slot-target="title"]')
    .first()
    .click();
  const field = page.locator('[data-slot="story-slot-editor"] .ProseMirror');
  await expect(field).toBeVisible();
  await field.fill("");
  await field.fill(value);
  await page.keyboard.press("Escape");
}

async function audienceWaiting(context, origin, storyId, expected, navigate) {
  const presenter = await context.newPage();
  let audience;
  try {
    await presenter.goto(`${origin}/#story/${storyId}&present`, {
      waitUntil: "domcontentloaded",
    });
    await expect(presenter.locator('[data-slot="presenter-view"]')).toBeVisible(
      { timeout: 30000 },
    );
    [audience] = await Promise.all([
      context.waitForEvent("page"),
      presenter.locator('[data-present-control="open-audience"]').click(),
    ]);
    const params = (page) =>
      new URLSearchParams(
        new URL(page.url()).hash.split("&").slice(1).join("&"),
      );
    await expect
      .poll(() => params(audience).get("session"))
      .toBe(params(presenter).get("session"));
    expect(params(audience).get("session")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(params(audience).get("revision")).toBe(
      params(presenter).get("revision"),
    );
    await expect(
      audience.locator('[data-slot="audience-window"]'),
    ).toHaveAttribute("data-scene", "s-one", { timeout: 30000 });
    await presenter.locator('[data-present-control="blank"]').click();
    const cover = audience.locator('[data-slot="audience-blank"]');
    await expect(cover).toHaveAttribute("data-waiting-state", "designed", {
      timeout: 30000,
    });
    await expect(cover.getByText(expected, { exact: true })).toBeVisible();
    if (navigate) {
      await presenter.locator('[data-present-control="continue"]').click();
      await expect(
        presenter.locator('[data-slot="presenter-view"]'),
      ).toHaveAttribute("data-scene", "s-two");
      await expect(cover.getByText(expected, { exact: true })).toBeVisible();
      await presenter.screenshot({
        path: join(out, "hosted-presenter-waiting.png"),
        animations: "disabled",
      });
      await audience.screenshot({
        path: join(out, "hosted-audience-waiting.png"),
        animations: "disabled",
      });
      await presenter.locator('[data-present-control="blank"]').click();
      await expect(cover).toHaveCount(0);
      await expect(
        audience.locator('[data-slot="audience-window"]'),
      ).toHaveAttribute("data-scene", "s-two");
    }
  } finally {
    await audience?.close({ runBeforeUnload: true });
    await presenter.close({ runBeforeUnload: true });
  }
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
  activePage = page;
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origin}/#home`, {
    waitUntil: "domcontentloaded",
    timeout: 120000,
  });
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
  if (!storyOnly) {
    await open(page, origin, id, true);
    const resetBuiltIn = page.getByRole("button", {
      name: "Use built-in waiting screen",
      exact: true,
    });
    if (await resetBuiltIn.isVisible()) {
      await resetBuiltIn.click();
      await saved(page, id, (value) => value.waitingScreen === undefined);
    }
    await expect(
      page.locator('[data-slot="waiting-screen-fallback-preview"]'),
    ).toBeVisible();
    await page
      .getByRole("button", {
        name: "Customize Atlas waiting screen",
        exact: true,
      })
      .click();
    await saved(page, id, (value) => Boolean(value.waitingScreen?.source));
    check(
      "global waiting screen starts in a governed Design draft and autosaves",
    );

    await title(page, "Back after a short break");
    await saved(page, id, (value) =>
      value.waitingScreen?.source.includes("Back after a short break"),
    );
    await open(page, origin, id, true);
    await expect(
      page.locator('[data-slot="waiting-screen-editor"]'),
    ).toContainText("Back after a short break");
    check("global slide text edits survive save and reload");
    const beforeIncomplete = await savedText(page, id);
    const beforeHead = await api(page, "GET", `/api/v1/documents/${id}`);
    const incomplete = beforeIncomplete.replace(
      "layout=cover",
      "layout=title-content",
    );
    assert.ok(
      parse(incomplete).waitingScreen.source.includes("layout=title-content"),
    );
    const rejected = await api(
      page,
      "POST",
      `/api/v1/documents/${id}/revisions`,
      {
        expectedRevisionId: beforeHead.body.headRevisionId,
        yaml: incomplete,
        schemaVersion: "1",
        summary: "Incomplete waiting screen stays private",
      },
      { "If-Match": beforeHead.etag },
    );
    assert.equal(rejected.status, 201);
    assert.equal(rejected.body.valid, false);
    assert.ok(
      rejected.body.diagnostics.some((entry) => entry.severity === "error"),
    );
    const invalidProposal = await api(page, "POST", "/api/v1/proposals", {
      targetDocumentId: design.id,
      submittedDocumentId: id,
      submittedRevisionId: rejected.body.id,
      expectedPublicationId: source.body.publicationId,
      summary: "Incomplete shared waiting screen cannot publish",
    });
    assert.equal(
      invalidProposal.status,
      201,
      JSON.stringify(invalidProposal.body),
    );
    const invalidReview = await api(
      page,
      "GET",
      `/api/v1/proposals/${invalidProposal.body.id}`,
    );
    const refusedApproval = await api(
      page,
      "POST",
      `/api/v1/proposals/${invalidProposal.body.id}/approve`,
      {
        expectedPublicationId: source.body.publicationId,
        submittedRevisionId: rejected.body.id,
        comment: "Verify incomplete waiting screen cannot publish",
      },
      { "If-Match": invalidReview.etag, "Idempotency-Key": randomUUID() },
    );
    assert.ok(
      refusedApproval.status >= 400 && refusedApproval.status < 500,
      JSON.stringify(refusedApproval.body),
    );
    assert.ok(refusedApproval.body.code ?? refusedApproval.body.error);
    const afterRefusal = await api(
      page,
      "GET",
      `/api/v1/proposals/${invalidProposal.body.id}`,
    );
    const withdrawn = await api(
      page,
      "POST",
      `/api/v1/proposals/${invalidProposal.body.id}/decision`,
      {
        decision: "withdraw",
        comment: "Correct missing content in the slide editor",
      },
      { "If-Match": afterRefusal.etag },
    );
    assert.equal(withdrawn.status, 200, JSON.stringify(withdrawn.body));
    assert.equal(
      (await api(page, "GET", `/api/v1/documents/${design.id}`)).body
        .publicationId,
      source.body.publicationId,
    );
    check("incomplete global waiting slide saves privately but cannot publish");
    await open(page, origin, id, true);
    await expect(
      page.locator('[data-slot="waiting-screen-editor"]'),
    ).toContainText("Back after a short break");
    const layout = page.locator(
      '[data-slot="waiting-screen-editor"] [data-slot="story-layout-trigger"]',
    );
    // An invalid draft stays editable; choose its layout through the normal picker.
    await layout.click();
    await page
      .getByRole("option", { name: "Title content", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Add content", exact: true })
      .click();
    await page
      .locator(
        '[data-slot="waiting-screen-editor"] [data-slot-target="content"]',
      )
      .first()
      .click();
    await page
      .locator('[data-slot="story-slot-editor"] .ProseMirror')
      .fill("Thank you for your patience.");
    await page.keyboard.press("Escape");
    await saved(
      page,
      id,
      (value) =>
        value.waitingScreen?.source.includes("layout=title-content") &&
        value.waitingScreen.source.includes("Thank you for your patience."),
    );
    check("global waiting slide uses the normal layout picker");
    assert.equal(
      await page.locator('[data-story-panel-tab="notes"]').count(),
      0,
    );
    check("waiting screen editor does not offer presenter notes");

    for (const theme of ["light", "dark"]) {
      for (const width of [1440, 390]) {
        await page.setViewportSize({
          width,
          height: width === 390 ? 844 : 1000,
        });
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
        const surface = page.locator('[data-slot="design-waiting-screen"]');
        assert.ok(
          await surface.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        );
        if (width === 390)
          assert.equal(
            await surface.locator('[contenteditable="true"]').count(),
            0,
          );
        await page.screenshot({
          path: join(out, `waiting-design-${theme}-${width}.png`),
          animations: "disabled",
        });
        report.visuals.push({ theme, width });
        check(
          `global waiting screen ${theme} ${width} fits and respects read-only state`,
        );
      }
    }

    await page.setViewportSize({ width: 1440, height: 1000 });
    // Publication is an ordinary reviewed design update; the fixture bumps its version.
    let draftHead = await api(page, "GET", `/api/v1/documents/${id}`);
    const draftText = await savedText(page, id);
    const draftVersion = String(parse(draftText).version)
      .split(".")
      .map(Number);
    draftVersion[2] += 1;
    const bumped = await api(
      page,
      "POST",
      `/api/v1/documents/${id}/revisions`,
      {
        expectedRevisionId: draftHead.body.headRevisionId,
        yaml: draftText.replace(
          /^version:.*$/m,
          `version: ${draftVersion.join(".")}`,
        ),
        schemaVersion: "1",
        summary: "Waiting-screen publication proof",
      },
      { "If-Match": draftHead.etag },
    );
    assert.equal(bumped.status, 201, JSON.stringify(bumped.body));
    draftHead = await api(page, "GET", `/api/v1/documents/${id}`);
    const proposal = await api(page, "POST", "/api/v1/proposals", {
      targetDocumentId: design.id,
      submittedDocumentId: id,
      submittedRevisionId: draftHead.body.headRevisionId,
      expectedPublicationId: source.body.publicationId,
      summary: "Publish shared waiting screen for browser proof",
    });
    assert.equal(proposal.status, 201, JSON.stringify(proposal.body));
    const review = await api(
      page,
      "GET",
      `/api/v1/proposals/${proposal.body.id}`,
    );
    const approved = await api(
      page,
      "POST",
      `/api/v1/proposals/${proposal.body.id}/approve`,
      {
        expectedPublicationId: source.body.publicationId,
        submittedRevisionId: draftHead.body.headRevisionId,
        comment: "Approved browser proof",
      },
      { "If-Match": review.etag, "Idempotency-Key": randomUUID() },
    );
    assert.equal(approved.status, 201, JSON.stringify(approved.body));
    check("edited global waiting screen publishes through normal review");
  }
  const personal = await api(page, "GET", "/api/v1/personal");
  const created = await api(page, "POST", "/api/v1/stories", {
    folderId: personal.body.root.id,
    title: "Waiting screen authoring proof",
    yaml: '---\nkind: customer-pitch\ntemplate: corporate\ntitle: Waiting screen authoring proof\ncustomer: ""\n---\n\n--- {#s-one layout=cover}\n# First slide\n\n--- {#s-two layout=title-content}\n# Second slide\n',
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const storyId = created.body.id;
  activeStoryId = storyId;
  if (!storyOnly) {
    const inheritedManifest = await api(
      page,
      "GET",
      `/api/v1/stories/${storyId}/manifest?view=revision-live&mode=explore`,
    );
    assert.equal(
      inheritedManifest.status,
      200,
      JSON.stringify(inheritedManifest.body),
    );
    assert.equal(inheritedManifest.body.waitingScreen?.origin, "default");
    assert.notEqual(
      inheritedManifest.body.waitingScreen.template.publicationId,
      source.body.publicationId,
    );
    check("new story inherits the newly published shared waiting screen");
  }
  async function storyProperties(edit) {
    await page.goto(`${origin}/#m/doc/${storyId}`, {
      waitUntil: "domcontentloaded",
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-slot="explore-opening"]')).toBeVisible({
      timeout: 60000,
    });
    const editButton = page.locator('button[aria-keyshortcuts="E"]').first();
    await expect(editButton).toBeVisible({ timeout: 30000 });
    const label = await editButton.getAttribute("aria-label");
    if ((edit && label === "Edit story") || (!edit && label === "Done"))
      await editButton.click();
    if (edit)
      await expect(
        page.locator('[data-slot="markdown-document-workspace"]'),
      ).toHaveAttribute("data-mode", "edit", { timeout: 30000 });
    await page.locator('[data-slot="document-file-menu"]').first().click();
    await page
      .getByRole("menuitem", { name: "Properties…", exact: true })
      .click();
    await expect(
      page.locator('[data-slot="story-waiting-screen-panel"]'),
    ).toBeVisible();
  }
  await storyProperties(true);
  await page
    .getByRole("button", { name: "Customize for this story", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Story waiting screen", exact: true }),
  ).toBeVisible();
  await title(page, "This story resumes shortly");
  await expect(
    page.getByRole("dialog", { name: "Story waiting screen", exact: true }),
  ).toHaveAttribute("data-state", "open");
  await expect(page.locator('[data-slot="story-slot-editor"]')).toHaveCount(0);
  check(
    "Escape closes only the active text slot and keeps its waiting-screen dialog open",
  );
  await expect
    .poll(
      async () =>
        (await savedText(page, storyId)).includes("This story resumes shortly"),
      { timeout: 30000 },
    )
    .toBe(true);
  await audienceWaiting(
    context,
    origin,
    storyId,
    "This story resumes shortly",
    true,
  );
  check(
    "hosted audience renders the story override, keeps private navigation covered, and resumes on explicit command",
  );
  await page
    .getByRole("dialog", { name: "Story waiting screen", exact: true })
    .getByRole("button", { name: "Close", exact: true })
    .last()
    .click();
  await page
    .getByRole("dialog", { name: "Properties", exact: true })
    .getByRole("button", { name: "Close", exact: true })
    .last()
    .click();
  await storyProperties(true);
  await expect(
    page.locator('[data-slot="story-waiting-screen-panel"]'),
  ).toContainText("Story override");
  await page
    .getByRole("button", { name: "Edit waiting screen", exact: true })
    .click();
  await expect(
    page.locator('[data-slot="waiting-screen-editor"]'),
  ).toContainText("This story resumes shortly");
  const overrideManifest = await api(
    page,
    "GET",
    `/api/v1/stories/${storyId}/manifest?view=revision-live&mode=explore`,
  );
  assert.equal(overrideManifest.body.waitingScreen?.origin, "story");
  check(
    "story override uses visual slide editing, survives save/reload and takes precedence in the manifest",
  );
  await page
    .getByRole("dialog", { name: "Story waiting screen", exact: true })
    .getByRole("button", { name: "Close", exact: true })
    .last()
    .click();
  await page
    .getByRole("button", { name: "Use Atlas default", exact: true })
    .click();
  await expect
    .poll(
      async () => (await savedText(page, storyId)).includes("waitingScreen:"),
      { timeout: 30000 },
    )
    .toBe(false);
  const resetManifest = await api(
    page,
    "GET",
    `/api/v1/stories/${storyId}/manifest?view=revision-live&mode=explore`,
  );
  if (!storyOnly)
    assert.equal(resetManifest.body.waitingScreen?.origin, "default");
  check("removing the story override restores Atlas inheritance");
  if (!storyOnly) {
    await audienceWaiting(
      context,
      origin,
      storyId,
      "Back after a short break",
      false,
    );
    check(
      "a fresh hosted audience session renders the shared published waiting screen after override reset",
    );
  }
  await page
    .getByRole("dialog", { name: "Properties", exact: true })
    .getByRole("button", { name: "Close", exact: true })
    .last()
    .click();
  await storyProperties(false);
  assert.equal(
    await page
      .getByRole("button", { name: "Customize for this story", exact: true })
      .count(),
    0,
  );
  check("story read mode exposes no waiting-screen write action");
  assert.deepEqual(errors, []);
  check("no browser errors");
} catch (error) {
  if (activePage) {
    await activePage
      .screenshot({ path: join(out, "failure.png"), fullPage: true })
      .catch(() => {});
    writeFileSync(
      join(out, "failure-visible.txt"),
      await activePage
        .locator("body")
        .innerText()
        .catch(() => ""),
    );
    if (activeStoryId)
      writeFileSync(
        join(out, "failure-saved.md"),
        await savedText(activePage, activeStoryId).catch(() => ""),
      );
  }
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
