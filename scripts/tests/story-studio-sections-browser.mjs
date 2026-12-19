// DG-294 reusable sections in the studio, in a real browser, on the harness
// tests/story-player/studio-harness/sections.html served by a throwaway Vite server (port 5341 + the local testPortOffset,
// ATLAS_STORY_SECTIONS_PORT). The library is the harness's fixture `SectionLibrary`.
//
// - Criterion 1 (boundary): in the pilot, a connected set with one internal branch and two exits
//   becomes a section, the shared fixture's bytes; a selection with a part linked to none of the
//   rest is refused with that part named by its title.
// - Criterion 2 (insert): the section is found by title and by owner, previewed (the original
//   successor named as where it continues, `done`), inserted between two connected scenes with
//   the shared fixture's bytes; Cancel leaves the source byte-identical.
// - Criterion 4 (inputs): a text and an asset-reference input set per instance, the fixtures'
//   bytes; a required input left empty marks the instance incomplete with the field named.
// - Criterion 9 / 11 (studio): an unavailable source is a neutral state, a restricted one
//   "Content unavailable" and nothing else, never its title: not on the card, its edges, the
//   panel or its outline row.
// - Naming (owner decision 2026-11-07): "Shared section" on the card, outline row, panel,
//   chooser kind, Insert and Make; exits said as phrases, an unmapped one by what presenting does.
// - Recovery (failure row "source withdrawn or deleted"): an editor gets Replace…, Remove and
//   Keep as unavailable together, in the panel and on a phone in a sheet; Remove asks first and
//   equals removeSection (the section-host.md fixture), Replace goes through the picker and
//   equals replaceSection, Keep writes nothing; a read-only person sees none of them.
// - Criterion 12 (UI): Make a copy asks first, saying updates stop; Cancel writes nothing.
// - Keyboard: an exit is mapped and a section chosen without a pointer; Make shared section from
//   its button to the confirm without a pointer. Empty picker. Phone 360: inputs editable in a
//   bottom sheet, internals read only, no sideways scroll. Reduced motion.
// - ATLAS_STORY_SECTIONS_SHOTS=<dir> saves the review set.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { chromium } from "@playwright/test";
import { testViteServer } from "./helpers/vite-server.mjs";
import { readTestFixture } from "./helpers/dialect-fixtures.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_STORY_SECTIONS_PORT ?? testPort(5341));
const shots = process.env.ATLAS_STORY_SECTIONS_SHOTS ?? null;
if (shots) await mkdir(shots, { recursive: true });
// Base story fixtures, and the organization's sectioned pilot from the active pack's checks.
const fixture = (name) => readTestFixture(`tests/fixtures/stories/${name}`);
/** The s-layer scene's title in the sections pilot, without its highlight marks (fixture text). */
const SECTIONS_LAYER_TITLE = (
  (await fixture("sections/pilot-sections.md"))
    .split(/^--- /m)
    .find((part) => part.startsWith("{#s-layer "))
    ?.match(/^# (.*)$/m)?.[1] ?? ""
).replaceAll("==", "");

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
    entries: ["tests/story-player/studio-harness/sections.html"],
  },
});
await server.listen();
const harness = `http://127.0.0.1:${port}/tests/story-player/studio-harness/sections.html`;
const browser = await chromium.launch();
let failed = false;

async function open({
  width = 1280,
  height = 860,
  query = "",
  reducedMotion = "no-preference",
} = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(`${harness}?${query}`, { timeout: 120_000 });
  await page.waitForSelector("html[data-harness=ready]");
  await page.waitForSelector('[data-slot="story-studio"]');
  await page.waitForTimeout(500);
  return { page, errors, context };
}

async function check(name, run) {
  try {
    await run();
    console.log(`ok - ${name}`);
  } catch (error) {
    failed = true;
    console.log(`not ok - ${name}\n  ${error?.stack ?? error}`);
  }
}

async function shot(page, name) {
  if (!shots) return;
  // Let a dialog finish opening, so the picture is not of its fade.
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${shots}/${name}.png` });
}

const text = (page) => page.evaluate(() => window.harness.text());
const edits = (page) => page.evaluate(() => window.harness.edits.length);
const recorded = (page) => page.evaluate(() => window.harness.operations);
const chooser = (page) => page.locator('[data-slot="studio-chooser"]');
const panel = (page) => page.locator('[data-slot="studio-panel"]');
const card = (page, id) =>
  page.locator(`[data-slot="studio-section-card"][data-section-id="${id}"]`);

async function addAfter(page, id) {
  const row = page.locator(`[data-outline-id="${id}"]`);
  if ((await row.getAttribute("data-selected")) === null) await row.click();
  await row.locator('[data-slot="studio-outline-more"]').click();
  await page
    .locator(
      '[data-slot="studio-outline-actions"] [data-slot="studio-outline-add"]',
    )
    .click();
  await chooser(page).waitFor();
}

const sectionRow = (page, title) =>
  chooser(page)
    .locator('[data-slot="chooser-sections"] [role="treeitem"]')
    .filter({ hasText: title });

await check(
  "criterion 1: a connected set becomes a section; a disconnected part is refused, named",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=pilot&select=s-missing",
    });
    const makeButton = panel(page).locator('[data-slot="section-make"]');
    assert.equal((await makeButton.innerText()).trim(), "Make shared section…");
    await makeButton.click();
    const dialog = page.locator('[data-slot="section-make-dialog"]');
    await dialog.waitFor();
    assert.match(
      await dialog.getByRole("heading").first().innerText(),
      /^Make shared section$/,
    );
    const scenes = dialog.locator('[data-slot="section-make-scenes"]');
    const tick = (title) =>
      scenes
        .locator('[role="treeitem"]')
        .filter({ hasText: title })
        .first()
        .click();
    await tick(SECTIONS_LAYER_TITLE);
    await tick("Your trusted intelligence layer");
    await tick("Unmatched performance");
    const island = dialog.locator('[data-slot="section-island"]');
    await island.waitFor();
    assert.match(await island.innerText(), /Unmatched performance/);
    assert.equal(
      await dialog.locator('[data-slot="section-make-confirm"]').isDisabled(),
      true,
      "refused while a part is linked to none of the rest",
    );
    await shot(page, "make-island-light");
    await tick("Unmatched performance");
    await island.waitFor({ state: "detached" });
    await tick("Better reasoning & insight");
    await dialog
      .locator('[data-slot="section-make-title"]')
      .fill("Why a semantic layer");
    const out = dialog.locator('[data-slot="section-links-out"]');
    const cost = out.locator('[data-connection="cn-cost"]');
    await cost.locator('[data-decision="exit"]').click();
    await cost.locator('[data-slot="section-exit-name"]').fill("deep");
    assert.equal(
      await out
        .locator('[data-connection="cn-different"] [data-decision="leave"]')
        .getAttribute("data-state"),
      "on",
    );
    await dialog
      .getByLabel("Purpose")
      .fill("Show why AI needs a governed layer");
    await dialog.getByLabel("Audience").fill("Data leaders");
    await dialog.getByLabel("Minutes").fill("6");
    const add = dialog.locator('[data-slot="section-add-input"]');
    await add.click();
    await add.click();
    const rows = dialog.locator('[data-slot="section-make-input"]');
    await rows.nth(0).getByLabel("Name", { exact: true }).fill("customer");
    await rows
      .nth(0)
      .getByLabel("Label", { exact: true })
      .fill("Customer name");
    await rows.nth(0).getByRole("switch").click();
    await rows.nth(1).getByLabel("Name", { exact: true }).fill("estate");
    await rows.nth(1).getByLabel("Label", { exact: true }).fill("Their estate");
    await rows.nth(1).getByRole("radio", { name: "Asset reference" }).click();
    await shot(page, "make-ready-light");
    await dialog.locator('[data-slot="section-make-confirm"]').click();
    await dialog.waitFor({ state: "detached" });
    const expected = (await fixture("edits/section-created.md")).replaceAll(
      "se-layer",
      "se-new",
    );
    assert.equal(await text(page), expected, "the shared fixture's bytes");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "keyboard: Make shared section from its button to the confirm without a pointer",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=pilot&select=s-missing",
    });
    const before = await text(page);
    await panel(page).locator('[data-slot="section-make"]').focus();
    await page.keyboard.press("Enter");
    const dialog = page.locator('[data-slot="section-make-dialog"]');
    await dialog.waitFor();
    const focused = () =>
      page.evaluate(() => ({
        slot: document.activeElement?.getAttribute("data-slot") ?? null,
        role: document.activeElement?.getAttribute("role") ?? null,
        text: document.activeElement?.textContent ?? "",
        inDialog: Boolean(
          document.activeElement?.closest('[data-slot="section-make-dialog"]'),
        ),
      }));
    // Focus starts inside the dialog; Tab reaches the name, then the scenes.
    for (
      let i = 0;
      i < 6 && (await focused()).slot !== "section-make-title";
      i++
    )
      await page.keyboard.press("Tab");
    assert.equal((await focused()).slot, "section-make-title");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Why a layer");
    await page.keyboard.press("Tab");
    assert.equal((await focused()).role, "treeitem", "Tab reaches the scenes");
    for (
      let i = 0;
      i < 15 &&
      !/trusted intelligence layer for AI/.test((await focused()).text);
      i++
    )
      await page.keyboard.press("ArrowDown");
    assert.match((await focused()).text, /trusted intelligence layer for AI/);
    await page.keyboard.press("Space");
    await dialog
      .locator('[data-slot="section-entry"]')
      .filter({ hasText: "2 stops in its sequence" })
      .waitFor();
    await shot(page, "make-keyboard-light");
    const confirm = dialog.locator('[data-slot="section-make-confirm"]');
    for (
      let i = 0;
      i < 40 && (await focused()).slot !== "section-make-confirm";
      i++
    ) {
      await page.keyboard.press("Tab");
      assert.ok((await focused()).inDialog, "focus stays in the dialog");
    }
    assert.equal((await focused()).slot, "section-make-confirm");
    assert.equal(await confirm.isDisabled(), false);
    await page.keyboard.press("Enter");
    await dialog.waitFor({ state: "detached" });
    const ops = (await recorded(page)).at(-1);
    assert.equal(ops[0].op, "createReusableSection");
    assert.deepEqual(ops[0].members, ["s-missing", "s-layer"]);
    assert.equal(ops[0].title, "Why a layer");
    const expected = await page.evaluate(
      ([t, o]) => window.harness.replayOn(t, o).text,
      [before, ops],
    );
    assert.equal(await text(page), expected, "byte-identical to the operation");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "criterion 2: found by title and owner, previewed, inserted; Cancel is byte-identical",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=host" });
    const initial = await text(page);
    await addAfter(page, "s-open");
    const kinds = chooser(page).locator(
      '[data-slot="chooser-kinds"] [data-kind]',
    );
    assert.equal(
      (await chooser(page).locator('[data-kind="reuse"]').innerText()).trim(),
      "Shared section",
    );
    // The kinds as an even grid, three to a row: no option left alone on a row of its own (five
    // kinds, or six with DG-612's Existing stop where the route can take one).
    const boxes = await kinds.evaluateAll((all) =>
      all.map((k) => {
        const r = k.getBoundingClientRect();
        return { top: Math.round(r.top), width: Math.round(r.width) };
      }),
    );
    const rows = [...new Set(boxes.map((b) => b.top))];
    const perRow = rows.map((top) => boxes.filter((b) => b.top === top).length);
    assert.ok(
      perRow.slice(0, -1).every((n) => n === 3) && perRow.at(-1) >= 2,
      `three to a row: ${JSON.stringify(boxes)}`,
    );
    assert.equal(
      new Set(boxes.map((b) => b.width)).size,
      1,
      `equal cells: ${JSON.stringify(boxes)}`,
    );
    await chooser(page).locator('[data-kind="reuse"]').click();
    const results = chooser(page).locator('[data-slot="chooser-sections"]');
    await results.waitFor();
    const listed = await results.innerText();
    assert.match(
      listed,
      /Content unavailable/,
      "a restricted section is a placeholder",
    );
    assert.equal(
      await sectionRow(page, "Content unavailable").getAttribute(
        "aria-disabled",
      ),
      "true",
    );
    assert.doesNotMatch(
      (await sectionRow(page, "Content unavailable").getAttribute(
        "data-tree-id",
      )) ?? "",
      /board|se-board/,
      "a restricted row's key names nothing of the section",
    );
    const search = chooser(page).locator('[data-slot="chooser-reuse-search"]');
    await search.fill("Dana");
    await sectionRow(page, "Governance").waitFor();
    assert.equal(await sectionRow(page, "Customer brief").count(), 0);
    await search.fill("Governance");
    await sectionRow(page, "Governance").click();
    const preview = chooser(page).locator(
      '[data-slot="chooser-section-preview"]',
    );
    await preview.waitFor();
    const completion = await preview
      .locator('[data-slot="chooser-completion"]')
      .innerText();
    assert.match(
      completion,
      /continues to “Between the sections”\.$/,
      "the original successor is the completion destination",
    );
    assert.doesNotMatch(completion, /done/, "no exit id in the sentence");
    const deep = preview.locator(
      '[data-slot="chooser-exit"][data-exit="deep"]',
    );
    assert.equal(
      (await deep.locator("label").innerText()).trim(),
      "If it leaves at “Deep”",
    );
    assert.match(
      await deep.locator('button[role="combobox"]').innerText(),
      /Not offered when presenting/,
      "an unmapped exit says what presenting does",
    );
    assert.equal(
      (
        await chooser(page).locator('[data-slot="chooser-add"]').innerText()
      ).trim(),
      "Insert shared section",
    );
    const owner = sectionRow(page, "Governance").locator(
      '[data-slot="chooser-section-owner"]',
    );
    assert.match(await owner.innerText(), /Dana Reyes/);
    assert.equal(
      await owner.locator('[data-slot="person-avatar"]').count(),
      1,
      "the owner with the shared avatar",
    );
    await shot(page, "insert-preview-light");
    await page.keyboard.press("Escape");
    await chooser(page).waitFor({ state: "detached" });
    assert.equal(await edits(page), 0, "Cancel wrote nothing");
    assert.equal(await text(page), initial, "byte-identical after Cancel");
    await addAfter(page, "s-open");
    await chooser(page).locator('[data-kind="reuse"]').click();
    await sectionRow(page, "Governance").click();
    await chooser(page).locator('[data-slot="chooser-add"]').click();
    await chooser(page).waitFor({ state: "detached" });
    const expected = (await fixture("edits/section-inserted.md")).replaceAll(
      "in-gov",
      "in-new",
    );
    assert.equal(await text(page), expected, "the shared fixture's bytes");
    const placed = card(page, "in-new");
    await placed.waitFor();
    assert.equal(await placed.getAttribute("data-source-state"), "available");
    assert.match(await placed.innerText(), /Governance/);
    assert.equal(
      await placed.locator('[data-slot="studio-section-expand"]').count(),
      0,
      "a shared section never expands into editable internals",
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "keyboard: a section chosen and an exit mapped without a pointer",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=host" });
    await addAfter(page, "s-open");
    await chooser(page).locator('[data-kind="reuse"]').focus();
    await page.keyboard.press("Enter");
    const search = chooser(page).locator('[data-slot="chooser-reuse-search"]');
    await search.waitFor();
    await search.focus();
    await page.keyboard.type("Governance");
    await sectionRow(page, "Governance").waitFor();
    await page.keyboard.press("Tab");
    for (let i = 0; i < 3; i++) {
      const focused = await page.evaluate(() =>
        document.activeElement?.getAttribute("role"),
      );
      if (focused === "treeitem") break;
      await page.keyboard.press("Tab");
    }
    await page.keyboard.press("Enter");
    const exit = chooser(page).locator(
      '[data-slot="chooser-exit"][data-exit="deep"] button[role="combobox"]',
    );
    await exit.waitFor();
    await exit.focus();
    await shot(page, "insert-keyboard-focus-light");
    await page.keyboard.press("Enter");
    const option = page.getByRole("option", { name: "Live demo" });
    await option.waitFor();
    await option.focus();
    await page.keyboard.press("Enter");
    assert.match(await exit.innerText(), /Live demo/);
    await chooser(page).locator('[data-slot="chooser-add"]').focus();
    await page.keyboard.press("Enter");
    await chooser(page).waitFor({ state: "detached" });
    const ops = (await recorded(page)).at(-1);
    const expected = await page.evaluate(
      (o) => window.harness.replay(o).text,
      ops,
    );
    assert.equal(
      await text(page),
      expected,
      "byte-identical to the operations",
    );
    assert.match(await text(page), /deep: s-live/);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check("empty picker names no inaccessible section", async () => {
  const { page, errors, context } = await open({
    query: "fixture=host&library=empty",
  });
  await addAfter(page, "s-open");
  await chooser(page).locator('[data-kind="reuse"]').click();
  const empty = chooser(page).locator('[data-slot="chooser-reuse-empty"]');
  await empty.waitFor();
  assert.equal(
    (await empty.innerText()).trim(),
    "No shared sections you can read yet",
  );
  await shot(page, "picker-empty-light");
  assert.deepEqual(errors, []);
  await context.close();
});

await check(
  "criterion 4: text and asset inputs per instance; an empty required one is named",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=brief&select=in-brief",
    });
    const instance = panel(page).locator('[data-slot="section-instance"]');
    await instance.waitFor();
    assert.match(
      await instance.locator('[data-slot="section-incomplete"]').innerText(),
      /Customer name is required/,
    );
    assert.match(
      await card(page, "in-brief")
        .locator('[data-slot="section-card-inputs"]')
        .innerText(),
      /Incomplete: Customer name/,
    );
    assert.match(
      await instance.locator('[data-slot="section-owner"]').innerText(),
      /Sam Okafor/,
    );
    const link = instance.locator('[data-slot="section-open-source"]');
    assert.equal(await link.getAttribute("target"), "_blank");
    assert.match(await link.getAttribute("rel"), /noopener/);
    const internals = instance.locator('[data-slot="section-internals"]');
    assert.equal(
      await internals.locator("input, textarea").count(),
      0,
      "internals are read only",
    );
    await shot(page, "instance-incomplete-light");
    const customer = instance.locator('[data-input="customer"] input');
    await customer.fill("Acme Retail");
    await customer.press("Enter");
    assert.equal(
      await text(page),
      await fixture("edits/section-brief-customer.md"),
    );
    // The asset input is a picker over the Atlas assets; a typed reference is the fallback.
    const logo = instance.locator('[data-input="logo"] [data-asset-picker]');
    await logo.click();
    const offered = page.locator('[data-slot="combobox-content"]');
    await offered.waitFor();
    assert.deepEqual(
      (await offered.getByRole("option").allInnerTexts()).map((t) => t.trim()),
      ["Acme logo"],
      "readable assets by title; a restricted one is not offered",
    );
    await page.keyboard.type("picture");
    await offered.locator('[data-slot="combobox-custom-value"]').waitFor();
    await page.keyboard.press("Enter");
    await instance.locator('[data-slot="section-input-invalid"]').waitFor();
    assert.equal(await edits(page), 1, "an invalid reference writes nothing");
    await logo.click();
    await offered.getByRole("combobox").fill("");
    await offered.getByRole("option", { name: "Acme logo" }).click();
    assert.equal(
      await text(page),
      await fixture("edits/section-brief-inputs.md"),
    );
    assert.match(await logo.innerText(), /Acme logo/);
    await instance
      .locator('[data-slot="section-incomplete"]')
      .waitFor({ state: "detached" });
    await shot(page, "instance-complete-light");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "a typed ws/ reference is written as typed; a read-only picker offers no hint",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=brief&select=in-brief",
    });
    const instance = panel(page).locator('[data-slot="section-instance"]');
    await instance.waitFor();
    const customer = instance.locator('[data-input="customer"] input');
    await customer.fill("Acme Retail");
    await customer.press("Enter");
    await instance.locator('[data-input="logo"] [data-asset-picker]').click();
    const offered = page.locator('[data-slot="combobox-content"]');
    await offered.waitFor();
    await page.keyboard.type("ws/assets/acme-logo.png");
    await offered.locator('[data-slot="combobox-custom-value"]').click();
    assert.equal(
      await text(page),
      await fixture("edits/section-brief-inputs.md"),
    );
    assert.deepEqual(errors, []);
    await context.close();
    const reader = await open({
      query: "fixture=brief&select=in-brief&readonly=1",
    });
    const field = panel(reader.page).locator(
      '[data-slot="section-instance"] [data-input="logo"]',
    );
    await field.waitFor();
    assert.equal(await field.locator("[data-asset-picker]").isDisabled(), true);
    assert.doesNotMatch(await field.innerText(), /Choose an Atlas asset/);
    assert.deepEqual(reader.errors, []);
    await reader.context.close();
  },
);

await check(
  "criterion 12: Make a copy asks first, saying updates stop",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=brief&select=in-brief",
    });
    const instance = panel(page).locator('[data-slot="section-instance"]');
    const copy = instance.locator('[data-slot="section-copy"]');
    assert.equal((await copy.innerText()).trim(), "Make a copy…");
    assert.ok(
      (await copy.boundingBox()).height <= 36,
      "the button is one line",
    );
    assert.equal(
      (
        await instance.locator('[data-slot="section-copy-note"]').innerText()
      ).trim(),
      "The copy stops following the source.",
    );
    await copy.click();
    const confirm = page.getByRole("alertdialog");
    await confirm.waitFor();
    assert.match(await confirm.innerText(), /stops following “Customer brief”/);
    await shot(page, "copy-confirm-light");
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await confirm.waitFor({ state: "detached" });
    assert.equal(await edits(page), 0, "Cancel wrote nothing");
    const before = await text(page);
    await instance.locator('[data-slot="section-copy"]').click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Make a copy" })
      .click();
    await page.getByRole("alertdialog").waitFor({ state: "detached" });
    const ops = (await recorded(page)).at(-1);
    assert.equal(ops[0].op, "makeSectionCopy");
    assert.equal(ops[0].confirm, true);
    const expected = await page.evaluate(
      ([t, o]) => window.harness.replayOn(t, o).text,
      [before, ops],
    );
    const after = await text(page);
    assert.equal(after, expected, "byte-identical to the operation");
    assert.match(after, /provenance: brief#se-brief/);
    assert.doesNotMatch(after, /link: brief#se-brief/);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

for (const [state, title] of [
  ["unavailable", "Source unavailable"],
  ["restricted", "Content unavailable"],
]) {
  await check(
    `criterion ${state === "restricted" ? 11 : 9}: ${state} source, never its title`,
    async () => {
      const { page, errors, context } = await open({
        // The instance holds a local title: none of the places below may show it.
        query: `fixture=brief&select=in-brief&source=${state}&localtitle=${encodeURIComponent("Customer brief")}`,
      });
      assert.match(await text(page), /title: "Customer brief"/);
      const placed = card(page, "in-brief");
      await placed.waitFor();
      assert.equal(await placed.getAttribute("data-source-state"), state);
      const face = await placed.innerText();
      assert.match(face, new RegExp(title));
      assert.doesNotMatch(face, /Customer brief|Customer name|scenes/);
      // What a screen reader hears: the card's name and every edge into or out of it.
      const node = page.locator('.react-flow__node[data-id="in-brief"]');
      const named = await node.getAttribute("aria-label");
      assert.match(named, new RegExp(title), "the card is named by its state");
      assert.doesNotMatch(named, /Customer brief/, "the card's name");
      const edgeNames = await page
        .locator(".react-flow__edge")
        .evaluateAll((all) => all.map((e) => e.getAttribute("aria-label")));
      const touching = edgeNames.filter((n) => n && n.includes(title));
      assert.ok(touching.length > 0, "an edge names the section by its state");
      for (const n of edgeNames)
        assert.doesNotMatch(n ?? "", /Customer brief/, `edge: ${n}`);
      // The outline row is named as the card is, never by the copied local title.
      const row = page.locator('[data-outline-id="in-brief"]');
      const rowText = (await row.innerText()).replace(/\s+/g, " ");
      assert.match(rowText, new RegExp(`${title}.*Shared section`));
      assert.doesNotMatch(rowText, /Customer brief/, "the outline row");
      assert.doesNotMatch(
        (await row.getAttribute("aria-label")) ?? "",
        /Customer brief/,
      );
      // Shared is the map card's icon, not a text badge, so the name is read in full.
      const rowTitle = row.locator('[data-slot="studio-outline-title"]');
      assert.equal((await rowTitle.innerText()).trim(), title);
      // A text badge left the name a letter wide ("C."); the icon leaves it most of the row.
      const shown = await rowTitle.evaluate((e) => e.clientWidth);
      assert.ok(shown >= 90, `the row's name keeps its room: ${shown}px`);
      assert.equal(
        await row.locator('[data-slot="studio-outline-shared"] svg').count(),
        1,
        "the shared mark is an icon",
      );
      assert.equal(
        await row.locator('[data-slot="studio-outline-badge"]').count(),
        0,
        "no text badge beside the name",
      );
      const instance = panel(page).locator(
        `[data-slot="section-instance"][data-source-state="${state}"]`,
      );
      await instance.waitFor();
      const said = (await instance.innerText()).trim();
      assert.doesNotMatch(said, /Customer brief|Sam Okafor/);
      assert.equal(
        await placed.locator("[data-schematic]").getAttribute("data-schematic"),
        state === "restricted" ? "unavailable" : "source-unavailable",
        "a lock only for restricted, the unlink glyph for a withdrawn source",
      );
      // The recovery choices, together, for an editor; nothing else is offered.
      assert.deepEqual(
        (await instance.getByRole("button").allInnerTexts()).map((t) =>
          t.trim(),
        ),
        ["Replace…", "Remove", "Keep as unavailable"],
      );
      if (state === "restricted")
        assert.equal(
          said.replace(/\s+/g, " "),
          "Content unavailable You cannot read this section’s source. Presenting shows it as unavailable and continues where its completion leads. What to do with it Replace… Remove Keep as unavailable",
        );
      else assert.match(said, /shows it as unavailable and continues/);
      await shot(page, `instance-${state}-light`);
      assert.deepEqual(errors, []);
      await context.close();
      // Every other place the section is named: the edge into it.
      const edgeView = await open({
        query: `fixture=brief&source=${state}&localtitle=${encodeURIComponent("Customer brief")}&select=${encodeURIComponent("route:s-mid>in-brief")}`,
      });
      const edge = panel(edgeView.page).locator(
        '[data-slot="scene-panel-edge"], [data-slot="studio-edge-panel"]',
      );
      await edge.first().waitFor();
      const edgeText = await edge.first().innerText();
      assert.match(
        edgeText,
        new RegExp(title),
        "the edge names it by its state",
      );
      assert.doesNotMatch(edgeText, /Customer brief/, "the edge panel");
      // A route's stop rows (route-model.ts stopRows) are covered by the unit test
      // story-studio-linked-cards; the studio has no Routes tab since DG-413.
      assert.deepEqual(edgeView.errors, []);
      await edgeView.context.close();
    },
  );
}

const govGone = `fixture=gov&select=in-gov&source=unavailable&sourcelink=${encodeURIComponent("govlib#se-gov")}`;
const choices = (page) => panel(page).locator('[data-slot="section-recover"]');
// Where keyboard focus is once the page settles: never the document body after a choice.
const settledFocus = async (page) => {
  await page.evaluate(
    () =>
      new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  return page.evaluate(() => {
    const el = document.activeElement;
    return {
      body: el === document.body || el === null,
      role: el?.getAttribute("role") ?? null,
      slot: el?.getAttribute("data-slot") ?? null,
      treeId: el?.getAttribute("data-tree-id") ?? null,
    };
  });
};

// Rescore 1 (owner rule): a destructive change applies at once with the app's Undo message;
// no confirm. The message says what reconnected; its Undo brings the source back byte for byte.
const toastOf = (page) => page.locator("[data-sonner-toast]");
await check(
  "recovery: Remove applies at once, names what reconnects, and equals removeSection; the message's Undo restores the exact bytes",
  async () => {
    const { page, errors, context } = await open({ query: govGone });
    const before = await text(page);
    await choices(page).waitFor();
    await choices(page).locator('[data-slot="section-recover-remove"]').click();
    assert.equal(
      await page.getByRole("alertdialog").count(),
      0,
      "no confirm before a removal Undo can take back",
    );
    const ops = await recorded(page);
    assert.deepEqual(ops, [[{ op: "removeSection", instance: "in-gov" }]]);
    const focus = await settledFocus(page);
    assert.equal(focus.body, false, "focus does not drop to the page");
    assert.equal(focus.role, "treeitem", "focus moves to a neighbouring row");
    assert.notEqual(focus.treeId, "in-gov");
    const after = await text(page);
    assert.equal(
      after,
      await page.evaluate((o) => window.harness.replay(o).text, ops[0]),
      "byte-identical to the operation",
    );
    // The fixture removeSection's replay starts from: the insert undone, byte for byte.
    assert.equal(after, await fixture("edits/section-host.md"));
    assert.ok(
      (await page.evaluate(() => window.harness.announced)).includes(
        "Removed the shared section. Undo brings it back.",
      ),
    );
    const message = toastOf(page);
    await message.waitFor();
    const said = (await message.innerText()).replace(/\s+/g, " ");
    assert.match(
      said,
      /Removed the shared section The link that led to it now leads to “Between the sections”\./,
    );
    assert.doesNotMatch(said, /Governance/, "the withdrawn source's title");
    const box = await message.boundingBox();
    const middle = page.viewportSize().width / 2;
    assert.ok(
      Math.abs(box.x + box.width / 2 - middle) < 4,
      "the message sits bottom centre, clear of the map's zoom controls",
    );
    await shot(page, "recover-remove-undo-light");
    await message.getByRole("button", { name: "Undo" }).click();
    assert.equal(
      await text(page),
      before,
      "the message's Undo restores the source byte for byte",
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Critic round 5, FIX 1: after a later change, the removal's Undo undoes nothing; Sonner would
// close the message on the click, so the sentence would flash and go. It stays, without its
// Undo or the reconnection words, and is spoken once. Critic round 6, FIX 1: focus goes back to
// where the author was before the message, not to the toolbar's Undo.
await check(
  "recovery: Remove's Undo after a later change stays to say it undid nothing, spoken once, with focus back where it was",
  async () => {
    const { page, errors, context } = await open({ query: govGone });
    await choices(page).waitFor();
    await choices(page).locator('[data-slot="section-recover-remove"]').click();
    const message = toastOf(page).filter({
      hasText: "Removed the shared section",
    });
    await message.waitFor();
    // A later change: a stop renamed from the outline.
    const close = page.locator('[data-outline-id="s-close"]');
    await close.focus();
    await page.keyboard.press("F2");
    const field = page.locator('[data-slot="studio-outline-rename"]');
    await field.waitFor();
    await field.fill("Closing words");
    await field.press("Enter");
    await page.waitForTimeout(200);
    const renamed = await text(page);
    assert.match(renamed, /# Closing words/);
    const held = await page.evaluate(() => {
      window.heldBefore = document.activeElement;
      return document.activeElement?.getAttribute("data-outline-id");
    });
    assert.equal(held, "s-close", "the renamed row holds focus");
    await message.getByRole("button", { name: "Undo" }).click();
    const sentence =
      "The story changed since that removal, so it was not undone.";
    const gone = toastOf(page).filter({ hasText: sentence });
    await gone.waitFor();
    await page.waitForTimeout(1000);
    assert.ok(
      await gone.isVisible(),
      "the sentence still stands a second after the click",
    );
    assert.equal(await gone.getByRole("button").count(), 0, "no Undo left");
    assert.doesNotMatch(
      await gone.innerText(),
      /now leads to/,
      "the reconnection words went with the Undo",
    );
    assert.equal(
      await gone.locator('[aria-hidden="true"]').innerText(),
      sentence,
      "shown only: the studio's live region is its one voice",
    );
    assert.equal(
      (await page.evaluate(() => window.harness.announced)).filter(
        (said) => said === sentence,
      ).length,
      1,
      "spoken once",
    );
    assert.ok(
      await page.evaluate(() => document.activeElement === window.heldBefore),
      "focus is back on the renamed row",
    );
    assert.equal(await text(page), renamed, "nothing was undone");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// An Undo by the keyboard takes the removal's message down with the removal: left up, it said
// the section was removed while it stood back, and its Undo then said "not undone".
await check(
  "recovery: Cmd+Z after Remove takes the removal's message down with it",
  async () => {
    const { page, errors, context } = await open({ query: govGone });
    await choices(page).waitFor();
    const before = await text(page);
    await choices(page).locator('[data-slot="section-recover-remove"]').click();
    const message = toastOf(page).filter({
      hasText: "Removed the shared section",
    });
    await message.waitFor();
    await page.waitForTimeout(200);
    const focus = await page.evaluate(() =>
      document.activeElement?.getAttribute("role"),
    );
    assert.equal(focus, "treeitem", "focus is on the outline, in the studio");
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForTimeout(600);
    assert.equal(await text(page), before, "the removal is undone");
    assert.equal(
      await message.count(),
      0,
      "the removal's message went with the removal",
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// The removal's message is a change message: it carries the studio's class, so it leaves on the
// fast rung (studio-groups.css) as the group and map messages do, not on Sonner's 0.4 s exit.
await check(
  "recovery: the removal's message leaves on the studio's fast exit after Cmd+Z",
  async () => {
    const { page, errors, context } = await open({ query: govGone });
    await choices(page).waitFor();
    await choices(page).locator('[data-slot="section-recover-remove"]').click();
    const message = toastOf(page).filter({
      hasText: "Removed the shared section",
    });
    await message.waitFor();
    assert.ok(
      (await message.getAttribute("class"))
        ?.split(/\s+/)
        .includes("studio-change-toast"),
      "the removal's message carries the studio's change-message class",
    );
    const fast = await page.evaluate(() => {
      const probe = document.createElement("div");
      probe.style.transitionDuration = "var(--duration-fast)";
      document.body.append(probe);
      const value = getComputedStyle(probe).transitionDuration;
      probe.remove();
      const seen = [];
      window.__removalExit = seen;
      new MutationObserver((records) => {
        for (const record of records) {
          const li = record.target;
          if (
            li instanceof HTMLElement &&
            li.dataset.removed === "true" &&
            li.textContent?.includes("Removed the shared section")
          ) {
            seen.push(getComputedStyle(li).transitionDuration);
          }
        }
      }).observe(document.body, {
        subtree: true,
        attributes: true,
        attributeFilter: ["data-removed"],
      });
      return value;
    });
    assert.notEqual(fast, "0s", "the fast rung resolves to a duration");
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForTimeout(600);
    assert.equal(await message.count(), 0, "the message went with the removal");
    const seen = await page.evaluate(() => window.__removalExit);
    assert.ok(seen.length > 0, "the message was seen leaving");
    for (const duration of seen) {
      const parts = duration.split(",").map((part) => part.trim());
      assert.ok(
        parts.every((part) => part === fast),
        `leaves on the fast rung (${fast}), not Sonner's exit: ${duration}`,
      );
    }
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "recovery: Replace picks another shared section in the same place, as replaceSection does",
  async () => {
    const { page, errors, context } = await open({ query: govGone });
    const before = await text(page);
    await choices(page)
      .locator('[data-slot="section-recover-replace"]')
      .click();
    const dialog = chooser(page);
    await dialog.waitFor();
    assert.equal(await dialog.getAttribute("data-replace"), "true");
    assert.equal(
      (await dialog.getByRole("heading").first().innerText()).trim(),
      "Replace shared section",
    );
    assert.equal(
      await dialog.locator('[data-slot="chooser-kinds"]').count(),
      0,
      "only shared sections are offered",
    );
    const listed = dialog.locator(
      '[data-slot="chooser-sections"] [role="treeitem"]',
    );
    await listed.first().waitFor();
    assert.doesNotMatch(
      (await listed.allInnerTexts()).join(" "),
      /Governance/,
      "the withdrawn source is not offered",
    );
    await sectionRow(page, "Customer brief").click();
    assert.match(
      await dialog.locator('[data-slot="chooser-completion"]').innerText(),
      /continues to “Between the sections”/,
      "the instance's completion is kept",
    );
    await shot(page, "recover-replace-picker-light");
    await dialog.locator('[data-slot="chooser-add"]').click();
    await dialog.waitFor({ state: "detached" });
    const ops = await recorded(page);
    assert.equal(ops.length, 1, "one undoable step");
    assert.equal(ops[0][0].op, "replaceSection");
    assert.equal(ops[0][0].instance, "in-gov");
    assert.equal(ops[0][0].link, "brief#se-brief");
    const after = await text(page);
    assert.equal(
      after,
      await page.evaluate(
        ([t, o]) => window.harness.replayOn(t, o).text,
        [before, ops[0]],
      ),
      "byte-identical to the operations",
    );
    assert.match(after, /- id: in-gov\n {6}link: brief#se-brief\n/);
    assert.doesNotMatch(after, /govlib|Governance/);
    assert.ok(
      (await page.evaluate(() => window.harness.announced)).includes(
        "Replaced with “Customer brief”.",
      ),
    );
    await panel(page)
      .locator('[data-slot="section-instance"][data-source-state="available"]')
      .waitFor();
    await page.locator('[data-slot="studio-undo"]').click();
    assert.equal(await text(page), before, "Undo brings the old link back");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "recovery: Keep as unavailable writes nothing and says what presenting does",
  async () => {
    const { page, errors, context } = await open({ query: govGone });
    await choices(page).locator('[data-slot="section-recover-keep"]').click();
    await choices(page).waitFor({ state: "detached" });
    const focus = await settledFocus(page);
    assert.equal(focus.body, false, "focus does not drop to the page");
    assert.equal(focus.treeId, "in-gov", "focus is on the instance's row");
    assert.equal(await edits(page), 0, "nothing is written");
    assert.deepEqual(await recorded(page), []);
    assert.ok(
      (await page.evaluate(() => window.harness.announced)).includes(
        "Kept as unavailable. Presenting shows it as unavailable and continues where its completion leads.",
      ),
    );
    assert.match(
      await panel(page)
        .locator(
          '[data-slot="section-instance"][data-source-state="unavailable"]',
        )
        .innerText(),
      /Source unavailable/,
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "recovery: a read-only person sees the state and none of the choices",
  async () => {
    for (const state of ["unavailable", "restricted"]) {
      const { page, errors, context } = await open({
        query: `fixture=brief&select=in-brief&source=${state}&readonly=1&localtitle=${encodeURIComponent("Customer brief")}`,
      });
      const instance = panel(page).locator(
        `[data-slot="section-instance"][data-source-state="${state}"]`,
      );
      await instance.waitFor();
      assert.equal(
        await instance.locator('[data-slot="section-recover"]').count(),
        0,
      );
      assert.equal(await instance.getByRole("button").count(), 0, "no action");
      assert.doesNotMatch(await instance.innerText(), /Customer brief/);
      await shot(page, `recover-readonly-${state}-light`);
      assert.deepEqual(errors, []);
      await context.close();
    }
  },
);

await check(
  "phone 360: an editor reaches the recovery choices from the card, in a sheet",
  async () => {
    for (const state of ["unavailable", "restricted"]) {
      const { page, errors, context } = await open({
        width: 360,
        height: 760,
        query: `fixture=brief&phone=1&source=${state}&localtitle=${encodeURIComponent("Customer brief")}`,
      });
      await page
        .locator('[data-slot="studio-phone-tab"][data-tab="map"]')
        .click();
      const button = card(page, "in-brief").locator(
        '[data-slot="section-card-recover"]',
      );
      assert.ok(
        (await button.evaluate((el) => el.getBoundingClientRect().height)) >=
          44,
        "the card's recover button is a 44 px target as drawn, at the map's first-open zoom",
      );
      await button.click();
      const sheet = page.locator('[data-slot="section-recover-sheet"]');
      await sheet.waitFor();
      const said = await sheet.innerText();
      assert.match(
        said,
        state === "restricted" ? /Content unavailable/ : /Source unavailable/,
      );
      assert.doesNotMatch(said, /Customer brief/);
      assert.deepEqual(
        (
          await sheet
            .locator('[data-slot="section-recover"]')
            .getByRole("button")
            .allInnerTexts()
        ).map((t) => t.trim()),
        ["Replace…", "Remove", "Keep as unavailable"],
      );
      // Measure where the sheet rests, not where its slide-in passes.
      await sheet.evaluate((el) =>
        Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)),
      );
      const box = await sheet.boundingBox();
      assert.equal(Math.round(box.y + box.height), 760, "a bottom sheet");
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      assert.equal(wide, false, "no sideways scroll");
      await shot(page, `recover-phone-360-${state}-light`);
      await sheet.locator('[data-slot="section-recover-keep"]').click();
      await sheet.waitFor({ state: "detached" });
      assert.equal(
        (await settledFocus(page)).body,
        false,
        "focus does not drop to the page after Keep",
      );
      assert.equal(await edits(page), 0);
      assert.deepEqual(errors, []);
      await context.close();
    }
    // Remove from the sheet: focus does not drop to the page.
    {
      const { page, errors, context } = await open({
        width: 360,
        height: 760,
        query: `fixture=brief&phone=1&source=unavailable&localtitle=${encodeURIComponent("Customer brief")}`,
      });
      await page
        .locator('[data-slot="studio-phone-tab"][data-tab="map"]')
        .click();
      await card(page, "in-brief")
        .locator('[data-slot="section-card-recover"]')
        .click();
      const sheet = page.locator('[data-slot="section-recover-sheet"]');
      await sheet.waitFor();
      await sheet.locator('[data-slot="section-recover-remove"]').click();
      assert.equal(await page.getByRole("alertdialog").count(), 0);
      await sheet.waitFor({ state: "detached" });
      await toastOf(page).waitFor();
      assert.equal(
        (await settledFocus(page)).body,
        false,
        "focus does not drop to the page after Remove",
      );
      assert.deepEqual(errors, []);
      await context.close();
    }
    // Read only: the card offers nothing to choose.
    const ro = await open({
      width: 360,
      height: 760,
      query: "fixture=brief&phone=1&source=unavailable&readonly=1",
    });
    await ro.page
      .locator('[data-slot="studio-phone-tab"][data-tab="map"]')
      .click();
    await card(ro.page, "in-brief").waitFor();
    assert.equal(
      await ro.page.locator('[data-slot="section-card-recover"]').count(),
      0,
    );
    await ro.context.close();
  },
);

await check(
  "an asset input's picker searches once though the host hands it a new search each render",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=brief&select=in-brief&assets=fresh",
    });
    const instance = panel(page).locator('[data-slot="section-instance"]');
    await instance.locator('[data-input="logo"] [data-asset-picker]').waitFor();
    await page.waitForTimeout(300);
    const searched = () =>
      page.evaluate(() => window.harness.assetSearches.length);
    assert.equal(await searched(), 1);
    // Each write is a new render with a new search function.
    const customer = instance.locator('[data-input="customer"] input');
    await customer.fill("Acme Retail");
    await customer.press("Enter");
    await customer.fill("Acme Retail Group");
    await customer.press("Enter");
    assert.equal(await edits(page), 2);
    await page.waitForTimeout(400);
    assert.equal(await searched(), 1, "no search again");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "phone 360: inputs editable in a sheet, internals read only, no sideways scroll",
  async () => {
    const { page, errors, context } = await open({
      width: 360,
      height: 760,
      query: "fixture=brief&phone=1",
    });
    await page
      .locator('[data-slot="studio-phone-tab"][data-tab="map"]')
      .click();
    const button = card(page, "in-brief").locator(
      '[data-slot="section-card-inputs"]',
    );
    await button.waitFor();
    assert.ok(
      (await button.evaluate((el) => el.getBoundingClientRect().height)) >= 44,
      "the card's inputs button is a 44 px target as drawn, at the map's first-open zoom",
    );
    await button.click();
    const sheet = page.locator('[data-slot="section-inputs-sheet"]');
    await sheet.waitFor();
    await page.waitForTimeout(400);
    assert.equal(
      await page.evaluate(() => document.activeElement?.tagName),
      "DIV",
      "no field takes focus on opening, so the phone keyboard stays down",
    );
    assert.equal(
      await sheet.evaluate((s) => s.contains(document.activeElement)),
      true,
      "focus is inside the sheet",
    );
    const box = await sheet.boundingBox();
    assert.equal(
      Math.round(box.y + box.height),
      760,
      "a bottom sheet, not a centred dialog",
    );
    assert.equal(Math.round(box.width), 360, "the sheet spans the phone");
    const customer = sheet.locator('[data-input="customer"] input');
    await customer.fill("Acme Retail");
    await customer.press("Enter");
    assert.equal(
      await text(page),
      await fixture("edits/section-brief-customer.md"),
    );
    await page.waitForTimeout(400);
    assert.equal(
      await sheet.locator('[data-input="customer"] input').inputValue(),
      "Acme Retail",
      "the sheet stays open on what was set",
    );
    await sheet.locator('[data-input="logo"] [data-asset-picker]').click();
    await page
      .locator('[data-slot="combobox-content"]')
      .getByRole("option", { name: "Acme logo" })
      .click();
    assert.equal(
      await text(page),
      await fixture("edits/section-brief-inputs.md"),
    );
    assert.equal(
      await sheet.locator('[data-slot="section-internals"] input').count(),
      0,
    );
    // P10: the sheet has no Open source above, so the way to the source is a button where the
    // sentence would point to one, never "open the source" with nothing to open.
    const internals = sheet.locator('[data-slot="section-internals"]');
    assert.doesNotMatch(await internals.innerText(), /open the source/);
    const openSource = internals.locator(
      '[data-slot="section-internals-open-source"]',
    );
    assert.equal(await openSource.innerText(), "Open source");
    assert.match((await openSource.getAttribute("href")) ?? "", /\S/);
    assert.equal(await openSource.getAttribute("target"), "_blank");
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    assert.equal(wide, false, "no sideways scroll");
    await shot(page, "phone-360-inputs-light");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "dark theme and reduced motion: the instance and the picker",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=gov&select=in-gov&theme=dark",
      reducedMotion: "reduce",
    });
    await panel(page).locator('[data-slot="section-instance"]').waitFor();
    assert.deepEqual(
      await card(page, "in-gov")
        .locator('[data-slot="studio-miniature"]')
        .evaluateAll((tiles) => tiles.map((t) => t.getAttribute("title"))),
      ["Why governance", "How it works"],
      "the source's scenes by their titles, never their ids",
    );
    assert.deepEqual(
      await card(page, "in-gov")
        .locator('[data-slot="studio-miniature"] [data-schematic]')
        .evaluateAll((tiles) => tiles.map((t) => t.textContent.trim())),
      ["Why governance", "How it works"],
      "each tile draws its source slide's schematic, not an empty frame",
    );
    const instance = panel(page).locator('[data-slot="section-instance"]');
    assert.match(await instance.innerText(), /^Shared section/);
    assert.equal(
      (await instance.locator('[data-exit="done"] label').innerText()).trim(),
      "When it ends",
    );
    assert.equal(
      (await instance.locator('[data-exit="deep"] label').innerText()).trim(),
      "If it leaves at “Deep”",
    );
    assert.match(
      await instance.locator('[data-exit="deep"] button').innerText(),
      /Not offered when presenting/,
    );
    assert.match(
      await page.locator('[data-outline-id="in-gov"]').innerText(),
      /Shared section/,
    );
    await shot(page, "instance-dark");
    await addAfter(page, "s-close");
    await chooser(page).locator('[data-kind="reuse"]').click();
    await sectionRow(page, "Governance").click();
    await chooser(page)
      .locator('[data-slot="chooser-section-preview"]')
      .waitFor();
    await shot(page, "insert-preview-dark");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// The review set: light and dark, a wide screen and a phone, every state of a shared section.
// It runs only when ATLAS_STORY_SECTIONS_SHOTS names a folder, and asserts only that each
// state renders without a page error.
for (const theme of shots ? ["light", "dark"] : []) {
  await check(`review set 1440 ${theme}`, async () => {
    const desk = (query) =>
      open({ width: 1440, height: 900, query: `${query}&theme=${theme}` });
    const name = (state) => `1440-${theme}-${state}`;
    {
      const { page, errors, context } = await desk("fixture=host");
      await addAfter(page, "s-open");
      await shot(page, name("chooser-kinds"));
      await chooser(page).locator('[data-kind="reuse"]').click();
      await chooser(page).locator('[data-slot="chooser-sections"]').waitFor();
      await shot(page, name("insert-list-with-restricted-row"));
      await sectionRow(page, "Governance").click();
      await chooser(page)
        .locator('[data-slot="chooser-section-preview"]')
        .waitFor();
      await shot(page, name("insert-preview"));
      await chooser(page).locator('[data-slot="chooser-add"]').click();
      await chooser(page).waitFor({ state: "detached" });
      await card(page, "in-new").waitFor();
      await shot(page, name("insert-done"));
      assert.deepEqual(errors, []);
      await context.close();
    }
    for (const state of ["readable", "restricted", "unavailable"]) {
      const { page, errors, context } = await desk(
        `fixture=brief&select=in-brief${state === "readable" ? "" : `&source=${state}`}`,
      );
      await panel(page).locator('[data-slot="section-instance"]').waitFor();
      await shot(page, name(`linked-${state}-card-and-panel`));
      assert.deepEqual(errors, []);
      await context.close();
    }
    // Recovery: the choices, Remove's Undo message, the Replace picker, and read only.
    {
      const { page, errors, context } = await desk(govGone);
      await choices(page).waitFor();
      await shot(page, name("recover-unavailable-choices"));
      const before = await text(page);
      await choices(page)
        .locator('[data-slot="section-recover-remove"]')
        .click();
      await toastOf(page).waitFor();
      await shot(page, name("recover-remove-undo"));
      await toastOf(page).getByRole("button", { name: "Undo" }).click();
      assert.equal(await text(page), before, "Undo restores the bytes");
      // Remove and its Undo are the two writes; the Replace picker below adds none.
      const wrote = await edits(page);
      // Undo brings the instance back; the removal had cleared the selection.
      await page.locator('[data-outline-id="in-gov"]').click();
      await choices(page).waitFor();
      await choices(page)
        .locator('[data-slot="section-recover-replace"]')
        .click();
      await sectionRow(page, "Customer brief").click();
      await chooser(page)
        .locator('[data-slot="chooser-section-preview"]')
        .waitFor();
      await shot(page, name("recover-replace-picker"));
      assert.equal(
        await edits(page),
        wrote,
        "opening the picker writes nothing",
      );
      assert.deepEqual(errors, []);
      await context.close();
    }
    for (const query of [
      "fixture=brief&select=in-brief&source=restricted",
      "fixture=brief&select=in-brief&source=restricted&readonly=1",
    ]) {
      const { page, errors, context } = await desk(query);
      await panel(page).locator('[data-slot="section-instance"]').waitFor();
      await shot(
        page,
        name(
          query.endsWith("readonly=1")
            ? "recover-restricted-read-only"
            : "recover-restricted-choices",
        ),
      );
      assert.deepEqual(errors, []);
      await context.close();
    }
    {
      const { page, errors, context } = await desk(
        "fixture=pilot&select=s-missing",
      );
      await panel(page).locator('[data-slot="section-make"]').focus();
      await page.keyboard.press("Enter");
      const dialog = page.locator('[data-slot="section-make-dialog"]');
      await dialog.waitFor();
      await shot(page, name("make-dialog-open"));
      const slot = () =>
        page.evaluate(
          () => document.activeElement?.getAttribute("data-slot") ?? null,
        );
      for (let i = 0; i < 6 && (await slot()) !== "section-make-title"; i++)
        await page.keyboard.press("Tab");
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type("Why a layer");
      await page.keyboard.press("Tab");
      for (
        let i = 0;
        i < 15 &&
        !(await page.evaluate(() =>
          /trusted intelligence layer for AI/.test(
            document.activeElement?.textContent ?? "",
          ),
        ));
        i++
      )
        await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Space");
      await dialog
        .locator('[data-slot="section-entry"]')
        .filter({ hasText: "2 stops in its sequence" })
        .waitFor();
      await shot(page, name("make-dialog-keyboard-focus"));
      assert.deepEqual(errors, []);
      await context.close();
    }
  });

  await check(`review set 390 ${theme}`, async () => {
    const phone = (query) =>
      open({
        width: 390,
        height: 844,
        query: `${query}&phone=1&theme=${theme}`,
      });
    const name = (state) => `390-${theme}-${state}`;
    {
      const { page, errors, context } = await phone("fixture=host");
      await page.locator('[data-outline-id="s-open"]').click();
      // The toolbar has no Add scene (owner review 2026-11-07): the row's Insert key asks.
      await page.keyboard.press("Insert");
      await chooser(page).waitFor();
      await shot(page, name("chooser-kinds"));
      await chooser(page).locator('[data-kind="reuse"]').click();
      await chooser(page).locator('[data-slot="chooser-sections"]').waitFor();
      await shot(page, name("insert-list-with-restricted-row"));
      await sectionRow(page, "Governance").click();
      await chooser(page)
        .locator('[data-slot="chooser-section-preview"]')
        .waitFor();
      await shot(page, name("insert-preview"));
      assert.deepEqual(errors, []);
      await context.close();
    }
    for (const state of ["readable", "restricted", "unavailable"]) {
      const { page, errors, context } = await phone(
        `fixture=brief&select=in-brief${state === "readable" ? "" : `&source=${state}`}`,
      );
      await shot(page, name(`linked-${state}-outline`));
      await page
        .locator('[data-slot="studio-phone-tab"][data-tab="map"]')
        .click();
      await card(page, "in-brief").waitFor();
      await shot(page, name(`linked-${state}-map`));
      if (state === "readable") {
        await card(page, "in-brief")
          .locator('[data-slot="section-card-inputs"]')
          .click();
        await page.locator('[data-slot="section-inputs-sheet"]').waitFor();
        await shot(page, name("inputs-sheet"));
        await page
          .locator(
            '[data-slot="section-inputs-sheet"] [data-input="logo"] [data-asset-picker]',
          )
          .click();
        await page.locator('[data-slot="combobox-content"]').waitFor();
        await shot(page, name("inputs-sheet-asset-picker"));
      } else {
        await card(page, "in-brief")
          .locator('[data-slot="section-card-recover"]')
          .click();
        await page.locator('[data-slot="section-recover-sheet"]').waitFor();
        await shot(page, name(`recover-${state}-sheet`));
        const before = await text(page);
        await page.locator('[data-slot="section-recover-remove"]').click();
        await toastOf(page).waitFor();
        await shot(page, name(`recover-${state}-remove-undo`));
        await toastOf(page).getByRole("button", { name: "Undo" }).click();
        assert.equal(await text(page), before, "Undo restores the bytes");
        // Remove and its Undo are the two writes; the Replace picker below adds none.
        const wrote = await edits(page);
        await card(page, "in-brief")
          .locator('[data-slot="section-card-recover"]')
          .click();
        await page.locator('[data-slot="section-recover-sheet"]').waitFor();
        await page.locator('[data-slot="section-recover-replace"]').click();
        await chooser(page).waitFor();
        await sectionRow(page, "Governance").click();
        await chooser(page)
          .locator('[data-slot="chooser-section-preview"]')
          .waitFor();
        await shot(page, name(`recover-${state}-replace-picker`));
        assert.equal(
          await edits(page),
          wrote,
          "opening the picker writes nothing",
        );
      }
      assert.deepEqual(errors, []);
      await context.close();
    }
  });
}

// Critic round 1 and the picker's bound.
await check(
  "the picker says in plain words when its answer was cut",
  async () => {
    const note = (page) =>
      chooser(page).locator('[data-slot="chooser-reuse-cut"]');
    const whole = await open({ query: "fixture=host" });
    await addAfter(whole.page, "s-open");
    await chooser(whole.page).locator('[data-kind="reuse"]').click();
    await sectionRow(whole.page, "Governance").waitFor();
    assert.equal(await note(whole.page).evaluate((el) => el.textContent), "");
    await whole.context.close();
    for (const [cut, words] of [
      ["list", /some stories, not all\. Search by name to reach the others\./],
      [
        "search",
        /More stories match than this list shows\. Add a word to narrow the search\./,
      ],
    ]) {
      const { page, errors, context } = await open({
        query: `fixture=host&cut=${cut}`,
      });
      await addAfter(page, "s-open");
      await chooser(page).locator('[data-kind="reuse"]').click();
      await sectionRow(page, "Governance").waitFor();
      assert.match(await note(page).innerText(), words);
      // Said on the page too, not only to a screen reader.
      assert.ok((await note(page).boundingBox()).width > 40, "the note shows");
      await shot(page, `picker-cut-${cut}-light`);
      assert.deepEqual(errors, []);
      await context.close();
    }
  },
);

await check(
  "a scene that cannot be read is not offered as a shared section's start (P14)",
  async () => {
    const offered = await open({ query: "fixture=host&select=s-open" });
    await offered.page.locator('[data-slot="section-make"]').waitFor();
    await offered.context.close();
    const { page, errors, context } = await open({
      query: "fixture=host&select=s-open&restricted=s-open",
    });
    await panel(page).waitFor();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('[data-slot="section-make"]').count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "a section's card offers After, and the new scene goes after the section (P12)",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=brief" });
    const flowCard = page.locator('.react-flow__node[data-id="in-brief"]');
    await flowCard.waitFor();
    await flowCard.locator('[data-slot="studio-card-add-after"]').click();
    await chooser(page).waitFor();
    await chooser(page).locator('[data-kind="slide"]').click();
    await chooser(page)
      .locator('[data-slot="chooser-slide-title"]')
      .fill("Added after");
    await chooser(page).locator('[data-slot="chooser-add"]').click();
    await chooser(page).waitFor({ state: "hidden" });
    const written = await text(page);
    const stops =
      /stops:\s*\[([^\]]*)\]/.exec(written)?.[1].split(/,\s*/) ?? [];
    const added = /\{#([^\s}]+)[^}]*\}\n# Added after/.exec(written)?.[1];
    assert.equal(
      stops[stops.indexOf("in-brief") + 1],
      added,
      written.slice(0, 500),
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await browser.close();
await server.close();
if (failed) process.exitCode = 1;
