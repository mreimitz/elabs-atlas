/** DG-91 D3: kind-aware chrome. Run in an isolated checkout (it writes the stand-in file below
 * and removes it again): the branch server, and a second server for the "architecture is
 * unchanged" comparison (any other build; the same build is a smoke run of the harness).
 *
 * The stand-in: the checks marked "stand-in" need a kind that is not drawn yet and still reads
 * architecture keys (`nodes`, `flows`), so there is something to drag and nothing to switch. It is
 * derived from the dialect tables exactly as the Node tests do (`standInKind` in
 * scripts/tests/fixtures/stand-in-kind.mjs): the first kind in DIAGRAM_KINDS that is not in
 * IMPLEMENTED_KINDS, rejects no root key, reads none in its own shape, and has no starters or
 * layout family. History: sequence (DG-92), marketecture (DG-93), process (DG-94), tree (DG-96)
 * and erd (DG-95) each gave up that role by gaining their own vocabulary; erd now rejects nodes
 * and flows and is drawn, tree reads `nodes` as tree nodes. With all six kinds drawn there is no
 * stand-in, and the stand-in checks (b, d, e, f on a stand-in file, and the stand-in leg of the
 * tab switch) are reported as SKIP with that reason: they count as skipped, never as passed. The
 * next kind to be added to DIAGRAM_KINDS without a vocabulary brings them back automatically.
 *
 * Checks that need no stand-in always run: (a) architecture is unchanged against the comparison
 * server (the Promote lens button, DG-93, is taken out of both trees, so it does not matter
 * which build lacks it), (c) a drawn kind (the erd data-model starter) shows no "not drawn yet"
 * notice, and (f) the architecture lens switch.
 *
 *   pnpm exec vite --port 5461 --strictPort &
 *   KIND_URL=http://localhost:5461 MAIN_URL=http://localhost:5463 \
 *     KIND_EVIDENCE=docs/findings/2026-10-04-dg91-kind-chrome \
 *     node --import ./scripts/register-css-test-loader.mjs tests/kind-chrome.mjs
 *
 * The loader is needed because the stand-in derivation imports the layout families.
 */
/* global window, localStorage, document, getComputedStyle, process, console */
import assert from "node:assert/strict";
import { existsSync, rmSync, rmdirSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { runnerImport } from "vite";
import { STAND_IN } from "../scripts/tests/fixtures/stand-in-kind.mjs";
import { PACK_INIT_SCRIPT, themeValue } from "./pack-values.mjs";

// The title block prints KIND_BADGE_LABELS[kind] in its badge (src/chrome/title-block.tsx); that
// is the table the badge assertions use (KIND_LABELS is the picker's name and differs, e.g.
// "Tree" against "Tree diagram").
const loadModule = async (path) =>
  (
    await runnerImport(fileURLToPath(new URL(path, import.meta.url)), {
      root: fileURLToPath(new URL("../", import.meta.url)),
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { KIND_BADGE_LABELS } = await loadModule("../src/chrome/kind-chrome.ts");
const { DIAGRAM_KINDS } = await loadModule("../src/spec/dialect/types.ts");
const badgeLabelFor = (kind) => KIND_BADGE_LABELS[kind];
// Self-check, so the mapping is exercised even while the stand-in checks skip: every kind has a
// badge label from the table the title block reads, and no two kinds share one.
for (const kind of DIAGRAM_KINDS)
  assert.equal(
    badgeLabelFor(kind),
    KIND_BADGE_LABELS[kind],
    `badge label for ${kind} is not KIND_BADGE_LABELS[${kind}]`,
  );
assert.equal(
  new Set(DIAGRAM_KINDS.map(badgeLabelFor)).size,
  DIAGRAM_KINDS.length,
  "two kinds share a badge label",
);
assert.ok(
  DIAGRAM_KINDS.every((kind) => badgeLabelFor(kind)?.trim()),
  "a kind has no badge label",
);
const standInLabel = STAND_IN ? badgeLabelFor(STAND_IN) : null;
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const base = process.env.KIND_URL ?? "http://localhost:5461";
const main = process.env.MAIN_URL ?? "http://localhost:5463";
const evidence = process.env.KIND_EVIDENCE;
const architecturePath = "examples/lakehouse-aws.yaml";
const promoteLabel = "Promote lens to marketecture diagram";
const standInPath = "_kind-test/stand-in.yaml";
const drawnKind = "erd";
const drawnPath = "starters/erd/data-model.yaml";
const results = [];
const skipped = [];
const noStandIn =
  "no diagram kind is left that is undrawn and has no vocabulary, starters or layout family of its own";
const skip = (name) => {
  skipped.push(name);
  console.log(`SKIP ${name} - ${noStandIn}`);
};
// The stand-in file: an undrawn kind with architecture nodes and a flow. Written here and removed
// again at the end, on a failed run and on exit/SIGINT/SIGTERM. Only what this script wrote is
// removed: the file, and the folder only if this script created it and it is then empty.
const standInDir = new URL("../workspace/_kind-test/", import.meta.url);
const standInFile = new URL(`../workspace/${standInPath}`, import.meta.url);
let wroteStandIn = false;
let createdDir = false;
const removeStandIn = () => {
  if (wroteStandIn) {
    rmSync(standInFile, { force: true });
    wroteStandIn = false;
  }
  if (createdDir) {
    try {
      rmdirSync(standInDir); // fails, and leaves it, unless empty
      createdDir = false;
    } catch {
      // not empty: not ours to remove
    }
  }
};
process.on("exit", removeStandIn);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => process.exit(130));
if (STAND_IN) {
  assert.ok(
    !existsSync(standInFile),
    "workspace/_kind-test/stand-in.yaml already exists; not overwriting it",
  );
  createdDir = !existsSync(standInDir);
  await mkdir(standInDir, { recursive: true });
  await writeFile(
    standInFile,
    `diagram: "2"\nkind: ${STAND_IN}\ntitle: Stand-in kind\nnodes:\n  - id: client\n    label: Client\n  - id: api\n    label: API\nflows:\n  - from: client\n    to: api\n`,
  );
  wroteStandIn = true;
}
const note = (name, detail = "") => {
  results.push(name);
  console.log(`ok  ${name}${detail ? ` - ${detail}` : ""}`);
};
if (evidence) await mkdir(evidence, { recursive: true });

const browser = await chromium.launch();
const failures = [];

async function open(url, path, theme, width) {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    reducedMotion: "reduce",
  });
  await context.addInitScript(PACK_INIT_SCRIPT);
  await context.addInitScript((value) => {
    // The app's own preference (src/shell/theme-preference.ts): the pack's light or dark theme | system.
    localStorage.setItem(
      globalThis.__atlasPack.preferenceKey,
      value === "dark"
        ? globalThis.__atlasPack.dark
        : globalThis.__atlasPack.light,
    );
  }, theme);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${url}/#d/${path}`);
  await titleCard(page).waitFor();
  await page.locator(".react-flow__node:visible").first().waitFor();
  // Let the layout, the fit and the title block's measurements settle.
  await page.waitForTimeout(1500);
  // A wrong storage key would silently leave the light theme: fail loudly instead.
  const applied = await page.evaluate(() =>
    document.documentElement.getAttribute("data-theme"),
  );
  assert.equal(
    applied,
    themeValue(theme),
    `applied theme on ${url} is ${applied}, not ${theme}`,
  );
  return { context, page, errors };
}

const toolbar = (page) => page.locator('[data-slot="diagram-toolbar"]');
const titleCard = (page) => page.locator('[data-slot="diagram-title"]:visible');

// A check that needs the stand-in kind: skipped (and counted as skipped) when none is left.
async function checkStandIn(label, run) {
  if (!STAND_IN) return skip(label);
  return check(label, run);
}

async function check(label, run) {
  try {
    await run();
  } catch (error) {
    failures.push(`${label}: ${error.message}`);
    console.log(`FAIL ${label} - ${error.message.split("\n")[0]}`);
  }
}

for (const theme of ["light", "dark"]) {
  for (const width of [1440, 390]) {
    const tag = `${theme}-${width}`;

    // (a) architecture: this branch against main, same example, same mtime.
    await check(`a ${tag}`, async () => {
      const mine = await open(base, architecturePath, theme, width);
      const old = await open(main, architecturePath, theme, width);
      // DG-93 D4b added exactly one top-bar button, "Promote lens to marketecture diagram" (in
      // the 390 px layout it lives in the compact menu, which is closed here). Whether the
      // comparison build has it depends on that build, so it is taken out of BOTH trees before
      // they are compared; this build must show it exactly once at desktop width.
      const promoteNode = `- button "${promoteLabel}"`;
      const withoutPromote = (tree) =>
        tree
          .split("\n")
          .filter((line) => line !== promoteNode)
          .join("\n");
      const [bar1Full, bar2Full] = [
        await toolbar(mine.page).ariaSnapshot(),
        await toolbar(old.page).ariaSnapshot(),
      ];
      if (width >= 1000)
        assert.equal(
          bar1Full.split("\n").filter((line) => line === promoteNode).length,
          1,
          "this build's toolbar lacks the Promote lens button",
        );
      const [bar1, bar2] = [withoutPromote(bar1Full), withoutPromote(bar2Full)];
      assert.equal(bar1, bar2, "toolbar accessibility tree differs from main");
      if (width >= 1000)
        assert.ok(
          await toolbar(mine.page)
            .locator('[data-slot="lens-control"]')
            .count(),
          "architecture lost its lens switch",
        );
      const [title1, title2] = [
        await titleCard(mine.page).ariaSnapshot(),
        await titleCard(old.page).ariaSnapshot(),
      ];
      assert.equal(title1, title2, "title block accessibility tree differs");
      assert.equal(
        await mine.page.locator('[data-slot="diagram-kind-badge"]').count(),
        0,
        "architecture shows a badge",
      );
      assert.equal(
        await mine.page.locator('[data-slot="diagram-kind-notice"]').count(),
        0,
        "architecture shows a notice",
      );
      const html = (page) =>
        titleCard(page).evaluate((element) => element.outerHTML);
      // The Scale cell reads the live zoom, and React's useId counters (aria-controls="_r_NN_")
      // shift when the top bar gains or loses a control; compare with both masked.
      const mask = (value) =>
        value.replace(/\d+ %/g, "N %").replace(/_r_\w+_/g, "_r_N_");
      assert.equal(
        mask(await html(mine.page)),
        mask(await html(old.page)),
        "title block markup differs from main",
      );
      // The pixels follow the same rule as the trees: take the Promote button (wherever it exists)
      // out of the layout (display: none) in each toolbar, shoot, then put it back.
      const toolbarShot = async (page) => {
        const locator = toolbar(page).getByRole("button", {
          name: promoteLabel,
        });
        // A handle: a hidden element drops out of the role query, so restoring needs the node.
        const handle = (await locator.count())
          ? await locator.elementHandle()
          : null;
        if (handle)
          await handle.evaluate((node) => (node.style.display = "none"));
        const shot = await toolbar(page).screenshot();
        if (handle) await handle.evaluate((node) => (node.style.display = ""));
        return shot;
      };
      const shots = [
        [await toolbarShot(mine.page), await toolbarShot(old.page)],
        [
          await titleCard(mine.page).screenshot(),
          await titleCard(old.page).screenshot(),
        ],
      ];
      assert.ok(
        shots[0][0].equals(shots[0][1]),
        "toolbar screenshot differs from main",
      );
      assert.ok(
        shots[1][0].equals(shots[1][1]),
        "title block screenshot differs from main",
      );
      if (evidence) {
        await writeFile(
          `${evidence}/architecture-toolbar-${tag}.png`,
          shots[0][0],
        );
        await writeFile(
          `${evidence}/architecture-title-${tag}.png`,
          shots[1][0],
        );
        await mine.page.screenshot({
          path: `${evidence}/architecture-page-${tag}.png`,
        });
      }
      assert.deepEqual(mine.errors, [], "page errors (branch)");
      note(
        `a architecture unchanged ${tag}`,
        `toolbar and title block: same accessibility tree, same markup, identical pixels (${shots[0][0].length} B / ${shots[1][0].length} B)`,
      );
      await mine.context.close();
      await old.context.close();
    });

    // (b) stand-in: badge and notice, no lens switch, no direction toggle.
    await checkStandIn(`b ${tag}`, async () => {
      const { context, page, errors } = await open(
        base,
        standInPath,
        theme,
        width,
      );
      const badge = titleCard(page).locator('[data-slot="diagram-kind-badge"]');
      const notice = titleCard(page).locator(
        '[data-slot="diagram-kind-notice"]',
      );
      await badge.waitFor();
      assert.equal((await badge.innerText()).trim(), standInLabel);
      assert.ok(await notice.isVisible(), "notice is not visible");
      assert.match(await notice.innerText(), /not drawn yet/);
      assert.equal(await notice.getAttribute("role"), "note");
      assert.ok(
        (await page.locator(".react-flow__node:visible").count()) > 0,
        "canvas is empty",
      );
      const bar = toolbar(page);
      assert.equal(await bar.locator('[data-slot="lens-control"]').count(), 0);
      assert.equal(await bar.getByRole("group", { name: "Lens" }).count(), 0);
      for (const name of [/direction/i, /node style/i, /layout/i]) {
        assert.equal(
          await bar.getByRole("group", { name }).count(),
          0,
          `${name} group shows`,
        );
        assert.equal(
          await bar.getByRole("button", { name }).count(),
          0,
          `${name} button shows`,
        );
      }
      if (evidence) {
        await page.screenshot({
          path: `${evidence}/stand-in-page-${tag}.png`,
        });
        await titleCard(page).screenshot({
          path: `${evidence}/stand-in-title-${tag}.png`,
        });
        await bar.screenshot({
          path: `${evidence}/stand-in-toolbar-${tag}.png`,
        });
      }
      // The compact bar's options menu carries no lens or direction entry, in view and edit mode.
      const options = bar.getByRole("button", { name: "Options" });
      const checkMenu = async (mode) => {
        if (!(await options.count())) return;
        await options.first().click();
        const menu = page.getByRole("menu");
        await menu.waitFor();
        const text = await menu.innerText();
        assert.doesNotMatch(
          text,
          /Direction|Technical|Visual|Node style/,
          `options menu (${mode}) lists a control the kind rejects`,
        );
        await page.keyboard.press("Escape");
      };
      await checkMenu("view");
      // Edit mode rewrites nothing visible either.
      const edit = page.getByRole("button", { name: /^Edit/ });
      if (await edit.count()) {
        await edit.first().click();
        await page.waitForTimeout(600);
        assert.equal(
          await bar.locator('[data-slot="lens-control"]').count(),
          0,
        );
        assert.equal(
          await bar.getByRole("group", { name: /direction/i }).count(),
          0,
          "direction toggle in edit mode",
        );
        await checkMenu("edit");
      }
      assert.deepEqual(errors, [], "page errors");
      note(
        `b stand-in badge, notice, no lens or direction ${tag}`,
        `badge '${standInLabel}', note visible, nodes drawn, view and edit mode`,
      );
      await context.close();
    });
  }
}

// (c) a drawn kind (needs no stand-in): no "not drawn yet" notice, nodes on the canvas, no lens
// control the kind does not list, and no page errors, in both themes at both widths.
for (const theme of ["light", "dark"]) {
  for (const width of [1440, 390]) {
    await check(`c ${theme}-${width}`, async () => {
      const { context, page, errors } = await open(
        base,
        drawnPath,
        theme,
        width,
      );
      assert.equal(
        await page.locator('[data-slot="diagram-kind-notice"]').count(),
        0,
        "a drawn kind shows the not-drawn-yet notice",
      );
      assert.ok(
        (await page.locator(".react-flow__node:visible").count()) > 0,
        "canvas is empty",
      );
      assert.ok(
        (await titleCard(page).innerText()).trim(),
        "title block is empty",
      );
      assert.deepEqual(errors, [], "page errors");
      note(
        `c drawn kind (${drawnKind}) has no notice, nodes drawn ${theme}-${width}`,
      );
      await context.close();
    });
  }
}

// (d) keyboard only, once per theme at desktop width.
for (const theme of ["light", "dark"]) {
  await checkStandIn(`d ${theme}`, async () => {
    const { context, page } = await open(base, standInPath, theme, 1440);
    const stops = [];
    await page.locator("body").click({ position: { x: 5, y: 5 } });
    await page.evaluate(() => document.activeElement?.blur());
    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.press("Tab");
      const stop = await page.evaluate(() => {
        const element = document.activeElement;
        if (!element || element === document.body) return null;
        const style = getComputedStyle(element);
        const ring =
          (style.outlineStyle !== "none" &&
            parseFloat(style.outlineWidth) > 0) ||
          (style.boxShadow && style.boxShadow !== "none");
        return {
          name:
            element.getAttribute("aria-label") ??
            element.textContent?.trim().slice(0, 40) ??
            "",
          inToolbar: Boolean(element.closest('[data-slot="diagram-toolbar"]')),
          inTitle: Boolean(element.closest('[data-slot="diagram-title"]')),
          focusVisible: element.matches(":focus-visible"),
          ring: Boolean(ring),
        };
      });
      if (stop) stops.push(stop);
    }
    const barStops = stops.filter((s) => s.inToolbar);
    assert.ok(barStops.length >= 3, "tab never reached the top bar");
    for (const stop of barStops)
      assert.ok(
        stop.focusVisible && stop.ring,
        `no visible focus on ${stop.name}`,
      );
    assert.ok(
      stops.some((s) => s.inTitle),
      "tab never reached the title block",
    );
    assert.ok(
      !barStops.some((s) => /^(Technical|Visual)$/.test(s.name)),
      "lens control is focusable on a stand-in file",
    );
    // The notice is announced: a `note` with its sentence is in the page's accessibility tree.
    const tree = await titleCard(page).ariaSnapshot();
    // The badge is in the accessibility tree with the kind's label, not just in the DOM.
    assert.match(
      tree,
      new RegExp(escapeRegExp(standInLabel)),
      "badge label missing from the accessibility tree",
    );
    assert.match(tree, /not drawn yet/);
    if (evidence) {
      await page.keyboard.press("Shift+Tab");
      await page.screenshot({
        path: `${evidence}/stand-in-keyboard-${theme}.png`,
      });
      await writeFile(
        `${evidence}/stand-in-title-aria-${theme}.txt`,
        `${tree}\n\nTab order (top bar):\n${barStops.map((s) => `- ${s.name}`).join("\n")}\n`,
      );
    }
    note(
      `d keyboard ${theme}`,
      `${barStops.length} top-bar stops, all with visible focus; title and notice in the accessibility tree`,
    );
    await context.close();
  });
}

// (e) a kind without layout controls still answers the canvas's first-drag prompt.
const standInSource = STAND_IN ? await readFile(standInFile, "utf8") : "";
async function dragClient(page) {
  const node = page.locator('.react-flow__node[data-id="client"]:visible');
  const box = await node.boundingBox();
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 80, { steps: 6 });
  await page.mouse.move(from.x + 120, from.y + 160, { steps: 6 });
  await page.mouse.up();
  return from;
}
await checkStandIn("e first-drag dialog on a stand-in file", async () => {
  const { context, page, errors } = await open(
    base,
    standInPath,
    "light",
    1440,
  );
  await page.getByRole("button", { name: /^Edit/ }).first().click();
  await page.waitForTimeout(800);
  assert.equal(
    await toolbar(page)
      .getByRole("group", { name: /layout/i })
      .count(),
    0,
    "layout toggle is visible",
  );
  const title = page.getByText("Switch to manual layout?");
  // Choice 1: "Put it back" resolves the prompt and writes nothing.
  const from = await dragClient(page);
  await title.waitFor();
  if (evidence)
    await page.screenshot({
      path: `${evidence}/stand-in-first-drag-dialog.png`,
    });
  await page.getByRole("button", { name: "Put it back" }).click();
  await title.waitFor({ state: "hidden" });
  await page.waitForTimeout(500);
  const back = await page
    .locator('.react-flow__node[data-id="client"]:visible')
    .boundingBox();
  assert.ok(
    Math.abs(back.x + back.width / 2 - from.x) < 4 &&
      Math.abs(back.y + back.height / 2 - from.y) < 4,
    "the node was not put back",
  );
  assert.equal(
    await readFile(standInFile, "utf8"),
    standInSource,
    "file changed on cancel",
  );
  // Choice 2: "Switch to manual" resolves it and writes the layout.
  await dragClient(page);
  await title.waitFor();
  await page.getByRole("button", { name: "Switch to manual" }).click();
  await title.waitFor({ state: "hidden" });
  let written = "";
  for (let i = 0; i < 30 && !/layout:\s*manual/.test(written); i += 1) {
    await page.waitForTimeout(300);
    written = await readFile(standInFile, "utf8");
  }
  assert.match(written, /layout:\s*manual/, "manual layout was not written");
  // A further drag is now written without a prompt.
  await dragClient(page);
  await page.waitForTimeout(500);
  assert.equal(await title.count(), 0, "prompt came back in manual layout");
  assert.deepEqual(errors, [], "page errors");
  note(
    "e first-drag dialog shown on a stand-in file; Put it back and Switch to manual both resolve it",
  );
  await context.close();
});
if (STAND_IN) await writeFile(standInFile, standInSource);

// (f) a kind without a lens switch stays technical; architecture is unchanged.
const lensOf = (page) =>
  page.evaluate(async () => {
    const { lensStore } = await import("/src/shell/lens-store.ts");
    const { target, lens, position } = lensStore.get();
    return { target, lens, position, hash: window.location.hash };
  });
await checkStandIn("f lens on a stand-in file", async () => {
  const { context, page } = await open(base, standInPath, "light", 1440);
  await page.locator("body").click({ position: { x: 700, y: 600 } });
  await page.keyboard.press("l");
  await page.waitForTimeout(800);
  const afterL = await lensOf(page);
  assert.equal(afterL.target, "technical", "L moved a stand-in file");
  assert.equal(afterL.position, 0);
  assert.doesNotMatch(afterL.hash, /lens=visual/);
  await context.close();
  const hashed = await open(base, `${standInPath}&lens=visual`, "light", 1440);
  await hashed.page.waitForTimeout(800);
  const state = await lensOf(hashed.page);
  assert.equal(state.target, "technical", "lens=visual hash opened visual");
  assert.equal(state.position, 0);
  assert.equal(
    (await hashed.page.locator('[data-slot="diagram-title"]:visible').count()) >
      0,
    true,
  );
  await hashed.context.close();
  note(
    "f stand-in file: L is a no-op and lens=visual in the hash shows technical",
  );
});
await check("f lens on architecture and across tabs", async () => {
  const { context, page } = await open(base, architecturePath, "light", 1440);
  await page.locator("body").click({ position: { x: 700, y: 600 } });
  await page.keyboard.press("l");
  await page.waitForTimeout(1500);
  const visual = await lensOf(page);
  assert.equal(visual.target, "visual", "L no longer toggles architecture");
  assert.match(visual.hash, /lens=visual/);
  await page.keyboard.press("l");
  await page.waitForTimeout(1500);
  assert.equal((await lensOf(page)).target, "technical");
  if (STAND_IN) {
    // Switch to a stand-in file in the same app, then back: architecture's switch still works.
    await page.evaluate((path) => {
      window.location.hash = `d/${path}`;
    }, standInPath);
    await page.waitForTimeout(2000);
    await page.keyboard.press("l");
    await page.waitForTimeout(800);
    assert.equal(
      (await lensOf(page)).target,
      "technical",
      "L moved the stand-in file after a tab switch",
    );
  } else skip("f architecture: tab switch to a stand-in file");
  await page.evaluate((path) => {
    window.location.hash = `d/${path}`;
  }, architecturePath);
  await page.waitForTimeout(2500);
  await page.locator("body").click({ position: { x: 700, y: 600 } });
  await page.keyboard.press("l");
  await page.waitForTimeout(1500);
  assert.equal(
    (await lensOf(page)).target,
    "visual",
    "architecture lost L after a stand-in tab",
  );
  await context.close();
  const hashed = await open(
    base,
    `${architecturePath}&lens=visual`,
    "light",
    1440,
  );
  await hashed.page.waitForTimeout(800);
  assert.equal(
    (await lensOf(hashed.page)).target,
    "visual",
    "lens=visual hash broke on architecture",
  );
  await hashed.context.close();
  note(
    "f architecture: L toggles, lens=visual hash works, still so after visiting a stand-in file when one exists",
  );
});

await browser.close();
removeStandIn();
console.log(
  `\n${results.length} checks passed, ${skipped.length} skipped, ${failures.length} failed`,
);
if (skipped.length)
  console.log(`skipped (${noStandIn}): ${skipped.join("; ")}`);
if (failures.length) {
  for (const failure of failures) console.error(`  ${failure}`);
  process.exit(1);
}
