// DG-94 P1 refine round 1 — what the kinds share: the edge sugar (one reader for sequence
// messages, marketecture arrows and process next edges), its schema, the editor's entry
// snippets per kind, and the one table of kind pipelines in check-text.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { runnerImport } from "vite";
import { NO_STAND_IN, STAND_IN } from "./fixtures/stand-in-kind.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: m } = await runnerImport(
  join(root, "scripts/tests/fixtures/process-entry.ts"),
  { root, configFile: false, logLevel: "error" },
);
const check = (text) => m.checkText(text, m.ICON_NAMES, {});
const KINDS = {
  sequence: {
    head: 'diagram: "2"\nkind: sequence\nparticipants: [{ id: a }, { id: b }]\nmessages:\n',
    code: "bad-message",
    list: "messages",
  },
  marketecture: {
    head: 'diagram: "2"\nkind: marketecture\nregions:\n  - { id: r, type: row, children: [{ id: a, label: A }, { id: b, label: B }] }\narrows:\n',
    code: "bad-arrow",
    list: "arrows",
  },
  process: {
    head: 'diagram: "2"\nkind: process\nsteps: [{ id: a }, { id: b }]\nnext:\n',
    code: "bad-next",
    list: "next",
  },
};
const own = (r) => r.issues.filter((i) => i.code !== "kind-not-implemented");

test("refine 8: a quoted sugar with a label gets a hint that does not lead back to itself", () => {
  for (const [kind, { head, code, list }] of Object.entries(KINDS)) {
    const r = check(`${head}  - "a -> b: Yes"\n`);
    const [found] = own(r);
    assert.equal(found?.code, code, kind);
    assert.equal(found.path, `${list}[0]`, kind);
    assert.match(found.message, /quoted as one string/, kind);
    assert.match(
      found.message,
      /write it as a -> b: Yes \(no quotes around the entry\)/,
      kind,
    );
    // Following the advice parses: the unquoted entry carries the label.
    const fixed = check(`${head}  - a -> b: Yes\n`);
    assert.deepEqual(own(fixed), [], kind);
  }
  // The generic hints no longer show the label form in quotes (it is one YAML string there).
  for (const [kind, { head }] of Object.entries(KINDS)) {
    const [found] = own(check(`${head}  - a => b\n`));
    assert.doesNotMatch(found.message, /"a -> b: label"/, kind);
  }
});

test("refine 6: the schema and normalize agree on sugar labels and on the map form's id grammar", async () => {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  const v2 = ajv.compile(
    JSON.parse(
      await readFile(join(root, "schema/arch-diagram.v2.schema.json"), "utf8"),
    ),
  );
  const parse = (text) => m.checkArchYaml(text, m.ICON_NAMES, {});
  for (const [kind, { head, list }] of Object.entries(KINDS)) {
    // A number or a boolean after the colon is a label to normalize; the schema agrees.
    const labels = `${head}  - a -> b: 42\n  - a -> b: true\n`;
    const read = parse(labels);
    assert.deepEqual(own(read), [], kind);
    const doc = (await import("yaml")).parse(labels);
    assert.ok(v2(doc), `${kind}: ${JSON.stringify(v2.errors)}`);
    // An id or end outside the id grammar is bad-id to normalize; the schema refuses it too.
    for (const entry of [
      { id: "x y", from: "a", to: "b" },
      { from: "a.b", to: "b" },
      { from: "a", to: "b c" },
    ]) {
      const text = `${head}  - ${JSON.stringify(entry)}\n`;
      assert.ok(
        own(parse(text)).some((i) => i.code === "bad-id"),
        `${kind} ${text}`,
      );
      const bad = (await import("yaml")).parse(text);
      assert.equal(v2(bad), false, `${kind} ${JSON.stringify(entry)}`);
      assert.ok(bad[list]);
    }
  }
});

test("refine 9: the entry snippets follow the file's kind", (t) => {
  const labels = (kind) => m.entrySnippetsFor(kind).map((s) => s.label);
  const all = ["node", "zone", "flow", "component reference"];
  assert.deepEqual(labels("architecture"), all);
  // DG-96: a kind without its own vocabulary, derived (fixtures/stand-in-kind.mjs), keeps them
  // all (tree has its own snippets since DG-96, tree-dialect.test.mjs).
  if (STAND_IN) assert.deepEqual(labels(STAND_IN), all);
  else t.diagnostic(NO_STAND_IN);
  for (const kind of ["sequence", "marketecture", "process"]) {
    assert.deepEqual(labels(kind), [], kind);
    for (const snippet of m.entrySnippetsFor(kind))
      assert.ok(!m.NOT_FOR_KIND[kind].includes(snippet.path));
  }
  assert.equal(m.editorKind('diagram: "2"\nkind: process\n'), "process");
});

test("refine 14: each implemented kind compiles through the one pipeline table, view under its key", () => {
  const seq = check('diagram: "2"\nkind: sequence\nmessages: [a -> b]\n');
  assert.equal(seq.view, null);
  assert.ok(seq.sequence);
  assert.equal(seq.marketecture, undefined);
  const mk = check(
    'diagram: "2"\nkind: marketecture\nregions: [{ type: row, children: [A] }]\n',
  );
  assert.equal(mk.view, null);
  assert.ok(mk.marketecture);
  assert.equal(mk.sequence, undefined);
  // DG-94 P4a: process is switched on, so it compiles to its own view too.
  const pr = check('diagram: "2"\nkind: process\nsteps: [{ id: a }]\n');
  assert.equal(pr.view, null);
  assert.ok(pr.process);
  assert.equal(pr.sequence, undefined);
  assert.equal(pr.marketecture, undefined);
  // DG-96 T3: tree is switched on, so it compiles to its own view too.
  const tr = check('diagram: "2"\nkind: tree\n');
  assert.equal(tr.view, null);
  assert.ok(tr.tree);
  assert.equal(tr.process, undefined);
  assert.ok(!tr.issues.some((i) => i.code === "kind-not-implemented"));
});

// ── P1 refine round 2 ─────────────────────────────────────────────────────────────────

const labelOf = (r, kind) => {
  if (kind === "sequence") return r.ast.sequence.messages.map((x) => x.label);
  if (kind === "marketecture")
    return r.ast.marketecture.arrows.map((x) => x.label);
  return r.ast.process.next.map((x) => x.label);
};

test("refine2 2: a plain entry with no space after the colon gets its own hint, not the quoted one", () => {
  for (const [kind, { head, code }] of Object.entries(KINDS)) {
    const [found] = own(check(`${head}  - a -> b:Yes\n`));
    assert.equal(found?.code, code, kind);
    assert.doesNotMatch(found.message, /quoted/, kind);
    assert.match(
      found.message,
      /^"a -> b:Yes" has no space after the colon, so YAML reads it as one string and its label is not read; write it as a -> b: Yes to label the /,
      kind,
    );
  }
});

test("refine2 3: a number or boolean label keeps its text as written, in every kind", () => {
  for (const [kind, { head }] of Object.entries(KINDS)) {
    const r = check(
      `${head}  - a -> b: 2.0\n  - a -> b: 0x1F\n  - a -> b: 1e3\n  - a -> b: true\n  - a -> b: 42 # a comment\n`,
    );
    assert.deepEqual(own(r), [], kind);
    assert.deepEqual(
      labelOf(r, kind),
      ["2.0", "0x1F", "1e3", "true", "42"],
      kind,
    );
  }
});

test("refine2 4: a quoted entry whose label YAML would change gets the label alone quoted", () => {
  for (const [kind, { head }] of Object.entries(KINDS))
    for (const label of ["null", "~", "#1", "Yes: no", "x, y", "x]"]) {
      const [found] = own(check(`${head}  - 'a -> b: ${label}'\n`));
      const fix = `a -> b: ${JSON.stringify(label)}`;
      assert.ok(
        found.message.includes(
          `write it as ${fix} (quotes around the label only)`,
        ),
        `${kind} ${label}: ${found.message}`,
      );
      // Following the advice keeps the label exactly.
      const fixed = check(`${head}  - ${fix}\n`);
      assert.deepEqual(own(fixed), [], `${kind} ${label}`);
      assert.deepEqual(labelOf(fixed, kind), [label], `${kind} ${label}`);
    }
});

test("refine2 5: the reworded DG-92/DG-93 messages, pinned", () => {
  const seq = KINDS.sequence.head;
  const mk = KINDS.marketecture.head;
  const message = (text) => own(check(text))[0].message;
  // Sequence: the generic hint is unchanged; the quoted and no-space forms get their own hints.
  assert.equal(
    message(`${seq}  - a => b\n`),
    'Message "a => b" is not a message; write "a -> b" (sync), "a ->> b" (async) or "a --> b" (return); ids use letters, digits, "_" and "-".',
  );
  assert.equal(
    message(`${seq}  - "a -> b: hi"\n`),
    '"a -> b: hi" is quoted as one string, so its label is not read; write it as a -> b: hi (no quotes around the entry) to label the message.',
  );
  assert.equal(
    message(`${seq}  - a ->> b:hi\n`),
    '"a ->> b:hi" has no space after the colon, so YAML reads it as one string and its label is not read; write it as a ->> b: hi to label the message.',
  );
  // Marketecture: the generic hint shows the label form unquoted, and the two-way form (DG-418).
  assert.equal(
    message(`${mk}  - a => b\n`),
    'Arrow "a => b" is not an arrow; write "a -> b" (or "a <-> b" for a head at each end) between region or tile ids, with an optional label after a colon (a -> b: label, unquoted); ids use letters, digits, "_" and "-".',
  );
  assert.equal(
    message(`${mk}  - "a -> b: ~"\n`),
    '"a -> b: ~" is quoted as one string, so its label is not read; write it as a -> b: "~" (quotes around the label only) to label the arrow.',
  );
});

test("refine2 7: the editor offers a marketecture region's grid or row keys only on that type", () => {
  const keys = (path, text) =>
    m.schemasAt(path, text).flatMap((s) => Object.keys(s.properties ?? {}));
  const mk = (regions) =>
    `diagram: "2"\nkind: marketecture\nregions:\n${regions}`;
  const owned = (path, text) =>
    ["columns", "connector"].filter((k) => keys(path, text).includes(k));
  assert.deepEqual(owned(["regions", 0], mk("  - { type: grid }\n")), [
    "columns",
  ]);
  assert.deepEqual(owned(["regions", 0], mk("  - { type: row }\n")), [
    "connector",
  ]);
  assert.deepEqual(owned(["regions", 0], mk("  - { type: band }\n")), []);
  const nested = mk(
    "  - type: row\n    children:\n      - { type: grid }\n      - { label: A }\n",
  );
  assert.deepEqual(owned(["regions", 0, "children", 0], nested), ["columns"]);
  assert.deepEqual(owned(["regions", 0, "children", 1], nested), []);
  assert.ok(keys(["regions", 0], mk("  - { type: band }\n")).includes("gap"));
});

// ── P1b: nine minor findings from the P1 review ───────────────────────────────────────

const hintOf = (text) => own(check(text))[0]?.message ?? "";
const flow = (head, items) => `${head.trimEnd()} [${items}]\n`;

test("P1b 1: a label the author already quoted is suggested as written, not re-escaped", () => {
  for (const [kind, { head }] of Object.entries(KINDS))
    for (const entry of [`a -> b:"Yes"`, `'a -> b: "Yes"'`]) {
      const message = hintOf(`${head}  - ${entry}\n`);
      assert.ok(
        message.includes('write it as a -> b: "Yes" '),
        `${kind} ${entry}: ${message}`,
      );
      assert.ok(!message.includes('\\"'), `${kind} ${entry}: ${message}`);
      const fixed = check(`${head}  - a -> b: "Yes"\n`);
      assert.deepEqual(own(fixed), [], kind);
      assert.deepEqual(labelOf(fixed, kind), ["Yes"], kind);
    }
});

test("P1b 2: inside a flow list, or with flow indicators, only the label is quoted", () => {
  for (const [kind, { head }] of Object.entries(KINDS)) {
    for (const [entry, label] of [
      [`"a -> b: x, y"`, "x, y"],
      [`"a -> b: x]"`, "x]"],
      [`"a -> b: {x}"`, "{x}"],
    ]) {
      for (const text of [flow(head, entry), `${head}  - ${entry}\n`]) {
        const message = hintOf(text);
        assert.ok(
          message.includes(
            `write it as a -> b: ${JSON.stringify(label)} (quotes around the label only)`,
          ),
          `${kind} ${entry}: ${message}`,
        );
      }
      const fixed = check(flow(head, `a -> b: ${JSON.stringify(label)}`));
      assert.deepEqual(own(fixed), [], `${kind} ${label}`);
      assert.deepEqual(labelOf(fixed, kind), [label], `${kind} ${label}`);
    }
    // A plain label reads fine in a flow list, so it is advised plain there too.
    const inFlow = hintOf(flow(head, `"a -> b: Yes"`));
    assert.match(inFlow, /a -> b: Yes \(no quotes around the entry\)/, kind);
    assert.deepEqual(
      labelOf(check(flow(head, "a -> b: Yes")), kind),
      ["Yes"],
      kind,
    );
  }
});

test("P1b R1 2: block entries with a tag, an anchor or a comment get the same hint; flow lists read plain labels", () => {
  for (const [kind, { head, code }] of Object.entries(KINDS)) {
    for (const entry of [
      `!!str "a -> b: Yes"`,
      `&q "a -> b: Yes"`,
      `# note\n    "a -> b: Yes"`,
    ]) {
      const [found] = own(check(`${head}  - ${entry}\n`));
      assert.equal(found?.code, code, `${kind} ${entry}`);
      assert.match(
        found.message,
        /write it as a -> b: Yes \(no quotes around the entry\)/,
        `${kind} ${entry}`,
      );
    }
    const r = check(flow(head, "a -> b: Yes, b -> a: 2.0"));
    assert.deepEqual(own(r), [], kind);
    assert.deepEqual(labelOf(r, kind), ["Yes", "2.0"], kind);
  }
});

test("P1b R1 1: value completion offers nothing for an edge label, in every kind", () => {
  const LIST = {
    sequence: "messages",
    marketecture: "arrows",
    process: "next",
  };
  for (const [kind, { head }] of Object.entries(KINDS)) {
    const text = `${head}  - { from: a, to: b, label: }\n`;
    const schemas = m.schemasAt([LIST[kind], 0, "label"], text);
    assert.ok(schemas.length > 0, kind);
    assert.deepEqual(m.suggestedValues(schemas), [], kind);
  }
  // A real boolean field still offers true and false.
  assert.deepEqual(
    m.suggestedValues([{ type: "boolean" }]).map((s) => s.value),
    [true, false],
  );
});

test("P1b R1 4: a label of another type says it must be text", () => {
  for (const [kind, { head }] of Object.entries(KINDS)) {
    for (const entry of [
      "{ from: a, to: b, label: [x] }",
      "a -> b: { label: [x] }",
    ]) {
      const hit = own(check(`${head}  - ${entry}\n`)).find(
        (i) => i.code === "wrong-type",
      );
      assert.match(
        hit?.message ?? "",
        /\.label" must be text \(a string, number or boolean\)\.$/,
        `${kind} ${entry}`,
      );
    }
  }
});

test("P1b 3: a tagged quoted number or boolean is labelled by its text, never with the quote marks", () => {
  for (const [kind, { head }] of Object.entries(KINDS)) {
    const r = check(
      `${head}  - a -> b: !!bool "true"\n  - a -> b: !!int "0x1F"\n  - a -> b: !!float 2.0\n`,
    );
    assert.deepEqual(own(r), [], kind);
    assert.deepEqual(labelOf(r, kind), ["true", "0x1F", "2.0"], kind);
  }
});

test("P1b 4: hints print no yaml warning, even for a tag-like label", async () => {
  const warnings = [];
  const onWarning = (w) => warnings.push(String(w.message ?? w));
  process.on("warning", onWarning);
  const warn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    for (const [, { head }] of Object.entries(KINDS))
      for (const entry of [
        `"a -> b: !foo x"`,
        `'a -> b: !!weird y'`,
        `"a -> b: !bar"`,
      ]) {
        const message = hintOf(`${head}  - ${entry}\n`);
        assert.match(message, /quoted as one string/);
      }
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    console.warn = warn;
    process.off("warning", onWarning);
  }
  assert.deepEqual(warnings, []);
});

test("P1b 5: the map and object forms read a number or boolean label as written, as the shorthand does", () => {
  for (const [kind, { head }] of Object.entries(KINDS)) {
    const r = check(
      `${head}  - { from: a, to: b, label: 2.0 }\n  - a -> b: { label: 0x1F }\n  - { from: a, to: b, label: !!bool "true" }\n  - a -> b: { label: 1e3 }\n  - { from: b, to: a, label: false }\n`,
    );
    assert.deepEqual(own(r), [], kind);
    assert.deepEqual(
      labelOf(r, kind),
      ["2.0", "0x1F", "true", "1e3", "false"],
      kind,
    );
  }
});

test("P1b 5b: the schema accepts the same map-form labels normalize reads", async () => {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  const v2 = ajv.compile(
    JSON.parse(
      await readFile(join(root, "schema/arch-diagram.v2.schema.json"), "utf8"),
    ),
  );
  const { parse } = await import("yaml");
  for (const [kind, { head }] of Object.entries(KINDS)) {
    const text = `${head}  - { from: a, to: b, label: 2.0 }\n  - { from: a, to: b, label: true }\n`;
    assert.ok(v2(parse(text)), `${kind}: ${JSON.stringify(v2.errors)}`);
  }
});

test("P1b 6: a number or boolean is advised plain; only values the reader would change are quoted", () => {
  for (const [kind, { head }] of Object.entries(KINDS)) {
    for (const label of ["2.0", "true", "0x1F", "42"]) {
      const message = hintOf(`${head}  - "a -> b: ${label}"\n`);
      assert.ok(
        message.includes(
          `write it as a -> b: ${label} (no quotes around the entry)`,
        ),
        `${kind} ${label}: ${message}`,
      );
      const fixed = check(`${head}  - a -> b: ${label}\n`);
      assert.deepEqual(labelOf(fixed, kind), [label], `${kind} ${label}`);
    }
    for (const label of ["null", "~", "#1", "!foo x"])
      assert.match(
        hintOf(`${head}  - 'a -> b: ${label}'\n`),
        /\(quotes around the label only\)/,
        `${kind} ${label}`,
      );
  }
});

test("P1b 8: marketecture region keys are checked from the REGION_TYPE_KEYS table", () => {
  const issues = (table, type, entry) =>
    m.regionOwnedKeyIssues(table, entry, new Set(), type, "regions[0]");
  assert.deepEqual(
    issues(m.REGION_TYPE_KEYS, "band", {
      columns: 2,
      connector: "chevron",
    }).map((i) => [i.code, i.path, i.message]),
    [
      [
        "bad-region",
        "regions[0].columns",
        'Only a grid has columns; this region is a band. Write type: grid or remove "columns".',
      ],
      [
        "bad-region",
        "regions[0].connector",
        'Only a row draws chevrons between its children; this region is a band. Write type: row or remove "connector".',
      ],
    ],
  );
  assert.deepEqual(issues(m.REGION_TYPE_KEYS, "grid", { columns: 2 }), []);
  const extended = { ...m.REGION_TYPE_KEYS, tabs: "stack" };
  const added = issues(extended, "band", { tabs: 3 });
  assert.equal(added.length, 1);
  assert.equal(added[0].path, "regions[0].tabs");
  assert.match(
    added[0].message,
    /Only a stack has "tabs"; this region is a band\. Write type: stack/,
  );
  assert.deepEqual(issues(extended, "stack", { tabs: 3 }), []);
});

test("P1b 9: the type-absent branch keeps the declared property that Ajv strict mode needs", async () => {
  const text = await readFile(
    join(root, "schema/arch-diagram.v2.schema.json"),
    "utf8",
  );
  const strict = () => new Ajv2020({ strict: true, allErrors: true });
  assert.doesNotThrow(() => strict().compile(JSON.parse(text)));
  // Without it, `not: { required: ["type"] }` alone does not compile (the review's fix).
  const bare = JSON.parse(
    text.replace(
      /"not": \{\s*"required": \["type"\],\s*"properties": \{\s*"type": true\s*\}\s*\}/g,
      '"not": { "required": ["type"] }',
    ),
  );
  assert.throws(() => strict().compile(bare), /required property "type"/);
});
