/**
 * DG-226 browser proof of the story's print page (`src/story-player/print/`), on its static
 * harness (tests/story-player/print-harness/) served by a throwaway Vite server on port 5306 + the local testPortOffset
 * (override with ATLAS_PRINT_PORT). Writes nothing outside its evidence folder (default
 * `.local/review/story/DG-226`, override with ATLAS_EVIDENCE); needs no database, no `pnpm dev`.
 *
 * It proves, in Chromium:
 * - one `[data-render-page]` sheet per page of the default route, in order, with `data-scene`
 *   and `data-render-kind`; the hidden slide and the second route's own stop are not printed;
 * - slides at their last beat (every fragment shown), native scenes as their static fallback
 *   (adapter loaded and disposed; a picture that cannot load is left out; no fallback: the
 *   scene's description), unreadable scenes as the untitled "Content unavailable" card;
 * - headings by depth: a section at depth d is `h(d+1)`, a scene title one level below its
 *   innermost section (`h1` outside every section), none on placeholders; the slide's own
 *   headings carry no heading role; each sheet is named by its scene heading
 *   (`aria-labelledby`, no `aria-label`);
 * - `renderState` `ready` only after content, pictures and fonts; `failed` with a reason when a
 *   slide cannot be read; a slide of the story itself whose read is refused with 403 or 404
 *   (access lost) fails the page with `http-403` / `http-404`; the slides of a linked story
 *   refused with 403 print as the untitled restricted placeholder with nothing of that story (no
 *   fallback of its own, no section title in the sheet or the PDF outline), the page still `ready`;
 * - without `render`: the print dialog opens once when ready, the Print button opens it again;
 *   with `render`: no toolbar, no dialog, `window.__atlasRender.measure()` answers diagnostics
 *   and leaves every slide at its last beat;
 * - `measure()` reports an L-201 diagnostic for a slide whose text overflows its region;
 * - the PDF (`page.pdf`, CSS page size) has exactly as many pages as there are sheets, and its
 *   outline (read from the PDF's `/Outlines` tree) is exactly the tree of sections and scenes;
 * - the sheets stay light in the dark theme and fit a phone's width without sideways scroll;
 * - DG-290 criterion 9 (`kinds=1`): the app's own adapters (the print route's `printSources`) for
 *   every native kind, diagram, illustration, document excerpt, image, demo, video and chart, each give
 *   a non-empty accessible description and their static fallback; a scene with an authored
 *   fallback prints exactly that text, one without prints its adapter's fallback text or, when
 *   the adapter has none, its accessible description; the image's and the demo poster's
 *   pictures print from their authorized routes; no request leaves the origin. A diagram whose
 *   part can be read prints the part drawn by the figure renderer with its story's steps listed
 *   beside it (owner report 2026-11-25); one whose part cannot be read prints its text alone.
 *   A title's highlight marks (`==…==`) reach neither the sheet (title or text) nor the PDF
 *   outline.
 *
 * Run: node scripts/tests/story-print-browser.mjs
 */
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";
import { hasTestFixture } from "./helpers/dialect-fixtures.mjs";
// The active organization pack's values (docs/organization-pack.md): its theme names, storage
// key and files, so the scenario runs against whichever pack the server serves.
const ORGANIZATION_PACK = loadOrganizationPack();
// The default route's slides are the organization's own pilot (its pack's checks); a pack that
// ships none (the neutral one) runs only the native-scene handout (DG-290 criterion 9), which
// needs no pilot, and says which cases it left out.
const PILOT = hasTestFixture(
  "tests/fixtures/presentation-contract/pilot-tree.json",
);

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_PRINT_PORT ?? testPort(5306));
const out =
  process.env.ATLAS_EVIDENCE ??
  fileURLToPath(new URL("../../.local/review/story/DG-226/", import.meta.url));
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const server = await testViteServer({
  root,
  configFile: false,
  logLevel: "error",
  publicDir: `${root}public`,
  plugins: [atlasPack(), tailwindcss()],
  server: { host: "127.0.0.1", port, strictPort: true, hmr: false },
  optimizeDeps: {
    noDiscovery: false,
    entries: ["tests/story-player/print-harness/index.html"],
  },
});
await server.listen();
const origin = `http://127.0.0.1:${port}`;
const harnessUrl = `${origin}/tests/story-player/print-harness/index.html`;

const browser = await chromium.launch();
const note = (line) => console.log(`ok - ${line}`);

/** A harness page at `query`, waited until its render state settles. */
async function open(
  query = "",
  { width = 1280, height = 800, setup = async () => {} } = {},
) {
  const page = await browser.newPage({ viewport: { width, height } });
  await setup(page);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    // The picture that cannot load is part of the fixture.
    if (
      message.type() === "error" &&
      !/Failed to load resource/.test(message.text())
    )
      errors.push(message.text());
  });
  await page.goto(`${harnessUrl}?${query}`);
  await page.waitForFunction(
    () =>
      ["ready", "failed"].includes(
        document.documentElement.dataset.renderState,
      ),
    null,
    { timeout: 90000 },
  );
  return { page, errors };
}

const sheets = (page) =>
  page.$$eval("[data-render-page]", (els) =>
    els.map((el) => ({
      index: Number(el.getAttribute("data-render-page")),
      scene: el.getAttribute("data-scene"),
      kind: el.getAttribute("data-render-kind"),
      headings: [...el.querySelectorAll("h1, h2, h3, h4, h5, h6")].map((h) => [
        h.tagName.toLowerCase(),
        h.textContent,
      ]),
      label: el.getAttribute("aria-label"),
      labelledBy: el.getAttribute("aria-labelledby")
        ? document.getElementById(el.getAttribute("aria-labelledby"))
            ?.textContent
        : null,
      // The slide's own headings, inside its shadow root, that still have a heading role.
      slideHeadings: [
        ...(el
          .querySelector("section[aria-roledescription=slide]")
          ?.shadowRoot?.querySelectorAll("h1, h2, h3, h4, h5, h6") ?? []),
      ].filter((h) => h.getAttribute("role") !== "presentation").length,
      text: el.textContent,
    })),
  );

/** The page count and outline titles of a PDF Chromium wrote. */
function readPdf(buffer) {
  const text = buffer.toString("latin1");
  const pages = (text.match(/\/Type\s*\/Page(?!s)/g) ?? []).length;
  const titles = [];
  for (const m of text.matchAll(
    /\/Title\s*(\((?:\\.|[^\\)])*\)|<[0-9A-Fa-f]*>)/g,
  )) {
    const raw = m[1];
    if (raw.startsWith("<")) {
      const hex = raw.slice(1, -1);
      const bytes = Buffer.from(hex, "hex");
      titles.push(
        bytes[0] === 0xfe && bytes[1] === 0xff
          ? bytes.subarray(2).swap16().toString("utf16le")
          : bytes.toString("latin1"),
      );
    } else titles.push(raw.slice(1, -1).replace(/\\(.)/g, "$1"));
  }
  // Page boxes in points (CSS px x 0.75).
  const boxes = [
    ...text.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g),
  ].map((m) => [Math.round(Number(m[1])), Math.round(Number(m[2]))]);
  return { pages, titles, boxes, outline: readOutline(text) };
}

/**
 * The PDF's outline as a tree, `[title, children]`: from the catalog's `/Outlines` through each
 * item's `/First` and `/Next` (Chromium writes it uncompressed).
 */
function readOutline(text) {
  const objects = new Map();
  for (const m of text.matchAll(/(\d+) 0 obj\s*([\s\S]*?)endobj/g))
    objects.set(m[1], m[2]);
  const ref = (body, key) =>
    body?.match(new RegExp(`/${key}\\s+(\\d+) 0 R`))?.[1];
  const decode = (raw) => {
    if (!raw) return null;
    if (raw.startsWith("<")) {
      const bytes = Buffer.from(raw.slice(1, -1), "hex");
      return bytes[0] === 0xfe && bytes[1] === 0xff
        ? bytes.subarray(2).swap16().toString("utf16le")
        : bytes.toString("latin1");
    }
    return raw.slice(1, -1).replace(/\\(.)/g, "$1");
  };
  const catalog = [...objects.values()].find((b) =>
    /\/Type\s*\/Catalog/.test(b),
  );
  const root = ref(catalog, "Outlines");
  if (!root) return [];
  const items = (first) => {
    const out = [];
    for (let id = first, guard = 0; id && guard < 1000; guard++) {
      const body = objects.get(id);
      const title = body?.match(
        /\/Title\s*(\((?:\\.|[^\\)])*\)|<[0-9A-Fa-f]*>)/,
      )?.[1];
      const child = ref(body, "First");
      out.push([decode(title), child ? items(child) : []]);
      id = ref(body, "Next");
    }
    return out;
  };
  return items(ref(objects.get(root), "First"));
}

/** An outline tree as indented lines, for messages and the report. */
const outlineText = (tree, depth = 0) =>
  tree
    .map(
      ([title, children]) =>
        `${"  ".repeat(depth)}${title}\n${outlineText(children, depth + 1)}`,
    )
    .join("");

const EXPECTED = [
  ["s-cover", "slide"],
  ["s-value", "slide"],
  ["s-arch", "static-fallback"],
  ["s-secret", "placeholder"],
  ["in-plat/s-layer", "slide"],
  ["in-plat/in-inner/s-demo", "static-fallback"],
  ["in-plat/s-yours", "slide"],
  ["in-gone", "placeholder"],
  ["s-excerpt", "static-fallback"],
  ["s-legal", "slide"],
  ["s-end", "slide"],
];

try {
  if (!PILOT)
    note(
      `pack ${ORGANIZATION_PACK.id} ships no pilot tree: the pilot-slide cases are left out, the native-scene handout runs`,
    );
  // The browser's print: light, desktop.
  if (PILOT) {
    const { page, errors } = await open("theme=light");
    assert.equal(
      await page.evaluate(() => document.documentElement.dataset.renderState),
      "ready",
    );
    const drawn = await sheets(page);
    assert.deepEqual(
      drawn.map((s) => [s.scene, s.kind]),
      EXPECTED,
      "the default route's pages, in order, with their kinds",
    );
    assert.deepEqual(
      drawn.map((s) => s.index),
      EXPECTED.map((_, i) => i),
    );
    note(
      `${drawn.length} sheets in default-route order; hidden slide and the named route's stop absent`,
    );

    assert.deepEqual(
      drawn.map((s) => s.headings),
      [
        [["h1", "Cover"]],
        [["h1", "What Atlas is for"]],
        [["h1", "The platform"]],
        [],
        [
          ["h1", "Platform"],
          ["h2", "The layer model"],
        ],
        [
          ["h2", "Inner"],
          ["h3", "Catalog demo"],
        ],
        [["h2", "Yours to change"]],
        [],
        [["h1", "From the whitepaper"]],
        [["h1", "Legal"]],
        [["h1", "Thank you"]],
      ],
      "sections by depth, each scene one level below its innermost section",
    );
    const manifest = await page.evaluate(() => window.harness.manifest);
    const titleOf = (key) => manifest.scenes.find((s) => s.id === key)?.title;
    for (const s of drawn) {
      assert.equal(s.label, null, `${s.scene}: no separate aria-label`);
      assert.equal(s.slideHeadings, 0, `${s.scene}: slide headings plain`);
      if (s.kind === "placeholder") {
        assert.equal(
          s.labelledBy,
          null,
          `${s.scene}: a placeholder is unnamed`,
        );
        assert.match(s.text, /Content unavailable/);
      } else
        assert.equal(
          s.labelledBy,
          titleOf(s.scene),
          `${s.scene}: named by its title`,
        );
    }
    assert.match(drawn[3].text, /Ask the owner\./, "the author's fallback");
    note(
      "headings by depth, placeholders untitled, sheets named by their scene heading, slide headings plain",
    );

    // Slides at their last beat, every fragment shown.
    const beats = await page.$$eval(
      '[data-render-kind="slide"] section[aria-roledescription="slide"]',
      (els) =>
        els.map((el) => {
          const hidden = [
            ...el.shadowRoot.querySelectorAll(
              '.sv-layer:not([data-phase="leave"]) [data-fragment="true"]',
            ),
          ].filter((f) => getComputedStyle(f).visibility === "hidden").length;
          return [el.dataset.beat, el.dataset.beats, hidden];
        }),
    );
    assert.equal(beats.length, 6);
    for (const [beat, count, hidden] of beats) {
      assert.equal(Number(beat), Math.max(0, Number(count) - 1));
      assert.equal(hidden, 0, "no fragment left hidden");
    }
    assert.ok(
      beats.some(([, count]) => Number(count) > 1),
      "a slide with fragments",
    );
    note("slides drawn at their last beat with every fragment shown");

    // Static fallbacks.
    const harness = await page.evaluate(() => window.harness);
    const natives = ["s-arch", "in-plat/in-inner/s-demo", "s-excerpt"];
    assert.deepEqual([...harness.adapters].sort(), [...natives].sort());
    assert.deepEqual([...harness.loaded].sort(), [...natives].sort());
    assert.deepEqual([...harness.disposed].sort(), [...natives].sort());
    const pictures = await page.$$eval(
      "[data-slot=story-print-fallback-image]",
      (imgs) =>
        imgs.map((img) => [
          img.closest("[data-render-page]").dataset.scene,
          img.hidden,
          img.naturalWidth > 0,
        ]),
    );
    assert.deepEqual(pictures, [
      ["s-arch", false, true],
      ["in-plat/in-inner/s-demo", true, false],
    ]);
    assert.match(drawn[8].text, /From the whitepaper, described for readers\./);
    note(
      "static fallbacks: adapters loaded and disposed, broken picture left out, description when no fallback",
    );

    // DG-290 criterion 9: every static-fallback sheet carries the adapter's accessible
    // description, also where the author wrote fallback text (a bare scene shows it as its text).
    const described = await page.$$eval(
      '[data-render-kind="static-fallback"] [data-slot=story-print-fallback]',
      (els) =>
        els.map((el) => [
          el.closest("[data-render-page]").dataset.scene,
          el.getAttribute("role"),
          el.getAttribute("aria-describedby")
            ? (document.getElementById(el.getAttribute("aria-describedby"))
                ?.textContent ?? null)
            : null,
        ]),
    );
    assert.deepEqual(described, [
      ["s-arch", "group", "The platform, described for readers."],
      [
        "in-plat/in-inner/s-demo",
        "group",
        "Catalog demo, described for readers.",
      ],
      ["s-excerpt", "group", null],
    ]);
    note("static-fallback sheets carry the accessible description");

    // The dialog once when ready, then the Print button.
    assert.equal(harness.printed, 1, "the print dialog opened once");
    const button = page.getByRole("button", { name: "Print" });
    assert.ok(await button.isEnabled());
    await button.focus();
    await page.keyboard.press("Enter");
    assert.equal(await page.evaluate(() => window.harness.printed), 2);
    assert.equal(
      await page.evaluate(() => typeof window.__atlasRender),
      "undefined",
      "no measure hook without render",
    );
    note(
      "print dialog opened once when ready; the Print button (keyboard) opens it again",
    );

    // The PDF: one page per sheet, the outline from the headings.
    const pdf = await page.pdf({
      preferCSSPageSize: true,
      printBackground: true,
      tagged: true,
      outline: true,
    });
    await writeFile(`${out}story-print.pdf`, pdf);
    const read = readPdf(pdf);
    assert.equal(read.pages, drawn.length, "one PDF page per sheet");
    assert.equal(read.boxes.length, read.pages);
    assert.ok(
      read.boxes.every(([w, h]) => w === 720 && h === 405),
      `every page the sheet's size, 960 x 540 CSS px: ${JSON.stringify(read.boxes)}`,
    );
    const leaf = (title) => [title, []];
    assert.deepEqual(
      read.outline,
      [
        leaf("Cover"),
        leaf("What Atlas is for"),
        leaf("The platform"),
        [
          "Platform",
          [
            leaf("The layer model"),
            ["Inner", [leaf("Catalog demo")]],
            leaf("Yours to change"),
          ],
        ],
        leaf("From the whitepaper"),
        leaf("Legal"),
        leaf("Thank you"),
      ],
      `the outline is the tree of sections and scenes:\n${outlineText(read.outline)}`,
    );
    note(
      `PDF: ${read.pages} pages for ${drawn.length} sheets; outline:\n${outlineText(read.outline)}`,
    );

    // Each printed sheet is exactly one page box: the print layout starts each on a new page.
    await page.emulateMedia({ media: "print" });
    const printed = await page.$$eval("[data-render-page]", (els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return [Math.round(r.width), Math.round(r.height)];
      }),
    );
    assert.ok(
      printed.every(([w, h]) => w === 960 && h === 540),
      JSON.stringify(printed),
    );
    await page.emulateMedia({ media: "screen" });
    note("print layout: every sheet 960 x 540 CSS px, the @page size");
    assert.deepEqual(errors, []);
    await page.close();
  }

  // The render service's load.
  if (PILOT) {
    const { page, errors } = await open("theme=light&render=1");
    assert.equal(
      await page.evaluate(() => document.documentElement.dataset.renderState),
      "ready",
    );
    assert.equal(await page.locator("[data-slot=story-print-bar]").count(), 0);
    const tops = await page.$$eval("[data-render-page]", (els) =>
      els.map((el) => [
        el.getBoundingClientRect().left,
        el.getBoundingClientRect().top,
      ]),
    );
    assert.ok(
      tops.every(([left], i) => left === 0 && tops[i][1] === i * 540),
      JSON.stringify(tops),
    );
    const measured = await page.evaluate(() => window.__atlasRender.measure());
    assert.ok(Array.isArray(measured.diagnostics), JSON.stringify(measured));
    const after = await page.$$eval(
      '[data-render-kind="slide"] section[aria-roledescription="slide"]',
      (els) =>
        els.map(
          (el) => Number(el.dataset.beats) - 1 === Number(el.dataset.beat),
        ),
    );
    assert.ok(
      after.every(Boolean),
      "measure leaves every slide at its last beat",
    );
    assert.equal(
      await page.evaluate(() => window.harness.printed),
      0,
      "no dialog",
    );
    note(
      `render: no toolbar or dialog, sheets edge to edge, measure() answered ${measured.diagnostics.length} diagnostics`,
    );
    const pdf = await page.pdf({
      preferCSSPageSize: true,
      printBackground: true,
    });
    assert.equal(readPdf(pdf).pages, EXPECTED.length);
    assert.deepEqual(errors, []);
    await page.close();
  }

  // A slide that cannot be read fails the page.
  if (PILOT) {
    const { page } = await open("theme=light&render=1&fail=1");
    const state = await page.evaluate(() => ({
      ...document.documentElement.dataset,
    }));
    assert.equal(state.renderState, "failed");
    assert.match(state.renderError, /slide/i);
    assert.equal(await page.locator("[data-render-page]").count(), 0);
    note(`a slide that cannot be read: failed, "${state.renderError}"`);
    await page.close();
  }

  // A slide of the story itself refused (403 or 404): the reader can no longer open the story.
  if (PILOT)
    for (const [deny, code] of [
      ["1", "http-403"],
      ["404", "http-404"],
    ]) {
      const { page } = await open(`theme=light&render=1&deny=${deny}`);
      const state = await page.evaluate(() => ({
        ...document.documentElement.dataset,
      }));
      assert.equal(state.renderState, "failed", `deny=${deny}`);
      assert.equal(
        state.renderError,
        code,
        "a short code, not the server's text",
      );
      assert.equal(await page.locator("[data-render-page]").count(), 0);
      note(
        `a slide of the story itself refused (deny=${deny}): failed, "${code}"`,
      );
      await page.close();
    }

  // The shared section's story refused (403 on its slides): restricted placeholders with nothing
  // of that story, the page still ready.
  if (PILOT) {
    const { page, errors } = await open("theme=light&render=1&deny=linked");
    assert.equal(
      await page.evaluate(() => document.documentElement.dataset.renderState),
      "ready",
    );
    const drawn = await sheets(page);
    assert.deepEqual(
      drawn.map((s) => s.scene),
      EXPECTED.map(([scene]) => scene),
    );
    const refused = ["in-plat/s-layer", "in-plat/s-yours"];
    for (const key of refused) {
      const sheet = drawn.find((s) => s.scene === key);
      assert.equal(sheet.kind, "placeholder", key);
      assert.deepEqual(
        sheet.headings,
        [],
        `${key}: no title, no section title`,
      );
      assert.equal(sheet.label, null);
      assert.equal(sheet.labelledBy, null);
      assert.match(sheet.text, /Content unavailable/);
      assert.doesNotMatch(
        sheet.text,
        /from the platform story/,
        `${key}: not the linked story's own fallback`,
      );
      assert.doesNotMatch(sheet.text, /Platform|layer model|Yours to change/);
    }
    // The story's own slides still print.
    assert.equal(drawn.find((s) => s.scene === "s-legal").kind, "slide");
    const pdf = await page.pdf({
      preferCSSPageSize: true,
      printBackground: true,
      tagged: true,
      outline: true,
    });
    const read = readPdf(pdf);
    assert.equal(read.pages, drawn.length);
    const flat = (tree) =>
      tree.flatMap(([title, children]) => [title, ...flat(children)]);
    const titles = flat(read.outline);
    assert.ok(titles.includes("Cover"), outlineText(read.outline));
    for (const title of ["Platform", "The layer model", "Yours to change"])
      assert.ok(
        !titles.includes(title),
        `the outline lacks "${title}":\n${outlineText(read.outline)}`,
      );
    assert.deepEqual(errors, []);
    note(
      `a linked story refused with 403: untitled placeholders without its fallback or section title; outline:\n${outlineText(read.outline)}`,
    );
    await page.close();
  }

  // A slide whose text overflows its region: measure() reports it.
  if (PILOT) {
    const { page, errors } = await open("theme=light&render=1&overflow=1");
    assert.equal(
      await page.evaluate(() => document.documentElement.dataset.renderState),
      "ready",
    );
    const { diagnostics } = await page.evaluate(() =>
      window.__atlasRender.measure(),
    );
    const found = diagnostics.filter((d) => d.slide === "s-overflow");
    assert.ok(
      found.some((d) => d.code === "L-201" && d.severity === "error"),
      `an L-201 overflow for s-overflow: ${JSON.stringify(diagnostics)}`,
    );
    assert.deepEqual(errors, []);
    note(`overflowing slide: measure() reports ${found.map((d) => d.code)}`);
    await page.close();
  }

  // DG-290 criterion 9: every adapter kind's static fallback and accessible description, drawn
  // by the app's adapters. The scenes' reads are answered here: the image snapshots name one
  // picture each, the picture routes serve the favicon, every other API read is a 404 (the
  // canvas and excerpt reads fail, so those print what their adapters have without content).
  {
    const KINDS = [
      "diagram",
      "illustration",
      "document-excerpt",
      "image",
      "demo",
      "video",
      "chart",
    ];
    const doc = (n) => `2222222${n}-2222-4222-8222-222222222222`;
    const rev = (n) => `3333333${n}-3333-4333-8333-333333333333`;
    const publication = "44444444-4444-4444-8444-444444444444";
    const object = (n) => `5555555${n}-5555-4555-8555-555555555555`;
    const picture = await readFile(ORGANIZATION_PACK.files["brand.favicon"]);
    const pictureRoutes = {
      told: `/api/v1/publications/${publication}/assets/${object(7)}/content`,
      bare: `/api/v1/assets/${object(8)}/content?revisionId=${rev(8)}`,
      poster: `/api/v1/assets/${object(9)}/content`,
    };
    const snapshot = (n, contentUrl) => ({
      assets: [{ id: object(n), contentType: "image/svg+xml", contentUrl }],
    });
    // Owner report 2026-11-25: a diagram scene printed its title and one sentence. The bare
    // diagram's part is readable here (a starter process with a three-step story): its sheet
    // prints the part drawn by the figure renderer, with the story's steps beside it. The other
    // canvas parts stay unreadable (404) and print their text alone.
    const diagramYaml = await readFile(
      `${root}workspace/starters/process/sales-handoff.yaml`,
      "utf8",
    );
    const diagramSteps = [...diagramYaml.matchAll(/^ {4}- title: (.+)$/gm)].map(
      (m) => m[1].trim(),
    );
    assert.equal(diagramSteps.length, 3, "the starter's story has three steps");
    const diagramSnapshot = {
      root: {
        snapshotId: `snapshot:${rev(2).replaceAll("-", "")}`,
        revisionId: rev(2),
        yaml: diagramYaml,
        schemaVersion: "1",
        contentHash: `sha256:${"a".repeat(64)}`,
        valid: true,
        diagnostics: [],
      },
      components: [],
      catalog: [],
      assets: [],
      rendererVersion: "atlas-1",
      manifestVersion: 1,
      manifestHash: `sha256:${"b".repeat(64)}`,
    };
    const outside = [];
    const { page, errors } = await open("theme=light&kinds=1", {
      setup: async (p) => {
        p.on("request", (r) => {
          if (new URL(r.url()).origin !== origin) outside.push(r.url());
        });
        await p.route(`${origin}/api/**`, (route) => {
          const url = new URL(route.request().url());
          const path = `${url.pathname}${url.search}`;
          if (path === `/api/v1/publications/${publication}/snapshot`)
            return route.fulfill({
              json: { snapshot: snapshot(7, pictureRoutes.told) },
            });
          if (
            path === `/api/v1/documents/${doc(2)}/revisions/${rev(2)}/snapshot`
          )
            return route.fulfill({ json: diagramSnapshot });
          if (
            path === `/api/v1/documents/${doc(8)}/revisions/${rev(8)}/snapshot`
          )
            return route.fulfill({ json: snapshot(8, "/api/v1/ignored") });
          if (Object.values(pictureRoutes).includes(path))
            return route.fulfill({
              body: picture,
              contentType: "image/svg+xml",
            });
          return route.fulfill({
            status: 404,
            json: { error: "Not found.", code: "not-found", requestId: "r" },
          });
        });
      },
    });
    assert.equal(
      await page.evaluate(() => document.documentElement.dataset.renderState),
      "ready",
    );
    const returned = await page.evaluate(() => window.harness.kinds);
    const printed = await page.$$eval("[data-render-page]", (els) =>
      els.map((el) => {
        const img = el.querySelector(
          '[data-slot="story-print-fallback-image"]',
        );
        return {
          scene: el.getAttribute("data-scene"),
          kind: el.getAttribute("data-render-kind"),
          title: el.querySelector("h1")?.textContent ?? null,
          text:
            el.querySelector('[data-slot="story-print-fallback-text"]')
              ?.textContent ?? null,
          steps: [
            ...el.querySelectorAll(
              '[data-slot="story-print-fallback-steps"] li',
            ),
          ].map((li) => li.textContent),
          chartSteps: [
            ...el.querySelectorAll('[data-part="chart-step-figure"]'),
          ].map((figure) => {
            const box = figure.getBoundingClientRect();
            const sheet = el.getBoundingClientRect();
            return {
              id: figure.getAttribute("data-chart-step"),
              text: figure.querySelector('[data-part="chart-step-text"]')
                ?.textContent,
              plotted: !!figure.querySelector(
                '[data-part="chart-sheet"] svg path',
              ),
              inside:
                box.width > 100 &&
                box.height > 100 &&
                box.bottom <= sheet.bottom + 1 &&
                box.right <= sheet.right + 1,
            };
          }),
          image: img
            ? {
                src: img.getAttribute("src"),
                alt: img.getAttribute("alt"),
                drawn: img.complete && img.naturalWidth > 0,
                hidden: getComputedStyle(img).display === "none",
              }
            : null,
        };
      }),
    );
    const ids = KINDS.flatMap((kind) => {
      const short = kind === "document-excerpt" ? "excerpt" : kind;
      return [`k-${short}-told`, `k-${short}-bare`];
    });
    assert.deepEqual(
      printed.map((p) => [p.scene, p.kind]),
      ids.map((id) => [id, "static-fallback"]),
    );
    assert.deepEqual(
      [...new Set(ids.map((id) => returned[id]?.type))],
      KINDS,
      "every native kind printed through its own adapter",
    );
    const manifestScenes = await page.evaluate(
      () => window.harness.manifest.scenes,
    );
    for (const sheet of printed) {
      const seen = returned[sheet.scene];
      const authored = manifestScenes.find((s) => s.id === sheet.scene);
      assert.ok(seen.disposed, `${sheet.scene}: adapter disposed`);
      // A title's highlight marks are not printed (owner report 2026-11-25).
      assert.equal(
        sheet.title,
        authored.title.replaceAll("==", ""),
        `${sheet.scene}: title`,
      );
      assert.equal(typeof seen.description, "string", sheet.scene);
      assert.ok(
        seen.description.includes(authored.explanation ?? authored.title),
        `${sheet.scene}: description ${JSON.stringify(seen.description)}`,
      );
      // The sheet's text is the adapter's, without highlight marks (the canvas adapters'
      // composed sentence repeats the title).
      const unmarked = (text) => text.replaceAll("==", "");
      if (sheet.chartSteps.length) {
        // A drawn chart carries its own words; the composed sentence is not printed under it.
        assert.equal(sheet.text, null, `${sheet.scene}: text`);
        continue;
      }
      assert.doesNotMatch(sheet.text, /==/, `${sheet.scene}: text`);
      if (authored.fallback) {
        // The authored fallback is the adapter's static fallback and the sheet's text.
        assert.equal(seen.fallback?.text, authored.fallback, sheet.scene);
        assert.equal(sheet.text, unmarked(authored.fallback), sheet.scene);
      } else if (seen.fallback?.text) {
        // A canvas scene without one composes its own from the title and explanation.
        assert.ok(
          seen.fallback.text.includes(authored.explanation),
          `${sheet.scene}: ${seen.fallback.text}`,
        );
        assert.equal(sheet.text, unmarked(seen.fallback.text), sheet.scene);
      } else {
        // No fallback text: the sheet prints the accessible description.
        assert.ok(seen.askedDescription, `${sheet.scene}: description asked`);
        assert.equal(sheet.text, unmarked(seen.description), sheet.scene);
      }
    }
    // DG-558: the readable chart prints every step on its one sheet, drawn before the page says
    // ready; the unreadable one prints its authored text alone.
    const drawnChart = printed.find((p) => p.scene === "k-chart-bare");
    assert.deepEqual(
      drawnChart.chartSteps.map((step) => step.id),
      ["step-overview", "step-target", "step-lowest"],
      "every step of the chart, in order",
    );
    for (const [index, step] of drawnChart.chartSteps.entries()) {
      assert.ok(step.plotted, `${step.id}: its chart is drawn`);
      assert.ok(step.inside, `${step.id}: whole on the sheet`);
      assert.ok(
        step.text.startsWith(String(index + 1)) && step.text.length > 5,
        `${step.id}: numbered, with its text: ${step.text}`,
      );
    }
    assert.deepEqual(
      printed.find((p) => p.scene === "k-chart-told").chartSteps,
      [],
      "an unreadable chart draws nothing",
    );
    // Canvas kinds always have a fallback; the media kinds have one only when authored (or,
    // for the image, once its picture is found).
    for (const id of ["k-diagram-bare", "k-illustration-bare"])
      assert.ok(returned[id].fallback?.text, id);
    for (const id of ["k-excerpt-bare", "k-demo-bare", "k-video-bare"])
      assert.equal(returned[id].fallback, null, id);
    const pictures = Object.fromEntries(
      printed.filter((p) => p.image).map((p) => [p.scene, p.image]),
    );
    assert.deepEqual(Object.keys(pictures).sort(), [
      "k-demo-told",
      "k-diagram-bare",
      "k-image-bare",
      "k-image-told",
    ]);
    // The readable diagram prints its drawing and its steps; an unreadable one its text alone.
    const drawnDiagram = printed.find((p) => p.scene === "k-diagram-bare");
    assert.ok(
      drawnDiagram.image.drawn && !drawnDiagram.image.hidden,
      `the diagram's picture prints: ${JSON.stringify(drawnDiagram.image)}`,
    );
    assert.match(
      drawnDiagram.image.src,
      /^blob:/,
      "drawn by the figure renderer",
    );
    assert.deepEqual(drawnDiagram.steps, diagramSteps, "its steps, in order");
    for (const id of [
      "k-diagram-told",
      "k-illustration-told",
      "k-illustration-bare",
    ])
      assert.deepEqual(
        printed.find((p) => p.scene === id).steps,
        [],
        `${id}: an unreadable part lists no steps`,
      );
    assert.deepEqual(pictures["k-image-told"], {
      src: pictureRoutes.told,
      alt: "The network overview: boxes for the sites, arrows for links.",
      drawn: true,
      hidden: false,
    });
    // The bare image's fallback is its picture alone: the description is its text and alt.
    assert.deepEqual(returned["k-image-bare"].fallback, {
      text: "",
      imageUrl: pictureRoutes.bare,
    });
    assert.deepEqual(pictures["k-image-bare"], {
      src: pictureRoutes.bare,
      alt: "Lineage. Lineage from the source table to the chart",
      drawn: true,
      hidden: false,
    });
    assert.equal(pictures["k-demo-told"].src, pictureRoutes.poster);
    assert.ok(pictures["k-demo-told"].drawn, "the demo poster prints");
    // The PDF outline names every sheet by its title as the reader sees it: no `==` marks.
    const kindsPdf = readPdf(
      await page.pdf({
        preferCSSPageSize: true,
        printBackground: true,
        tagged: true,
        outline: true,
      }),
    );
    assert.deepEqual(
      kindsPdf.outline.map(([title]) => title),
      manifestScenes.map((s) => s.title.replaceAll("==", "")),
      `the outline, without highlight marks:\n${outlineText(kindsPdf.outline)}`,
    );
    assert.ok(
      manifestScenes.some((s) => s.title.includes("==")),
      "the fixture has a marked title",
    );
    assert.deepEqual(outside, [], "no request leaves the origin");
    assert.deepEqual(errors, []);
    await page
      .locator('[data-scene="k-image-told"]')
      .screenshot({ path: `${out}print-kinds-image.png` });
    await page
      .locator('[data-scene="k-diagram-bare"]')
      .screenshot({ path: `${out}print-kinds-diagram.png` });
    await page
      .locator('[data-scene="k-chart-bare"]')
      .screenshot({ path: `${out}print-kinds-chart.png` });
    await page.screenshot({ path: `${out}print-kinds.png`, fullPage: true });
    note(
      `every adapter kind (${KINDS.join(", ")}): fallback and description printed, ${printed.length} sheets`,
    );
    await page.close();
  }

  // Themes and widths, long titles and many scenes: the screenshot set.
  const paper = new Map();
  if (PILOT)
    for (const theme of ["light", "dark"])
      for (const width of [1280, 390]) {
        const { page, errors } = await open(`theme=${theme}&long=1`, {
          width,
          height: width > 500 ? 800 : 844,
        });
        const count = await page.locator("[data-render-page]").count();
        assert.equal(count, EXPECTED.length + 8);
        const fit = await page.evaluate(() => ({
          scroll: document.scrollingElement.scrollWidth,
          view: window.innerWidth,
          sheetBg: getComputedStyle(
            document.querySelector(
              '[data-render-kind="static-fallback"] [data-slot=story-print-fallback]',
            ),
          ).backgroundColor,
          barBg: getComputedStyle(
            document.querySelector("[data-slot=story-print-bar]"),
          ).backgroundColor,
        }));
        assert.ok(
          fit.scroll <= fit.view,
          `no sideways scroll at ${width}: ${JSON.stringify(fit)}`,
        );
        if (theme === "light") paper.set(width, fit);
        else {
          // The app around the sheets is dark; the paper is the light theme's, as in light.
          const light = paper.get(width);
          assert.notEqual(
            fit.barBg,
            light.barBg,
            "the toolbar follows the theme",
          );
          assert.equal(fit.sheetBg, light.sheetBg, "the sheet stays light");
        }
        await page.screenshot({
          path: `${out}print-${theme}-${width}.png`,
          fullPage: true,
        });
        await page.screenshot({
          path: `${out}print-${theme}-${width}-top.png`,
        });
        for (const kind of ["static-fallback", "placeholder"])
          await page
            .locator(`[data-render-kind="${kind}"]`)
            .first()
            .screenshot({ path: `${out}print-${theme}-${width}-${kind}.png` });
        assert.deepEqual(errors, []);
        note(
          `${theme} ${width}: ${count} sheets, no sideways scroll, light paper`,
        );
        await page.close();
      }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
  await server.close();
}
