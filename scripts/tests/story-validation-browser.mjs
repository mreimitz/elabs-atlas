/**
 * DG-225 D4 browser proof of the slide editor's Validation tab, on its static harness
 * (tests/story-player/validation-harness/) served by a throwaway Vite server on port 5304 + the local testPortOffset
 * (override with ATLAS_VALIDATION_PORT). Writes nothing outside its evidence folder (default
 * `.local/review/story/DG-225-validation`, override with ATLAS_EVIDENCE); needs no database, no
 * `pnpm dev`.
 *
 * The save's diagnostics are the real save inspection's (content-compatibility.mjs
 * `inspectContent`, kind `story`) through the API's scoped projection, computed here in Node
 * and handed to the page, as the hosted editor receives them from the head revision.
 *
 * It proves, in Chromium, in light and dark, at 1280 px and 390 px:
 * - the pilot with an injected error (slide s-missing switched to a layout without its left and
 *   right regions) lists that error with its fix action, and nothing else;
 * - choosing an entry, by pointer or keyboard, selects its slide and region and reveals its line;
 * - applying the fix (moveRegion into the main area) changes only that slide's slot lines, keeps
 *   its layout, and the list clears; a row without a fix offers Show in Source;
 * - a fix the current text no longer allows shows its refusal and changes nothing;
 * - a reader sees the same list without a fix button, and choosing still selects;
 * - many entries with long text stay inside the panel, with no sideways scroll on a phone.
 *
 * Run: node scripts/tests/story-validation-browser.mjs
 */
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import assert from "node:assert/strict";
import { mkdir, readFile, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { mapScopedDiagnostic } from "../../server/managed/projections.mjs";
import { parseTemplate } from "../../server/managed/story-template.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { readTestFixture } from "./helpers/dialect-fixtures.mjs";
import { testPort } from "../../server/local-settings.mjs";
// The active organization pack's values (docs/organization-pack.md): its theme names, storage
// key and files, so the scenario runs against whichever pack the server serves.
const ORGANIZATION_PACK = loadOrganizationPack();
/** The pack's corporate story design (its starters folder); the scenario needs a pack that ships it. */
const CORPORATE_TEMPLATE = `${ORGANIZATION_PACK.files["starters.folder"]}/templates/corporate.story-template.yaml`;

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_VALIDATION_PORT ?? testPort(5304));
const out =
  process.env.ATLAS_EVIDENCE ??
  fileURLToPath(
    new URL("../../.local/review/story/DG-225-validation/", import.meta.url),
  );
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const pilot = await readTestFixture(
  "tests/fixtures/presentations/pilot-ai-analysis.md",
);
const { manifest } = parseTemplate(await readFile(CORPORATE_TEMPLATE, "utf8"));
// The server's own inspection with the build's content engine (its icon names), as the pack's
// checks compile its pilot (pack/<id>/checks/presentation-fixtures.test.mjs): the pack's pilot
// reads against the pack's design with the icons the server knows. Needs `pnpm build:managed`.
const adapter = createContentCompatibility();
/** What a save of `text` stores and the API returns for the head revision. */
async function saved(text) {
  const inspection = await adapter.inspectContent({
    kind: "story",
    yamlText: text,
    presentationTemplate: { manifest },
  });
  return { text, diagnostics: inspection.issues.map(mapScopedDiagnostic) };
}

const HEADER = "--- {#s-missing layout=title-2-content}";
const injected = pilot.replace(HEADER, "--- {#s-missing layout=title-content}");
assert.notEqual(injected, pilot);
const lineOf = (text, needle) =>
  text.slice(0, text.indexOf(needle)).split("\n").length;
const injectedSave = await saved(injected);
assert.ok(injectedSave.diagnostics.length > 0);

/** Many problems with long names on every slide, for the stress shots. */
function stressed() {
  let text = injected;
  let n = 0;
  text = text.replace(/^(--- \{#s-[^}]*\})$/gm, (header) => {
    n++;
    return `${header}\n::slot{name=an-extraordinarily-long-region-name-that-no-layout-has-${n}}\nText\n`;
  });
  return text;
}
const measuredLong = [
  {
    code: "L-201",
    severity: "error",
    stage: "measured",
    slide: "s-layer",
    region: "content",
    element: null,
    range: null,
    message:
      "Region content overflows its frame by 212 px: the cards, the quote and the closing paragraph together are taller than the region the layout gives them, so the last lines are cut off.",
  },
  {
    code: "L-203",
    severity: "warn",
    stage: "measured",
    slide: "s-value",
    region: "content",
    element: "c-rigid",
    range: null,
    message: "Card c-rigid is smaller than the template's minimum.",
  },
];

const server = await testViteServer({
  root,
  configFile: false,
  logLevel: "error",
  publicDir: `${root}public`,
  plugins: [atlasPack(), tailwindcss()],
  server: { host: "127.0.0.1", port, strictPort: true, hmr: false },
  optimizeDeps: {
    noDiscovery: false,
    entries: ["tests/story-player/validation-harness/index.html"],
  },
});
await server.listen();
const harnessUrl = `http://127.0.0.1:${port}/tests/story-player/validation-harness/index.html`;

const browser = await chromium.launch();
const note = (line) => console.log(`ok - ${line}`);

async function open({ width, theme, reader = false }) {
  const page = await browser.newPage({
    viewport: { width, height: width < 600 ? 844 : 800 },
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(`${harnessUrl}?theme=${theme}${reader ? "&reader=1" : ""}`);
  await page.waitForSelector('html[data-harness="ready"]', { timeout: 60000 });
  return { page, errors };
}

const call = (page, method, arg) =>
  page.evaluate(([method, arg]) => window.harness[method](arg), [method, arg]);
const entries = (page) =>
  page.$$eval('[data-slot="validation-entry"]', (list) =>
    list.map((li) => ({
      code: li.dataset.code,
      slide: li.dataset.slide,
      line: Number(li.dataset.line),
      fix:
        li.querySelector('[data-slot="validation-fix"]')?.textContent ?? null,
      source:
        li.querySelector('[data-slot="validation-show-source"]')?.textContent ??
        null,
      text: li.textContent,
    })),
  );
const waitEntries = (page, count) =>
  page.waitForFunction(
    (count) =>
      document.querySelectorAll('[data-slot="validation-entry"]').length ===
      count,
    count,
  );
const state = (page) =>
  page.$eval("[data-selection]", (el) => ({
    selection: el.dataset.selection,
    revealed: el.dataset.revealed,
  }));
const noSideways = (page) =>
  page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );
const shot = (page, name) =>
  page.screenshot({ path: `${out}${name}.png`, fullPage: true });

/** The injected story as the editor shows it after its save. */
async function loadInjected(page) {
  await call(page, "setSource", injected);
  await call(page, "setSaved", injectedSave);
  await waitEntries(page, 3);
}

// DG-365: the fix moves the text into the layout's main area (moveRegion) and the slide keeps the
// layout its author chose; a row with no fix offers Show in Source at its line instead.
const LABEL = "Move the text into the main area";
const SHOW = "Show in Source";
const expected = [
  ["L-003", "s-missing", lineOf(injected, "--- {#s-missing"), null, SHOW],
  ["L-003", "s-missing", lineOf(injected, "::slot{name=left}"), LABEL, null],
  ["L-003", "s-missing", lineOf(injected, "::slot{name=right}"), LABEL, null],
];

try {
  for (const theme of ["light", "dark"])
    for (const width of [1280, 390]) {
      const tag = `${theme}-${width}`;
      const { page, errors } = await open({ width, theme });
      await loadInjected(page);
      assert.deepEqual(
        (await entries(page)).map((e) => [
          e.code,
          e.slide,
          e.line,
          e.fix,
          e.source,
        ]),
        expected,
      );
      const third = (await entries(page))[1].text;
      assert.ok(
        third.includes(
          "This layout has no place for the text in the “left” area, so it is not shown.",
        ),
        third,
      );
      assert.doesNotMatch(third, /L-\d{3}|no region left|line \d/i, third);
      assert.ok(third.includes("Slide 3"), third);
      assert.ok(await noSideways(page), `${tag}: sideways scroll`);
      await shot(page, `injected-${tag}`);

      // Choosing an entry selects its slide and region and reveals its line.
      await page
        .locator('[data-slot="validation-entry"]')
        .nth(1)
        .locator("button")
        .first()
        .click();
      assert.deepEqual(await state(page), {
        selection: "s-missing|region|left",
        revealed: String(expected[1][2]),
      });
      assert.equal(
        await page
          .locator('[data-slot="validation-entry"]')
          .nth(1)
          .locator('button[aria-current="true"]')
          .count(),
        1,
      );
      await shot(page, `selected-${tag}`);

      // Applying the fix: the text moves into the main area (the left slot line goes, the right
      // slot line becomes blank), the slide keeps its layout, and the list clears.
      await page.locator('[data-slot="validation-fix"]').first().click();
      await waitEntries(page, 0);
      const after = await call(page, "source");
      const a = injected.split("\n");
      const leftAt = lineOf(injected, "::slot{name=left}") - 1;
      const rightAt = lineOf(injected, "::slot{name=right}") - 1;
      assert.equal(
        after,
        a
          .flatMap((line, i) =>
            i === leftAt ? [] : [i === rightAt ? "" : line],
          )
          .join("\n"),
      );
      assert.ok(after.includes("--- {#s-missing layout=title-content}"));
      assert.equal(await call(page, "edits"), 1);
      assert.equal(
        await page.getByText("No problems.", { exact: true }).count(),
        1,
      );
      await shot(page, `fixed-${tag}`);
      assert.deepEqual(errors, []);
      note(
        `${tag}: injected error listed with its fix; choose selects; fix moves the text and clears`,
      );

      // Stress: many entries with long text.
      await call(page, "setSaved", null);
      await call(page, "setMeasured", measuredLong);
      await call(page, "setSource", stressed());
      await page.waitForFunction(
        () =>
          document.querySelectorAll('[data-slot="validation-entry"]').length >
          10,
      );
      assert.ok(await noSideways(page), `${tag}: sideways scroll under stress`);
      const overflow = await page.$$eval(
        '[data-slot="validation-entry"]',
        (list) =>
          list.filter((li) => li.scrollWidth > li.clientWidth + 1).length,
      );
      assert.equal(overflow, 0, `${tag}: an entry overflows its row`);
      await shot(page, `stress-${tag}`);
      note(
        `${tag}: ${(await entries(page)).length} long entries stay inside the panel`,
      );
      await page.close();
    }

  // Keyboard: Tab reaches an entry, Enter chooses it.
  {
    const { page, errors } = await open({ width: 1280, theme: "light" });
    await loadInjected(page);
    const target = page
      .locator('[data-slot="validation-entry"]')
      .nth(2)
      .locator("button")
      .first();
    let reached = false;
    for (let i = 0; i < 12 && !reached; i++) {
      await page.keyboard.press("Tab");
      reached = await target.evaluate((el) => el === document.activeElement);
    }
    assert.ok(reached, "Tab does not reach the entry");
    await page.keyboard.press("Enter");
    assert.deepEqual(await state(page), {
      selection: "s-missing|region|right",
      revealed: String(expected[2][2]),
    });
    note(
      "keyboard: Tab reaches an entry, Enter selects its region and reveals its line",
    );

    // A fix offered for an older text refuses on the current one and changes nothing.
    await call(page, "freeze", true);
    const changed = injected.replace(
      "{#s-missing layout=title-content}",
      "{layout=title-content}",
    );
    await call(page, "setSource", changed);
    await page.waitForFunction(
      (text) => window.harness.source() === text,
      changed,
    );
    await page.locator('[data-slot="validation-fix"]').first().click();
    const refusal = page.locator('[data-slot="validation-refusal"]');
    await refusal.waitFor();
    assert.ok((await refusal.textContent()).length > 0);
    assert.equal(await call(page, "source"), changed);
    assert.equal(await call(page, "edits"), 0);
    await shot(page, "refusal-light-1280");
    assert.deepEqual(errors, []);
    note(`refusal: "${await refusal.textContent()}"; the source is unchanged`);
    await page.close();
  }

  // A reader: the same list, no fix button; choosing still selects.
  for (const theme of ["light", "dark"])
    for (const width of [1280, 390]) {
      const tag = `${theme}-${width}`;
      const { page, errors } = await open({ width, theme, reader: true });
      await loadInjected(page);
      assert.deepEqual(
        (await entries(page)).map((e) => [e.code, e.slide, e.line]),
        expected.map(([code, slide, line]) => [code, slide, line]),
      );
      assert.equal(
        await page.locator('[data-slot="validation-fix"]').count(),
        0,
      );
      assert.equal(
        await page.locator('[data-slot="validation-show-source"]').count(),
        0,
      );
      await page
        .locator('[data-slot="validation-entry"]')
        .first()
        .locator("button")
        .first()
        .click();
      assert.equal((await state(page)).selection, "s-missing|region|content");
      assert.equal(await call(page, "source"), injected);
      await shot(page, `reader-${tag}`);
      assert.deepEqual(errors, []);
      note(`reader ${tag}: list without fix buttons; choosing selects`);
      await page.close();
    }
  console.log(`evidence: ${out}`);
} finally {
  await browser.close();
  await server.close();
}
