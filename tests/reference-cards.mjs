/** DG-114 reference cards across kinds, views, widths and the offline page, in an isolated application; shared user files are never written. */
/* global localStorage, document, MutationObserver, KeyboardEvent */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, expect } from "@playwright/test";
import { PACK_INIT_SCRIPT, themeValue } from "./pack-values.mjs";
const root = process.cwd();
const sandbox = await mkdtemp(path.join(tmpdir(), "atlas-reference-cards-"));
const evidence = process.env.UI_EVIDENCE ?? "/tmp/atlas-reference-cards";
const port = Number(process.env.REVIEW_PORT ?? 5199);
const base = `http://localhost:${port}`;
const results = [],
  errors = [],
  writes = [];
let browser,
  server,
  log = "";
try {
  await mkdir(evidence, { recursive: true });
  for (const name of [
    "src",
    "server",
    "scripts",
    "schema",
    "public",
    "workspace",
    "catalog",
    "patches",
    "index.html",
    "package.json",
    "vite.config.ts",
    "tsconfig.json",
  ]) {
    await cp(path.join(root, name), path.join(sandbox, name), {
      recursive: true,
    });
  }
  await symlink(
    path.join(root, "node_modules"),
    path.join(sandbox, "node_modules"),
    "dir",
  );
  const config = path.join(sandbox, "vite.config.ts");
  await writeFile(
    config,
    (await readFile(config, "utf8"))
      .replace(
        'cacheDir: "node_modules/.vite-atlas"',
        'cacheDir: ".evidence/node_modules/.vite-atlas"',
      )
      .replace(
        "plugins:",
        `server: { fs: { allow: ${JSON.stringify([sandbox, await realpath(sandbox), root])} } }, plugins:`,
      ),
  );

  const refs = path.join(sandbox, "workspace", "refs");
  await mkdir(refs);
  await writeFile(
    path.join(refs, "gateway.yaml"),
    'diagram: "1"\ntitle: Data gateway\ncomponent:\n  icon: lucide/server\n  description: Moves data between sites.\nnodes: [{id: gw, title: Gateway}, {id: db, title: Store}]\nflows:\n  - gw -> db: {label: Write}\n',
  );
  await writeFile(
    path.join(refs, "org-chart.yaml"),
    'diagram: "2"\nkind: tree\nnodes:\n  - id: ceo\n    title: CEO\n    children:\n      - {id: cto, title: CTO}\n',
  );
  await writeFile(
    path.join(refs, "host.yaml"),
    'diagram: "1"\ntitle: Reference host\nnodes: [{id: a, title: Source, description: Reads the source.}, {id: b, title: Target}, {id: c, title: Sink}]\nflows:\n  - a -> b: {label: Sync, protocolRef: ws/refs/gateway, secure: tls}\n  - b -> c: {label: Load, protocolRef: catalog/generic/protocols/web/https}\n  - a -> c: {label: Org, protocolRef: ws/refs/org-chart}\nvisual:\n  lanes: [{id: source, role: sources, title: Source}, {id: target, role: targets, title: Target}]\n  boxes:\n    - {id: a, lane: source, title: Source, members: [a]}\n    - {id: bc, lane: target, title: Targets, members: [b, c]}\n',
  );
  await writeFile(
    path.join(refs, "sequence-host.yaml"),
    'diagram: "2"\nkind: sequence\nparticipants:\n  - {id: u, title: User}\n  - {id: g, ref: ws/refs/gateway}\nmessages:\n  - u -> g: {label: Call, protocolRef: ws/refs/gateway}\n',
  );
  server = spawn(
    process.execPath,
    [
      path.join(root, "node_modules/vite/bin/vite.js"),
      "--host",
      "localhost",
      "--port",
      String(port),
      "--strictPort",
    ],
    { cwd: sandbox },
  );
  server.stdout.on("data", (chunk) => {
    log += chunk;
  });
  server.stderr.on("data", (chunk) => {
    log += chunk;
  });
  for (let i = 0; i < 150; i++) {
    if (server.exitCode !== null) throw Error(log);
    try {
      if ((await fetch(`${base}/api/session`)).ok) break;
    } catch {
      /* Starting. */
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  browser = await chromium.launch();
  // Every protocol chip is a badge trigger (`data-protocol-trigger`, role=button, tabIndex 0).
  const chip = (page, name) =>
    page.locator("[data-protocol-trigger]").filter({ hasText: name }).first();
  const card = (page) => page.locator('[data-slot="details-card"]');
  const box = (locator) =>
    locator.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { width: Math.round(r.width), height: Math.round(r.height) };
    });
  for (const theme of ["light", "dark"])
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ]) {
      const context = await browser.newContext({ viewport: { width, height } });
      await context.addInitScript(PACK_INIT_SCRIPT);
      await context.addInitScript(
        (theme) =>
          localStorage.setItem(
            globalThis.__atlasPack.preferenceKey,
            theme === "dark"
              ? globalThis.__atlasPack.dark
              : globalThis.__atlasPack.light,
          ),
        theme,
      );
      const page = await context.newPage();
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("request", (request) => {
        if (
          request.url().includes("/api/workspace/") &&
          !["GET", "HEAD"].includes(request.method())
        )
          writes.push({ url: request.url(), method: request.method() });
      });
      // Navigate and prove the requested theme is the applied one.
      const open = async (hash) => {
        await page.goto(`${base}/${hash}`);
        await expect
          .poll(() =>
            page.evaluate(() => document.documentElement.dataset.theme),
          )
          .toBe(themeValue(theme));
      };
      await open("#d/refs/host.yaml");
      // Criterion 1 and 6: the diagram chip, its 480 px card and 352 px preview.
      const gateway = chip(page, "Data gateway");
      await expect(gateway).toBeVisible({ timeout: 30000 });
      await gateway.hover();
      await expect(card(page)).toBeVisible();
      const preview = card(page).locator('[data-slot="component-preview"]');
      await expect(preview).toBeVisible();
      await expect(
        card(page).getByText("Architecture", { exact: true }),
      ).toBeVisible();
      await expect(card(page)).toContainText("Moves data between sites.");
      await expect(
        card(page).getByRole("link", { name: "Open diagram", exact: true }),
      ).toBeVisible();
      const wide = await box(card(page));
      if (width === 1440) {
        assert.equal(wide.width, 480, `${theme}: diagram card width`);
        assert.equal(
          (await box(preview)).height,
          352,
          `${theme}: preview height`,
        );
      }
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
        `${theme} ${width}: no horizontal scroll`,
      );
      await card(page).screenshot({
        path: path.join(evidence, `${theme}-${width}-diagram-card.png`),
      });
      await page.mouse.move(0, 0);
      await expect(card(page)).toHaveCount(0);
      // Criterion 6: the catalog card stays 320 px.
      await chip(page, "HTTPS").hover();
      await expect(card(page)).toBeVisible();
      if (width === 1440)
        assert.equal(
          (await box(card(page))).width,
          320,
          `${theme}: catalog card width`,
        );
      await page.mouse.move(0, 0);
      await expect(card(page)).toHaveCount(0);
      // Review Focus 5: keyboard path past the inert preview, Escape returns focus.
      await gateway.focus();
      await page.keyboard.press("Enter");
      await expect(card(page)).toBeVisible();
      await page.keyboard.press("Tab");
      const focusedInside = await page.evaluate(() => {
        const el = document.activeElement;
        return (
          Boolean(el?.closest('[data-slot="details-card"]')) &&
          !el.closest("[inert]")
        );
      });
      assert.ok(
        focusedInside,
        `${theme} ${width}: Tab lands on a card control`,
      );
      await page.keyboard.press("Escape");
      await expect(card(page)).toHaveCount(0);
      await expect(gateway).toBeFocused();
      // Criterion 1: an untitled tree diagram goes by its file name with the tree mark.
      await expect(
        chip(page, "org-chart").locator(".lucide-folder-tree"),
      ).toHaveCount(1);
      // Criterion 8: a sequence participant referencing a diagram opens the card with the hint.
      await open("#d/refs/sequence-host.yaml");
      const participant = page.locator('.react-flow__node[data-id="g"]');
      // The node box spans the lifeline, whose centre is the pane; hover the header card.
      await participant.locator(".pointer-events-auto").first().hover();
      await expect(
        card(page).locator('[data-slot="details-card-hint"]'),
      ).toHaveText("Press Enter or double-click to open it read-only.");
      await page.mouse.move(0, 0);
      await participant.focus();
      await page.keyboard.press("?");
      await expect(card(page)).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(participant).toBeFocused();
      // `?` in the moment after a pointer card closed. Radix hands focus back a task after the
      // close; that late hand-back must not pull focus out of the new keyboard card, which
      // closed it (the step above failed this way at phone width when the key beat the task).
      // Focus starts on the other participant, so focusing `g` below is a real move.
      await page.locator('.react-flow__node[data-id="u"]').focus();
      await participant.locator(".pointer-events-auto").first().hover();
      await expect(card(page)).toBeVisible();
      const raced = await page.evaluate(async () => {
        const shown = () =>
          document.querySelector('[data-slot="details-card"]');
        const node = document.querySelector('.react-flow__node[data-id="g"]');
        const closed = new Promise((resolve) => {
          const watch = new MutationObserver(() => {
            if (shown()) return;
            watch.disconnect();
            resolve();
          });
          watch.observe(document.body, { childList: true, subtree: true });
        });
        node.focus(); // Focus outside the pointer card closes it.
        const timeout = new Promise((resolve) => setTimeout(resolve, 3000));
        if ((await Promise.race([closed.then(() => true), timeout])) !== true)
          return { closed: false };
        node.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "?",
            bubbles: true,
            cancelable: true,
          }),
        );
        await new Promise((resolve) => setTimeout(resolve, 100));
        return {
          closed: true,
          open: Boolean(shown()),
          focusInCard: Boolean(
            document.activeElement?.closest('[data-slot="details-card"]'),
          ),
        };
      });
      assert.deepEqual(
        raced,
        { closed: true, open: true, focusInCard: true },
        `${theme} ${width}: ? right after a pointer card closed`,
      );
      await page.keyboard.press("Escape");
      await expect(participant).toBeFocused();
      await page.mouse.move(0, 0);
      // Criterion 8: canvas-only preview mode opens the card on click.
      await open("#d/refs/host.yaml&canvas=only");
      // Every architecture node has a card; node `a` shows its description.
      await page.locator('.react-flow__node[data-id="a"]').click();
      await expect(card(page)).toContainText("Reads the source.");
      await page.keyboard.press("Escape");
      await expect(card(page)).toHaveCount(0);
      await chip(page, "Data gateway").click();
      await expect(card(page)).toBeVisible();
      await page.keyboard.press("Escape");
      // Criterion 10: the visual view.
      await open("#d/refs/host.yaml&lens=visual");
      // Both lens panes stay mounted; the hidden technical one comes first in the page.
      const visualChip = page
        .locator('[data-lens-pane="visual"] [data-protocol-trigger]')
        .filter({ hasText: "Data gateway" })
        .first();
      await expect(visualChip).toBeVisible({ timeout: 30000 });
      await visualChip.hover();
      await expect(
        card(page).locator('[data-slot="component-preview"]'),
      ).toBeVisible();
      await page.mouse.move(0, 0);
      await expect(card(page)).toHaveCount(0);
      const single = page
        .locator('[data-slot="capability-box"]')
        .filter({ hasText: "Source" })
        .first();
      await single.hover();
      await expect(card(page)).toContainText("Reads the source.");
      await page.mouse.move(0, 0);
      await expect(card(page)).toHaveCount(0);
      const merged = page
        .locator('[data-slot="capability-box"]')
        .filter({ hasText: "Targets" });
      await merged.hover();
      await page.waitForTimeout(700);
      await expect(card(page)).toHaveCount(0);
      await page.mouse.move(0, 0);
      await page.screenshot({
        path: path.join(evidence, `${theme}-${width}-visual.png`),
      });
      results.push({ theme, width, wide });
      await context.close();
    }
  {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      acceptDownloads: true,
    });
    const page = await context.newPage();
    await page.goto(`${base}/#d/refs/host.yaml`);
    await expect(chip(page, "Data gateway")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Export", exact: true }).click();
    const downloadEvent = page.waitForEvent("download", { timeout: 120000 });
    await page
      .getByRole("menuitem", { name: "Interactive HTML", exact: true })
      .click();
    const htmlPath = path.join(evidence, "reference-host.html");
    await (await downloadEvent).saveAs(htmlPath);
    const offline = await context.newPage();
    const requests = [],
      offlineErrors = [];
    offline.on("request", (request) => {
      if (/^https?:/.test(request.url())) requests.push(request.url());
    });
    offline.on("pageerror", (error) => offlineErrors.push(error.message));
    await offline.goto(pathToFileURL(htmlPath).href);
    const offlineChip = chip(offline, "Data gateway");
    await expect(offlineChip.locator(".lucide-server")).toHaveCount(1);
    await offlineChip.focus();
    await offline.keyboard.press("Enter");
    await expect(
      card(offline).locator(
        '[data-slot="component-preview"] .react-flow__node[data-id="gw"]',
      ),
    ).toBeVisible();
    assert.deepEqual(requests, []);
    assert.deepEqual(offlineErrors, []);
    await offline.screenshot({ path: path.join(evidence, "offline.png") });
    await context.close();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
  await writeFile(
    path.join(evidence, "results.json"),
    JSON.stringify({ results, errors, writes }, null, 2),
  );
  console.log(
    JSON.stringify({ cases: results.length, errors, writes, evidence }),
  );
} finally {
  await browser?.close();
  server?.kill();
  await rm(sandbox, { recursive: true, force: true });
}
