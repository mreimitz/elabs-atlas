// DG-244: the sequence, process, tree, erd and marketecture renderers paint with neutrals and the
// one accent (`--primary`), and each kind keeps at most two line styles (solid plus one of dashed
// or dotted). A static scan over every kind renderer. Whether the tokens they name are neutral in
// the organization's theme files is that pack's own check (pack/<id>/checks/, same file name).
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const read = (path) => readFileSync(`${root}/${path}`, "utf8");
const sources = (dir) =>
  readdirSync(`${root}/${dir}`)
    .filter((name) => /\.tsx?$/.test(name) && !/\.test\./.test(name))
    .map((name) => `${dir}/${name}`);

/** Every file that draws one of the five kinds: its edges, its nodes, their paint tables. */
const KIND_FILES = {
  sequence: [
    "src/edges/message-edge.tsx",
    "src/edges/message-edge-style.ts",
    ...sources("src/nodes/sequence"),
  ],
  process: [
    "src/edges/process-edge.tsx",
    "src/edges/process-edge-style.ts",
    ...sources("src/nodes/process"),
  ],
  tree: [
    "src/edges/tree-link-edge.tsx",
    "src/edges/tree-cross-edge.tsx",
    ...sources("src/nodes/tree"),
  ],
  erd: [
    "src/edges/erd-relation-edge.tsx",
    "src/edges/erd-end-marks.ts",
    ...sources("src/nodes/erd"),
  ],
  marketecture: [
    "src/edges/mk-arrow-edge.tsx",
    ...sources("src/nodes/marketecture"),
  ],
};
const SHARED_INK = "src/edges/calm-ink.ts";

/** Source without comments, so prose about an old colour is not read as paint. */
const code = (path) =>
  read(path)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|\s)\/\/.*$/gm, "$1");

test("no kind renderer names a hue token, a hue utility or the architecture flow stroke", () => {
  const hue =
    /--(?:(?:info|link|chart-\d+|flow-edge(?:-strong|-weak)?|warning|destructive|success)\b|chart-\$\{)|(?<![\w-])(?:text|bg|border|stroke|fill|ring|outline)-(?:info|link|chart-\d+|flow-edge|warning|destructive|success)\b|\bKIND_STROKE\b/g;
  const found = [];
  for (const [kind, files] of Object.entries(KIND_FILES))
    for (const file of [...files, SHARED_INK])
      for (const match of code(file).matchAll(hue))
        found.push(`${kind}: ${file} paints ${match[0]}`);
  assert.deepEqual(found, []);
});

// ── Line styles ──────────────────────────────────────────────────────────────────────

/** A dash pattern's style: a first segment of 2 px or less reads as a dot. */
const styleOf = (pattern) =>
  Number(pattern.trim().split(/[\s,]+/)[0]) <= 2 ? "dotted" : "dashed";

/** The non-solid line styles a kind draws: SVG dash patterns and CSS dashed/dotted borders. */
function lineStyles(files) {
  const styles = new Map();
  const add = (style, where) =>
    styles.set(style, [...(styles.get(style) ?? []), where]);
  for (const file of files) {
    const text = code(file);
    for (const [, pattern] of text.matchAll(
      /(?:Dasharray=\{?|DASH\s*=\s*|dash:\s*)"([\d.\s,]+)"/g,
    ))
      add(styleOf(pattern), `${file} "${pattern}"`);
    for (const [, style] of text.matchAll(
      /(?<![\w-])(?:border|outline|decoration)-(dashed|dotted)\b/g,
    ))
      add(style, `${file} ${style} border`);
  }
  return styles;
}

test("each kind keeps at most two line styles: solid plus one of dashed or dotted", () => {
  for (const [kind, files] of Object.entries(KIND_FILES)) {
    const styles = lineStyles(files);
    assert(
      styles.size <= 1,
      `${kind} draws ${[...styles.keys()].join(" and ")} besides solid: ${JSON.stringify(Object.fromEntries(styles))}`,
    );
  }
  // The scan sees what it should: these kinds do draw a dashed style.
  for (const kind of ["sequence", "process", "tree", "erd"])
    assert.deepEqual(
      [...lineStyles(KIND_FILES[kind]).keys()],
      ["dashed"],
      kind,
    );
});

test("a meaning a dropped colour carried is still carried by a head, dash, label or glyph", async () => {
  // Tree: a cross link was blue; it stays dashed with a head, a parent link solid without one.
  const paths = await load("src/nodes/tree/tree-paths.ts");
  assert.equal(styleOf(paths.CROSS_DASH), "dashed");
  const cross = code("src/edges/tree-cross-edge.tsx");
  assert.match(cross, /strokeDasharray=\{CROSS_DASH\}/);
  assert.match(cross, /<polygon/);
  const link = code("src/edges/tree-link-edge.tsx");
  assert.doesNotMatch(link, /Dasharray|<polygon/);
  // Process: the association (once dotted) stays apart from a flow by its dash and no head.
  const proc = await load("src/edges/process-edge-style.ts");
  assert.equal(styleOf(proc.ASSOCIATION_DASH), "dashed");
  assert(proc.ASSOCIATION_WIDTH < proc.NEXT_WIDTH);
  const association = code("src/edges/process-edge.tsx").split(
    "export function ProcAssociationEdgeView",
  )[1];
  assert.match(association, /strokeDasharray=\{ASSOCIATION_DASH\}/);
  assert.doesNotMatch(association, /<polygon|<polyline|arrowHead|routeNext/);
  // ERD: key and PII glyphs (once orange, blue, red) differ by icon and say their word.
  const entity = code("src/nodes/erd/entity-node.tsx");
  assert.match(entity, /pk: \{ Icon: KeyRound/);
  assert.match(entity, /fk: \{ Icon: Link2/);
  assert.match(entity, /<span className="sr-only">\{key\}<\/span>/);
  assert.match(entity, /ShieldAlert[\s\S]*?sr-only">personal data</);
  // ERD: the schema (once a chart hue) is said by the entity's name, not colour.
  const erd = await load("src/nodes/erd/erd-data.ts");
  assert.match(
    erd.entityAriaLabel({
      title: "orders",
      entityType: "table",
      columns: [],
      schemaTitle: "Sales",
    }),
    /Sales/,
  );
  // Sequence: message kinds are told apart by head and dash alone (DG-92), never colour.
  const seq = await load("src/edges/message-edge-style.ts");
  const looks = new Set(
    Object.values(seq.MESSAGE_LOOK).map(
      (l) => `${l.head}/${l.dash ?? "solid"}`,
    ),
  );
  assert(looks.size >= 3, [...looks].join(", "));
});
