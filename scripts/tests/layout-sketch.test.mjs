// The hosted `diagram_render` sketch (`src/layout/layout-sketch.ts`): a plain SVG of the layout
// the layout report computes, with no browser. Zones are drawn at the report's sizes, flows with
// the arrowheads and dashes they ask for, labels as `labelMode` cuts them, every text escaped.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { checkDiagramResolved } = await load("server-surface.ts");
const { layoutReport } = await load("layout/layout-report.ts");
const { layoutSketch, wrapLines } = await load("layout/layout-sketch.ts");

async function checked(text) {
  const result = await checkDiagramResolved(text, async () => null);
  assert.ok(result.spec, JSON.stringify(result.issues));
  return result;
}

/** The first `<rect>` inside each `<g data-id>`: a zone frame or a box. */
function groupRects(svg) {
  const found = new Map();
  for (const m of svg.matchAll(/<g data-id="([^"]+)"><rect ([^>]*?)\/>/g)) {
    const attrs = Object.fromEntries(
      [...m[2].matchAll(/([\w:-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]),
    );
    found.set(m[1], attrs);
  }
  return found;
}

const FLOWS = `diagram: "1"
title: Flows & <script>alert(1)</script>
nodes:
  - id: a
    title: Alpha & "Beta" <b>
    subtitle: First system
  - id: b
    title: Bravo
  - id: c
    title: Charlie
  - id: d
    title: Delta
  - id: n1
    type: note
    title: Remember the <tag>
flows:
  - a -> b: { label: Forward call, style: dashed }
  - a <- c: { label: Answer back, style: dotted }
  - a <-> d: { label: Both ways, protocol: HTTPS 443, schedule: nightly }
  - b -> c: { label: A very long label that the numbered mode lists under the drawing, labelMode: numbered }
`;

test("architecture: arrowheads by direction, dashes by style, numbered labels in a legend", async () => {
  const sketch = await layoutSketch(await checked(FLOWS));
  const lines = [...sketch.svg.matchAll(/<polyline ([^>]*?)\/>/g)].map((m) =>
    Object.fromEntries(
      [...m[1].matchAll(/([\w:-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]),
    ),
  );
  assert.equal(lines.length, 4);
  const [forward, back, both, numbered] = lines;
  assert.equal(forward["marker-end"], "url(#head)");
  assert.equal(forward["marker-start"], undefined);
  assert.equal(forward["stroke-dasharray"], "6 4");
  assert.equal(back["marker-start"], "url(#head)");
  assert.equal(back["marker-end"], undefined);
  assert.equal(back["stroke-dasharray"], "2 3");
  assert.equal(both["marker-start"], "url(#head)");
  assert.equal(both["marker-end"], "url(#head)");
  assert.equal(both["stroke-dasharray"], undefined);
  assert.equal(numbered["marker-end"], "url(#head)");

  assert.match(sketch.svg, />Forward call</);
  assert.match(sketch.svg, />\[HTTPS 443\]</);
  assert.match(sketch.svg, />nightly</);
  assert.match(sketch.svg, /<circle [^>]*\/><text [^>]*>1<\/text>/);
  assert.match(
    sketch.svg,
    />1 {2}A very long label that the numbered mode lists under the drawing</,
  );
  assert.equal(sketch.drawn.labels, 4);
  assert.match(sketch.svg, /stroke-dasharray="4 3"/, "the note is dashed");
  assert.match(sketch.svg, />Remember the &lt;tag&gt;</);
});

test("DG-234: at the Simplified level a flow's one token is its protocol when written, else its label", async () => {
  const input = await checked(
    [
      'diagram: "1"',
      "title: Tokens",
      "nodes:",
      "  - { id: client, title: Client }",
      "  - { id: gateway, title: Gateway }",
      "  - { id: db, title: Database, type: datastore }",
      "flows:",
      "  - client -> gateway: { label: requests, protocol: HTTPS }",
      "  - gateway -> db: { label: writes }",
    ].join("\n"),
  );
  const texts = (svg) =>
    [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
  const faithful = texts((await layoutSketch(input)).svg);
  assert.ok(faithful.includes("requests"), "faithful draws the label");
  assert.ok(faithful.includes("[HTTPS]"), "and the protocol beside it");
  const simple = texts(
    (await layoutSketch(input, { detail: "simplified" })).svg,
  );
  assert.ok(simple.includes("HTTPS"), "the protocol is the token");
  assert.equal(
    simple.some((line) => /requests/i.test(line)),
    false,
    "never the label beside it",
  );
  assert.equal(simple.includes("[HTTPS]"), false);
  assert.ok(
    simple.includes("WRITES"),
    "a flow without a protocol: its label, in caps",
  );
});

test("every text and attribute is escaped: no markup from the diagram reaches the SVG", async () => {
  const sketch = await layoutSketch(await checked(FLOWS));
  assert.doesNotMatch(sketch.svg, /<script|<b>|<tag>/);
  assert.match(sketch.svg, />Alpha &amp; &quot;Beta&quot; &lt;b&gt;</);
  // Only the elements the sketch writes: no script, link, style, image or foreign object.
  const tags = new Set(
    [...sketch.svg.matchAll(/<([a-zA-Z]+)[\s>/]/g)].map((m) => m[1]),
  );
  for (const tag of tags)
    assert.ok(
      [
        "svg",
        "defs",
        "marker",
        "path",
        "rect",
        "g",
        "text",
        "polyline",
        "polygon",
        "circle",
      ].includes(tag),
      tag,
    );
  assert.doesNotMatch(sketch.svg, /href|url\((?!#head\))/);
});

test("wrapLines: whole words within the cap, a long word broken by character", () => {
  assert.deepEqual(wrapLines("one two", 192), ["one two"]);
  assert.deepEqual(wrapLines("  spaced   out  ", 192), ["spaced out"]);
  const cut = wrapLines("x".repeat(60), 100);
  assert.ok(cut.length > 1);
  assert.equal(cut.join(""), "x".repeat(60));
  assert.deepEqual(wrapLines("", 100), []);
});

const MARKETECTURE = `diagram: "2"
kind: marketecture
title: Three pillars
regions:
  - id: pillars
    type: row
    title: Row title
    children:
      - id: first
        type: column
        title: First pillar
        children:
          - { label: Capability one, size: card }
      - id: second
        type: column
        title: Second pillar
        children:
          - { label: Capability two, size: card }
  - id: base
    type: band
    title: Shared base
    justify: between
    children:
      - { label: Governance, size: chip }
      - { label: Security, size: chip }
`;

test("marketecture: framed regions, a frameless row, tiles with their computed text", async () => {
  const input = await checked(MARKETECTURE);
  const [sketch, report] = await Promise.all([
    layoutSketch(input),
    layoutReport(input),
  ]);
  assert.equal(sketch.kind, "marketecture");
  assert.equal(sketch.direction, null);
  assert.equal(sketch.drawn.zones, 4);
  assert.equal(sketch.drawn.boxes, 4);
  const rects = groupRects(sketch.svg);
  for (const id of ["first", "second", "base"]) {
    const zone = report.zones.find((z) => z.id === id);
    assert.equal(
      Math.round(Number(rects.get(id).width)),
      Math.round(zone.width),
    );
    assert.equal(
      Math.round(Number(rects.get(id).height)),
      Math.round(zone.height),
    );
  }
  assert.equal(rects.has("pillars"), false, "a row has no frame");
  assert.match(sketch.svg, /<g data-id="pillars"><text /);
  for (const words of [
    "First pillar",
    "Shared base",
    "Capability one",
    "Governance",
    "Security",
  ])
    assert.match(sketch.svg, new RegExp(`>${words}<`));
  assert.deepEqual(await layoutSketch(input), sketch);
});

test("another kind is refused with a plain error", async () => {
  const result = await checked(`diagram: "2"
kind: sequence
title: Login
participants:
  - id: user
  - id: app
messages:
  - user -> app: Sign in
`);
  await assert.rejects(
    layoutSketch(result),
    /covers architecture and marketecture diagrams, not sequence/,
  );
});

/** Static (value) imports reachable from `entry`, as repository-relative paths. */
function staticImports(entry) {
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(join(root, file), "utf8");
    for (const m of text.matchAll(
      /^\s*(?:import|export)\s+(?!type\b)(?:[^;'"]*?\sfrom\s+)?["']([^"']+)["']/gm,
    )) {
      const spec = m[1];
      if (!spec.startsWith(".")) continue;
      const base = resolve(root, dirname(file), spec);
      for (const candidate of [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        join(base, "index.ts"),
      ]) {
        try {
          if (!/\.(ts|tsx)$/.test(candidate)) continue;
          readFileSync(candidate);
          visit(candidate.slice(root.length));
          break;
        } catch {
          // try the next form
        }
      }
    }
  };
  visit(entry);
  return seen;
}

test("the sketch never statically imports the diagram store or the component preview", () => {
  const reached = staticImports("src/layout/layout-sketch.ts");
  assert.ok(reached.has("src/layout/layout-report.ts"));
  assert.equal(reached.has("src/state/diagram-store.ts"), false);
  assert.equal(reached.has("src/interaction/component-preview.tsx"), false);
  assert.equal(reached.has("src/layout/families/index.ts"), false);
});
