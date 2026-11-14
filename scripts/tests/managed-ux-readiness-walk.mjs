/** UX regressions exercised through the real hosted app, on an isolated database. */
import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";

/** The active organization pack's stored theme names (`ATLAS_PACK`; the default pack when unset). */
const PACK = loadOrganizationPack({ log: null });
const LIGHT = PACK.manifest.theme.schemes.light;
const DARK = PACK.manifest.theme.schemes.dark;

export async function runEnterpriseUxWalk(
  origin,
  { admin: page, api, check, verify, shot, preferTheme, fileMenu },
) {
  const named = (message) => `Enterprise UX: ${message}`;
  const personal = await api(page, "GET", "/api/v1/personal");
  check(named("has an authorized Personal area"), personal.status === 200);
  const created = await api(page, "POST", "/api/v1/documents", {
    folderId: personal.body.root.id,
    title: `UX editing ${Date.now()}`,
    kind: "doc",
    yaml: "# UX regression\n\nKeep this exact text through view changes.\n",
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(named("creates the editing fixture"), created.status === 201);

  // Create and approve our own fixture; administrator status confers no content bypass.
  const diagram = await api(page, "POST", "/api/v1/documents", {
    folderId: personal.body.root.id,
    title: `UX publication ${Date.now()}`,
    kind: "diagram",
    yaml: 'diagram: "1"\ntitle: Published UX proof\nnodes:\n  - {id: a, title: Approved architecture}\n',
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(named("creates its own publication fixture"), diagram.status === 201);
  const proposal = await api(page, "POST", "/api/v1/proposals", {
    targetDocumentId: diagram.body.id,
    submittedDocumentId: diagram.body.id,
    submittedRevisionId: diagram.body.headRevisionId,
    expectedPublicationId: null,
    summary: "An isolated publication viewport regression fixture.",
  });
  check(named("submits its own publication fixture"), proposal.status === 201);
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
      expectedPublicationId: null,
      submittedRevisionId: diagram.body.headRevisionId,
      comment: "Approve the isolated viewport fixture.",
    },
    { "If-Match": review.etag, "Idempotency-Key": randomUUID() },
  );
  check(named("approves its own publication fixture"), approved.status === 201);
  const document = await api(
    page,
    "GET",
    `/api/v1/documents/${diagram.body.id}`,
  );
  check(
    named("gets the exact publication"),
    Boolean(document.body?.publicationId),
  );
  const publicationUrl = `${origin}/#m/pub/${document.body.publicationId}`;
  const copy = await api(page, "POST", "/api/v1/copies", {
    sourcePublicationId: document.body.publicationId,
    title: `UX proposed copy ${Date.now()}`,
  });
  check(named("creates a genuine proposal copy"), copy.status === 201);
  const copyId = copy.body.documentId;

  for (const theme of [LIGHT, DARK]) {
    await preferTheme(page, theme);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(publicationUrl, { waitUntil: "domcontentloaded" });
    const publication = page.locator(
      '[data-slot="managed-publication-link"][data-problem="none"]',
    );
    await expect(publication).toBeVisible({ timeout: 60000 });
    await page.reload({ waitUntil: "domcontentloaded" });
    const drawing = publication.getByRole("tabpanel").first();
    await verify(
      named(`pinned diagram has a usable height after reload (${theme})`),
      async () => {
        await expect
          .poll(async () => (await drawing.boundingBox())?.height ?? 0, {
            timeout: 30000,
          })
          .toBeGreaterThan(200);
        await expect(drawing.locator("svg").first()).toBeVisible();
      },
    );
    await shot(page, `enterprise-publication-${theme}`);

    await page.goto(`${origin}/#m/doc/${copyId}`, {
      waitUntil: "domcontentloaded",
    });
    await fileMenu(page, "Suggest changes…");
    const suggestion = page.getByRole("dialog", {
      name: "Suggest changes",
      exact: true,
    });
    await expect(
      suggestion.locator('[data-slot="proposal-target"]'),
    ).toContainText(diagram.body.title);
    await suggestion
      .getByRole("button", { name: "Compare proposed changes", exact: true })
      .click();
    const comparison = page.getByRole("dialog", {
      name: "Compare proposed changes",
      exact: true,
    });
    await expect(comparison).toContainText(`Original: ${diagram.body.title}`);
    await verify(
      named(
        `pre-submit comparison renders the authorized publication and proposed head (${theme})`,
      ),
      () =>
        expect(comparison.locator(".monaco-diff-editor")).toBeVisible({
          timeout: 30000,
        }),
    );
    await shot(page, `enterprise-proposal-comparison-${theme}`);
    await comparison
      .getByRole("button", { name: "Close comparison", exact: true })
      .click();
    await expect(suggestion).toBeVisible();
    await suggestion
      .getByRole("button", { name: "Cancel", exact: true })
      .click();

    await page.goto(`${origin}/#home`, { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("button", { name: "New asset", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    const palette = page.getByRole("dialog", { name: "Command palette" });
    await palette.locator("[cmdk-input]").fill("New document");
    await palette
      .getByRole("option", { name: "New document", exact: true })
      .click();
    const create = page.getByRole("dialog", { name: "Create", exact: true });
    await verify(named(`New document selects Document (${theme})`), () =>
      expect(
        create.getByRole("radio", { name: "Document", exact: true }),
      ).toBeChecked(),
    );
    await expect(create.getByRole("textbox", { name: /^Name/ })).toBeVisible();
    await shot(page, `enterprise-new-document-${theme}`);
    await create.getByRole("button", { name: "Cancel", exact: true }).click();

    await page.goto(`${origin}/#m/doc/${created.body.id}`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.locator('[data-layout="result"]').click();
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await verify(
      named(`Edit restores a writing surface after Result only (${theme})`),
      () => expect(page.locator('[data-editor="visual"]')).toBeVisible(),
    );
    await expect(page.locator('[contenteditable="true"]').first()).toBeVisible({
      timeout: 30000,
    });
    const head = await api(page, "GET", `/api/v1/documents/${created.body.id}`);
    check(
      named(`view changes preserve the exact saved revision (${theme})`),
      head.body?.headRevisionId === created.body.headRevisionId,
    );
    await shot(page, `enterprise-document-edit-${theme}`);
    await page.getByRole("button", { name: "Done", exact: true }).click();

    for (const width of [390, 320]) {
      await page.goto(`${origin}/#home&collection=catalog`, {
        waitUntil: "domcontentloaded",
      });
      await page.setViewportSize({ width, height: 844 });
      const search = page.locator(
        '[data-slot="browser-toolbar-controls"] input[type="search"]',
      );
      await expect(search).toBeVisible({ timeout: 30000 });
      const box = await search.boundingBox();
      check(
        named(`library search fits at ${width}px (${theme})`),
        box && box.x >= 0 && box.x + box.width <= width && box.width >= 100,
        JSON.stringify(box),
      );
      await search.fill("Automate");
      await expect(search).toHaveValue("Automate");
      await shot(page, `enterprise-library-${width}-${theme}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${origin}/#m/design`, { waitUntil: "domcontentloaded" });
    await expect(page.locator("[data-design-area]")).toBeVisible({
      timeout: 30000,
    });
    check(
      named(`Design has one main landmark (${theme})`),
      (await page.getByRole("main").count()) === 1,
    );
    const tablist = page.getByRole("tablist", {
      name: "Open tabs",
      exact: true,
    });
    const tree = await tablist.ariaSnapshot();
    check(
      named(`open-tab list exposes its tabs (${theme})`),
      /tab "/.test(tree),
      tree,
    );
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await preferTheme(page, LIGHT);
}
