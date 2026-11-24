// DG-228 D4: the template UI in a real browser, on the harness tests/story-template-harness/
// served by a throwaway Vite server (port 5307 + the local testPortOffset). Every server answer the harness gives is first
// checked against the contract (managedValidator).
// - A2: a story whose own slides pin 1.0.0 and whose shared section's story pins 1.1.0 lists
//   both in Properties › Template; Compare draws each source's slides under its own version
//   beside the latest and marks the pilot's changed slides under 1.0.0 vs 1.1.0.
// - Follow latest, Pin and Switch template (by keyboard) edit only the template-version line.
// - The inbox groups a story's template entries; the migration row lists its 20 slides per
//   slide, scrolling inside.
// - A template proposal's Stories tab shows the stories under both versions, leaves out the
//   one the reviewer cannot read, and compares a story's slides.
// - Light and dark at 1280 and 390 px, no sideways scroll, no ids in what the page says.
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { managedValidator } from "./helpers/managed-ui-fixtures.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import * as F from "../../tests/story-template-harness/fixtures.mjs";
import { testFixturePath } from "./helpers/dialect-fixtures.mjs";
import { testPort } from "../../server/local-settings.mjs";
// The active organization pack's values (docs/organization-pack.md): its theme names, storage
// key and files, so the scenario runs against whichever pack the server serves.
const ORGANIZATION_PACK = loadOrganizationPack();
const THEME_NAMES = ORGANIZATION_PACK.manifest.theme.schemes;
/** A slide of `story` by id: its text up to the next slide line. */
const slideOf = (story, id) =>
  story.split(/^--- /m).find((part) => part.startsWith(`{#${id} `)) ?? "";
/** The `# ` title of slide `id` in `story`, as the fixture writes it. */
const titleOf = (story, id) => slideOf(story, id).match(/^# (.*)$/m)?.[1] ?? "";
/** `text` as a literal inside a regular expression. */
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_STORY_TEMPLATE_PORT ?? testPort(5307));
const shots = process.env.ATLAS_STORY_TEMPLATE_SHOTS ?? null;
if (shots) await mkdir(shots, { recursive: true });
const note = (line) => console.log(`ok - ${line}`);
let failed = false;
async function check(name, run) {
  try {
    await run();
    note(name);
  } catch (error) {
    failed = true;
    console.log(`not ok - ${name}\n${error.stack ?? error}`);
  }
}

const pilot = readFileSync(
  testFixturePath("tests/fixtures/presentations/pilot-ai-analysis.md"),
  "utf8",
);
/** The first five words of the pilot's cover title, read from the fixture (a pattern). */
const COVER_START = escapeRegExp(
  titleOf(pilot, "s-cover").split(" ").slice(0, 5).join(" "),
);
await check("every harness answer matches the contract", () => {
  const valid = (name, body) => {
    const validate = managedValidator(name);
    assert.ok(validate(body), `${name}: ${JSON.stringify(validate.errors)}`);
  };
  for (const panel of Object.values(F.panels))
    valid("StoryTemplatePanel", panel);
  valid("TemplateMigrationDetail", F.migrationDetail(pilot));
  for (const entry of F.inboxEntries(pilot)) valid("TemplateInboxEntry", entry);
  // The schema's InboxPage takes the template entries beside the others (DG-228 D3).
  valid("InboxPage", { items: F.inboxEntries(pilot), nextCursor: null });
  valid("TemplateProposalReview", F.proposalReview());
  assert.equal(
    F.migrationDetail(pilot).slides.length,
    21,
    "20 slides and the story",
  );
});

const server = await testViteServer({
  root,
  configFile: false,
  logLevel: "error",
  publicDir: `${root}public`,
  plugins: [atlasPack(), tailwindcss()],
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true,
    hmr: false,
    fs: { allow: [root, realpathSync(`${root}node_modules`)] },
  },
  optimizeDeps: {
    noDiscovery: false,
    entries: ["tests/story-template-harness/index.html"],
  },
});
await server.listen();
const harness = `http://127.0.0.1:${port}/tests/story-template-harness/index.html`;
const browser = await chromium.launch();

async function open(query, { width = 1280, height = 900 } = {}) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(`${harness}?${query}`);
  await page.waitForSelector("html[data-harness=ready]");
  return { page, errors, context };
}
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/;
async function plain(page) {
  const text = await page.evaluate(() => document.body.innerText);
  assert.doesNotMatch(text, UUID, "no ids in what the page says");
  const wide = await page.evaluate(
    () => document.scrollingElement.scrollWidth - window.innerWidth,
  );
  assert.ok(wide <= 0, `no sideways scroll (${wide} px)`);
}
const shot = async (page, name) => {
  if (!shots) return;
  // A dialog fades in: take the picture once every animation has finished.
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished)),
  );
  await page.screenshot({ path: `${shots}/${name}.png` });
};
const sources = (page) => page.locator('[data-slot="story-template-source"]');
const sourceRows = (page) =>
  sources(page).evaluateAll((rows) =>
    rows.map((row) => [row.dataset.mode, row.dataset.version]),
  );

async function openCompare(page) {
  await page.locator('[data-slot="story-template-compare"]').click();
  const dialog = page.locator('[data-slot="story-template-compare-dialog"]');
  await dialog.waitFor();
  await dialog
    .locator('[data-slot="template-compare-part"]')
    .first()
    .waitFor({ timeout: 60_000 });
  return dialog;
}
const partRows = (dialog) =>
  dialog
    .locator('[data-slot="template-compare-part"]')
    .evaluateAll((parts) =>
      parts.map((part) =>
        [...part.querySelectorAll('[data-slot="template-compare-slide"]')].map(
          (row) => [
            row.dataset.change,
            row.querySelector("span[title]")?.getAttribute("title"),
          ],
        ),
      ),
    );

try {
  await check(
    "A2: both sources show their own pinned version; the pages follow latest",
    async () => {
      const { page, errors, context } = await open("view=panel");
      await sources(page)
        .nth(1)
        .locator('[data-slot="story-template-version"]')
        .waitFor();
      await page.waitForFunction(
        () =>
          !document.querySelector(
            '[data-slot="story-template-source"] [role=status]',
          ),
      );
      assert.deepEqual(await sourceRows(page), [
        ["pinned", "1.0.0"],
        ["pinned", "1.1.0"],
      ]);
      const pages = page.locator('[data-slot="story-template-pages"]');
      assert.match(
        await pages.innerText(),
        /Opening and ending pages always follow the latest version/,
      );
      assert.equal(await pages.locator("button").count(), 0);
      assert.match(
        await sources(page).nth(0).innerText(),
        /Latest is 1\.1, a minor update\./,
      );
      assert.match(
        await sources(page).nth(0).innerText(),
        // The heading's row holds "Show more" when the newest summary is cut (newest-changes.tsx).
        /What changed\s+(?:Show more\s+)?1\.1\s+The cover/,
      );
      assert.equal(
        await sources(page)
          .nth(1)
          .locator('[data-slot="story-template-switch"]')
          .count(),
        0,
        "a shared section is pinned in its own story",
      );
      assert.equal(
        await page
          .locator('[data-slot="story-template-open"]')
          .first()
          .getAttribute("href"),
        `#m/doc/${F.TEMPLATE}`,
      );
      await plain(page);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

  await check(
    "Compare draws each source under its own version and marks the cover changed",
    async () => {
      const { page, errors, context } = await open("view=panel");
      const dialog = await openCompare(page);
      const [own, linked] = await partRows(dialog);
      const changed = own.filter(([change]) => change !== "unchanged");
      assert.ok(own.length >= 8, `the pilot's slides drawn (${own.length})`);
      assert.deepEqual(
        changed.map(([change, name]) => [change, name.split(" · ")[0]]),
        [["changed", "Slide 1"]],
        "only the cover-layout slide changed under 1.0.0 vs 1.1.0",
      );
      assert.ok(linked.length >= 2);
      assert.ok(
        linked.every(([change]) => change === "unchanged"),
        "the linked story is drawn under its own 1.1.0, the latest",
      );
      const reads = await page.evaluate(() => window.harness.reads);
      assert.ok(
        reads.includes(`contract ${F.PUB_10}`) &&
          reads.includes(`contract ${F.PUB_11}`),
      );
      assert.match(
        await dialog
          .locator('[data-slot="template-compare-summary"]')
          .innerText(),
        /1 of \d+ slides changed/,
      );
      for (const width of [1280, 390])
        for (const theme of ["light", "dark"]) {
          await page.setViewportSize({ width, height: 900 });
          await page.evaluate(
            ([t, name]) => {
              document.documentElement.dataset.theme = name;
              document.documentElement.dataset.colorScheme = t;
            },
            [theme, THEME_NAMES[theme]],
          );
          await dialog.getByRole("tab", { name: "Side by side" }).click();
          await shot(page, `compare-side-${theme}-${width}`);
          await dialog.getByRole("tab", { name: "Changed only" }).click();
          await shot(page, `compare-changed-${theme}-${width}`);
        }
      const onlyChanged = await partRows(dialog);
      assert.equal(
        onlyChanged[0].length,
        1,
        "Changed only lists the one changed slide",
      );
      assert.equal(onlyChanged[1].length, 0);
      // DG-329 P44: among several sources, a source with no change still says so in its own words;
      // the way to Side by side is for a story of one source only.
      assert.equal(
        await dialog
          .locator('[data-slot="template-compare-part"]')
          .nth(1)
          .getByText("No slide changed.", { exact: true })
          .count(),
        1,
      );
      assert.equal(
        await dialog.locator('[data-slot="template-compare-show-all"]').count(),
        0,
      );
      await dialog.getByRole("tab", { name: "Overlay" }).click();
      assert.ok(
        (await dialog
          .locator('[data-slot="template-compare-overlay"]')
          .count()) >= 1,
      );
      await plain(page);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

  await check(
    "Follow latest, Pin and Switch (by keyboard) edit only the template-version line",
    async () => {
      const { page, errors, context } = await open("view=panel");
      const original = await page.evaluate(() => window.harness.text());
      const own = sources(page).nth(0);
      await own.getByRole("radio", { name: "Follow latest" }).waitFor();
      await own.getByRole("radio", { name: "Follow latest" }).click();
      let edit = await page.evaluate(() => window.harness.edits.at(-1));
      assert.equal(edit, original.replace("template-version: 1.0.0\n", ""));
      assert.deepEqual((await sourceRows(page))[0], ["latest", "1.1.0"]);
      await own.getByRole("radio", { name: /^Pin / }).click();
      edit = await page.evaluate(() => window.harness.edits.at(-1));
      assert.equal(
        edit,
        original.replace("template-version: 1.0.0", "template-version: 1.1.0"),
      );
      await own.locator('[data-slot="story-template-switch"]').focus();
      await page.keyboard.press("Enter");
      // The version list opens focused on the checked version; then a key moves from there.
      await page
        .locator('[role="option"][data-state="checked"]:focus')
        .waitFor();
      await page.getByRole("option", { name: / 1\.0$/ }).focus();
      await page.keyboard.press("Enter");
      edit = await page.evaluate(() => window.harness.edits.at(-1));
      assert.equal(edit, original, "back to the original bytes");
      assert.deepEqual((await sourceRows(page))[0], ["pinned", "1.0.0"]);
      assert.deepEqual(errors, []);
      await context.close();
      const readerView = await open("view=panel&reader=1");
      await sources(readerView.page)
        .nth(1)
        .locator('[data-slot="story-template-version"]')
        .waitFor();
      assert.equal(
        await readerView.page
          .locator(
            '[data-slot="story-template-versions"], [data-slot="design-switch"], [data-slot="story-template-switch"]',
          )
          .count(),
        0,
        "a reader cannot pin",
      );
      await readerView.context.close();
    },
  );

  await check(
    "the inbox groups a story's template entries and lists the migration's 20 slides",
    async () => {
      const { page, errors, context } = await open("view=inbox");
      const groups = page.locator('[data-slot="managed-inbox-group"]');
      await groups.first().waitFor();
      assert.equal(await groups.count(), 2);
      assert.equal(
        await groups
          .nth(0)
          .locator('[data-slot="managed-inbox-entry"]')
          .count(),
        2,
      );
      const toggle = page.locator('[data-slot="managed-inbox-slides-toggle"]');
      assert.equal(await toggle.innerText(), "Show the 20 slides");
      await toggle.click();
      const slides = page.locator('[data-slot="managed-inbox-slide"]');
      await slides.first().waitFor();
      assert.equal(await slides.count(), 21);
      const labels = await slides.evaluateAll((rows) =>
        rows.map((row) => row.querySelector("span").textContent),
      );
      assert.equal(labels[0], "The story as a whole");
      assert.match(labels[1], new RegExp(`^Slide 1 · ${COVER_START}`));
      assert.match(labels[20], /^Slide 20 · Extra slide 5$/);
      assert.ok(
        labels.every((label) => !/s-[a-z]/.test(label)),
        "no slide ids",
      );
      const list = page.locator('[data-slot="managed-inbox-slides"]');
      assert.ok(
        await list.evaluate((el) => el.scrollHeight > el.clientHeight),
        "the list scrolls inside",
      );
      const detail = F.migrationDetail(pilot);
      const shown = detail.slides.reduce((n, g) => n + g.diagnostics.length, 0);
      assert.match(
        await list.innerText(),
        new RegExp(`Showing ${shown} of ${detail.diagnosticTotal} problems\\.`),
      );
      await plain(page);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

  await check(
    "the proposal's Stories tab shows the stories under both versions, one left out",
    async () => {
      const { page, errors, context } = await open("view=review");
      const stories = page.locator('[data-slot="template-review-story"]');
      await stories.first().waitFor();
      assert.equal(
        await stories.count(),
        2,
        "the story the reviewer cannot read is left out",
      );
      assert.match(
        await page.locator('[data-slot="template-review"] h3').innerText(),
        /Each story checked under 1\.0\.0 and under the proposed 1\.1\.0, a minor update\./,
      );
      const first = await stories.nth(0).innerText();
      assert.match(first, /Under 1\.0\.0\s+No problems\./);
      assert.match(
        first,
        /Under the proposed 1\.1\.0\s+1 problem on 1 slide\./,
      );
      assert.match(first, new RegExp(`Slide 1 · ${COVER_START}`));
      assert.match(await stories.nth(1).innerText(), /Pinned/);
      const compare = stories
        .nth(0)
        .locator('[data-slot="template-review-compare"]');
      await compare.waitFor();
      await compare.click();
      const dialog = page.locator(
        '[data-slot="template-review-compare-dialog"]',
      );
      await dialog
        .locator('[data-slot="template-compare-part"]')
        .first()
        .waitFor({ timeout: 60_000 });
      const [rows] = await partRows(dialog);
      assert.deepEqual(
        rows
          .filter(([c]) => c !== "unchanged")
          .map(([c, n]) => [c, n.split(" · ")[0]]),
        [["changed", "Slide 1"]],
      );
      assert.ok(
        (await page.evaluate(() => window.harness.reads)).includes(
          "proposal contract",
        ),
      );
      await plain(page);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

  await check(
    "light and dark at 1280 and 390 without sideways scroll (screenshots)",
    async () => {
      for (const width of [1280, 390])
        for (const theme of ["light", "dark"]) {
          const height = width === 390 ? 844 : 900;
          const panel = await open(`view=panel&theme=${theme}`, {
            width,
            height,
          });
          await sources(panel.page)
            .nth(1)
            .locator('[data-slot="story-template-version"]')
            .waitFor();
          await plain(panel.page);
          await shot(panel.page, `panel-${theme}-${width}`);
          await panel.context.close();
          const inbox = await open(`view=inbox&theme=${theme}`, {
            width,
            height,
          });
          await inbox.page
            .locator('[data-slot="managed-inbox-slides-toggle"]')
            .click();
          await inbox.page
            .locator('[data-slot="managed-inbox-slide"]')
            .first()
            .waitFor();
          await plain(inbox.page);
          await shot(inbox.page, `inbox-${theme}-${width}`);
          await inbox.context.close();
          const review = await open(`view=review&theme=${theme}`, {
            width,
            height,
          });
          await review.page
            .locator('[data-slot="template-review-compare"]')
            .first()
            .waitFor();
          await plain(review.page);
          await shot(review.page, `review-${theme}-${width}`);
          await review.context.close();
        }
    },
  );
} finally {
  await browser.close();
  await server.close();
}
if (failed) process.exit(1);
