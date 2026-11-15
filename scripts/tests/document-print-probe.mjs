/**
 * DG-141 steps 5 and 6: browser probe of the branded PDF export (run by hand; not part of
 * `pnpm check`). It serves `helpers/document-print-probe-entry.tsx` from a Vite dev server on
 * 127.0.0.1 (port ATLAS_PROBE_PORT, default 5194 + the local testPortOffset) under the hosted server's own
 * Content-Security-Policy, lays out a fixture document in Playwright Chromium through
 * `layoutPrintDocument` (the code `printDocument` runs) and checks:
 * - more than one page; the cover is page 1 with no header or footer, numbering starts after it;
 * - every contents entry's number is the page its heading landed on, found by the heading's text;
 * - the contents list every heading of the body in order, the included document's too;
 * - the running header is the title on every page after the cover;
 * - "Internal" is in the footer only for an internal style (and on every numbered page there);
 * - in a customer export the internal sentence, the included internal sentence and the internal
 *   node's label appear nowhere: not in the text, not in any figure's SVG;
 * - every figure has drawn before the layout; no CSP violation;
 * - `page.pdf()` gives a file with as many pages as the layout, more than one;
 * - a page break starts a new page before a paragraph, a column grid or a sized figure;
 * - DG-161: a cropped figure prints its crop, and a figure sized past the text in pixels
 *   prints no wider than the page's text;
 * - DG-176: a bar chart prints with its bars drawn at full height, inside the page's text;
 * - a diagram drawn with dots (owner report 2026-10-19): the dots fade out around the boxes, so
 *   none stands in the picture's outer band (writes `dots.png` to ATLAS_PROBE_OUT);
 * - DG-166: each scenario prints in its design (the view and the pages carry it); a whitepaper
 *   has no running header and no contents page, its footer reads `title | n` bottom right, its
 *   cover shows the type, category, subtitle and the organization's site, and its cover and a chapter opener
 *   with room at its foot carry their artwork overlays (needs `public/icons/design/`), while a
 *   full opener page's chapter art yields to its text (DG-179); plain draws no artwork;
 * - `printDocument` opens the dialog once with the pages in place, then removes the surface and
 *   every style it added, restores the title, and leaves the editor's text, focus and selection.
 * Writes its log to stdout (ATLAS_PROBE_OUT: where the PDFs go, default the system temp folder).
 */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { createServer } from "vite";
import { SECURITY_HEADERS_FOR_PROBE } from "./helpers/document-print-csp.mjs";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import { organizationWebsite } from "../../server/managed/organization.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// The active pack's app theme names and its web address as the cover writes it (no "www.").
const APP_THEMES = loadOrganizationPack({ root }).manifest.theme.schemes;
const WEBSITE = organizationWebsite();
const SITE = WEBSITE ? new URL(WEBSITE).hostname.replace(/^www\./, "") : null;
const port = Number(process.env.ATLAS_PROBE_PORT ?? testPort(5194));
const out = process.env.ATLAS_PROBE_OUT ?? join(tmpdir(), "atlas-print-probe");
await mkdir(out, { recursive: true });

const PAGE = `<!doctype html>
<html lang="en" data-theme="${APP_THEMES.light}" data-color-scheme="light">
  <head><meta charset="UTF-8" /><title>Atlas editor</title></head>
  <body>
    <main id="app"><textarea id="editor" aria-label="Editor">hello world, the editor</textarea></main>
    <script type="module" src="/scripts/tests/helpers/document-print-probe-entry.tsx"></script>
  </body>
</html>`;

// Image requests the probe never answers (until it ends), as a stalled asset request would.
const hanging = [];
const server = await createServer({
  root,
  configFile: false,
  logLevel: "warn",
  cacheDir: process.env.ATLAS_PROBE_CACHE ?? join(out, "vite-cache"),
  esbuild: { jsx: "automatic" },
  optimizeDeps: { include: ["@elabs-ai/components-editor/markdown"] },
  server: { host: "127.0.0.1", port, strictPort: true, hmr: false },
  plugins: [
    atlasPack(),
    tailwindcss(),
    {
      name: "atlas-print-probe-page",
      configureServer(vite) {
        vite.middlewares.use(async (req, res, next) => {
          if (req.url?.startsWith("/print-probe-hang")) {
            hanging.push(res);
            return;
          }
          if (req.url !== "/print-probe.html") return next();
          const html = await vite.transformIndexHtml(req.url, PAGE);
          for (const [name, value] of Object.entries(
            SECURITY_HEADERS_FOR_PROBE,
          ))
            res.setHeader(name, value);
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.end(html);
        });
      },
    },
  ],
});
await server.listen();

const results = [];
const check = (name, fn) => {
  try {
    fn();
    results.push(`PASS ${name}`);
  } catch (error) {
    results.push(`FAIL ${name}: ${error.message.split("\n")[0]}`);
  }
};

// ATLAS_PROBE_BROWSER: a Chromium to use instead of Playwright's own download.
const browser = await chromium.launch({
  executablePath: process.env.ATLAS_PROBE_BROWSER || undefined,
});
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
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
  // The first load optimizes the dependencies, which can take a while on a cold cache.
  await page.goto(`http://127.0.0.1:${port}/print-probe.html`, {
    timeout: 120_000,
  });
  await page.waitForSelector("body[data-probe-ready]", { timeout: 120_000 });
  const S = await page.evaluate(() => window.__printProbe.sentinels);
  const SENTINELS = [S.block, S.included, S.node];

  // DG-166: `design` is the design each scenario must print in (product-description's style,
  // customer-brochure, maps to whitepaper); `extra` adds front matter lines.
  // The whitepaper footer's gap around `|`: two no-break spaces.
  const GAP = String.fromCharCode(0xa0).repeat(2);
  const WHITEPAPER_FRONT = [
    "design: whitepaper",
    "type: Whitepaper",
    "category: Data integration",
    "subtitle: How orders reach the warehouse",
  ];
  const scenarios = [
    {
      kind: "reference-architecture",
      audience: "internal",
      mark: true,
      design: "plain",
    },
    { kind: "research", audience: "internal", mark: true, design: "plain" },
    {
      kind: "solution-design",
      audience: "customer",
      mark: false,
      design: "plain",
    },
    {
      kind: "product-description",
      audience: "internal",
      mark: false,
      design: "whitepaper",
    },
    { kind: null, audience: "internal", mark: false, design: "plain" },
    {
      kind: null,
      audience: "customer",
      mark: false,
      design: "whitepaper",
      extra: WHITEPAPER_FRONT,
      name: "design-whitepaper",
    },
  ];
  const laidOut = new Map();
  for (const scenario of scenarios) {
    const label = `${scenario.name ?? scenario.kind ?? "no kind"}/${scenario.audience}`;
    const whitepaper = scenario.design === "whitepaper";
    const r = await page.evaluate(
      ({ kind, audience, extra }) =>
        window.__printProbe.lay(kind, audience, extra ?? []),
      scenario,
    );
    console.log(
      `${label}: ${r.pages.length} pages in ${r.ms} ms, settled=${r.settled}, figures=${JSON.stringify(r.figures)}`,
    );
    console.log(`  figure slots: ${JSON.stringify(r.figureSlots)}`);
    console.log(
      `  page fill: ${r.pages.map((p) => `[${p.number}: ${p.chars}c ${p.imgs}i fig${p.figureHeight} ${p.cards.join(",")}]`).join(" ")}`,
    );
    console.log(
      `  contents: ${r.contents.map((c) => `${c.text} ${c.number}`).join(" | ")}`,
    );
    console.log(
      `  frames: ${r.pages
        .map(
          (p) =>
            `[${p.number}: "${p.header}" "${p.footerMark}" "${p.footerNumber}" "${p.footerRight}"]`,
        )
        .join(" ")}`,
    );
    console.log(
      `  design: ${r.design} view=${r.viewDesign} pages=${r.pageDesign} cover=${JSON.stringify(r.coverSlots)}`,
    );
    console.log(
      `  art: ${r.pages
        .filter(
          (p) =>
            p.art.length ||
            p.ruleArt.length ||
            p.band.top ||
            p.band.bottom ||
            p.band.page,
        )
        .map(
          (p) =>
            `[${p.number}: ${p.art.join(",")} rules=${p.ruleArt.join(",")} ${JSON.stringify(p.band)}]`,
        )
        .join(" ")}`,
    );
    check(`${label}: printed in the ${scenario.design} design`, () => {
      assert.equal(r.design, scenario.design);
      assert.equal(r.viewDesign, scenario.design, "the drawn view");
      assert.equal(r.pageDesign, scenario.design, "the laid-out pages");
    });
    check(`${label}: more than one page, the cover first`, () => {
      assert.ok(r.pages.length > 2, String(r.pages.length));
      assert.equal(r.pages[0].cover, true);
      assert.equal(r.pages.filter((p) => p.cover).length, 1);
    });
    check(`${label}: cover unnumbered, numbering starts after it`, () => {
      assert.deepEqual(
        [
          r.pages[0].header,
          r.pages[0].footerMark,
          r.pages[0].footerNumber,
          r.pages[0].footerRight,
        ],
        ["", "", "", ""],
      );
      r.pages.slice(1).forEach((p, i) => {
        if (whitepaper) {
          // The whitepaper's footer: the title and the number, bottom right.
          assert.equal(
            p.footerRight,
            `Orders Platform${GAP}|${GAP}${i + 1}`,
            `page ${p.number}`,
          );
          assert.equal(p.footerNumber, "", `page ${p.number}`);
        } else {
          assert.equal(p.footerNumber, String(i + 1), `page ${p.number}`);
          assert.equal(p.footerRight, "", `page ${p.number}`);
        }
      });
    });
    check(
      `${label}: ${whitepaper ? "no running header" : "header is the title after the cover"}`,
      () => {
        for (const p of r.pages.slice(1))
          assert.equal(
            p.header,
            whitepaper ? "" : "Orders Platform",
            `page ${p.number}`,
          );
      },
    );
    if (whitepaper) {
      check(`${label}: whitepaper cover slots`, () => {
        assert.equal(r.coverSlots.title, "Orders Platform");
        assert.equal(r.coverSlots.site, SITE);
        assert.ok(r.coverSlots.markers >= 1, "the cover's artwork marker");
        if (scenario.extra) {
          assert.equal(r.coverSlots.type, "Whitepaper");
          assert.equal(r.coverSlots.category, "Data integration");
          assert.equal(r.coverSlots.subtitle, "How orders reach the warehouse");
        } else {
          assert.equal(r.coverSlots.type, null);
          assert.equal(r.coverSlots.category, null);
          assert.equal(r.coverSlots.subtitle, null);
        }
      });
      // Needs the design artwork files (`public/icons/design/`); a missing one leaves no overlay.
      // The chapter rule places data-lines on the first and third chapter openers. The third
      // (Summary) stands alone on its page, so its art has room and must draw.
      const opener = (heading) =>
        r.pages.find((p) => p.headings.includes(heading));
      check(`${label}: cover and chapter artwork overlays are drawn`, () => {
        assert.ok(
          r.pages[0].art.includes("/icons/design/streak-light.svg"),
          JSON.stringify(r.pages[0].art),
        );
        const summary = opener("Summary");
        assert.ok(summary, "the Summary chapter is laid out");
        assert.ok(
          summary.ruleArt.includes("design/data-lines"),
          `the chapter rule placed data-lines: ${JSON.stringify(summary.ruleArt)}`,
        );
        assert.ok(
          summary.art.includes("/icons/design/data-lines.svg"),
          `a chapter opener's page carries data-lines: ${JSON.stringify(summary.art)}`,
        );
      });
      // DG-179 (owner report 2026-10-19): a rule's foot art yields to text. The Overview
      // opener's page is full, so its data-lines are placed but not drawn.
      check(`${label}: chapter artwork yields to a full page's text`, () => {
        const overview = opener("Overview");
        assert.ok(overview, "the Overview chapter is laid out");
        assert.ok(
          overview.ruleArt.includes("design/data-lines"),
          `the chapter rule placed data-lines: ${JSON.stringify(overview.ruleArt)}`,
        );
        assert.ok(
          !overview.art.includes("/icons/design/data-lines.svg"),
          `the full page draws no data-lines: ${JSON.stringify(overview.art)}`,
        );
      });
      check(`${label}: no contents page`, () => {
        assert.deepEqual(r.contents, []);
      });
    } else
      check(`${label}: no design artwork`, () => {
        for (const p of r.pages)
          assert.deepEqual(p.art, [], `page ${p.number}`);
        assert.equal(r.coverSlots.markers, 0);
      });
    check(
      `${label}: Internal in the footer ${scenario.mark ? "on every numbered page" : "nowhere"}`,
      () => {
        for (const p of r.pages.slice(1))
          assert.equal(
            p.footerMark,
            scenario.mark ? "Internal" : "",
            `page ${p.number}`,
          );
        for (const p of r.pages) assert.notEqual(p.footerNumber, "Internal");
      },
    );
    // A design without a contents page (whitepaper) is checked for none above.
    if (!whitepaper) {
      check(
        `${label}: contents list every heading in order, included ones too`,
        () => {
          const headings = [];
          for (const p of r.pages)
            for (const h of p.headings)
              if (headings.at(-1) !== h) headings.push(h);
          assert.deepEqual(
            r.contents.map((c) => c.text),
            headings,
          );
          assert.ok(headings.includes("Included setup"));
          assert.ok(headings.includes("Included details"));
        },
      );
      check(
        `${label}: each contents number is the page its heading landed on`,
        () => {
          assert.ok(r.contents.length >= 8, String(r.contents.length));
          for (const entry of r.contents) {
            const landed = r.pages.find((p) => p.headings.includes(entry.text));
            assert.ok(landed, entry.text);
            assert.equal(entry.number, String(landed.number - 1), entry.text);
            assert.notEqual(entry.number, "");
          }
          const numbers = r.contents.map((c) => Number(c.number));
          assert.deepEqual(
            numbers,
            [...numbers].sort((a, b) => a - b),
          );
          assert.ok(new Set(numbers).size > 1, "the headings span pages");
        },
      );
    }
    check(
      `${label}: no link into the app on paper; contents links resolve`,
      () => {
        assert.ok(!r.text.includes("Open in Atlas"));
        assert.deepEqual(r.deadLinks, []);
      },
    );
    check(`${label}: every figure drew before the layout`, () => {
      assert.equal(r.settled, true);
      assert.equal(r.loadingFigures, 0);
      assert.ok(r.figures.length >= 1);
      for (const f of r.figures) {
        assert.equal(f.loaded, true);
        assert.ok(f.bytes > 1000, String(f.bytes));
        assert.ok(f.hasOrders, "the figure shows its public node");
      }
    });
    if (scenario.audience === "customer")
      check(`${label}: no internal sentence or node label anywhere`, () => {
        for (const words of SENTINELS)
          assert.ok(!r.text.includes(words), words);
        for (const f of r.figures) assert.equal(f.hasNode, false);
      });
    else
      check(`${label}: (control) the internal parts are drawn`, () => {
        for (const words of [S.block, S.included, S.node])
          assert.ok(r.text.includes(words), words);
        assert.ok(r.figures.some((f) => f.hasNode));
      });
    check(
      `${label}: paper: no button, screen link or written reference; whole description`,
      () => {
        assert.ok(r.paper.cards >= 1, "an element card is drawn");
        assert.equal(r.paper.buttons, 0);
        assert.deepEqual(r.paper.screenWords, []);
        assert.deepEqual(r.paper.references, []);
        assert.equal(r.paper.descriptionWhole, true);
      },
    );
    laidOut.set(label, r);
    check(`${label}: no CSP violation`, () =>
      assert.deepEqual(r.violations, []),
    );
    // Printed as the export prints: through the layout's own print, its dialog held open.
    await page.evaluate(() => window.__printProbe.holdPrint());
    const pdf = await page.pdf({
      preferCSSPageSize: true,
      printBackground: true,
    });
    const name = `print-${scenario.kind ?? "none"}-${scenario.audience}.pdf`;
    await writeFile(join(out, name), pdf);
    const pdfPages = (
      pdf.toString("latin1").match(/\/Type\s*\/Page(?!s)/g) ?? []
    ).length;
    console.log(
      `  pdf: ${pdf.length} bytes, ${pdfPages} pages, ${join(out, name)}`,
    );
    check(`${label}: page.pdf() has the layout's pages, more than one`, () => {
      assert.ok(pdfPages > 1, String(pdfPages));
      assert.equal(pdfPages, r.pages.length);
    });
    // For a person to look at, after the PDF: the pages as print media shows them.
    await page.emulateMedia({ media: "print" });
    await page.screenshot({
      path: join(
        out,
        `print-${scenario.kind ?? "none"}-${scenario.audience}.png`,
      ),
      fullPage: true,
    });
    await page.emulateMedia({ media: null });
    await page.evaluate(() => window.__printProbe.releasePrint());
  }

  // Observation, not a check: Paged.js keeps a heading with the figure after it
  // (`break-after: avoid`) only when the figure starts below the page end, so the first layout
  // of a page can break one heading earlier than a later one. Its contents stay correct.
  {
    const pagesOf = (label) =>
      laidOut
        .get(label)
        .contents.map((c) => `${c.text} ${c.number}`)
        .join(" | ");
    const same =
      pagesOf("reference-architecture/internal") ===
      pagesOf("research/internal");
    console.log(`first layout breaks like a later one: ${same}`);
  }

  const flow = await page.evaluate(() => window.__printProbe.printFlow());
  console.log(`printDocument: ${JSON.stringify(flow)}`);
  check("printDocument: dialog once, with the pages laid out", () => {
    assert.equal(flow.printed, 1);
    assert.ok(flow.pagesWhenPrinted > 1);
    assert.equal(flow.titleDuring, "Orders Platform");
  });
  check("printDocument: cleans up and leaves the editor alone", () => {
    assert.equal(flow.surfaces, 0);
    assert.equal(flow.printStyles, 0);
    assert.equal(flow.pagedStyles, 0);
    assert.equal(flow.bodyChildren, flow.childrenBefore);
    assert.equal(flow.titleAfter, flow.titleBefore);
    assert.equal(flow.editorValueKept, true);
    assert.equal(flow.editorFocused, true);
    assert.deepEqual(flow.selection, [3, 7]);
    assert.deepEqual(flow.violations, []);
  });
  const guards = await page.evaluate(() => window.__printProbe.guards());
  console.log(`guards: ${JSON.stringify(guards)}`);
  check("printDocument: a second call while one runs is refused", () => {
    assert.match(guards.second, /^PrintBusyError: /);
    assert.equal(guards.first, "resolved");
  });
  check("printDocument: the print-only style targets its own run", () => {
    assert.ok(guards.run.run);
    assert.equal(guards.run.styleRun, guards.run.run);
    assert.equal(guards.run.styleTargetsRun, true);
    assert.equal(guards.run.surfaces, 1);
    assert.deepEqual(guards.afterTwo, { surfaces: 0, styles: 0 });
  });
  check("printDocument: a title the page set meanwhile is kept", () =>
    assert.equal(guards.titleAfterRename, "Renamed meanwhile"),
  );
  check(
    "printDocument: an abort while the dialog is open rejects with AbortError",
    () => {
      assert.match(guards.abort, /^AbortError/);
      assert.deepEqual(guards.afterAbort, {
        surfaces: 0,
        styles: 0,
        pagedStyles: 0,
        title: true,
      });
    },
  );
  check("customer print: a malformed internal block refuses the print", () => {
    assert.match(guards.malformed, /^CustomerExportError: /);
    assert.equal(guards.malformedPrinted, 0);
    assert.equal(guards.afterMalformed, 0);
  });
  check(
    "customer print: a surface showing an internal mark is never printed",
    () => {
      assert.match(guards.backstop, /^CustomerExportError: /);
      assert.equal(guards.backstopPrinted, 0);
      assert.deepEqual(guards.afterAll, {
        surfaces: 0,
        styles: 0,
        pagedStyles: 0,
      });
    },
  );
  const hangs = await page.evaluate(() => window.__printProbe.hangs());
  console.log(`hangs: ${JSON.stringify(hangs)}`);
  check("printDocument: a cancel ends a print whose image never loads", () => {
    assert.ok(hangs.hungRequests >= 1, "the hanging image was requested");
    assert.match(hangs.abort, /^AbortError/);
    assert.ok(hangs.abortMs < 1_000, `${hangs.abortMs} ms`);
    assert.deepEqual(hangs.afterAbort, { surfaces: 0, styles: 0 });
  });
  check(
    "printDocument: the settle time ends the wait and lets go of the lock",
    () => {
      assert.equal(hangs.timeout, "resolved");
      assert.equal(hangs.timeoutPrinted, 1);
      assert.deepEqual(hangs.afterTimeout, { surfaces: 0, styles: 0 });
    },
  );
  check("printDocument: the next print is not refused as busy", () => {
    assert.equal(hangs.next, "resolved");
    assert.equal(hangs.nextPrinted, 2);
    assert.deepEqual(hangs.afterNext, { surfaces: 0, styles: 0 });
  });
  const paged = await page.evaluate(() => window.__printProbe.pagedView());
  console.log(`paged view: ${JSON.stringify(paged)}`);
  check("paged view: shows the export's pages, as many as the PDF has", () => {
    assert.ok(paged.expected > 1);
    assert.equal(paged.shown, paged.expected);
    assert.equal(paged.counter, String(paged.expected));
    assert.ok(paged.duringStyles >= 1, "the print styles live with the view");
  });
  check("paged view: a small zoom puts several pages side by side", () => {
    assert.equal(paged.rowsFitWidth, paged.expected);
    assert.equal(paged.zoomSmall, "0.3");
    assert.ok(paged.rowsSmall < paged.expected, `${paged.rowsSmall} rows`);
  });
  check(
    "paged view: the dot paper haloes the pages and the crop marks are drawn",
    () => {
      assert.deepEqual(paged.paper, { visible: "visible", masked: true });
      assert.equal(paged.marks, true);
    },
  );
  check("paged view: leaves nothing behind once closed", () =>
    assert.deepEqual(paged.after, {
      surfaces: 0,
      styles: 0,
      pagedStyles: 0,
      pages: 0,
    }),
  );
  const pageBreaks = await page.evaluate(() => window.__printProbe.breaks());
  console.log(`page breaks: ${JSON.stringify(pageBreaks)}`);
  check("page break: the text after it starts the next page", () => {
    assert.ok(pageBreaks.one > 0);
    assert.equal(pageBreaks.two, pageBreaks.one + 1);
  });
  check("page break: a sized figure after it starts the next page", () =>
    assert.equal(pageBreaks.three, pageBreaks.two + 1),
  );
  check("page break: a column grid after it starts the next page", () =>
    assert.equal(pageBreaks.four, pageBreaks.three + 1),
  );
  const printedChart = await page.evaluate(() => window.__printProbe.charts());
  console.log(`chart: ${JSON.stringify(printedChart)}`);
  check("chart: its bars print at full height, none caught growing in", () => {
    assert.ok(printedChart.found, "the chart is on a page");
    // Four bars over 40 px tall: the plot is about 200 px, the smallest bar 42 of 67.
    assert.ok(
      printedChart.bars.filter((height) => height > 40).length >= 4,
      `bar heights ${printedChart.bars}`,
    );
  });
  check("chart: it fits the page's text width", () => {
    assert.ok(printedChart.contentWidth > 0);
    assert.ok(printedChart.svgWidth > 0, "the chart is drawn");
    assert.ok(
      printedChart.svgWidth <= printedChart.contentWidth + 1,
      `${printedChart.svgWidth} px in ${printedChart.contentWidth} px`,
    );
  });
  const printedCrops = await page.evaluate(() => window.__printProbe.crops());
  console.log(`crops: ${JSON.stringify(printedCrops)}`);
  check(
    "crop: a cropped figure prints the crop's window and hides the rest",
    () => {
      const { content, cropped } = printedCrops;
      assert.equal(printedCrops.found, 2, "both figures are on a page");
      assert.equal(cropped.overflow, "hidden");
      // width="50%": the window is half the text; crop w 0.5: the picture twice the window.
      assert.ok(
        Math.abs(cropped.window.width - content.width / 2) <= 2,
        `window ${cropped.window.width} px in ${content.width} px`,
      );
      assert.ok(
        Math.abs(cropped.picture.width - 2 * cropped.window.width) <= 2,
        `picture ${cropped.picture.width} px, window ${cropped.window.width} px`,
      );
      // crop x 0.25: the picture starts a quarter of its width left of the window.
      assert.ok(
        Math.abs(
          cropped.picture.left -
            (cropped.window.left - cropped.picture.width / 4),
        ) <= 2,
        JSON.stringify(cropped),
      );
    },
  );
  check(
    "crop: a figure 1600 px wide prints no wider than the page's text",
    () => {
      const { content, wide } = printedCrops;
      assert.ok(wide && wide.figure.width > 0, "the wide figure is drawn");
      assert.ok(
        wide.figure.width <= content.width + 1,
        `${wide.figure.width} px in ${content.width} px`,
      );
    },
  );
  const dotted = await page.evaluate(() => window.__printProbe.dots());
  await writeFile(join(out, "dots.png"), Buffer.from(dotted.png, "base64"));
  console.log(
    `dots: ${JSON.stringify({ ...dotted, png: undefined })} (${join(out, "dots.png")})`,
  );
  check("dots: a diagram's dots fade out, none at the picture's edge", () => {
    assert.ok(dotted.layer && dotted.masked, "a masked dot layer is drawn");
    assert.ok(dotted.ink > 0, "the picture is drawn");
    assert.equal(dotted.edgeInk, 0, "no dot in the outer band");
  });
  if (errors.length) console.log(`page errors:\n${errors.join("\n")}`);
  check("no page error", () => assert.deepEqual(errors, []));
} finally {
  for (const res of hanging) res.destroy();
  await browser.close();
  await server.close();
}
console.log(results.join("\n"));
const failed = results.filter((line) => line.startsWith("FAIL")).length;
console.log(`${results.length - failed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
