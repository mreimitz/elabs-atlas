/**
 * DG-183: a free-drawn illustration file (docs/dialect-v2.md §14.9). The root `svg` holds one
 * drawing checked by the shared SVG rules in figure mode, `parts` documents its `data-part` ids,
 * and notes, story targets and callouts name those parts. A refused drawing is a `bad-svg` error
 * on the YAML line where the check stopped, and the managed engine refuses to publish it. The
 * kit's primitives take `motion` (written as `data-motion`) and `illustrationFile` wraps a kit
 * build into such a file.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { runnerImport } from "vite";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { iso } from "../../src/illustration/kit/camera.mjs";
import { illustrationFile } from "../../src/illustration/kit/file.mjs";
import { block, pipe } from "../../src/illustration/kit/primitives.mjs";
import { render } from "../../src/illustration/kit/scene.mjs";
import { audit } from "../../.claude/skills/atlas-illustration/kit/audit.mjs";
import * as liveWarehouse from "../../.claude/skills/atlas-illustration/fixtures/live-warehouse.mjs";

const root = new URL("../../", import.meta.url).pathname;
const { module: M } = await runnerImport(
  `${root}scripts/tests/helpers/illustration-kind-entry.ts`,
  { root, configFile: false, logLevel: "error" },
);
const FIXTURE = readFileSync(
  `${root}src/spec/dialect/__fixtures__/illustration/animated-pipeline.yaml`,
  "utf8",
);
const check = (text) => M.checkText(text, M.ICON_NAMES);
const codes = (result) => result.issues.map((i) => i.code);

test("the drawing fixture checks clean and compiles to one figure carrying the drawing and its parts", () => {
  const result = check(FIXTURE);
  assert.deepEqual(result.issues, []);
  assert.equal(result.spec.nodes.length, 1);
  const { data } = result.spec.nodes[0];
  assert.equal(data.width, 640);
  assert.equal(data.height, 280);
  assert.equal(data.partCount, 6);
  assert.match(data.svg, /^<svg /);
  assert.deepEqual(Object.keys(data.parts), [
    "sources",
    "stream",
    "processor",
    "status",
    "load",
    "engine",
  ]);
  assert.deepEqual(data.parts.load, { title: "Continuous load" });
  assert.match(data.parts.sources.documentation, /\*\*change events\*\*/);
});

test("story steps hold the named parts and the parts inside them", () => {
  const result = check(FIXTURE);
  const story = M.resolveIllustrationStory(result.ast, result.spec);
  const figure = result.spec.nodes[0].id;
  assert.deepEqual(
    story.steps.map((step) => step.parts[figure]),
    [
      ["sources", "stream"],
      ["processor", "status"],
      ["load", "engine"],
    ],
  );
  assert.equal(story.steps[1].callouts.length, 1);
});

test("a refused drawing is a bad-svg error on the YAML line where the check stopped", () => {
  const bad = FIXTURE.replace(
    '<rect x="540"',
    '<script>alert(1)</script><rect x="540"',
  );
  const line = bad.split("\n").findIndex((l) => l.includes("<script")) + 1;
  const result = check(bad);
  assert.deepEqual(codes(result), ["bad-svg"]);
  const [issue] = result.issues;
  assert.equal(issue.severity, "error");
  assert.equal(issue.path, "svg");
  assert.match(issue.message, /line \d+, column \d+ of the drawing/);
  assert.equal(issue.range.start.line, line);
});

test("an external reference, an event handler and an unsafe stylesheet are refused", () => {
  for (const [from, to] of [
    ['fill="var(--accent)"/>', 'fill="url(https://evil.example/#x)"/>'],
    ["<circle id=", '<circle onclick="alert(1)" id='],
    [
      "@keyframes turn",
      "@import url(https://evil.example/x.css); @keyframes turn",
    ],
    ['attributeName="height"', 'attributeName="href"'],
  ]) {
    const text = FIXTURE.replace(from, to);
    assert.notEqual(text, FIXTURE, from);
    assert.deepEqual(codes(check(text)), ["bad-svg"], to);
  }
});

test("parts and story targets must name a data-part of the drawing", () => {
  const text = FIXTURE.replace("  load:\n", "  loda:\n")
    .replace("targets: [load, engine]", "targets: [lod, engine]")
    .replace("{ at: processor,", "{ at: procesor,");
  const result = check(text);
  assert.deepEqual(codes(result).sort(), [
    "unknown-note-target",
    "unknown-part",
    "unknown-story-target",
  ]);
  const part = result.issues.find((i) => i.code === "unknown-part");
  assert.equal(part.path, "parts.loda");
  assert.equal(part.suggestion, "load");
});

test("a drawing is the whole figure, needs a size, and parts need a drawing", () => {
  assert.deepEqual(
    codes(check(FIXTURE.replace("svg: |", "elements: []\nsvg: |"))),
    ["bad-svg"],
  );
  assert.deepEqual(
    codes(check(FIXTURE.replace(' viewBox="0 0 640 280"', ""))),
    ["bad-svg"],
  );
  const sized = check(
    FIXTURE.replace(' viewBox="0 0 640 280"', ' width="320px" height="140"'),
  );
  assert.deepEqual(sized.issues, []);
  assert.equal(sized.spec.nodes[0].data.width, 320);
  const noDrawing = check(
    'diagram: "2"\nkind: illustration\ntitle: T\nelements: []\nparts:\n  a: { title: A }\n',
  );
  assert.ok(codes(noDrawing).includes("bad-svg"));
});

test("kit primitives write motion markers, and refuse a motion Atlas does not play", async () => {
  const cam = iso();
  const built = render(
    [
      block(cam, { id: "server", at: [0, 0, 0], size: [2, 2], height: 2 }),
      pipe(cam, {
        id: "wire",
        path: [
          [3, 1, 1],
          [5, 1, 1],
        ],
        motion: "draw flow",
      }),
    ],
    { camera: cam, title: "Motion" },
  );
  assert.match(
    built.svg,
    /<g data-part="wire" data-role="[a-z]+"[^>]* data-motion="draw flow"/,
  );
  assert.equal(
    built.meta.parts.find((p) => p.id === "wire").motion,
    "draw flow",
  );
  assert.deepEqual((await audit(built.svg, { meta: built.meta })).findings, []);
  assert.throws(
    () =>
      block(cam, {
        id: "x",
        at: [0, 0, 0],
        size: [1, 1],
        height: 1,
        motion: "spin",
      }),
    /unknown motion "spin"/,
  );
});

test("illustrationFile wraps a kit build into a file that checks clean and keeps every part", () => {
  const built = liveWarehouse.build();
  const text = liveWarehouse.file(built);
  assert.match(
    text,
    /^diagram: "2"\nkind: illustration\ntitle: "A data warehouse fed live from a server"\n/,
  );
  const result = check(text);
  assert.deepEqual(result.issues, []);
  const { data } = result.spec.nodes[0];
  assert.equal(data.partCount, built.meta.parts.length);
  assert.equal(data.parts.beacon.title, "Live");
  assert.match(data.svg, /data-motion="pulse"/);
  const story = M.resolveIllustrationStory(result.ast, result.spec);
  assert.deepEqual(story.steps[1].parts[result.spec.nodes[0].id], [
    "feed",
    "store",
  ]);
  // The gallery copy is the builder's output.
  assert.equal(
    readFileSync(
      `${root}.claude/skills/atlas-illustration/fixtures/live-warehouse.yaml`,
      "utf8",
    ),
    text,
  );
  assert.throws(
    () => illustrationFile(built, { parts: { nope: { title: "N" } } }),
    /"nope" is not a part of the drawing/,
  );
  assert.throws(
    () =>
      illustrationFile(built, { story: { steps: [{ targets: ["ghost"] }] } }),
    /story step 1: "ghost"/,
  );
});

const work = await mkdtemp(join(tmpdir(), "atlas-svg-drawing-"));
after(() => rm(work, { recursive: true, force: true }));
await buildManagedEngine({ outDir: work });
const engine = await import(
  pathToFileURL(join(work, "content-engine.mjs")).href
);
const adapter = createContentCompatibility({ loadEngine: () => engine });

test("the managed engine publishes the drawing and refuses a scripted one", async () => {
  const good = await adapter.inspectContent({ yamlText: FIXTURE });
  assert.equal(good.ok, true, JSON.stringify(good.issues));
  assert.equal(good.canPublish, true);
  const bad = await adapter.inspectContent({
    yamlText: FIXTURE.replace("<g data-part", "<script>x</script><g data-part"),
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.canPublish, false);
  assert.ok(bad.issues.some((i) => i.code === "bad-svg"));
});
