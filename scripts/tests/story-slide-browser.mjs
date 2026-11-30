/**
 * DG-223a browser proof of the slide scene, on its static harness
 * (tests/story-player/slide-harness/) served by a throwaway Vite server on port 5295 + the local testPortOffset (override
 * with ATLAS_SLIDE_PORT). Writes nothing outside its evidence folder (default
 * `.local/review/story/DG-223a`, override with ATLAS_EVIDENCE); needs no database, no `pnpm dev`.
 *
 * It proves, in Chromium:
 * - the pilot presents its 9 slides (hidden ones excluded) with no page error;
 * - slide 3 steps its story 0..3 as the RS-18 fidelity spike did, and s-value builds 0..2;
 * - the four step forms and fragments step by computed style, not attributes alone;
 * - each transition (fade, slide, zoom, auto-animate) and entrance (appear, slide-up, grow)
 *   runs as a CSS animation, paused and drawn at its start, middle and end;
 * - under reduced motion nothing animates and no outgoing slide is kept;
 * - no key does anything (the scene binds none), no control or progress bar is drawn;
 * - every request is same-origin, fonts are the app's own woff2 files, nothing named reveal.
 *
 * DG-223b adds, on a second harness page (adapter.html: the slide adapter hosted by the real
 * DG-289 controller and scene runtime over the slide-only pilot manifest), with its own evidence
 * folder (default `.local/review/story/DG-223b`, override with ATLAS_EVIDENCE_ADAPTER):
 * - an author link in the slide is not reached by Tab;
 * - Continue (Right) walks every fragment of the main route in order and leaves a slide after
 *   its last one; slide 3's story steps show as the controller moves the beat;
 * - Explore (Down) and Return (Up) come back to the fragment that was showing;
 * - Right, Space, Escape, the map key and Escape again reach the controller, never the slide:
 *   scene and beat after each key are the controller's, focus stays on the slide;
 * - a draft scene draws its banner above the slide, in light and dark, desktop and phone.
 *
 * Run: node scripts/tests/story-slide-browser.mjs
 */
import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_SLIDE_PORT ?? testPort(5295));
const out =
  process.env.ATLAS_EVIDENCE ??
  fileURLToPath(new URL("../../.local/review/story/DG-223a/", import.meta.url));
const outAdapter =
  process.env.ATLAS_EVIDENCE_ADAPTER ??
  fileURLToPath(new URL("../../.local/review/story/DG-223b/", import.meta.url));
for (const dir of [out, outAdapter]) {
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
}

const server = await testViteServer({
  root,
  configFile: false,
  logLevel: "error",
  publicDir: `${root}public`,
  // The adapter harness loads the app's stylesheet (Tailwind v4) for the scene banner.
  plugins: [atlasPack(), tailwindcss()],
  server: { host: "127.0.0.1", port, strictPort: true, hmr: false },
  optimizeDeps: {
    noDiscovery: false,
    entries: [
      "tests/story-player/slide-harness/index.html",
      "tests/story-player/slide-harness/adapter.html",
    ],
  },
});
await server.listen();
const origin = `http://127.0.0.1:${port}`;
const harnessUrl = `${origin}/tests/story-player/slide-harness/index.html`;
const adapterUrl = `${origin}/tests/story-player/slide-harness/adapter.html`;

const browser = await chromium.launch();
const report = [];
const note = (line) => {
  report.push(line);
  console.log(`ok - ${line}`);
};

/** A page on the harness, with its errors and requests recorded. */
async function open({ width = 1280, height = 720, theme = "light" } = {}) {
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  const requests = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("request", (request) =>
    requests.push({ url: request.url(), type: request.resourceType() }),
  );
  await page.goto(`${harnessUrl}?theme=${theme}`);
  await page.waitForSelector('html[data-harness="ready"]', { timeout: 60000 });
  return { page, errors, requests };
}

const go = (page, deck, index, beat = 0, mode = "present") =>
  page.evaluate(
    ([deck, index, beat, mode]) => window.harness.go(deck, index, beat, mode),
    [deck, index, beat, mode],
  );

/** In the stage's shadow root: `fn(shadow, arg)`. */
const inShadow = (page, fn, arg) =>
  page.evaluate(
    ([source, arg]) => {
      const shadow = document.querySelector("#stage section").shadowRoot;
      return new Function("shadow", "arg", `return (${source})(shadow, arg);`)(
        shadow,
        arg,
      );
    },
    [fn.toString(), arg],
  );

/** Computed visibility of each `data-id`: shown, hidden (keeps its place) or gone. */
const seen = (page, ids) =>
  inShadow(
    page,
    (shadow, ids) =>
      ids.map((id) => {
        const el = shadow.querySelector(
          `.sv-layer:not([data-phase="leave"]) [data-id="${id}"]`,
        );
        if (!el) return "missing";
        const style = getComputedStyle(el);
        if (style.display === "none") return "gone";
        return style.visibility === "hidden" ? "hidden" : "shown";
      }),
    ids,
  );

/** Pauses every animation of the stage and returns their names. */
const pauseAll = (page) =>
  inShadow(page, (shadow) => {
    const animations = shadow.getAnimations();
    for (const a of animations) a.pause();
    return animations.map((a) => a.animationName).sort();
  });
const seekAll = (page, fraction) =>
  inShadow(
    page,
    (shadow, fraction) => {
      for (const a of shadow.getAnimations()) {
        const { duration } = a.effect.getTiming();
        a.currentTime = Math.min(
          Number(duration) * fraction,
          Number(duration) - 0.01,
        );
      }
    },
    fraction,
  );
const finishAll = (page) =>
  inShadow(page, (shadow) => {
    for (const a of shadow.getAnimations()) a.finish();
  });

const shot = (page, name) =>
  page
    .locator("#stage section")
    .screenshot({ path: `${out}${name}.png`, animations: "allow" });

try {
  const { page, errors, requests } = await open();
  const decks = await page.evaluate(() => window.harness.decks);
  const diagnostics = await page.evaluate(() => window.harness.diagnostics);
  const pilot = decks.pilot;
  const probe = decks.probe;
  const at = (deck, id) => deck.findIndex((d) => d.id === id);

  // Milestone 1: 9 presented slides, hidden ones excluded, numbered 1..9.
  assert.deepEqual(
    pilot.map((d) => d.id),
    [
      "s-cover",
      "s-value",
      "s-missing",
      "s-layer",
      "s-yours",
      "s-different",
      "s-end",
      "s-legal",
      "s-barc",
    ],
  );
  assert.deepEqual(
    pilot.map((d) => d.number),
    [1, 2, 3, 4, 5, 6, 7, 8, 9],
  );
  assert.deepEqual(
    diagnostics,
    [],
    // L-010 ruling (DG-287b phase 2): an id shared across slides for auto-animate is allowed.
    "the probe has no diagnostics: a shared auto-animate id is allowed",
  );
  // The template's role tokens reach the slide inside the shadow root.
  const tokens = await page.evaluate(() => window.harness.tokens);
  await go(page, "pilot", 0, 0, "render");
  const drawn = await inShadow(
    page,
    (shadow, names) => {
      const style = getComputedStyle(shadow.querySelector(".pr-slide"));
      return Object.fromEntries(
        names.map((n) => [n, style.getPropertyValue(`--pr-${n}`).trim()]),
      );
    },
    Object.keys(tokens),
  );
  assert.ok(Object.keys(tokens).length >= 5);
  assert.deepEqual(drawn, tokens);
  for (let i = 0; i < pilot.length; i++) {
    await go(page, "pilot", i, pilot[i].beats - 1, "render");
    const slide = await inShadow(page, (shadow) => {
      const slides = shadow.querySelectorAll(".pr-slide");
      return {
        count: slides.length,
        id: slides[0]?.getAttribute("data-slide"),
        number:
          shadow.querySelector('[data-zone="page-number"]')?.textContent ??
          null,
        controls: shadow.querySelectorAll(
          'button, input, select, progress, [role="progressbar"], [tabindex]',
        ).length,
      };
    });
    assert.deepEqual(slide, {
      count: 1,
      id: pilot[i].id,
      number: String(pilot[i].number),
      controls: 0,
    });
    await shot(page, `pilot-${String(i + 1).padStart(2, "0")}-${pilot[i].id}`);
  }
  note(
    "pilot: 9 slides drawn, hidden excluded, numbered 1..9, no control or progress bar",
  );

  // Milestone 2: slide 3 walks its story as the spike's four panes did.
  const s3 = at(pilot, "s-missing");
  assert.equal(pilot[s3].beats, 4);
  const storyRows = [];
  for (let beat = 0; beat < 4; beat++) {
    await go(page, "pilot", s3, beat, "render");
    storyRows.push(
      await inShadow(page, (shadow) =>
        [1, 2, 3].map((n) => {
          const callout = shadow.querySelector(
            `[data-story-step="${n}"][data-story-role="callout"]`,
          );
          const target = shadow.querySelector(
            `[data-story-step="${n}"][data-story-role="target"]`,
          );
          const c = getComputedStyle(callout);
          const t = getComputedStyle(target);
          const callState =
            c.visibility === "hidden"
              ? "hidden"
              : Number(c.opacity) < 1
                ? "dim"
                : "shown";
          const lit = t.backgroundColor !== "rgba(0, 0, 0, 0)";
          return `${callState}/${lit ? "lit" : "plain"}`;
        }),
      ),
    );
    await shot(page, `slide3-beat-${beat}`);
  }
  assert.deepEqual(storyRows, [
    ["hidden/plain", "hidden/plain", "hidden/plain"],
    ["shown/lit", "hidden/plain", "hidden/plain"],
    ["dim/lit", "shown/lit", "hidden/plain"],
    ["dim/lit", "dim/lit", "shown/lit"],
  ]);
  note(
    "slide 3: story steps 0..3 (callout hidden, current, dimmed after; layer lit from its step)",
  );

  const s2 = at(pilot, "s-value");
  const valueRows = [];
  for (let beat = 0; beat < 3; beat++) {
    await go(page, "pilot", s2, beat, "render");
    valueRows.push(await seen(page, ["c-rigid", "c-frag", "c-calc", "c-cost"]));
    await shot(page, `slide2-beat-${beat}`);
  }
  assert.deepEqual(valueRows, [
    ["hidden", "hidden", "hidden", "hidden"],
    ["shown", "shown", "hidden", "hidden"],
    ["shown", "shown", "shown", "shown"],
  ]);
  note("slide 2: cards build 1- then 2-");

  // The four step forms and fragments, by computed style.
  const forms = at(probe, "s-probe");
  const formRows = [];
  for (let beat = 0; beat < 4; beat++) {
    await go(page, "probe", forms, beat, "render");
    formRows.push(await seen(page, ["c-p1", "c-p2", "c-p3", "c-p4"]));
    await shot(page, `forms-beat-${beat}`);
  }
  assert.deepEqual(formRows, [
    ["hidden", "hidden", "gone", "hidden"],
    ["shown", "shown", "gone", "shown"],
    ["shown", "shown", "shown", "hidden"],
    ["shown", "hidden", "gone", "shown"],
  ]);
  const frags = at(probe, "s-fragments");
  const fragRows = [];
  for (let beat = 0; beat < 5; beat++) {
    await go(page, "probe", frags, beat, "render");
    fragRows.push(
      await inShadow(page, (shadow) =>
        Array.from(shadow.querySelectorAll(".sv-layer li")).map(
          (li) => getComputedStyle(li).visibility,
        ),
      ),
    );
  }
  assert.deepEqual(
    fragRows.map((row) => row.filter((v) => v === "visible").length),
    [1, 2, 3, 4, 5],
  );
  note("step forms 1-, 1-2, only=2, 1,3 and fragments step by computed style");

  // Transitions, paused at start, middle and end.
  for (const [id, names] of [
    ["s-fade", ["sv-fade-in", "sv-fade-out"]],
    ["s-slide", ["sv-slide-in", "sv-slide-out"]],
    ["s-zoom", ["sv-zoom-in", "sv-zoom-out"]],
  ]) {
    const index = at(probe, id);
    await go(page, "probe", index - 1, probe[index - 1].beats - 1);
    await finishAll(page);
    await go(page, "probe", index, 0);
    const running = await pauseAll(page);
    for (const name of names)
      assert.ok(running.includes(name), `${id}: ${running}`);
    const layers = await inShadow(page, (shadow) =>
      Array.from(shadow.querySelectorAll(".sv-layer")).map((l) =>
        l.getAttribute("data-phase"),
      ),
    );
    assert.deepEqual(layers.sort(), ["enter", "leave"]);
    for (const [label, fraction] of [
      ["0", 0],
      ["50", 0.5],
      ["100", 1],
    ]) {
      await seekAll(page, fraction);
      await shot(page, `transition-${id.slice(2)}-${label}`);
    }
    await finishAll(page);
    await page.waitForFunction(
      () =>
        document
          .querySelector("#stage section")
          .shadowRoot.querySelectorAll(".sv-layer").length === 1,
    );
  }
  // none: no animation, one layer.
  await go(page, "probe", forms, 3);
  await finishAll(page);
  await go(page, "probe", frags, 0);
  assert.deepEqual(await pauseAll(page), []);
  note(
    "transitions fade, slide, zoom run in CSS (start/middle/end drawn); none does not animate",
  );

  // Entrances: appear, slide-up, grow as each block enters.
  const anim = at(probe, "s-animate");
  await go(page, "probe", anim, 0);
  await finishAll(page);
  for (const [beat, name] of [
    [1, "sv-appear"],
    [2, "sv-slide-up"],
    [3, "sv-grow"],
  ]) {
    await go(page, "probe", anim, beat);
    const running = await pauseAll(page);
    assert.deepEqual(running, [name], `beat ${beat}`);
    await seekAll(page, 0.5);
    await shot(page, `entrance-${name.slice(3)}-50`);
    await finishAll(page);
  }
  // Going back runs no entrance.
  await go(page, "probe", anim, 2);
  assert.deepEqual(await pauseAll(page), []);
  note(
    "entrances appear, slide-up, grow run once each as their block enters, not going back",
  );

  // Auto-animate: the matched box moves from its place on the previous slide.
  const moveA = at(probe, "s-move-a");
  assert.equal(probe[moveA + 1].autoAnimate, true);
  await go(page, "probe", moveA, 0);
  await finishAll(page);
  const boxOf = () =>
    inShadow(page, (shadow) => {
      const r = shadow
        .querySelector('.sv-layer:not([data-phase="leave"]) [data-id="b-move"]')
        .getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width) };
    });
  const from = await boxOf();
  await go(page, "probe", moveA + 1, 0);
  const running = await pauseAll(page);
  // DG-369: the box's morph is the player's own (playMorph): an animation on the box itself,
  // marked data-morph while it plays.
  const morphOf = () =>
    inShadow(page, (shadow) => {
      const box = shadow.querySelector(
        '.sv-layer:not([data-phase="leave"]) [data-id="b-move"]',
      );
      const m = new DOMMatrixReadOnly(getComputedStyle(box).transform);
      return {
        marked: box.hasAttribute("data-morph"),
        animations: box.getAnimations().length,
        unscaled: m.a === 1 && m.d === 1 && m.b === 0 && m.c === 0,
        transform: getComputedStyle(box).transform,
        width: box.offsetWidth,
      };
    });
  const playing = await morphOf();
  assert.ok(
    playing.marked && playing.animations > 0,
    JSON.stringify({ running, playing }),
  );
  await seekAll(page, 0);
  const start = await boxOf();
  const startMorph = await morphOf();
  await shot(page, "auto-animate-0");
  await seekAll(page, 0.5);
  const mid = await boxOf();
  const midMorph = await morphOf();
  await shot(page, "auto-animate-50");
  await finishAll(page);
  const end = await boxOf();
  await shot(page, "auto-animate-100");
  assert.ok(
    Math.abs(start.x - from.x) <= 2 && Math.abs(start.y - from.y) <= 2,
    JSON.stringify({ from, start }),
  );
  assert.ok(
    mid.x > from.x && mid.x < end.x && mid.y > from.y && mid.y < end.y,
    JSON.stringify({ from, mid, end }),
  );
  assert.ok(end.w > from.w);
  // DG-369: placed by a translate, sized by width and height: no scale at any point, so text in
  // the box is never stretched; at the midpoint its own width is between its two widths.
  const endMorph = await morphOf();
  for (const [name, morph] of [
    ["start", startMorph],
    ["midpoint", midMorph],
  ])
    assert.ok(morph.unscaled, `${name}: ${morph.transform}`);
  assert.ok(
    startMorph.width < midMorph.width && midMorph.width < endMorph.width,
    JSON.stringify({ startMorph, midMorph, endMorph }),
  );
  assert.ok(!endMorph.marked, "the morph's mark is gone once it ends");
  note(
    "auto-animate moves b-move from its old place to its new one by a translate and its width, never a scale",
  );

  // No key does anything.
  await go(page, "probe", forms, 1);
  await finishAll(page);
  const before = await page.evaluate(() => {
    const host = document.querySelector("#stage section");
    return [host.getAttribute("data-slide-id"), host.getAttribute("data-beat")];
  });
  await page.mouse.click(200, 200);
  for (const key of [
    "ArrowRight",
    "Space",
    "PageDown",
    "End",
    "Escape",
    "ArrowLeft",
    "Home",
  ])
    await page.keyboard.press(key);
  const after = await page.evaluate(() => {
    const host = document.querySelector("#stage section");
    return [host.getAttribute("data-slide-id"), host.getAttribute("data-beat")];
  });
  assert.deepEqual(after, before);
  note("keys Right, Space, PageDown, End, Escape, Left, Home change nothing");

  // DG-223b: an author link stays in the slide but leaves the Tab order.
  {
    const link = at(probe, "s-link");
    assert.ok(link > 0, "the probe has its link slide");
    await go(page, "probe", link, 0, "render");
    const href = await inShadow(
      page,
      (shadow) => shadow.querySelector("a[href]")?.getAttribute("href") ?? null,
    );
    assert.equal(href, "https://example.com/contract");
    await page.evaluate(() => document.body.focus());
    for (let i = 0; i < 3; i++) await page.keyboard.press("Tab");
    const reached = await inShadow(
      page,
      (shadow) => shadow.activeElement?.tagName ?? null,
    );
    assert.equal(reached, null, "Tab reached into the slide");
    note("probe link slide: the author link is drawn, Tab does not reach it");
  }

  // Resources: same origin only, fonts self-hosted woff2, nothing named reveal.
  await page.evaluate(() => document.fonts.ready);
  const inter = await page.evaluate(() =>
    document.fonts.check('600 32px "Inter"'),
  );
  assert.equal(inter, true, "Inter is loaded");
  const foreign = requests.filter(
    (r) => !r.url.startsWith(origin) && !r.url.startsWith("data:"),
  );
  assert.deepEqual(foreign, []);
  assert.deepEqual(
    requests.filter((r) => /reveal/i.test(r.url)),
    [],
  );
  const fonts = requests.filter((r) => r.type === "font");
  assert.ok(fonts.length > 0, "a font was requested");
  for (const f of fonts)
    assert.match(f.url, /\/fonts\/inter\/[\w-]+\.woff2(\?.*)?$/);
  note(
    `resources: ${requests.length} requests, all same-origin; ${fonts.length} Inter woff2 files; nothing named reveal`,
  );
  assert.deepEqual(errors, []);
  await page.close();

  // Reduced motion: nothing animates, no outgoing layer.
  {
    const { page, errors } = await open();
    await page.emulateMedia({ reducedMotion: "reduce" });
    const fade = at(probe, "s-fade");
    await go(page, "probe", fade - 1, 0);
    await go(page, "probe", fade, 0);
    const state = await inShadow(page, (shadow) => ({
      animations: shadow.getAnimations().length,
      layers: shadow.querySelectorAll(".sv-layer").length,
      motion: shadow.querySelector(".sv-stage").getAttribute("data-motion"),
    }));
    assert.deepEqual(state, { animations: 0, layers: 1, motion: "off" });
    await go(page, "probe", anim, 0);
    await go(page, "probe", anim, 1);
    await go(page, "probe", moveA, 0);
    await go(page, "probe", moveA + 1, 0);
    assert.equal(
      await inShadow(page, (shadow) => shadow.getAnimations().length),
      0,
    );
    await shot(page, "reduced-motion-fade-end");
    assert.deepEqual(errors, []);
    await page.close();
    note("reduced motion: no animation, no outgoing slide, data-motion=off");
  }

  // Design review set: dark page and phone width (the slide surface is the template's own).
  for (const theme of ["light", "dark"])
    for (const [width, height, label] of [
      [1280, 720, "desktop"],
      [390, 844, "phone"],
    ]) {
      const { page, errors } = await open({ width, height, theme });
      // The first slide drawn, before any step: the canvas is already scaled to the width.
      const canvas = await inShadow(page, (shadow) =>
        Math.round(
          shadow.querySelector(".sv-canvas").getBoundingClientRect().width,
        ),
      );
      assert.equal(
        canvas,
        width,
        `${theme} ${label}: canvas scaled on first draw`,
      );
      const pageTheme = await page.evaluate(() => [
        document.documentElement.dataset.theme,
        getComputedStyle(document.documentElement).colorScheme,
      ]);
      assert.deepEqual(pageTheme, [theme, theme]);
      await page.screenshot({ path: `${out}page-${theme}-${label}-cover.png` });
      await go(page, "pilot", s3, 3, "render");
      await page.screenshot({
        path: `${out}page-${theme}-${label}-slide3.png`,
      });
      const box = await page.locator("#stage section").boundingBox();
      assert.equal(Math.round(box.width), width);
      assert.ok(Math.abs(box.height - (width * 1080) / 1920) <= 1);
      assert.deepEqual(errors, []);
      await page.close();
    }
  note(
    "light and dark page, desktop and phone (390 px): slide fills the width at 16:9",
  );

  // DG-223b: the slide adapter under the real controller (adapter.html).
  const beatsOf = Object.fromEntries(pilot.map((d) => [d.id, d.beats]));
  const mainRoute = [
    "s-cover",
    "s-value",
    "s-missing",
    "s-layer",
    "s-yours",
    "s-different",
    "s-end",
  ];

  /** A page on the adapter harness, with its errors recorded. */
  async function openStory({
    width = 1280,
    height = 720,
    theme = "light",
    draft = false,
    mode = "present",
  } = {}) {
    const page = await browser.newPage({ viewport: { width, height } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await page.goto(
      `${adapterUrl}?theme=${theme}&mode=${mode}${draft ? "&draft=1" : ""}`,
    );
    await page
      .waitForSelector('html[data-harness="ready"]', { timeout: 60000 })
      .catch((error) => {
        throw new Error(`adapter harness not ready: ${errors.join(" | ")}`, {
          cause: error,
        });
      });
    return { page, errors };
  }
  const view = (page) => page.evaluate(() => window.storyHarness.view());
  /** Presses a key, waits for the controller's step, returns the view. */
  const press = async (page, key) => {
    await page.keyboard.press(key);
    await page.evaluate(() => window.storyHarness.idle());
    return view(page);
  };
  const where = (v) => ({
    scene: v.scene,
    beat: v.beat,
    drawn: v.drawn,
    drawnBeat: v.drawnBeat,
    adapterBeat: v.adapterBeat,
    focused: v.focused,
  });
  const at0 = (scene, beat) => ({
    scene,
    beat,
    drawn: scene,
    drawnBeat: beat,
    adapterBeat: beat,
    focused: true,
  });
  /** Slide 3's story callouts in the active scene, as in the static check above. */
  const storyRow = (page) =>
    page.evaluate(() => {
      const shadow = document.querySelector(
        'section[data-scene]:not([hidden]) [aria-roledescription="slide"]',
      ).shadowRoot;
      return [1, 2, 3]
        .map((n) => {
          const c = getComputedStyle(
            shadow.querySelector(
              `[data-story-step="${n}"][data-story-role="callout"]`,
            ),
          );
          return c.visibility === "hidden"
            ? "hidden"
            : Number(c.opacity) < 1
              ? "dim"
              : "shown";
        })
        .join(",");
    });
  const shotStory = (page, name) =>
    page.screenshot({ path: `${outAdapter}${name}.png` });

  // Continue walks every fragment in order and leaves each slide after its last one.
  {
    const { page, errors } = await openStory({ mode: "render" });
    const walked = [where(await view(page))];
    const expected = [at0("s-cover", 0)];
    const rows = [];
    for (const [i, scene] of mainRoute.entries())
      for (let beat = 0; beat < beatsOf[scene]; beat++) {
        if (i === 0 && beat === 0) continue;
        const v = await press(page, "ArrowRight");
        walked.push(where(v));
        expected.push(at0(scene, beat));
        if (scene === "s-missing") {
          rows.push(await storyRow(page));
          await shotStory(page, `slide3-beat-${beat}`);
        }
      }
    assert.deepEqual(walked, expected);
    assert.deepEqual(rows, [
      "hidden,hidden,hidden",
      "shown,hidden,hidden",
      "dim,shown,hidden",
      "dim,dim,shown",
    ]);
    const end = await view(page);
    assert.deepEqual(end.errors, []);
    assert.deepEqual(end.loadErrors, []);
    assert.deepEqual(errors, []);
    await page.close();
    note(
      `adapter: Right walks ${expected.length} beats of the main route in order, each slide left after its last fragment; slide 3 steps 0..3`,
    );
  }

  // Explore and Return come back to the fragment that was showing.
  {
    const { page, errors } = await openStory();
    await page.evaluate(() => window.storyHarness.goTo("s-missing", 2));
    assert.deepEqual(where(await view(page)), at0("s-missing", 2));
    const out1 = await press(page, "ArrowDown");
    assert.deepEqual(where(out1), at0("s-legal", 0));
    assert.equal(out1.stack, 1);
    const back = await press(page, "ArrowUp");
    assert.deepEqual(where(back), at0("s-missing", 2));
    assert.equal(back.stack, 0);
    assert.deepEqual(
      where(await press(page, "ArrowRight")),
      at0("s-missing", 3),
    );
    assert.deepEqual(errors, []);
    await page.close();
    note(
      "adapter: Explore from slide 3 at beat 2, Return shows beat 2 again, Right goes on to 3",
    );
  }

  // Keys are the controller's: scene and beat after each are its own, focus stays on the slide.
  {
    const { page, errors } = await openStory();
    await page.evaluate(() => window.storyHarness.goTo("s-missing", 1));
    const steps = [
      ["ArrowRight", "s-missing", 2, false],
      ["Space", "s-missing", 3, false],
      ["Escape", "s-missing", 3, false],
      ["m", "s-missing", 3, true],
      ["Escape", "s-missing", 3, false],
      ["Space", "s-layer", 0, false],
    ];
    const seenKeys = [];
    for (const [key, scene, beat, map] of steps) {
      const v = await press(page, key);
      assert.deepEqual(
        { ...where(v), map: v.map },
        { ...at0(scene, beat), map },
        `after ${key}`,
      );
      seenKeys.push(v.keys.at(-1));
    }
    assert.deepEqual(seenKeys, [
      "ArrowRight:continue",
      " :continue",
      "Escape:none",
      "m:map",
      "Escape:close-map",
      " :continue",
    ]);
    assert.deepEqual(errors, []);
    await page.close();
    note(
      "adapter: Right, Space, Escape, m, Escape, Space reach the controller only; scene, beat and focus are its own after each",
    );
  }

  // The draft banner, a property of the scene: light and dark, desktop and phone.
  for (const theme of ["light", "dark"])
    for (const [width, height, label] of [
      [1280, 720, "desktop"],
      [390, 844, "phone"],
    ]) {
      const { page, errors } = await openStory({
        width,
        height,
        theme,
        draft: true,
        mode: "render",
      });
      await page.evaluate(() => window.storyHarness.goTo("s-value", 2));
      const banner = await page.evaluate(() => {
        const scene = document.querySelector(
          'section[data-scene]:not([hidden]) [data-slot="slide-scene"]',
        );
        const note = scene.querySelector('[data-slot="slide-scene-banner"]');
        const box = note.getBoundingClientRect();
        const host = scene.querySelector('[aria-roledescription="slide"]');
        const slide = host.getBoundingClientRect();
        const canvas = host.shadowRoot
          .querySelector(".sv-canvas")
          .getBoundingClientRect();
        const inView = (r) =>
          r.top >= -0.5 &&
          r.left >= -0.5 &&
          r.bottom <= window.innerHeight + 0.5 &&
          r.right <= window.innerWidth + 0.5;
        return {
          revision: scene.getAttribute("data-revision"),
          role: note.getAttribute("role"),
          text: note.textContent,
          above: box.bottom <= slide.top + 0.5,
          fits: box.width <= window.innerWidth + 0.5,
          // The whole slide fits below the banner: nothing clipped, canvas at 16:9.
          slideInView: inView(slide),
          canvasInView: inView(canvas),
          canvasIsSlide:
            Math.abs(canvas.width - slide.width) <= 1 &&
            Math.abs(canvas.height - slide.height) <= 1,
          ratio: Math.round((canvas.width / canvas.height) * 1000) / 1000,
          fills:
            Math.abs(slide.width - window.innerWidth) <= 1 ||
            Math.abs(slide.bottom - window.innerHeight) <= 1,
          scheme: getComputedStyle(document.documentElement).colorScheme,
          badgeOnStrip:
            getComputedStyle(note.firstElementChild).backgroundColor !==
            getComputedStyle(note).backgroundColor,
        };
      });
      assert.deepEqual(banner, {
        revision: "draft",
        role: "note",
        text: "DraftNot published. Readers present the last publication.",
        above: true,
        fits: true,
        slideInView: true,
        canvasInView: true,
        canvasIsSlide: true,
        ratio: 1.778,
        fills: true,
        scheme: theme,
        badgeOnStrip: true,
      });
      await shotStory(page, `banner-${theme}-${label}`);
      assert.deepEqual(errors, []);
      await page.close();
    }
  note(
    "adapter: a draft scene draws its banner above the slide, which fits whole below it (letterboxed 16:9), light and dark, desktop and phone",
  );
  console.log(
    `\n${report.length} checks passed; screenshots in ${out} and ${outAdapter}`,
  );
} finally {
  await browser.close();
  await server.close();
}
