import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";
import {
  bundlePart,
  bundleParts,
  bundlePartsInReadingOrder,
  formatDocumentLink,
  parseDocumentLink,
} from "../../server/managed/research-bundle.mjs";

// DG-146 step 2 (structure): the topic and parts of a research bundle, the
// reading order DG-141's export uses, and the ws/ document links of RS-10 §2.
const U = "0f3c1a2b-0000-4000-8000-00000000000a";
const FM = "---\ntitle: x\n---\n";
const TOPIC = "---\nkind: research\ntitle: Bundle\n---\n# Topic\n\n";
const part = (path, body = "Text.\n") => `::part{path="${path}"}\n${FM}${body}`;
const parse = (text) => parseDocumentBody(text, documentBodyStart(text));

test("bundleParts: the topic up to the first boundary, then every part in text order", () => {
  const text =
    TOPIC +
    part("notes/a", "# A\n") +
    part("drafts/x") +
    part("notes/a", "dup\n") +
    part("outputs/r", "");
  const { topic, parts } = bundleParts(text);
  const first = text.indexOf("::part");
  assert.deepEqual(topic, {
    kind: "topic",
    path: null,
    start: 0,
    bodyStart: documentBodyStart(text),
    end: first,
  });
  assert.equal(text.slice(topic.bodyStart, topic.end), "# Topic\n\n");
  assert.deepEqual(
    parts.map((p) => [p.kind, p.path, text.slice(p.bodyStart, p.end)]),
    [
      ["part", "notes/a", "# A\n"],
      ["part", null, "Text.\n"],
      ["part", "notes/a", "dup\n"],
      ["part", "outputs/r", ""],
    ],
  );
  // Each part is a copy of the parse's entry, marked as a part.
  const parsed = parse(text);
  assert.deepEqual(
    parts,
    parsed.parts.map((p) => ({ kind: "part", ...p })),
  );
  assert.deepEqual(bundleParts(text, parsed), { topic, parts });
  parts[0].markerRange[0] = -1;
  assert.notEqual(parsed.parts[0].markerRange[0], -1);
  // The topic and the parts cover the text without gaps.
  assert.equal(
    [topic, ...parts].map((p) => text.slice(p.start, p.end)).join(""),
    text,
  );
});

test("bundleParts of a text without a marker is the topic alone", () => {
  for (const text of ["", "# Title\n", TOPIC, "﻿# Title\n"]) {
    const { topic, parts } = bundleParts(text);
    assert.deepEqual(parts, []);
    assert.deepEqual(
      [topic.start, topic.bodyStart, topic.end],
      [0, documentBodyStart(text), text.length],
    );
    assert.deepEqual(bundlePartsInReadingOrder(text), [topic]);
  }
  assert.throws(() => bundleParts(null), TypeError);
});

test("bundlePart: the first part with that path, with its body range", () => {
  const text = TOPIC + part("notes/a", "first\n") + part("notes/a", "second\n");
  const found = bundlePart(text, "notes/a");
  assert.equal(found.kind, "part");
  assert.equal(text.slice(found.bodyStart, found.end), "first\n");
  assert.equal(text.slice(...found.frontMatter.yamlRange), "title: x\n");
  assert.deepEqual(found, bundlePart(text, "notes/a", parse(text)));
  assert.equal(bundlePart(text, "notes/b"), null);
  assert.equal(bundlePart(text, null), null);
  assert.equal(bundlePart(text, "notes"), null);
});

test("reading order: the topic, then the part tree depth first, siblings by first appearance", () => {
  const paths = [
    "outputs/report",
    "notes/b/y",
    "notes/a",
    "sources/s",
    "notes/b",
    "notes/a/x",
    "notes/b/y", // a later duplicate: left out
    "notes/c/deep/z", // under the implicit folders notes/c and notes/c/deep
    "drafts/bad", // a null path: left out
    "notes/a/x/1",
    "outputs",
  ];
  const text = TOPIC + paths.map((p) => part(p, `${p}\n`)).join("");
  const order = bundlePartsInReadingOrder(text);
  assert.equal(order[0].kind, "topic");
  assert.deepEqual(
    order.slice(1).map((p) => p.path),
    [
      "outputs",
      "outputs/report",
      "notes/b",
      "notes/b/y",
      "notes/a",
      "notes/a/x",
      "notes/a/x/1",
      "notes/c/deep/z",
      "sources/s",
    ],
  );
  // The first notes/b/y, not the duplicate.
  const y = order.find((p) => p.path === "notes/b/y");
  assert.equal(y.start, text.indexOf('::part{path="notes/b/y"}'));
  assert.deepEqual(order, bundlePartsInReadingOrder(text, parse(text)));
});

test("document links: the four forms round trip exactly", () => {
  for (const [value, link] of [
    [`ws/${U}`, { documentId: U }],
    [`ws/${U}#part:notes/x`, { documentId: U, part: "notes/x" }],
    [`ws/${U}#section:s-7c3`, { documentId: U, section: "s-7c3" }],
    [
      `ws/${U}#part:notes/a.b/c_d/section:s-7c3`,
      { documentId: U, part: "notes/a.b/c_d", section: "s-7c3" },
    ],
    [
      `ws/${U}#part:outputs/section/section:intro`,
      { documentId: U, part: "outputs/section", section: "intro" },
    ],
  ]) {
    assert.deepEqual(parseDocumentLink(value), link, value);
    assert.equal(formatDocumentLink(link), value);
    assert.deepEqual(parseDocumentLink(formatDocumentLink(link)), link);
  }
  assert.equal(
    formatDocumentLink({ documentId: U, part: null, section: null }),
    `ws/${U}`,
  );
});

test("document links: every other form is null", () => {
  for (const value of [
    `ws/${U}#step:st-2m1`,
    `ws/${U}#node:tenant.qca`,
    `ws/${U}#documentation`,
    `ws/${U}#part:documentation`,
    `ws/${U}#`,
    `ws/${U}x`,
    `ws/${U}/notes/x`,
    `ws/${U}#part:`,
    `ws/${U}#part:notes/../x`,
    `ws/${U}#part:../x`,
    `ws/${U}#part:notes/./x`,
    `ws/${U}#part:drafts/x`,
    `ws/${U}#part:notes/x/`,
    `ws/${U}#part:notes/a/b/c/d/e/f/g/h`,
    `ws/${U}#part:notes/x/section:`,
    `ws/${U}#part:notes/x/section:S-1`,
    `ws/${U}#part:notes/x#section:s-1`,
    `ws/${U}#section:s-1/part:notes/x`,
    `ws/${U}#section:`,
    `ws/${U}#section:s-1 `,
    `ws/${U}#section:s-1\n`,
    `ws/${U}#part:notes/x/section:s-1/section:s-2`,
    `ws/${U.toUpperCase()}`,
    `ws/${U.slice(0, -1)}`,
    `WS/${U}`,
    ` ws/${U}`,
    `catalog/acme/x`,
    `ws/`,
    "",
    `ws/${U}#part:notes/${"x".repeat(2000)}`,
    null,
    42,
  ])
    assert.equal(parseDocumentLink(value), null, String(value));
  for (const link of [
    {},
    { documentId: U.toUpperCase() },
    { documentId: `${U}#x` },
    { documentId: U, part: "drafts/x" },
    { documentId: U, part: "notes/../x" },
    { documentId: U, section: "S-1" },
    { documentId: U, part: "notes/x", section: "s 1" },
  ])
    assert.throws(
      () => formatDocumentLink(link),
      TypeError,
      JSON.stringify(link),
    );
});

test("the module is browser-safe: no Node built-ins, Buffer, React or YAML", () => {
  const source = readFileSync(
    new URL("../../server/managed/research-bundle.mjs", import.meta.url),
    "utf8",
  );
  const imports = [...source.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(imports, ["./document-references.mjs"]);
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(
    code,
    /\bBuffer\b|\bprocess\b|\brequire\(|\bimport\(|node:|globalThis/,
  );
});

// ── DG-146 step 2 (rules): the OKF rules of a part's front matter and body ─────────────────

const { safeYaml } = await import("../../server/managed/safe-yaml.mjs");
const {
  RESEARCH_BUNDLE_DIAGNOSTIC_LIMIT,
  RESEARCH_BUNDLE_RULES,
  researchBundleDiagnostics,
} = await import("../../server/managed/research-bundle.mjs");

const RULES_TOPIC =
  "---\nkind: research\ntype: Research Topic\ntitle: Bundle\ndescription: One line\ntags: [okf]\nstatus: active\n---\n# Topic\n\nText.\n";
/** A part's front matter: every field valid for `folder`, overridden by `fields` (raw YAML; undefined leaves one out). */
const partFront = (folder, fields = {}) => {
  const rules = RESEARCH_BUNDLE_RULES[folder];
  const all = {
    type: rules.type,
    title: "A title",
    description: "One line.",
    tags: "[a, b]",
    status: rules.statuses[0],
    timestamp: "2026-10-16T09:30:00Z",
    ...fields,
  };
  return Object.entries(all)
    .filter(([, raw]) => raw !== undefined)
    .map(([name, raw]) => `${name}: ${raw}\n`)
    .join("");
};
const CITED = "# Body\n\nText.\n\n# Citations\n\n- A source.\n";
const rulesPart = (path, fields, body = CITED) =>
  `::part{path="${path}"}\n---\n${partFront(path.split("/")[0], fields)}---\n${body}`;
const VALID_BUNDLE =
  RULES_TOPIC +
  rulesPart("notes/finding") +
  rulesPart("outputs/report") +
  rulesPart("sources/paper", {}, "A paper.\n");
const rules = (text, readYaml = safeYaml) =>
  researchBundleDiagnostics(text, { readYaml });
const brief = (list) => list.map((d) => [d.path, d.code, d.severity]);

test("rules: the table holds the topic and the three folders, deeply frozen", () => {
  assert.deepEqual(Object.keys(RESEARCH_BUNDLE_RULES), [
    "topic",
    "notes",
    "outputs",
    "sources",
  ]);
  assert.deepEqual(
    Object.values(RESEARCH_BUNDLE_RULES).map((r) => [r.type, r.citations]),
    [
      ["Research Topic", false],
      ["Research Note", true],
      ["Research Output", true],
      ["Source Reference", false],
    ],
  );
  assert.ok(Object.isFrozen(RESEARCH_BUNDLE_RULES));
  for (const rule of Object.values(RESEARCH_BUNDLE_RULES)) {
    assert.ok(Object.isFrozen(rule) && Object.isFrozen(rule.statuses));
  }
  assert.throws(() => {
    RESEARCH_BUNDLE_RULES.notes.statuses.push("x");
  }, TypeError);
});

test("rules: a valid bundle has no diagnostics, with or without a timestamp", () => {
  assert.deepEqual(rules(VALID_BUNDLE), []);
  assert.deepEqual(
    rules(RULES_TOPIC + rulesPart("notes/a", { timestamp: undefined })),
    [],
  );
  // The parse is reused when passed.
  assert.deepEqual(
    researchBundleDiagnostics(VALID_BUNDLE, {
      readYaml: safeYaml,
      parsed: parse(VALID_BUNDLE),
    }),
    [],
  );
  // A topic alone, and a nested path, are fine.
  assert.deepEqual(rules(RULES_TOPIC), []);
  assert.deepEqual(rules(RULES_TOPIC + rulesPart("notes/a/deeper/x")), []);
});

test("rules: each folder's type and every one of its statuses; another status or type is an error", () => {
  for (const folder of ["notes", "outputs", "sources"]) {
    const rule = RESEARCH_BUNDLE_RULES[folder];
    for (const status of rule.statuses)
      assert.deepEqual(
        rules(RULES_TOPIC + rulesPart(`${folder}/x`, { status })),
        [],
        `${folder} ${status}`,
      );
    const others = Object.values(RESEARCH_BUNDLE_RULES)
      .flatMap((r) => r.statuses)
      .filter((s) => !rule.statuses.includes(s));
    for (const status of [...new Set(others), "Draft", "3", "[draft]"]) {
      const [d, ...rest] = rules(
        RULES_TOPIC + rulesPart(`${folder}/x`, { status }),
      );
      assert.deepEqual(rest, [], `${folder} ${status}`);
      assert.deepEqual(
        [d.path, d.code, d.severity],
        [`parts/${folder}/x:status`, "not-in-enum", "error"],
      );
      for (const allowed of rule.statuses)
        assert.ok(d.message.includes(`\`${allowed}\``), d.message);
      assert.ok(
        !d.message.includes(`\`${status}\``) || rule.statuses.includes(status),
      );
    }
    // Another folder's type, and the topic's ("one topic per bundle").
    for (const type of Object.values(RESEARCH_BUNDLE_RULES)
      .map((r) => r.type)
      .filter((t) => t !== rule.type)) {
      const found = rules(
        RULES_TOPIC + rulesPart(`${folder}/x`, { type: `"${type}"` }),
      );
      assert.deepEqual(
        brief(found),
        [[`parts/${folder}/x:type`, "not-in-enum", "error"]],
        type,
      );
      assert.ok(
        found[0].message.includes(`\`${rule.type}\``),
        found[0].message,
      );
      if (type === "Research Topic")
        assert.match(found[0].message, /one topic/);
    }
  }
});

test("rules: each field's missing, blank and malformed values are errors ranged on their line", () => {
  const cases = [
    ["type", undefined, "missing-field"],
    ["type", '""', "missing-field"],
    ["type", "3", "not-in-enum"],
    ["title", undefined, "missing-field"],
    ["title", '"   "', "missing-field"],
    ["title", "~", "missing-field"],
    ["title", "3", "wrong-field-type"],
    ["title", "[a]", "wrong-field-type"],
    ["description", undefined, "missing-field"],
    ["description", "''", "missing-field"],
    ["description", '"line one\\nline two"', "wrong-field-type"],
    ["description", "|\n  line one\n  line two", "wrong-field-type"],
    ["description", "true", "wrong-field-type"],
    ["tags", undefined, "missing-field"],
    ["tags", "[]", "missing-field"],
    ["tags", "~", "missing-field"],
    ["tags", "okf", "wrong-field-type"],
    ["tags", '[a, " "]', "wrong-field-type"],
    ["tags", "[a, 3]", "wrong-field-type"],
    ["status", undefined, "missing-field"],
    ["status", '" "', "missing-field"],
    ["timestamp", "2026-10-16", "wrong-field-type"],
    ["timestamp", "2026-10-16T09:30:00", "wrong-field-type"],
    ["timestamp", "2026-10-16 09:30:00Z", "wrong-field-type"],
    ["timestamp", "2026-13-01T00:00:00Z", "wrong-field-type"],
    ["timestamp", "2026-02-30T00:00:00Z", "wrong-field-type"],
    ["timestamp", "2026-10-16T24:00:00Z", "wrong-field-type"],
    ["timestamp", "3", "wrong-field-type"],
    ["timestamp", '""', "wrong-field-type"],
  ];
  for (const [field, raw, code] of cases) {
    const text = RULES_TOPIC + rulesPart("notes/x", { [field]: raw });
    const found = rules(text);
    const at = `${field}: ${raw}`;
    assert.deepEqual(
      brief(found),
      [[`parts/notes/x:${field}`, code, "error"]],
      at,
    );
    const [d] = found;
    assert.equal(d.stage, "dialect");
    assert.deepEqual(Object.keys(d), [
      "stage",
      "code",
      "severity",
      "path",
      "message",
      "range",
    ]);
    const front = parse(text).parts[0].frontMatter;
    if (raw === undefined)
      // Not written: the part's whole front matter.
      assert.deepEqual(d.range, [front.start, front.end], at);
    else assert.ok(text.slice(...d.range).startsWith(`${field}:`), at);
    assert.ok(d.message.includes(`\`${field}\``), d.message);
  }
  // A null timestamp is absent; a leap day is a real date.
  assert.deepEqual(
    rules(RULES_TOPIC + rulesPart("notes/x", { timestamp: "~" })),
    [],
  );
  assert.deepEqual(
    rules(
      RULES_TOPIC + rulesPart("notes/x", { timestamp: "2028-02-29T23:59:59Z" }),
    ),
    [],
  );
  // A reader that gives a Date (a YAML 1.1 timestamp) is malformed: its exact text is not known.
  const dated = (yaml) => ({
    ok: true,
    value: { ...safeYaml(yaml).value, timestamp: new Date(0) },
  });
  assert.deepEqual(brief(rules(RULES_TOPIC + rulesPart("notes/x"), dated)), [
    ["parts/notes/x:timestamp", "wrong-field-type", "error"],
  ]);
  // Several problems in one part: in field order.
  assert.deepEqual(
    brief(
      rules(
        RULES_TOPIC +
          rulesPart("sources/s", {
            status: undefined,
            title: undefined,
            type: "x",
          }),
      ),
    ).map((d) => d[0]),
    ["parts/sources/s:type", "parts/sources/s:title", "parts/sources/s:status"],
  );
});

test("rules: front matter that is not readable or not a mapping is one error; empty is an empty mapping", () => {
  const raw = (path, yaml, body = CITED) =>
    `::part{path="${path}"}\n---\n${yaml}---\n${body}`;
  for (const [yaml, code] of [
    ["title: [\n", "yaml-syntax"],
    ["a: 1\na: 2\n", "yaml-syntax"],
    ["a: &x 1\nb: *x\n", "yaml-syntax"],
    ["- a\n- b\n", "wrong-type"],
    ["just text\n", "wrong-type"],
  ]) {
    const text = RULES_TOPIC + raw("notes/x", yaml);
    const found = rules(text);
    assert.deepEqual(brief(found), [["parts/notes/x", code, "error"]], yaml);
    const front = parse(text).parts[0].frontMatter;
    assert.deepEqual(found[0].range, [front.start, front.end]);
  }
  assert.deepEqual(
    brief(rules(RULES_TOPIC + raw("outputs/x", ""))),
    ["type", "title", "description", "tags", "status"].map((f) => [
      `parts/outputs/x:${f}`,
      "missing-field",
      "error",
    ]),
  );
  // A reader over its budget counts as unreadable; any other failure propagates.
  const budget = () => {
    throw Object.assign(new Error("budget"), { code: "read-budget-exceeded" });
  };
  assert.deepEqual(brief(rules(RULES_TOPIC + rulesPart("notes/x"), budget)), [
    ["parts/notes/x", "yaml-syntax", "error"],
  ]);
  assert.throws(
    () =>
      rules(RULES_TOPIC + rulesPart("notes/x"), () => {
        throw new Error("boom");
      }),
    /boom/,
  );
  assert.throws(() => researchBundleDiagnostics(VALID_BUNDLE, {}), TypeError);
  assert.throws(
    () => researchBundleDiagnostics(null, { readYaml: safeYaml }),
    TypeError,
  );
});

test("rules: a note or output without # Citations, and an empty body, are warnings on the marker", () => {
  for (const folder of ["notes", "outputs"]) {
    const text =
      RULES_TOPIC + rulesPart(`${folder}/x`, {}, "# Body\n\n## Citations\n");
    const found = rules(text);
    assert.deepEqual(brief(found), [
      [`parts/${folder}/x`, "missing-field", "warning"],
    ]);
    assert.deepEqual(found[0].range, parse(text).parts[0].markerRange);
    assert.match(found[0].message, /`# Citations`/);
  }
  // A source needs no citations.
  assert.deepEqual(
    rules(RULES_TOPIC + rulesPart("sources/x", {}, "Text.\n")),
    [],
  );
  // Only a level-1 heading `Citations` in the part's own body counts: not in code, not in
  // another part, not another text.
  for (const body of [
    "```\n# Citations\n```\n",
    "# Citations and more\n",
    "Citations\n---------\n",
    "    # Citations\n",
  ])
    assert.deepEqual(
      brief(rules(RULES_TOPIC + rulesPart("notes/x", {}, body))),
      [["parts/notes/x", "missing-field", "warning"]],
      body,
    );
  for (const body of [
    "# Citations\n",
    "Citations\n=========\n",
    "# Citations {#cites}\n",
    "# Citations #\n",
  ])
    assert.deepEqual(
      rules(RULES_TOPIC + rulesPart("notes/x", {}, body)),
      [],
      body,
    );
  const two =
    RULES_TOPIC + rulesPart("notes/a", {}, "Text.\n") + rulesPart("notes/b");
  assert.deepEqual(brief(rules(two)), [
    ["parts/notes/a", "missing-field", "warning"],
  ]);
  // An empty or blank body: a warning (and a note's missing citations).
  for (const body of ["", "\n  \n\t\n"]) {
    const text = RULES_TOPIC + rulesPart("sources/x", {}, body);
    const found = rules(text);
    assert.deepEqual(brief(found), [
      ["parts/sources/x", "missing-field", "warning"],
    ]);
    assert.deepEqual(found[0].range, parse(text).parts[0].markerRange);
    assert.deepEqual(
      brief(rules(RULES_TOPIC + rulesPart("notes/x", {}, body))).map(
        (d) => d[2],
      ),
      ["warning", "warning"],
    );
  }
});

test("rules: parts the parser reports (no path, duplicate, no or unclosed front matter) get nothing more", () => {
  const bad = "type: x\n";
  const text =
    RULES_TOPIC +
    rulesPart("notes/a") +
    `::part{path="drafts/x"}\n---\n${bad}---\n\n` +
    `::part\n---\n${bad}---\n\n` +
    rulesPart("notes/a", { type: "x" }, "") +
    `::part{path="notes/b"}\nno front matter\n` +
    `::part{path="notes/c"}\n---\n${bad}`;
  const parsed = parse(text);
  assert.ok(parsed.diagnostics.some((d) => d.severity === "error"));
  assert.deepEqual(rules(text), []);
});

test("rules: messages never quote a written value or path", () => {
  const text =
    RULES_TOPIC +
    rulesPart(
      "notes/secret-path",
      {
        type: "secret-type",
        title: "[secret-title]",
        description: '"secret\\nline"',
        tags: "secret-tags",
        status: "secret-status",
        timestamp: "secret-time",
      },
      "",
    ) +
    `::part{path="outputs/secret-two"}\n---\nsecret: [\n---\n`;
  const found = rules(text);
  assert.ok(found.length >= 8);
  for (const d of found) assert.doesNotMatch(d.message, /secret/, d.message);
});

test("rules: at most the limit, keeping an error so validity never changes", () => {
  const many = Array.from({ length: 150 }, (_, i) =>
    rulesPart(`notes/n${i}`, {}, ""),
  ).join("");
  // 150 notes with two warnings each, then one error.
  const text =
    RULES_TOPIC + many + rulesPart("sources/last", { title: undefined });
  const found = rules(text);
  assert.equal(found.length, RESEARCH_BUNDLE_DIAGNOSTIC_LIMIT);
  assert.equal(found.filter((d) => d.severity === "error").length, 1);
  assert.equal(found.at(-1).path, "parts/sources/last:title");
  assert.deepEqual(
    rules(RULES_TOPIC + many).filter((d) => d.severity === "error"),
    [],
  );
});

// ── DG-146 review: one linear key reader for front-matter lines ─────────────────────────────

const { topLevelKey } =
  await import("../../server/managed/research-bundle.mjs");
const { inspectDocument: inspectForKeys } =
  await import("../../server/managed/document-inspection.mjs");
/** The lazy key pattern topLevelKey replaced (quadratic on a long line without a colon). */
const LAZY_KEY = /^(?:"([^"]*)"|'([^']*)'|([^\s#'"-][^:]*?))\s*:(?:\s|$)/;
const lazyKey = (line) => {
  const key = LAZY_KEY.exec(line);
  return key ? (key[1] ?? key[2] ?? key[3]) : null;
};

test("topLevelKey reads the keys the lazy pattern read, on samples and random short lines", () => {
  for (const [line, key] of [
    ["title: T", "title"],
    ["title:", "title"],
    ["title:\r", "title"],
    ["title :  x", "title"],
    ["title\t: x", "title"],
    ['"a b" : x', "a b"],
    ["'a:b': x", "a:b"],
    ["a b c: x", "a b c"],
    ["? a b", null],
    ["a:b", null],
    ["a:b c: d", null],
    ["  title: x", null],
    ["- a: b", null],
    ["# c: d", null],
    ["", null],
    ["url: http://x", "url"],
  ]) {
    assert.equal(topLevelKey(line), key, JSON.stringify(line));
    assert.equal(lazyKey(line), key, JSON.stringify(line));
  }
  const alphabet = [
    "a",
    "b",
    " ",
    "\t",
    ":",
    '"',
    "'",
    "#",
    "-",
    "?",
    "\r",
    " ",
  ];
  let seed = 146;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
  for (let i = 0; i < 20000; i++) {
    let line = "";
    for (let n = next() % 10; n > 0; n--)
      line += alphabet[next() % alphabet.length];
    assert.equal(topLevelKey(line), lazyKey(line), JSON.stringify(line));
  }
});

/** A 200,000-character line without a colon: two letters with spaces between, as an explicit key. */
const LONG_KEY = `? a${" ".repeat(199996)}b`;
const LONG_PART =
  `::part{path="notes/a"}\n---\n${LONG_KEY}\n: v\n` +
  "type: Research Note\nstatus: draft\ndescription: D\ntags: [a]\n---\nText.\n\n# Citations\n\n- x\n";
const RESEARCH_TOPIC =
  "---\nkind: research\ntype: Research Topic\ntitle: T\ndescription: D\ntags: [a]\nstatus: active\n---\n# T\n";

test(
  "a 200,000-character line without a colon in a part's front matter is read in linear time",
  { timeout: 2000 },
  async () => {
    assert.equal(LONG_KEY.length, 200000);
    const text = RESEARCH_TOPIC + LONG_PART;
    const start = performance.now();
    // The part misses `title`, so its line is searched past the long line.
    assert.deepEqual(
      researchBundleDiagnostics(text, { readYaml: safeYaml }).map((d) => [
        d.path,
        d.code,
      ]),
      [["parts/notes/a:title", "missing-field"]],
    );
    const inspected = inspectForKeys(text);
    assert.equal(inspected.valid, false);
    assert.deepEqual(
      inspected.diagnostics.map((d) => d.path),
      ["parts/notes/a:title"],
    );
    assert.ok(
      performance.now() - start < 1500,
      `${performance.now() - start} ms`,
    );
  },
);

test(
  "a 200,000-character line without a colon in a topic's front matter is inspected in linear time",
  { timeout: 2000 },
  async () => {
    const start = performance.now();
    const inspected = inspectForKeys(
      `---\nkind: research\n${LONG_KEY}\n: v\n---\n# T\n`,
    );
    assert.equal(inspected.valid, false);
    assert.deepEqual(
      inspected.diagnostics.map((d) => [d.path, d.code]),
      [
        ["type", "missing-field"],
        ["title", "missing-field"],
        ["description", "missing-field"],
        ["tags", "missing-field"],
        ["status", "missing-field"],
      ],
    );
    assert.ok(
      performance.now() - start < 1500,
      `${performance.now() - start} ms`,
    );
  },
);
