/** Missing Monaco chunks must expose usable recovery in the actual hosted page. */
import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";

/** The active organization pack's stored theme names (`ATLAS_PACK`; the default pack when unset). */
const PACK = loadOrganizationPack({ log: null });
const LIGHT = PACK.manifest.theme.schemes.light;
const DARK = PACK.manifest.theme.schemes.dark;

export async function runSourceEditorRecoveryWalk(
  origin,
  { admin: page, api, check, shot, preferTheme },
) {
  const browser = page.context().browser();
  assert.ok(browser);
  const personal = await api(page, "GET", "/api/v1/personal");
  const original =
    "# Editor recovery {#s-recover}\n\nKeep this exact source.\n";
  const fixture = await api(page, "POST", "/api/v1/documents", {
    folderId: personal.body.root.id,
    title: `Source recovery ${Date.now()}`,
    kind: "doc",
    yaml: original,
    schemaVersion: "1",
    dependencySelections: [],
  });
  assert.equal(fixture.status, 201, JSON.stringify(fixture.body));
  for (const theme of [LIGHT, DARK]) {
    const context = await browser.newContext({
      storageState: await page.context().storageState(),
      viewport: { width: 1440, height: 900 },
    });
    const probe = await context.newPage();
    const blocked = [];
    const errors = [];
    probe.on("pageerror", (error) => errors.push(error.message));
    await probe.route(
      // Bootstrap imports Monaco's worker wrappers eagerly; only fail the lazy engine entry.
      (url) => /\/(?:monaco-editor|editor\.main[^/]*)\.js$/.test(url.pathname),
      async (route) => {
        blocked.push(route.request().url());
        await route.abort("failed");
      },
    );
    try {
      await probe.goto(`${origin}/#home`, { waitUntil: "domcontentloaded" });
      await preferTheme(probe, theme);
      await probe.goto(`${origin}/#m/doc/${fixture.body.id}`, {
        waitUntil: "domcontentloaded",
      });
      const edit = probe.getByRole("button", { name: "Edit", exact: true });
      const done = probe.getByRole("button", { name: "Done", exact: true });
      await expect(edit.or(done).first()).toBeVisible({ timeout: 60000 });
      if (await edit.isVisible()) await edit.click();
      await expect(done).toBeVisible();
      await probe
        .locator('[data-slot="document-view-controls"] [data-editor="source"]')
        .click();
      const failure = probe.locator('[data-slot="source-editor-unavailable"]');
      await expect(failure).toContainText("Source editor could not load", {
        timeout: 30000,
      });
      check(
        `Source editor recovery: catches a real chunk failure (${theme})`,
        blocked.length > 0 && errors.length === 0,
        errors.join("; "),
      );
      await failure
        .getByRole("button", { name: "Use plain text", exact: true })
        .click();
      const source = probe.locator('[data-slot="source-editor-plain-text"]');
      await expect(source).toHaveValue(original);
      const changed = `${original}\nRecovered editing works in ${theme}.\n`;
      await source.fill(changed);
      const savedText = async () => {
        const document = await api(
          probe,
          "GET",
          `/api/v1/documents/${fixture.body.id}`,
        );
        const revision = await api(
          probe,
          "GET",
          `/api/v1/documents/${fixture.body.id}/revisions/${document.body.headRevisionId}`,
        );
        return revision.body?.yaml;
      };
      await expect.poll(savedText, { timeout: 30000 }).toBe(changed);
      check(
        `Source editor recovery: plain-text edits save through the hosted writer (${theme})`,
        true,
      );
      await shot(probe, `source-editor-recovery-${theme}`);
      await source.fill(original);
      await expect.poll(savedText, { timeout: 30000 }).toBe(original);
      await done.click();
    } catch (error) {
      await shot(probe, `source-editor-recovery-failed-${theme}`);
      console.error(
        `Source editor recovery diagnostic (${theme}): ${probe.url()}\n${JSON.stringify({ blocked, errors })}\n${(await probe.locator("body").ariaSnapshot()).slice(0, 24000)}`,
      );
      throw error;
    } finally {
      await context.close();
    }
  }
}
