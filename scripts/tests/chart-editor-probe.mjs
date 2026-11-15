/**
 * DG-176, DG-196: browser probe of the chart editor (run by hand; not part of `pnpm check`). It
 * serves `helpers/chart-editor-probe-entry.tsx` from a Vite dev server on 127.0.0.1 (port
 * ATLAS_PROBE_PORT, default 5195 + the local testPortOffset), opens the editor in Playwright Chromium and checks:
 * - the block draws through brand-ui (an SVG with marks) before and after the edit;
 * - the editor opens on Type with the block's chart selected; every tab opens without choosing
 *   a type and shows the preview, which draws the chart live;
 * - Refine: a direction redraws the preview; the legend is a row above the chart at Full and
 *   Half width, and Arrangement: List stacks it; no empty band under the legend;
 * - a click on a bar opens Annotate › Selected point: "Highlight this bar" writes the head's
 *   `hero`, "Add a note here" adds a note that the preview draws;
 * - a click on the title, the subtitle or the source opens Annotate › Title & text with that
 *   field focused;
 * - a series colour and value labels, a reference line, the source line and the dek write back;
 * - Data: the grid fills the column; a ragged CSV line is kept and reported, and Apply waits
 *   for it; renaming a column keeps its style; three pasted rows reach the preview in 500 ms;
 *   the header switch and Swap rows and columns turn the grid;
 * - Apply writes and keeps the editor open; Save chart writes and closes it;
 * - Escape with changes not applied asks first; Keep editing returns to the field;
 * - a scale: a click on a segment opens Refine › Segment; tone, colour, stripes and a marker's
 *   callout write to the head;
 * - no page error, no console error.
 * Writes screenshots to ATLAS_PROBE_OUT (default the system temp folder) and its log to stdout.
 */
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { createServer } from "vite";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_PROBE_PORT ?? testPort(5195));
const out = process.env.ATLAS_PROBE_OUT ?? join(tmpdir(), "atlas-chart-probe");
await mkdir(out, { recursive: true });

// The page opens in the active pack's light app theme.
const LIGHT_THEME = loadOrganizationPack({ root, log: null }).manifest.theme
  .schemes.light;

const PAGE = `<!doctype html>
<html lang="en" data-theme="${LIGHT_THEME}" data-color-scheme="light">
  <head><meta charset="UTF-8" /><link rel="icon" href="data:," /><title>Atlas chart editor</title></head>
  <body><div id="app"></div>
    <script type="module" src="/scripts/tests/helpers/chart-editor-probe-entry.tsx"></script>
  </body>
</html>`;

const server = await createServer({
  root,
  configFile: false,
  logLevel: "warn",
  cacheDir: process.env.ATLAS_PROBE_CACHE ?? join(out, "vite-cache"),
  esbuild: { jsx: "automatic" },
  server: { host: "127.0.0.1", port, strictPort: true, hmr: false },
  plugins: [
    atlasPack(),
    tailwindcss(),
    {
      name: "atlas-chart-probe-page",
      configureServer(vite) {
        vite.middlewares.use(async (req, res, next) => {
          if (req.url !== "/chart-probe.html") return next();
          const html = await vite.transformIndexHtml(req.url, PAGE);
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.end(html);
        });
      },
    },
  ],
});
await server.listen();

const results = [];
const check = (name, ok, detail = "") =>
  results.push(
    `${ok ? "PASS" : "FAIL"} ${name}${ok || !detail ? "" : `: ${detail}`}`,
  );
const verify = async (name, fn) => {
  try {
    await fn();
    results.push(`PASS ${name}`);
  } catch (error) {
    results.push(
      `FAIL ${name}: ${String(error.message ?? error).split("\n")[0]}`,
    );
  }
};

const SLOT = "atlas-chart-editor";
const TABS = ["type", "data", "refine", "annotate", "layout"];

const browser = await chromium.launch({
  executablePath: process.env.ATLAS_PROBE_BROWSER || undefined,
});
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("response", (response) => {
    if (response.status() >= 400)
      errors.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(`http://127.0.0.1:${port}/chart-probe.html`, {
    timeout: 120_000,
  });
  await page.waitForSelector("body[data-probe-ready]", { timeout: 120_000 });
  const shot = (name) =>
    page.screenshot({ path: join(out, `${name}.png`), fullPage: false });
  const marks = (scope) =>
    scope.evaluate(
      (root) =>
        Array.from(
          root.querySelectorAll("svg path, svg rect, svg circle"),
        ).filter((m) => {
          const b = m.getBoundingClientRect();
          return b.width > 0 || b.height > 0;
        }).length,
    );

  const block = page.locator('[data-slot="atlas-chart"]');
  const dialog = page.locator(`[role="dialog"][data-slot="${SLOT}"]`);
  const preview = dialog.locator("[data-preview]");
  const tab = (id) => dialog.locator(`[data-slot="${SLOT}-tab-${id}"]`);
  const openTab = async (id) => {
    await tab(id).click();
    await dialog
      .locator(`[data-slot="${SLOT}-panel-${id}"][data-state="active"]`)
      .waitFor({ timeout: 5000 });
  };
  /** Opens the section `name` (on its tab) and returns it. */
  const openSection = async (tabId, name) => {
    await openTab(tabId);
    const section = dialog.locator(`[data-section="${name}"]`);
    const trigger = section.locator("[data-section-trigger]");
    if ((await trigger.getAttribute("aria-expanded")) !== "true")
      await trigger.click();
    return section;
  };
  const focusedId = () => page.evaluate(() => document.activeElement?.id ?? "");
  const lastApplied = () =>
    page.evaluate(() => window.__chartProbe.applied.at(-1));
  const appliedCount = () =>
    page.evaluate(() => window.__chartProbe.applied.length);

  await verify(
    "the block draws through brand-ui (an SVG with marks)",
    async () => {
      await page.waitForFunction(
        () =>
          document.querySelector(
            '[data-slot="atlas-chart"] [data-part="chart-drawing"] svg',
          ),
        null,
        { timeout: 60_000 },
      );
      // The lazy drawing replaces the fallback; wait for the reveal.
      await page.waitForTimeout(1500);
      const n = await marks(block);
      if (n < 6) throw new Error(`${n} marks`);
    },
  );
  await shot("chart-block-before");

  await page.locator('[data-action="open"]').click();
  await verify(
    "the editor opens on Type with the block's chart selected and the recipes",
    async () => {
      await dialog.waitFor({ timeout: 10_000 });
      if ((await tab("type").getAttribute("data-state")) !== "active")
        throw new Error("Type is not the open tab");
      const chart = await dialog
        .locator('[data-chart][aria-checked="true"]')
        .getAttribute("data-chart");
      if (chart !== "bar") throw new Error(`chart ${chart}`);
      const recipes = await dialog.locator("[data-recipe]").count();
      if (recipes < 5) throw new Error(`${recipes} recipes`);
    },
  );
  await verify("the preview draws the chart live", async () => {
    await preview
      .locator("[data-part='chart-drawing'] svg")
      .first()
      .waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1200);
    const n = await marks(preview);
    if (n < 6) throw new Error(`${n} marks`);
  });
  await verify("every tab opens and shows the preview beside it", async () => {
    for (const id of TABS) {
      await openTab(id);
      if (!(await preview.isVisible())) throw new Error(`${id}: no preview`);
      await page.waitForTimeout(300);
      await shot(`chart-editor-tab-${id}`);
    }
    const cell = await dialog.getByLabel("Row 1, Region").count();
    if (cell !== 0) throw new Error("the grid shows outside Data");
    await openTab("data");
    const north = await dialog.getByLabel("Row 1, Region").inputValue();
    if (north !== "North") throw new Error(`cell ${north}`);
  });
  await verify(
    "the grid fills the left column, down to the bottom of the panel",
    async () => {
      const got = await dialog.evaluate((root, slot) => {
        const grid = root.querySelector(`[data-slot="${slot}-grid"]`);
        const panel = root.querySelector(
          `[data-slot="${slot}-panel-data"][data-state="active"]`,
        );
        const rect = (s) =>
          root.querySelector(`[data-slot="${s}"]`)?.getBoundingClientRect();
        const column = rect(`${slot}-settings-column`);
        const previewColumn = rect(`${slot}-preview-column`);
        if (!grid || !panel || !column || !previewColumn) return null;
        // What sits under the grid inside the panel (the chart's data hint): the grid takes
        // the rest, so the panel's bottom less those lines and their gaps is the grid's bottom.
        let under = 0;
        for (let at = grid; at && at !== panel; at = at.parentElement)
          for (
            let next = at.nextElementSibling;
            next;
            next = next.nextElementSibling
          )
            under += next.getBoundingClientRect().height;
        const box = grid.getBoundingClientRect();
        return {
          slack: Math.round(
            panel.getBoundingClientRect().bottom - box.bottom - under,
          ),
          gridHeight: Math.round(box.height),
          left: column.left < previewColumn.left,
        };
      }, SLOT);
      if (!got) throw new Error("no grid, panel or columns");
      if (!got.left) throw new Error("the settings are not the left column");
      if (got.slack > 24 || got.gridHeight < 300)
        throw new Error(JSON.stringify(got));
    },
  );

  await verify(
    "Refine: bars (horizontal) and stacked redraw the preview",
    async () => {
      const direction = await openSection("refine", "direction");
      await direction
        .locator('[data-choices="orientation"] [data-value="horizontal"]')
        .click();
      await direction
        .locator('[data-choices="stacking"] [data-value="stacked"]')
        .click();
      await page.waitForTimeout(1200);
      const n = await marks(preview);
      if (n < 6) throw new Error(`${n} marks`);
      await shot("chart-editor-horizontal-stacked");
      await direction
        .locator('[data-choices="orientation"] [data-value="vertical"]')
        .click();
      await direction
        .locator('[data-choices="stacking"] [data-value="none"]')
        .click();
    },
  );

  // Owner, 2026-10-19: the legend is a row above the chart by default, at every width (brand-ui
  // stacks it below 480 px unless told), and "Arrangement" in the Legend part makes it a list.
  const legendOf = (scope) =>
    scope.evaluate((root) => {
      const box = root.querySelector('[data-slot="container-legend-root"]');
      const list = box?.querySelector('[data-slot="chart-legend"]');
      const items = list ? Array.from(list.children) : [];
      return {
        layout: box?.getAttribute("data-container-legend-layout") ?? null,
        position: box?.getAttribute("data-container-legend-position") ?? null,
        direction: list ? getComputedStyle(list).flexDirection : null,
        lines: new Set(
          items.map((el) => Math.round(el.getBoundingClientRect().top)),
        ).size,
        items: items.length,
      };
    });
  await verify(
    "the legend is a row above the chart, at Half width too; Arrangement: List stacks it",
    async () => {
      const expectLegend = async (want, where) => {
        await page.waitForTimeout(900);
        const got = await legendOf(preview);
        const ok =
          got.position === "top" &&
          got.layout === want.layout &&
          got.direction === want.direction &&
          got.items === 2 &&
          got.lines === want.lines;
        if (!ok) throw new Error(`${where}: ${JSON.stringify(got)}`);
      };
      const row = { layout: "row", direction: "row", lines: 1 };
      const list = { layout: "stack", direction: "column", lines: 2 };
      await expectLegend(row, "full width");
      await dialog
        .locator('[data-choices="width"] [data-value="half"]')
        .click();
      await expectLegend(row, "half width");
      await shot("chart-editor-legend-row-half");
      const legend = await openSection("refine", "legend");
      const arrangement = legend.locator('[data-choices="legend-layout"]');
      const selected = () =>
        arrangement.locator('[data-state="on"]').getAttribute("data-value");
      if ((await selected()) !== "row")
        throw new Error(`Arrangement shows ${await selected()}`);
      await arrangement.locator('[data-value="list"]').click();
      await expectLegend(list, "list");
      if ((await selected()) !== "list")
        throw new Error(`Arrangement shows ${await selected()} after List`);
      await shot("chart-editor-legend-list-half");
      await arrangement.locator('[data-value="row"]').click();
      await expectLegend(row, "back to row");
      await dialog
        .locator('[data-choices="width"] [data-value="full"]')
        .click();
    },
  );

  // Owner, 2026-10-19: no wide empty band between the legend row and the top of the bars.
  await verify(
    "the bars start just under the legend row, with no empty band",
    async () => {
      await page.waitForTimeout(900);
      const got = await preview.evaluate((root) => {
        const box = root.querySelector('[data-slot="container-legend-root"]');
        const legend = box?.querySelector('[data-slot="chart-legend"]');
        const svg = box?.querySelector("svg");
        // The plot group: brand-ui translates it by the margin's left and top.
        const plot = svg?.querySelector(':scope > g[transform^="translate"]');
        if (!legend || !svg || !plot) return null;
        return {
          legendBottom: legend.getBoundingClientRect().bottom,
          svgTop: svg.getBoundingClientRect().top,
          plotTop: Number(
            /translate\(\s*[-\d.]+[ ,]+([-\d.]+)/.exec(
              plot.getAttribute("transform"),
            )?.[1],
          ),
        };
      });
      if (!got || !Number.isFinite(got.plotTop))
        throw new Error(
          `no legend or plot in the preview: ${JSON.stringify(got)}`,
        );
      // brand-ui's 16 px legend gap plus the 8 px top margin; it was 16 + 40.
      const gap = Math.round(got.svgTop + got.plotTop - got.legendBottom);
      if (gap > 28) throw new Error(`legend to the top of the plot: ${gap} px`);
      await shot("chart-editor-legend-gap");
    },
  );

  await verify(
    "a click on a bar opens Annotate › Selected point on it",
    async () => {
      await page.waitForTimeout(1200);
      // The widest rects with a height are the bars; click the last one.
      const handle = await preview.evaluateHandle((root) => {
        const rects = Array.from(root.querySelectorAll("svg rect")).filter(
          (r) => {
            const b = r.getBoundingClientRect();
            return b.width > 8 && b.height > 8 && b.width < 200;
          },
        );
        return rects[rects.length - 1] ?? null;
      });
      const el = handle.asElement();
      if (!el) throw new Error("no bar rect");
      await el.click();
      await dialog
        .locator(`[data-slot="${SLOT}-panel-annotate"][data-state="active"]`)
        .waitFor({ timeout: 5000 });
      await dialog
        .locator('[data-section="point"] [data-selected-point]')
        .waitFor({ timeout: 5000 });
    },
  );
  await verify(
    "Highlight this bar writes the hero; Add a note here adds a note",
    async () => {
      await dialog.locator('[data-action="hero"]').click();
      await dialog.locator('[data-action="add-note"]').click();
      await dialog
        .locator('[data-section="notes"] [data-note]')
        .waitFor({ timeout: 5000 });
      if (!(await focusedId()).endsWith("-note-0-text"))
        throw new Error(`focus on ${await focusedId()}`);
      await dialog
        .locator('[data-section="notes"]')
        .getByLabel("Text")
        .first()
        .fill("Best quarter");
      await page.waitForTimeout(600);
      const text = await preview.textContent();
      if (!text?.includes("Best quarter")) throw new Error("note not drawn");
    },
  );
  await shot("chart-editor-note");

  await verify(
    "a click on the title opens Annotate › Title & text with Title focused",
    async () => {
      await openTab("type");
      await preview.locator('[data-preview-part="title"]').click();
      await dialog
        .locator(`[data-slot="${SLOT}-panel-annotate"][data-state="active"]`)
        .waitFor({ timeout: 5000 });
      await page.waitForTimeout(200);
      const id = await focusedId();
      if (!id.endsWith("-title")) throw new Error(`focus on ${id}`);
      await shot("chart-editor-title-click");
    },
  );

  await verify(
    "series colour and value labels, a reference line, dek and source write back",
    async () => {
      const series = await openSection("refine", "series");
      // The house colour picker: open it, then pick the palette's fifth colour.
      await series
        .locator('[data-color-field="series"]')
        .getByRole("button", { name: "Colour", exact: true })
        .click();
      await page.getByRole("radio", { name: "chart-5", exact: true }).click();
      await series
        .locator('[data-choices="labels"] [data-value="outside"]')
        .click();
      const reference = await openSection("annotate", "reference");
      await reference.locator('[data-action="add-reference"]').click();
      await reference.getByLabel("Value", { exact: true }).first().fill("100");
      await reference
        .getByLabel("Label", { exact: true })
        .first()
        .fill("Target");
      await openTab("data");
      await preview.locator('[data-preview-part="dek"]').click();
      await page.waitForTimeout(200);
      if (!(await focusedId()).endsWith("-dek"))
        throw new Error(`dek click: focus on ${await focusedId()}`);
      await dialog
        .getByLabel("Subtitle (one line under the title)")
        .fill("Two years side by side");
      await preview.locator('[data-preview-part="source"]').click();
      await page.waitForTimeout(200);
      if (!(await focusedId()).endsWith("-source"))
        throw new Error(`source click: focus on ${await focusedId()}`);
      await dialog.getByLabel("Source", { exact: true }).fill("Finance");
      await page.waitForTimeout(800);
      const text = await preview.textContent();
      if (
        !text?.includes("Two years side by side") ||
        !text.includes("Source: Finance")
      )
        throw new Error("dek/source not in preview");
    },
  );
  const save = dialog.locator(`[data-slot="${SLOT}-apply"]`);
  const apply = dialog.locator(`[data-slot="${SLOT}-apply-keep"]`);
  await verify(
    "a ragged typed line is kept as typed and reported, not cut; Apply waits for it",
    async () => {
      await openTab("data");
      await dialog
        .locator('[data-choices="data-mode"] [data-value="csv"]')
        .click();
      const area = dialog.getByLabel("Data (CSV)");
      const before = await area.inputValue();
      await area.fill(`${before}\nOdd,1,2,3`);
      await area.blur();
      await dialog.locator("[data-source-problems]").waitFor({ timeout: 5000 });
      if (!(await area.inputValue()).endsWith("Odd,1,2,3"))
        throw new Error("the typed text was changed");
      if (!(await save.isDisabled()) || !(await apply.isDisabled()))
        throw new Error("Apply is offered while the typed data has a problem");
      await area.fill(before);
      await area.blur();
      await page.waitForTimeout(300);
      if (await dialog.locator("[data-source-problems]").count())
        throw new Error("problems still shown");
      await dialog
        .locator('[data-choices="data-mode"] [data-value="table"]')
        .click();
    },
  );
  await verify(
    "renaming a column keeps its series colour; the method note shows in the preview",
    async () => {
      await openTab("data");
      await dialog.getByLabel("Column 2").fill("FY2024");
      await page.waitForTimeout(500);
      const text = await preview.textContent();
      if (!text?.includes("FY2024"))
        throw new Error("renamed column not drawn");
      await preview.locator('[data-preview-part="title"]').click();
      await dialog.getByLabel("Method note").fill("Figures in k EUR");
      await page.waitForTimeout(300);
      if (
        !(
          await preview.locator("[data-part='method']").textContent()
        )?.includes("k EUR")
      )
        throw new Error("method not in preview");
      await dialog.getByLabel("Method note").fill("");
      await openTab("data");
      await dialog.getByLabel("Column 2").fill("2024");
    },
  );
  await verify("the grid edits the data", async () => {
    await openTab("data");
    await dialog.getByLabel("Row 2, Region").fill("East");
    await dialog.locator('[data-action="add-row"]').click();
    await dialog.getByLabel("Row 4, Region").fill("Central");
    await dialog.getByLabel("Row 4, 2024").fill("40");
    await dialog.getByLabel("Row 4, 2025").fill("55");
  });
  await shot("chart-editor-styled");
  const NEEDLES = [
    "color: 5",
    "labels: outside",
    "value: 100",
    "label: Target",
    "dek: Two years side by side",
    "source: Finance",
    "text: Best quarter",
    "\n---\nRegion,2024,2025\n",
    "East,90,110",
    "Central,40,55",
  ];
  const expectBody = (applied) => {
    const body = applied?.body ?? "";
    if (!/hero: (North|South|West|Central)\n/.test(body))
      throw new Error(`no hero in ${JSON.stringify(body)}`);
    for (const needle of NEEDLES)
      if (!body.includes(needle))
        throw new Error(
          `missing ${JSON.stringify(needle)} in ${JSON.stringify(body)}`,
        );
    if (applied.attributes.type !== "bar") throw new Error("type");
  };
  await verify(
    "Apply hands back the head above --- and the CSV below, and keeps the editor open",
    async () => {
      const before = await appliedCount();
      await apply.click();
      await page.waitForTimeout(400);
      if ((await appliedCount()) !== before + 1) throw new Error("not applied");
      if (!(await dialog.isVisible())) throw new Error("the editor closed");
      expectBody(await lastApplied());
    },
  );
  await verify(
    "the block redraws the applied design (dek, source, note, marks)",
    async () => {
      await page.waitForTimeout(1500);
      const text = await block.textContent();
      if (
        !text?.includes("Two years side by side") ||
        !text.includes("Source: Finance") ||
        !text.includes("Best quarter")
      )
        throw new Error(`block text ${text}`);
      const n = await marks(block);
      if (n < 6) throw new Error(`${n} marks`);
    },
  );
  await verify(
    "Escape with nothing changed since Apply closes the editor at once",
    async () => {
      await dialog.getByLabel("Row 1, Region").focus();
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden", timeout: 5000 });
    },
  );
  await verify(
    "a hero with two series keeps both colours and fades the other regions",
    async () => {
      const drawn = await block.evaluate((root) => {
        const bars = Array.from(
          root.querySelectorAll('[data-slot="chart-selection-mark"]'),
        );
        return {
          faded: bars.filter(
            (g) =>
              g.getAttribute("data-selection") === "excluded" &&
              getComputedStyle(g).opacity === "0.35",
          ).length,
          hero: bars.filter(
            (g) => g.getAttribute("data-selection") !== "excluded",
          ).length,
          fills: [
            ...new Set(
              bars
                .filter((g) => g.getAttribute("data-selection") !== "excluded")
                .map((g) => g.querySelector("rect")?.getAttribute("fill")),
            ),
          ],
        };
      });
      // Four regions times two years: one region at full strength, three faded.
      if (drawn.hero !== 2 || drawn.faded !== 6 || drawn.fills.length !== 2)
        throw new Error(JSON.stringify(drawn));
    },
  );
  await shot("chart-block-after");

  // A second round: unsaved changes, a recipe, then a different family through the picker.
  await page.locator('[data-action="open"]').click();
  await dialog.waitFor({ timeout: 10_000 });
  const discard = page.locator(`[data-slot="${SLOT}-discard"]`);
  await verify(
    "Escape with changes not applied asks first; Keep editing returns to the field",
    async () => {
      const title = await openSection("annotate", "text");
      const field = title.getByLabel("Title", { exact: true });
      await field.fill("Revenue, unsaved");
      await page.keyboard.press("Escape");
      await discard.waitFor({ timeout: 5000 });
      if (!(await dialog.isVisible())) throw new Error("the editor closed");
      await shot("chart-editor-discard");
      await page.locator(`[data-slot="${SLOT}-keep-editing"]`).click();
      await discard.waitFor({ state: "hidden", timeout: 5000 });
      if (!(await focusedId()).endsWith("-title"))
        throw new Error(`focus on ${await focusedId()}`);
      // DG-186: Escape closes the question first, the editor stays.
      await page.keyboard.press("Escape");
      await discard
        .waitFor({ timeout: 5000 })
        .catch(() => Promise.reject(new Error("a second Escape did not ask")));
      // Past the question's first frames: its Escape listener is set once it has drawn.
      await page.waitForTimeout(300);
      await page.keyboard.press("Escape");
      await discard
        .waitFor({ state: "hidden", timeout: 5000 })
        .catch(() =>
          Promise.reject(new Error("Escape did not close the question")),
        );
      if (!(await dialog.isVisible())) throw new Error("the editor closed");
      if ((await field.inputValue()) !== "Revenue, unsaved")
        throw new Error("the change was lost");
      await field.fill("Revenue by region");
    },
  );
  await verify(
    "the Highlighted columns recipe draws the hero in ink, the rest quiet",
    async () => {
      await openTab("type");
      await dialog.locator('[data-recipe="highlighted-columns"]').click();
      await page.waitForTimeout(1500);
      const fills = await preview.evaluate((root) =>
        Array.from(root.querySelectorAll("svg rect"))
          .filter(
            (r) =>
              r.getBoundingClientRect().height > 8 &&
              r.getBoundingClientRect().width > 8,
          )
          .map((r) => r.getAttribute("fill")),
      );
      if (
        !fills.includes("var(--chart-foreground)") ||
        !fills.includes("var(--chart-mono-4)")
      )
        throw new Error(fills.join(","));
      const keyShown = await dialog
        .locator('[data-slot="bar-chart-color-key"]')
        .evaluateAll((keys) =>
          keys.some((k) => k.getBoundingClientRect().height > 0),
        );
      if (keyShown) throw new Error("the colour key is shown for a hero chart");
      await shot("chart-editor-hero");
    },
  );
  await verify("a recipe sets chart, design and data", async () => {
    await dialog.locator('[data-recipe="line-with-events"]').click();
    const chart = await dialog
      .locator('[data-chart][aria-checked="true"]')
      .getAttribute("data-chart");
    if (chart !== "line") throw new Error(`chart ${chart}`);
    await page.waitForTimeout(1200);
    const text = await preview.textContent();
    if (!text?.includes("Launch")) throw new Error("note not drawn");
  });
  await shot("chart-editor-recipe-line");
  await verify("one search finds charts and recipes", async () => {
    await dialog.getByLabel("Find a chart").fill("donut");
    const charts = await dialog.locator("[data-chart]").count();
    const recipes = await dialog.locator("[data-recipe]").count();
    if (!charts || !recipes)
      throw new Error(`${charts} charts, ${recipes} recipes`);
    await dialog.getByLabel("Find a chart").fill("");
  });
  await verify("the picker: Part to whole › Donut draws a donut", async () => {
    await dialog.locator('[data-category="part"]').click();
    await dialog.locator('[data-chart="donut"]').click();
    await page.waitForTimeout(1200);
    const n = await marks(preview);
    if (n < 3) throw new Error(`${n} marks`);
  });
  await shot("chart-editor-donut");
  await verify(
    "the picker: Distribution › Scatter, Comparison › Heatmap, Flow › Funnel draw",
    async () => {
      for (const [category, chart] of [
        ["distribution", "scatter"],
        ["comparison", "heatmap"],
        ["flow", "funnel"],
        ["comparison", "radar"],
        ["time", "area"],
      ]) {
        const chip = dialog.locator(`[data-category="${category}"]`);
        if ((await chip.getAttribute("data-state")) !== "on")
          await chip.click();
        await dialog.locator(`[data-chart="${chart}"]`).click();
        await page.waitForTimeout(1000);
        const n = await marks(preview);
        if (n < 2) throw new Error(`${chart}: ${n} marks`);
        await shot(`chart-editor-${chart}`);
      }
    },
  );
  await verify(
    "the Overage scale recipe draws segments, markers, bracket, break and stop",
    async () => {
      await dialog.locator('[data-recipe="overage-scale"]').click();
      await page.waitForTimeout(1800);
      for (const part of ["bracket", "break", "stop", "ticks"])
        if ((await preview.locator(`[data-part="${part}"]`).count()) !== 1)
          throw new Error(`no ${part}`);
      if ((await preview.locator("[data-marker]").count()) !== 3)
        throw new Error("markers");
      const text = await preview.textContent();
      for (const needle of [
        "Purchased capacity",
        // The preview beside the settings is narrower: the label wraps after "usage".
        "Overage: usage",
        "80%",
        "90%",
        "100%",
        "10x: the system stops",
        "10x purchased",
        "Notifications to the Service Account Owner",
      ])
        if (!text?.includes(needle))
          throw new Error(`missing ${needle} in ${text}`);
      const fills = await preview.evaluate((root) =>
        Array.from(root.querySelectorAll("svg rect"))
          .filter(
            (r) =>
              r.getBoundingClientRect().height > 20 &&
              r.getBoundingClientRect().width > 40,
          )
          .map((r) => r.getAttribute("fill")),
      );
      if (
        !fills.includes("var(--success)") ||
        !fills.includes("var(--warning)")
      )
        throw new Error(fills.join(","));
      await shot("chart-editor-scale");
    },
  );
  await verify(
    "a segment that starts above 0 leaves a transparent spacer before it",
    async () => {
      await openTab("data");
      await dialog.getByLabel("Row 1, From").fill("10");
      await page.waitForTimeout(900);
      const fills = await preview.evaluate((root) =>
        Array.from(root.querySelectorAll("svg rect"))
          .filter(
            (r) =>
              r.getBoundingClientRect().height > 20 &&
              r.getBoundingClientRect().width > 4,
          )
          .map((r) => r.getAttribute("fill")),
      );
      if (fills.filter((f) => f === "transparent").length < 1)
        throw new Error(fills.join(","));
      await dialog.getByLabel("Row 1, From").fill("0");
      await page.waitForTimeout(300);
    },
  );
  await verify(
    "a click on a segment opens Refine › Segment; tone and marker edits write to the head",
    async () => {
      const seg = await preview.evaluateHandle((root) => {
        const rects = Array.from(root.querySelectorAll("svg rect")).filter(
          (r) => {
            const b = r.getBoundingClientRect();
            return (
              b.height > 20 &&
              b.width > 40 &&
              r.getAttribute("fill") === "var(--warning)"
            );
          },
        );
        return rects[0] ?? null;
      });
      const el = seg.asElement();
      if (!el) throw new Error("no overage segment");
      await el.click();
      const segment = dialog.locator('[data-section="segment"]');
      await dialog
        .locator(`[data-slot="${SLOT}-panel-refine"][data-state="active"]`)
        .waitFor({ timeout: 5000 });
      await segment.locator('[data-choices="tone"]').waitFor({ timeout: 5000 });
      await segment
        .locator('[data-choices="tone"] [data-value="negative"]')
        .click();
      // Colour 3 and stripes on the selected segment: the bar takes the token and a hatch.
      await segment
        .locator('[data-color-field="segment"]')
        .getByRole("button", { name: "Colour", exact: true })
        .click();
      await page.getByRole("radio", { name: "chart-3", exact: true }).click();
      await segment
        .locator('[data-choices="fill"] [data-value="hatch"]')
        .click();
      await page.waitForTimeout(800);
      const striped = await preview.evaluate((root) =>
        Array.from(root.querySelectorAll("svg rect"))
          .filter(
            (r) =>
              r.getBoundingClientRect().height > 20 &&
              r.getBoundingClientRect().width > 40,
          )
          .map((r) => r.getAttribute("fill")),
      );
      if (!striped.some((f) => f?.startsWith("url(")))
        throw new Error(`no hatch: ${striped.join(",")}`);
      await shot("chart-editor-scale-striped");
      await segment
        .locator('[data-choices="fill"] [data-value="solid"]')
        .click();
      await segment
        .locator('[data-choices="tone"] [data-value="negative"]')
        .click();
      await openTab("data");
      // The tone cell is the house Select: its trigger shows the chosen tone's label.
      const tone = (
        await dialog.getByLabel("Row 2, Tone").textContent()
      )?.trim();
      if (tone !== "Negative") throw new Error(`grid tone ${tone}`);
      const markers = await openSection("annotate", "markers");
      await markers
        .locator('[data-marker-fields="0"]')
        .getByLabel("Callout (above the label)")
        .fill("First warning");
      await page.waitForTimeout(600);
      const text = await preview.textContent();
      if (!text?.includes("First warning"))
        throw new Error("callout not drawn");
      await shot("chart-editor-scale-edited");
      await save.click();
      await dialog.waitFor({ state: "hidden", timeout: 10_000 });
      const applied = await lastApplied();
      const body = applied?.body ?? "";
      for (const needle of [
        "markers:",
        "callout: First warning",
        "bracket:",
        "stop:",
        "break:",
        "after: 100",
        'unit: "%"',
        "100,1000,negative,",
      ])
        if (!body.includes(needle))
          throw new Error(
            `missing ${JSON.stringify(needle)} in ${JSON.stringify(body)}`,
          );
      if (applied.attributes.type !== "scale") throw new Error("type");
      await page.waitForTimeout(1500);
      const drawn = await block.textContent();
      if (
        !drawn?.includes("10x: the system stops") ||
        !drawn.includes("Starter has no overage")
      )
        throw new Error(`block ${drawn}`);
      await shot("chart-block-scale");
    },
  );

  // A third round: pasted rows, the header switch, swapping, the themes, Cancel.
  await page.locator('[data-action="open"]').click();
  await dialog.waitFor({ timeout: 10_000 });
  await verify(
    "typing a source after typing CSV keeps the dialog open",
    async () => {
      // A text field's change must read its value at once: React may run the state update
      // later, when the event's target is gone, and the dialog closed on "Cannot read
      // properties of null (reading 'value')".
      await openTab("type");
      await dialog.locator('[data-category="time"]').click();
      await dialog.locator('[data-chart="line"]').click();
      await openTab("data");
      await dialog
        .locator('[data-choices="data-mode"] [data-value="csv"]')
        .click();
      await dialog
        .getByLabel("Data (CSV)")
        .fill("Region,2025\nNorth,140\nSouth,110\nEast,95");
      await preview.locator('[data-preview-part="source"]').click();
      await dialog.getByLabel("Source", { exact: true }).fill("Finance team");
      await page.waitForTimeout(1500);
      if ((await dialog.count()) !== 1) throw new Error("the dialog closed");
      const text = await preview.textContent();
      if (!text?.includes("Source: Finance team"))
        throw new Error("source not in preview");
    },
  );
  await verify(
    "three pasted rows reach the preview within 500 ms; the first row names the columns",
    async () => {
      await openTab("type");
      await dialog.locator('[data-chart="bar"]').click();
      await openTab("data");
      await dialog
        .locator('[data-choices="data-mode"] [data-value="paste"]')
        .click();
      const area = dialog.getByLabel("Pasted rows");
      await area.focus();
      const started = Date.now();
      await page.keyboard.insertText(
        "Team\tScore\nAlpha\t12\nBravo\t19\nCharlie\t7",
      );
      await page.waitForFunction(
        () =>
          document
            .querySelector('[data-slot="atlas-chart-editor"] [data-preview]')
            ?.textContent?.includes("Charlie"),
        null,
        { timeout: 5000, polling: 16 },
      );
      const took = Date.now() - started;
      if (took > 500) throw new Error(`${took} ms`);
      const header = dialog.getByLabel("The first row names the columns");
      if ((await header.getAttribute("aria-checked")) !== "true")
        throw new Error("the first row is not read as names");
      await shot("chart-editor-pasted");
      await dialog
        .locator('[data-choices="data-mode"] [data-value="table"]')
        .click();
      const names = [
        await dialog.getByLabel("Column 1").inputValue(),
        await dialog.getByLabel("Column 2").inputValue(),
        await dialog.getByLabel("Row 3, Team").inputValue(),
      ];
      if (names.join() !== "Team,Score,Charlie") throw new Error(names.join());
      await shot("chart-editor-pasted-grid");
      results.push(`INFO three pasted rows drawn in ${took} ms`);
    },
  );
  await verify(
    "numbers in the first pasted row make it data; the switch overrides it",
    async () => {
      await dialog
        .locator('[data-choices="data-mode"] [data-value="paste"]')
        .click();
      const area = dialog.getByLabel("Pasted rows");
      await area.fill("North,1,2\nSouth,3,4");
      const header = dialog.getByLabel("The first row names the columns");
      if ((await header.getAttribute("aria-checked")) !== "false")
        throw new Error("a row of numbers is read as names");
      await dialog
        .locator('[data-choices="data-mode"] [data-value="table"]')
        .click();
      if ((await dialog.getByLabel("Row 1, Category").inputValue()) !== "North")
        throw new Error("the first row is not data");
      await dialog
        .locator('[data-choices="data-mode"] [data-value="paste"]')
        .click();
      await header.click();
      await dialog
        .locator('[data-choices="data-mode"] [data-value="table"]')
        .click();
      if ((await dialog.getByLabel("Column 1").inputValue()) !== "North")
        throw new Error("the switch did not make the first row names");
    },
  );
  await verify("Swap rows and columns turns the grid", async () => {
    await dialog.locator('[data-action="transpose"]').click();
    const got = [
      await dialog.getByLabel("Column 1").inputValue(),
      await dialog.getByLabel("Column 2").inputValue(),
      await dialog.getByLabel("Row 1, North").inputValue(),
      await dialog.getByLabel("Row 1, South").inputValue(),
    ];
    if (got.join() !== "North,South,1,3") throw new Error(got.join());
  });
  await verify(
    "Dark and Print themes redraw the preview; Half width narrows it",
    async () => {
      await dialog
        .locator('[data-choices="theme"] [data-value="dark"]')
        .click();
      await page.waitForTimeout(500);
      await shot("chart-editor-dark");
      await dialog
        .locator('[data-choices="theme"] [data-value="print"]')
        .click();
      await dialog
        .locator('[data-choices="width"] [data-value="half"]')
        .click();
      await page.waitForTimeout(500);
      const width = await preview.evaluate(
        (el) => el.getBoundingClientRect().width,
      );
      if (width > 400) throw new Error(`width ${width}`);
      await shot("chart-editor-print-half");
    },
  );
  await verify(
    "Cancel with changes asks; Discard changes closes and writes nothing",
    async () => {
      const before = await appliedCount();
      await dialog.locator(`[data-slot="${SLOT}-cancel"]`).click();
      await discard.waitFor({ timeout: 5000 });
      await page.locator(`[data-slot="${SLOT}-discard-confirm"]`).click();
      await dialog.waitFor({ state: "hidden", timeout: 5000 });
      if ((await appliedCount()) !== before) throw new Error("written");
    },
  );
  check(
    "no page error and no console error",
    errors.length === 0,
    errors.join(" | "),
  );
  if (errors.length) console.log(errors.join("\n"));
} catch (error) {
  results.push(
    `FAIL the probe stopped: ${String(error.message).split("\n")[0]}`,
  );
} finally {
  await browser.close();
  await server.close();
}
console.log(results.join("\n"));
console.log(`screenshots: ${out}`);
if (results.some((r) => r.startsWith("FAIL"))) process.exitCode = 1;
