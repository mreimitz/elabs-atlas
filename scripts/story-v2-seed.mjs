#!/usr/bin/env node
/**
 * DG-411 deliverable A: seeds the acceptance story ("From nightly batch to streaming") on a
 * running hosted Atlas and prints its reader URL.
 *
 *   node scripts/story-v2-seed.mjs --origin http://localhost:6195 [--user alex]
 *
 * Signs in through the development sign-in with headless Playwright Chromium, seeds the starter
 * content when the corporate template is missing (administrator only), creates the diagrams, the
 * documents and the story in the user's Personal area, and prints the story's reader URL and the
 * server's own validation of it. Never drives the owner's Chrome.
 */
import { chromium } from "@playwright/test";
import { createAcceptanceStory } from "./tests/helpers/story-v2-acceptance.mjs";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
};
const origin = option("origin", null)?.replace(/\/$/, "");
const user = option("user", "alex");
if (!origin) {
  console.error(
    "Usage: node scripts/story-v2-seed.mjs --origin <url> [--user alex]",
  );
  process.exit(2);
}

/** The walks' fetch helper: CSRF token for writes, JSON answer with the status. */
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
      const text = await response.text();
      let parsed = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = text;
      }
      return { status: response.status, body: parsed };
    },
    { method, path, body },
  );
}

const browser = await chromium.launch();
try {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${origin}/#home`, { waitUntil: "domcontentloaded" });
  await page
    .getByRole("button", { name: /sign in/i })
    .click({ timeout: 120000 });
  await page.waitForURL(/\/api\/auth\/dev\/sign-in/, { timeout: 30000 });
  await page.getByRole("button", { name: new RegExp(user, "i") }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/api/"), {
    timeout: 30000,
  });
  await page
    .getByText(new RegExp(`Welcome, ${user}`, "i"))
    .waitFor({ timeout: 120000 });

  const starters = await api(page, "GET", "/api/v1/admin/starter-content");
  if (starters.status === 200) {
    const seeded = await api(page, "POST", "/api/v1/admin/starter-content");
    console.error(`starter content: ${seeded.status}`);
  } else
    console.error(
      `starter content not offered to ${user} (${starters.status})`,
    );

  const personal = await api(page, "GET", "/api/v1/personal");
  const folderId = personal.body?.root?.id;
  if (!folderId) throw new Error("No Personal area for this user.");
  const { storyId, documentIds, body } = await createAcceptanceStory({
    api,
    folderId,
    page,
  });
  // The server's own reading of the story: the create answer, the readiness report and the
  // manifest the reader page receives (title, routes, sections, scenes).
  const manifest = await api(
    page,
    "GET",
    `/api/v1/stories/${storyId}/manifest?view=revision-live`,
  );
  const readiness = await api(
    page,
    "GET",
    `/api/v1/stories/${storyId}/readiness?view=revision-live`,
  );
  const m = manifest.body ?? {};
  console.error(`manifest diagnostics: ${JSON.stringify(m.diagnostics)}`);
  console.error(`manifest route 0: ${JSON.stringify(m.routes?.[0])}`);
  console.error(
    `manifest scene kinds: ${(m.scenes ?? []).map((s) => `${s.id}:${s.type ?? s.kind}`).join(" ")}`,
  );
  console.error(
    `create answer keys: ${Object.keys(body ?? {}).join(", ")}; diagnostics: ${JSON.stringify(body?.diagnostics ?? body?.validation ?? null)}`,
  );
  console.error(
    `manifest ${manifest.status}: ${JSON.stringify({ keys: Object.keys(manifest.body ?? {}), scenes: m.scenes?.length, routes: m.routes?.length, sections: m.sections?.length })}`,
  );
  console.error(
    `readiness ${readiness.status}: ${JSON.stringify(readiness.body).slice(0, 2500)}`,
  );
  console.error(`documents: ${documentIds.join(", ")}`);
  console.log(`${origin}/#story/${storyId}`);
} finally {
  await browser.close();
}
