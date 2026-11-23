/** Real private-copy follow-up regression. The server's private-reference policy stays intact. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";

/** The active organization pack's stored theme names (`ATLAS_PACK`; the default pack when unset). */
const PACK = loadOrganizationPack({ log: null });
const LIGHT = PACK.manifest.theme.schemes.light;
const DARK = PACK.manifest.theme.schemes.dark;

export async function runPrivateFollowUpWalk(
  origin,
  { admin: page, api, check, shot, preferTheme, privateStoryId },
) {
  const named = (message) => `Private story follow-up: ${message}`;
  const personal = await api(page, "GET", "/api/v1/personal");
  assert.equal(personal.status, 200);
  const folderId = personal.body.root.id;
  let id = privateStoryId;
  if (!id) {
    const source = readFileSync(
      new URL(
        "../../tests/fixtures/stories/concept-data-to-decisions.md",
        import.meta.url,
      ),
      "utf8",
    );
    const created = await api(page, "POST", "/api/v1/stories", {
      folderId,
      title: `Private follow-up source ${Date.now()}`,
      yaml: source,
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const proposal = await api(page, "POST", "/api/v1/proposals", {
      targetDocumentId: created.body.id,
      submittedDocumentId: created.body.id,
      submittedRevisionId: created.body.headRevisionId,
      expectedPublicationId: null,
      summary: "Publish an isolated fixture to make a genuine editing copy.",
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
        expectedPublicationId: null,
        submittedRevisionId: created.body.headRevisionId,
        comment: "Approve the isolated follow-up fixture.",
      },
      { "If-Match": review.etag, "Idempotency-Key": randomUUID() },
    );
    assert.equal(approved.status, 201, JSON.stringify(approved.body));
    const published = await api(
      page,
      "GET",
      `/api/v1/documents/${created.body.id}`,
    );
    const copy = await api(page, "POST", "/api/v1/copies", {
      sourcePublicationId: published.body.publicationId,
      title: `Private follow-up copy ${Date.now()}`,
    });
    assert.equal(copy.status, 201, JSON.stringify(copy.body));
    id = copy.body.documentId ?? copy.body.document?.id ?? copy.body.id;
  }
  const copied = await api(page, "GET", `/api/v1/documents/${id}`);
  check(
    named("uses an actual private copy"),
    copied.body?.visibility === "private" &&
      copied.body?.publicationId === null &&
      Boolean(copied.body?.lineage),
  );
  const manifest = await api(
    page,
    "GET",
    `/api/v1/stories/${id}/manifest?view=revision-live`,
  );
  assert.equal(manifest.status, 200, JSON.stringify(manifest.body));
  const route = manifest.body.routes.find((r) => r.default);
  assert.ok(route?.stops?.[0]);

  for (const theme of [LIGHT, DARK]) {
    await preferTheme(page, theme);
    await page.setViewportSize({
      width: theme === LIGHT ? 1440 : 390,
      height: 900,
    });
    // The follow-up starts in the reader (DG-412, owner ruling 2026-11-22): the story's first
    // scene opens in Explore and the bar's More menu has "Create follow-up draft".
    await page.goto(`${origin}/#story/${id}/${route.stops[0]}`, {
      waitUntil: "domcontentloaded",
    });
    const reader = page.locator('[data-slot="explore-scene"]');
    await expect(reader).toBeVisible({ timeout: 60000 });
    const writes = [];
    const onRequest = (request) => {
      if (
        request.method() === "POST" &&
        new URL(request.url()).pathname === "/api/v1/documents"
      )
        writes.push(request);
    };
    page.on("request", onRequest);
    try {
      // Hosted, the reader's bar is the document bar: its More is the document's More menu.
      await page
        .locator(
          '[data-slot="diagram-toolbar"] [data-slot="document-file-menu"]',
        )
        .first()
        .click();
      const line = page.locator("[data-story-menu='follow-up']");
      await expect(line).toBeVisible({ timeout: 30000 });
      await line.click();
      const dialog = page.locator('[data-slot="story-follow-up-failed"]');
      await expect(dialog).toBeVisible({ timeout: 30000 });
      await expect(dialog).toContainText("Private stories cannot be embedded");
      check(
        named(`explains the private-source rule before any create (${theme})`),
        writes.length === 0,
      );
      const draft = await dialog
        .locator('[data-story-follow-up="draft"]')
        .inputValue();
      check(
        named(`retains the full original draft for copying (${theme})`),
        draft.includes(`::scene{ref=ws/${id} `) &&
          draft.includes(`#story/${id}/`),
      );
      await expect(
        dialog.locator('[data-slot="story-follow-up-retry"]'),
      ).toHaveCount(0);
      const [response] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.request().method() === "POST" &&
            new URL(r.url()).pathname === "/api/v1/documents",
          { timeout: 30000 },
        ),
        dialog
          .getByRole("button", { name: "Create draft with links", exact: true })
          .click(),
      ]);
      const body = await response.json();
      check(
        named(
          `creates one valid links-only draft after explicit choice (${theme})`,
        ),
        response.status() === 201 && writes.length === 1,
        JSON.stringify(body),
      );
      assert.equal(response.status(), 201, JSON.stringify(body));
      const document = await api(page, "GET", `/api/v1/documents/${body.id}`);
      const revision = await api(
        page,
        "GET",
        `/api/v1/documents/${body.id}/revisions/${document.body.headRevisionId}`,
      );
      const text = revision.body.yaml;
      check(
        named(
          `keeps the actual copy's deep links without private scene embeds (${theme})`,
        ),
        text.includes(`#story/${id}/`) &&
          !text.includes("::scene{") &&
          document.body.folderId === folderId,
      );
      const untouched = await api(page, "GET", `/api/v1/documents/${id}`);
      check(
        named(`does not change or publish the private story (${theme})`),
        untouched.body.headRevisionId === copied.body.headRevisionId &&
          untouched.body.visibility === "private" &&
          untouched.body.publicationId === null,
      );
      await expect(dialog).toHaveCount(0);
      await shot(page, `private-follow-up-${theme}`);
      const link = /\[Open in Explore\]\((#story\/[^)]+)\)/.exec(text)?.[1];
      assert.ok(link, "the saved draft has a covered-scene link");
      await page.goto(`${origin}/${link}`, { waitUntil: "domcontentloaded" });
      const scene = page.locator('[data-slot="explore-scene"]');
      await expect(scene).toBeVisible({ timeout: 60000 });
      const key = link
        .slice(`#story/${id}/`.length)
        .split("/")
        .map(decodeURIComponent)
        .join("/");
      await expect(scene).toHaveAttribute("data-scene", key);
      check(
        named(
          `the owner can open the saved link at its actual private scene (${theme})`,
        ),
        true,
      );
      await shot(page, `private-follow-up-link-${theme}`);
    } finally {
      page.off("request", onRequest);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await preferTheme(page, LIGHT);
}
