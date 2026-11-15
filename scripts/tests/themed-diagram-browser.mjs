/**
 * DG-324 in a real browser (chromium): the host-theme rule (owner decision H12). A fixture theme
 * `event` overriding `brand.accent` recolours an embedded diagram's hero and an illustration's
 * accent in a story on `event`, and not the same drawing standing alone on the default. The
 * drawings are the shipped pane, scene adapters and off-screen figure; the theme comes from the
 * real resolver (tests/story-player/theme-harness). The published file is the real viewer bundle,
 * opened from disk. Needs no database and no `pnpm dev`.
 *
 * Owner decision H11, themes change content only: under `event`, the story editor's real box layer
 * in the real slide stage's overlay reads and paints the shipped tokens, while the slide and a real
 * live diagram embed in it take the theme.
 *
 * How `brand.accent` reaches the hero: the merge (`mergeThemeLayers`, `ROLE_FOLLOWS`) moves
 * `diagram.hero` with it, `src/themes/content-root.mjs` writes `--atlas-delta-diagram-hero` on the
 * content root, and a marketecture's paint reads `var(--atlas-delta-diagram-hero, var(--primary))`.
 *
 * In no package script or gate: run by hand when a theme's reach changes (docs/testing.md).
 * Run: node scripts/tests/themed-diagram-browser.mjs
 * Port: ATLAS_THEMED_PORT, default 5471 + the local testPortOffset. ATLAS_THEMED_ONLY=viewer runs the published file alone.
 * ATLAS_THEMED_EVIDENCE=<folder> keeps a picture of the edited slide per scheme.
 */
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { testViteServer } from "./helpers/vite-server.mjs";
import { buildViewer } from "../build-viewer.mjs";
import { readTestFixtureSync } from "./helpers/dialect-fixtures.mjs";
import { testPort } from "../../server/local-settings.mjs";
// The active organization pack's values (docs/organization-pack.md): its theme names, storage
// key and files, so the scenario runs against whichever pack the server serves.
const ORGANIZATION_PACK = loadOrganizationPack();
const THEME_NAMES = ORGANIZATION_PACK.manifest.theme.schemes;

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_THEMED_PORT ?? testPort(5471));
const event = parse(
  readFileSync(`${root}tests/fixtures/design/event.theme.yaml`, "utf8"),
);
const HEX = {
  light: [0x7b, 0x2d, 0x8e],
  dark: [0xb7, 0x84, 0xc6],
};
assert.equal(event.brand.accent.light, "#7B2D8E");
assert.equal(event.brand.accent.dark, "#B784C6");
/** The token `event` overrides, which a theme leaking out of its content root carries. */
const EVENT_PRIMARY = {
  light: event.tokens.light["--primary"],
  dark: event.tokens.dark["--primary"],
};
/** What the application's own controls paint, whatever a content root says. */
const tokenTable = JSON.parse(
  readFileSync(ORGANIZATION_PACK.files["theme.tokens"], "utf8"),
);
const SHIPPED_PRIMARY = {
  light: tokenTable.schemes[THEME_NAMES.light].tokens["--primary"],
  dark: tokenTable.schemes[THEME_NAMES.dark].tokens["--primary"],
};
const CORPORATE_ACCENT = {
  light: [0x00, 0x98, 0x45],
  dark: [0x2b, 0xb4, 0x63],
};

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
    entries: ["tests/story-player/theme-harness/index.html"],
  },
});
await server.listen();
const browser = await chromium.launch();
const ok = (line) => console.log(`ok - ${line}`);
const HERO =
  '[data-slot="mk-tile"][data-emphasis="hero"] [data-slot="mk-tile-frame"]';

async function open(mode, subject, scheme) {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(
    `http://127.0.0.1:${port}/tests/story-player/theme-harness/index.html?mode=${mode}&subject=${subject}&theme=${scheme}`,
    { timeout: 240000 },
  );
  await page.waitForSelector('html[data-harness="ready"]', { timeout: 180000 });
  return { page, errors };
}

/** The hero's painted border, as bytes, through the harness's own colour reader. */
const heroBorder = (page, at = HERO) =>
  page.evaluate((selector) => {
    const frame = document.querySelector(selector);
    return window.themeHarness.rgb(getComputedStyle(frame).borderTopColor);
  }, at);
/** What `var(--primary)` paints at the page's root: the shell's, which no theme touches. */
const shellPrimary = (page) =>
  page.evaluate(() =>
    window.themeHarness.rgb(
      getComputedStyle(document.documentElement).getPropertyValue("--primary"),
    ),
  );

/**
 * What the slide's overlay and its content see under `event`, as bytes against the shipped and
 * the theme's values. The frame paints `border-primary`, which resolves at the element.
 */
const overlayAgainstSlide = (page, scheme) =>
  page.evaluate(
    ([shipped, themed, accent]) => {
      const { rgb } = window.themeHarness;
      const host = document.querySelector("section[data-slide-id]");
      const frame = host.querySelector('[data-box-frame="b-left"]');
      const handle = host.querySelector('[data-box-handle="move"]');
      const content = host.shadowRoot.querySelector(".sv-canvas");
      const read = (element, name) =>
        rgb(getComputedStyle(element).getPropertyValue(name));
      const slotted = host.shadowRoot
        .querySelector("[data-sv-overlay] slot")
        .assignedElements({ flatten: true });
      return {
        slotted: slotted.some((element) => element.contains(frame)),
        selected: frame.getAttribute("aria-pressed"),
        frame: read(frame, "--primary"),
        framePainted: rgb(getComputedStyle(frame).borderTopColor),
        handlePainted: rgb(getComputedStyle(handle).borderTopColor),
        frameAccent: read(frame, "--atlas-brand-brand-accent"),
        content: read(content, "--primary"),
        contentAccent: read(content, "--atlas-brand-brand-accent"),
        shipped: rgb(shipped),
        themed: rgb(themed),
        accent: rgb(accent),
      };
    },
    [
      SHIPPED_PRIMARY[scheme],
      EVENT_PRIMARY[scheme],
      event.brand.accent[scheme],
    ],
  );

/** Every shape in the drawing that paints the accent: its computed colours, as bytes. */
const accentPaint = (page) =>
  page.evaluate(() => {
    const svg = document.querySelector("svg[data-atlas-illustration]");
    const accent = window.themeHarness.rgb(
      getComputedStyle(svg).getPropertyValue("--accent"),
    );
    const shapes = Array.from(svg.querySelectorAll("*")).filter((el) =>
      /var\(--accent\b/.test(
        `${el.getAttribute("fill")} ${el.getAttribute("stroke")}`,
      ),
    );
    return {
      accent,
      shapes: shapes.length,
      painted: shapes.map((el) => {
        const style = getComputedStyle(el);
        const attribute = el.getAttribute("fill") ?? "";
        return window.themeHarness.rgb(
          attribute.includes("--accent") ? style.fill : style.stroke,
        );
      }),
    };
  });

const out = await mkdtemp(join(tmpdir(), "atlas-themed-"));
try {
  for (const scheme of process.env.ATLAS_THEMED_ONLY === "viewer"
    ? []
    : ["light", "dark"]) {
    // The story editor's controls over a slide on `event`.
    const edited = await open("slide", "diagram", scheme);
    await edited.page.waitForSelector('[data-box-handle="move"]', {
      timeout: 60000,
    });
    const seen = await overlayAgainstSlide(edited.page, scheme);
    assert.equal(seen.slotted, true, `${scheme}: the frame is in the overlay`);
    assert.equal(seen.selected, "true", `${scheme}: the box is selected`);
    assert.notDeepEqual(seen.shipped, seen.themed, "event moves --primary");
    assert.deepEqual(
      seen.frame,
      seen.shipped,
      `${scheme}: the overlay reads the shipped --primary`,
    );
    assert.deepEqual(
      seen.framePainted,
      seen.shipped,
      `${scheme}: the selection frame paints the shipped --primary`,
    );
    assert.deepEqual(
      seen.handlePainted,
      seen.shipped,
      `${scheme}: the move handle paints the shipped --primary`,
    );
    assert.notDeepEqual(
      seen.frameAccent,
      seen.accent,
      `${scheme}: the overlay does not read event's brand.accent`,
    );
    assert.deepEqual(
      seen.content,
      seen.themed,
      `${scheme}: the slide reads event's --primary`,
    );
    assert.deepEqual(
      seen.contentAccent,
      seen.accent,
      `${scheme}: the slide reads event's brand.accent`,
    );
    ok(`${scheme}: on a story on event the editor's overlay stays shipped`);
    // A live embed is a light child of the same host, slotted inside the stage: it keeps the theme.
    await edited.page.evaluate(() => {
      const host = document.querySelector("section[data-slide-id]");
      window.themeHarness.liveEmbed(
        host.shadowRoot.querySelector(".sv-canvas"),
      );
    });
    const LIVE_HERO = `[data-slot="slide-live-canvas"] ${HERO}`;
    await edited.page.waitForSelector(LIVE_HERO, { timeout: 60000 });
    assert.deepEqual(
      await heroBorder(edited.page, LIVE_HERO),
      HEX[scheme],
      `${scheme}: the live embed's hero`,
    );
    ok(
      `${scheme}: a live diagram embed in that slide takes event's brand.accent`,
    );
    assert.deepEqual(edited.errors, []);
    if (process.env.ATLAS_THEMED_EVIDENCE)
      await edited.page.screenshot({
        path: join(process.env.ATLAS_THEMED_EVIDENCE, `slide-${scheme}.png`),
      });
    await edited.page.close();

    // The diagram, as a story's scene and alone.
    const story = await open("story", "diagram", scheme);
    await story.page.waitForSelector(HERO, { timeout: 60000 });
    const inStory = await heroBorder(story.page);
    assert.deepEqual(inStory, HEX[scheme], `${scheme}: the scene's hero`);
    ok(`${scheme}: an embedded diagram's hero takes event's brand.accent`);
    const svgThemed = await story.page.evaluate(() =>
      window.themeHarness.figure(true),
    );
    const svgPlain = await story.page.evaluate(() =>
      window.themeHarness.figure(false),
    );
    const paints = (svg, [r, g, b]) =>
      svg.includes(`rgb(${r}, ${g}, ${b})`) ||
      svg
        .toLowerCase()
        .includes(
          `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`,
        );
    assert.ok(paints(svgThemed, HEX[scheme]), `${scheme}: the themed figure`);
    assert.equal(paints(svgPlain, HEX[scheme]), false);
    ok(
      `${scheme}: its off-screen figure bakes the host's accent, and only under the host`,
    );
    assert.deepEqual(story.errors, []);
    await story.page.close();

    const alone = await open("standalone", "diagram", scheme);
    await alone.page.waitForSelector(HERO, { timeout: 60000 });
    const standing = await heroBorder(alone.page);
    assert.deepEqual(
      standing,
      await shellPrimary(alone.page),
      `${scheme}: standing alone, the hero is today's var(--primary)`,
    );
    assert.notDeepEqual(standing, HEX[scheme]);
    assert.equal(
      await alone.page.locator('[data-slot="content-theme"]').count(),
      0,
      `${scheme}: the default adds no element`,
    );
    ok(`${scheme}: the same diagram alone on the default keeps today's hero`);
    assert.deepEqual(alone.errors, []);
    await alone.page.close();

    // The illustration, as a story's scene and alone.
    const scene = await open("story", "illustration", scheme);
    await scene.page.waitForSelector("svg[data-atlas-illustration]", {
      timeout: 60000,
    });
    const themed = await accentPaint(scene.page);
    assert.deepEqual(themed.accent, HEX[scheme], `${scheme}: --accent`);
    assert.ok(themed.shapes > 0, `${scheme}: the drawing paints its accent`);
    for (const painted of themed.painted)
      assert.deepEqual(painted, HEX[scheme], `${scheme}: painted accent`);
    ok(
      `${scheme}: an embedded illustration's accent takes event's brand.accent (${themed.shapes} shapes)`,
    );
    assert.deepEqual(scene.errors, []);
    await scene.page.close();

    const figure = await open("standalone", "illustration", scheme);
    await figure.page.waitForSelector("svg[data-atlas-illustration]", {
      timeout: 60000,
    });
    const own = await accentPaint(figure.page);
    assert.deepEqual(own.accent, CORPORATE_ACCENT[scheme], `${scheme}: alone`);
    assert.equal(own.shapes, themed.shapes);
    for (const painted of own.painted)
      assert.deepEqual(painted, CORPORATE_ACCENT[scheme]);
    ok(`${scheme}: the same illustration alone keeps the corporate accent`);
    assert.deepEqual(figure.errors, []);
    await figure.page.close();
  }

  // The published file: the real bundle, the resolved values inside it, no server.
  const { createViewerSnapshot } = await server.ssrLoadModule(
    `${root}src/viewer/create-snapshot.ts`,
  );
  const { viewerHtml } = await server.ssrLoadModule(
    `${root}src/viewer/html.ts`,
  );
  const { createDesignIndex, resolveTheme } = await server.ssrLoadModule(
    `${root}src/spec/theme-resolution.mjs`,
  );
  const { CORPORATE_THEME } = await server.ssrLoadModule(
    `${root}src/themes/corporate/corporate-theme.mjs`,
  );
  const index = createDesignIndex({
    themes: [
      {
        publicationId: "pub-corporate",
        createdAt: "2026-11-08T00:00:00Z",
        manifest: CORPORATE_THEME,
      },
      {
        publicationId: "pub-event",
        createdAt: "2026-11-08T00:00:01Z",
        manifest: event,
      },
    ],
  });
  const effective = resolveTheme(
    { kind: "diagram", data: { theme: "event" } },
    index,
  ).effective;
  // The dev server above set NODE_ENV; the viewer bundle is a production build.
  process.env.NODE_ENV = "production";
  const template = await buildViewer();
  for (const scheme of ["light", "dark"])
    for (const [label, contentTheme] of [
      ["event", effective],
      ["default", null],
    ]) {
      const snapshot = await createViewerSnapshot({
        text: readTestFixtureSync(
          "tests/fixtures/design/theme-marketecture.yaml",
        ),
        theme: THEME_NAMES[scheme],
        catalog: [],
        iconNames: new Set(),
        loadDocument: async () => {
          throw new Error("no references");
        },
        loadIcon: async () => {
          throw new Error("no icons");
        },
        contentTheme,
      });
      const file = join(out, `${label}-${scheme}.html`);
      await writeFile(file, await viewerHtml(snapshot, template, "Themed"));
      const page = await browser.newPage({
        viewport: { width: 1280, height: 800 },
      });
      const requests = [];
      page.on("request", (request) => {
        if (
          !request.url().startsWith("file:") &&
          !request.url().startsWith("data:")
        )
          requests.push(request.url());
      });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (m) => {
        if (m.type() === "error") errors.push(m.text());
      });
      await page.goto(pathToFileURL(file).href);
      await page
        .waitForSelector(HERO, { timeout: 60000 })
        .catch(async (error) => {
          await page.screenshot({
            path: process.env.ATLAS_THEMED_SHOT ?? join(out, "failed.png"),
          });
          console.log(errors.join("\n"));
          throw error;
        });
      const color = await page.evaluate(
        ([selector, shipped, leaked]) => {
          const ctx = document.createElement("canvas").getContext("2d");
          const read = (css) => {
            const probe = document.createElement("div");
            probe.style.cssText = `display:none;color:${css}`;
            document.body.append(probe);
            ctx.fillStyle = getComputedStyle(probe).color;
            ctx.fillRect(0, 0, 1, 1);
            probe.remove();
            return Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3));
          };
          return {
            hero: read(
              getComputedStyle(document.querySelector(selector)).borderTopColor,
            ),
            primary: read(
              getComputedStyle(document.documentElement).getPropertyValue(
                "--primary",
              ),
            ),
            // A header control, outside the content root, against the shipped and leaked values.
            control: read(
              getComputedStyle(
                document.querySelector("header button"),
              ).getPropertyValue("--primary"),
            ),
            shipped: read(shipped),
            leaked: read(leaked),
          };
        },
        [HERO, SHIPPED_PRIMARY[scheme], EVENT_PRIMARY[scheme]],
      );
      assert.deepEqual(
        color.control,
        color.shipped,
        `${scheme}: ${label}'s header control keeps the shipped --primary`,
      );
      assert.notDeepEqual(
        color.control,
        color.leaked,
        `${scheme}: ${label}'s header control does not take event's --primary`,
      );
      assert.deepEqual(requests, [], "the file asks nothing of a network");
      if (label === "event")
        assert.deepEqual(color.hero, HEX[scheme], `${scheme}: published hero`);
      else assert.deepEqual(color.hero, color.primary, `${scheme}: default`);
      ok(
        `${scheme}: the published file ${label === "event" ? "embeds event" : "stays on the default"}`,
      );
      await page.close();
    }
  console.log("PASS themed-diagram-browser");
} finally {
  await browser.close();
  await server.close();
  await rm(out, { recursive: true, force: true });
}
