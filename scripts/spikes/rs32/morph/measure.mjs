/**
 * RS-32 spike measurement: serves this folder, opens index.html in Chromium and checks the
 * motion contract's visible rules. Run: `node scripts/spikes/rs32/morph/measure.mjs`
 * (CHROME_PATH names a browser binary when Playwright's own is not installed).
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
const here = path.dirname(fileURLToPath(import.meta.url));
const types = { ".html": "text/html", ".js": "text/javascript" };
const server = createServer(async (req, res) => {
  try {
    const file = path.join(
      here,
      req.url === "/" ? "index.html" : req.url.split("?")[0],
    );
    const body = await readFile(file);
    res.writeHead(200, {
      "content-type": types[path.extname(file)] ?? "text/plain",
    });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const { chromium } = await import("playwright");
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
});
const page = await browser.newPage({ viewport: { width: 1200, height: 760 } });
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
await page.goto(`${origin}/index.html`);
await page.waitForFunction(() => window.spike?.stage.current);

/** Starts a change, pauses every animation at `at` (0..1 of its own length) and reads the stage. */
const sample = (name, transition, direction, at) =>
  page.evaluate(
    async ([name, transition, direction, at]) => {
      const { stage, scene, host } = window.spike;
      const before = Object.fromEntries(
        [...host.querySelectorAll("[data-stage-layer=enter] [data-id]")].map(
          (el) => [el.dataset.id, el.getBoundingClientRect().toJSON()],
        ),
      );
      void stage.go(scene(name), { transition, direction });
      const animations = host.getAnimations({ subtree: true });
      for (const animation of animations) {
        animation.pause();
        const t = animation.effect.getComputedTiming();
        animation.currentTime = t.delay + t.activeDuration * at;
      }
      const engine = host.querySelector(
        "[data-stage-layer=enter] [data-id=b-engine]",
      );
      const matrix = engine
        ? new DOMMatrix(getComputedStyle(engine).transform)
        : null;
      const read = (el) =>
        el && {
          rect: el.getBoundingClientRect().toJSON(),
          color: getComputedStyle(el).color,
          background: getComputedStyle(el).backgroundColor,
          fontSize: getComputedStyle(el).fontSize,
        };
      const out = {
        layers: [...host.querySelectorAll("[data-stage-layer]")].map(
          (el) => `${el.dataset.stageLayer}:${el.dataset.scene}`,
        ),
        transition: host.dataset.transition ?? null,
        direction: host.dataset.direction ?? null,
        animations: animations.length,
        before,
        engine: read(engine),
        engineScale: matrix ? [matrix.a, matrix.d] : null,
        enterLayerTransform: getComputedStyle(
          host.querySelector("[data-stage-layer=enter]"),
        ).transform,
        leaveLayerTransform: host.querySelector("[data-stage-layer=leave]")
          ? getComputedStyle(host.querySelector("[data-stage-layer=leave]"))
              .transform
          : null,
        newBoxOpacity: host.querySelector(
          "[data-stage-layer=enter] [data-id=b-apps]",
        )
          ? getComputedStyle(
              host.querySelector("[data-stage-layer=enter] [data-id=b-apps]"),
            ).opacity
          : null,
      };
      stage.finish();
      out.after = {
        layers: [...host.querySelectorAll("[data-stage-layer]")].map(
          (el) => `${el.dataset.stageLayer}:${el.dataset.scene}`,
        ),
        engine: read(host.querySelector("[data-id=b-engine]")),
        leftovers:
          host.querySelectorAll("[data-morph]").length +
          (host.dataset.transition ? 1 : 0),
      };
      return out;
    },
    [name, transition, direction, at],
  );

const results = {};
const checks = [];
const check = (name, ok, detail) =>
  checks.push({ name, ok: Boolean(ok), detail });
const between = (v, a, b) => v > Math.min(a, b) && v < Math.max(a, b);

results.pairs = await page.evaluate(() => {
  const { scene, pairElements, host } = window.spike;
  const a = scene("a");
  const b = scene("b");
  const c = scene("c");
  host.append(a, b, c);
  const name = (el) =>
    el.dataset.id ?? el.dataset.role ?? el.dataset.block ?? el.dataset.ref;
  const ab = pairElements(a, b);
  const bc = pairElements(b, c);
  const out = {
    ab: {
      pairs: ab.pairs.map(([x, y, rule]) => `${name(x)}>${name(y)}:${rule}`),
      enter: ab.enter.map(name),
      leave: ab.leave.map(name),
    },
    bc: {
      pairs: bc.pairs.map(([x, y, rule]) => `${name(x)}>${name(y)}:${rule}`),
      enter: bc.enter.map(name),
      leave: bc.leave.map(name),
    },
  };
  a.remove();
  b.remove();
  c.remove();
  return out;
});
check(
  "pairing a>b: two boxes by id, the title by role, the paragraph by text; the new box enters",
  JSON.stringify(results.pairs.ab) ===
    JSON.stringify({
      pairs: [
        "b-sources>b-sources:id",
        "b-engine>b-engine:id",
        "title>title:role",
        "paragraph>paragraph:text",
      ],
      enter: ["b-apps"],
      leave: [],
    }),
  results.pairs.ab,
);
check(
  "pairing b>c: only the title pairs; three boxes and the paragraph leave, the diagram enters",
  results.pairs.bc.pairs.length === 1 &&
    results.pairs.bc.leave.length === 4 &&
    results.pairs.bc.enter.length === 1,
  results.pairs.bc,
);

const auto = (results.autoForward = await sample("b", "auto", "forward", 0.5));
check(
  "auto: a leave layer and an enter layer share the stage",
  auto.layers.join() === "leave:a,enter:b",
  auto.layers,
);
check(
  "auto: the stage names transition and direction",
  auto.transition === "auto" && auto.direction === "forward",
  [auto.transition, auto.direction],
);
check(
  "auto: the paired box is between its old and new place at the midpoint",
  between(
    auto.engine.rect.left,
    auto.before["b-engine"].left,
    auto.after.engine.rect.left,
  ) &&
    between(
      auto.engine.rect.width,
      auto.before["b-engine"].width,
      auto.after.engine.rect.width,
    ),
  {
    from: auto.before["b-engine"],
    mid: auto.engine.rect,
    to: auto.after.engine.rect,
  },
);
check(
  "auto: text is not stretched (no scale in the transform)",
  auto.engineScale[0] === 1 && auto.engineScale[1] === 1,
  auto.engineScale,
);
check(
  "auto: fill and type size interpolate",
  auto.engine.background !== "rgba(0, 0, 0, 0)" &&
    auto.engine.background !== auto.after.engine.background &&
    between(parseFloat(auto.engine.fontSize), 16, 20),
  {
    mid: [auto.engine.background, auto.engine.fontSize],
    to: [auto.after.engine.background, auto.after.engine.fontSize],
  },
);
check(
  "auto: the unpaired box fades in",
  between(Number(auto.newBoxOpacity), 0, 1),
  auto.newBoxOpacity,
);
check(
  "after: one layer, nothing left behind",
  auto.after.layers.join() === "enter:b" && auto.after.leftovers === 0,
  auto.after,
);

const back = (results.autoBack = await sample("a", "auto", "back", 0.5));
check(
  "back: the same pair moves the other way",
  back.direction === "back" &&
    between(
      back.engine.rect.left,
      back.before["b-engine"].left,
      back.after.engine.rect.left,
    ),
  {
    from: back.before["b-engine"].left,
    mid: back.engine.rect.left,
    to: back.after.engine.rect.left,
  },
);

const zoomIn = (results.zoomIn = await sample("c", "zoom", "forward", 0.5));
const scaleOf = (transform) =>
  transform && transform !== "none"
    ? Number(transform.match(/matrix\(([^,]+)/)?.[1])
    : 1;
check(
  "explore: the entering layer grows, the leaving layer grows past it",
  Number(scaleOf(zoomIn.enterLayerTransform)) < 1 &&
    Number(scaleOf(zoomIn.leaveLayerTransform)) > 1,
  [zoomIn.enterLayerTransform, zoomIn.leaveLayerTransform],
);
const zoomOut = (results.zoomOut = await sample("a", "zoom", "back", 0.5));
check(
  "return: the reverse",
  Number(scaleOf(zoomOut.enterLayerTransform)) > 1 &&
    Number(scaleOf(zoomOut.leaveLayerTransform)) < 1,
  [zoomOut.enterLayerTransform, zoomOut.leaveLayerTransform],
);

results.rapid = await page.evaluate(async () => {
  const { stage, scene, host } = window.spike;
  void stage.go(scene("b"), { transition: "slide", direction: "forward" });
  void stage.go(scene("c"), { transition: "slide", direction: "forward" });
  const during = [...host.querySelectorAll("[data-stage-layer]")].map(
    (el) => `${el.dataset.stageLayer}:${el.dataset.scene}`,
  );
  await stage.go(scene("a"), {
    transition: "fade",
    direction: "back",
    duration: 60,
  });
  return {
    during,
    after: [...host.querySelectorAll("[data-stage-layer]")].map(
      (el) => `${el.dataset.stageLayer}:${el.dataset.scene}`,
    ),
  };
});
check(
  "rapid changes: never more than one leave layer, and the last scene stands alone at the end",
  results.rapid.during.join() === "leave:b,enter:c" &&
    results.rapid.after.join() === "enter:a",
  results.rapid,
);

await page.emulateMedia({ reducedMotion: "reduce" });
results.reduced = await page.evaluate(() => {
  const { stage, scene, host } = window.spike;
  void stage.go(scene("b"), { transition: "auto", direction: "forward" });
  return {
    layers: [...host.querySelectorAll("[data-stage-layer]")].map(
      (el) => `${el.dataset.stageLayer}:${el.dataset.scene}`,
    ),
    animations: host.getAnimations({ subtree: true }).length,
  };
});
check(
  "reduced motion: the change is instant",
  results.reduced.layers.join() === "enter:b" &&
    results.reduced.animations === 0,
  results.reduced,
);
check("no page errors", errors.length === 0, errors);

await browser.close();
server.close();
const failed = checks.filter((c) => !c.ok);
for (const c of checks)
  console.log(
    `${c.ok ? "PASS" : "FAIL"}  ${c.name}${c.ok ? "" : "\n      " + JSON.stringify(c.detail)}`,
  );
console.log(
  `\n${checks.length - failed.length} of ${checks.length} checks pass`,
);
if (process.argv.includes("--json"))
  console.log(JSON.stringify(results, null, 1));
process.exit(failed.length ? 1 : 0);
