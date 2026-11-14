/** DG-140 D3: finding and filling placeholders; front matter stays a valid mapping. */
import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const ph = await load("src/managed/document-placeholders.ts");
const fm = await load("src/managed/document-front-matter.ts");
const kinds = await load("src/managed/document-kinds.ts");
const registry = await import(`${root}server/managed/document-kinds.mjs`);
const template = await readFile(
  `${root}workspace/templates/solution-design.md`,
  "utf8",
);
// The active pack's starter document templates (`<starters.folder>/templates/*.md`, stories
// aside), each under the workspace path it is seeded at.
const pack = loadOrganizationPack({ root });
const starterTemplates = pack.manifest.starters?.folder
  ? join(pack.directory, pack.manifest.starters.folder, "templates")
  : null;
const packTemplates = await Promise.all(
  (starterTemplates && existsSync(starterTemplates)
    ? readdirSync(starterTemplates)
    : []
  )
    .filter((name) => name.endsWith(".md") && !name.endsWith(".story.md"))
    .sort()
    .map(async (name) => [
      `workspace/templates/${name}`,
      await readFile(join(starterTemplates, name), "utf8"),
    ]),
);

test("finds unique names in order with counts and offsets", () => {
  const text = "a {{x}} b {{y}} c {{x}}";
  assert.deepEqual(ph.findPlaceholders(text), [
    { name: "x", count: 2, offsets: [2, 18] },
    { name: "y", count: 1, offsets: [10] },
  ]);
});

test("ignores invalid names", () => {
  const text =
    "{{ x }} {{1a}} {{a b}} {{}} {{a.b}} {{" + "a".repeat(65) + "}} {{ok-1_b}}";
  assert.deepEqual(
    ph.findPlaceholders(text).map((p) => p.name),
    ["ok-1_b"],
  );
  assert.equal(ph.findPlaceholders("{{" + "a".repeat(64) + "}}").length, 1);
});

test("skips fenced code in the body, scans the front matter", () => {
  const text = [
    "---",
    'a: "{{front}}"',
    "---",
    "{{one}}",
    "```",
    "{{code}}",
    "```",
    "~~~~",
    "{{tilde}}",
    "~~~",
    "{{still}}",
    "~~~~",
    "{{two}}",
    "````js",
    "{{open}}",
  ].join("\n");
  assert.deepEqual(
    ph.findPlaceholders(text).map((p) => p.name),
    ["front", "one", "two"],
  );
});

test("fills every occurrence and leaves the rest alone", () => {
  const text = "# {{x}}\n\n{{x}} and {{y}}\n```\n{{x}}\n```\n";
  assert.equal(
    ph.fillPlaceholder(text, "x", "A & {{y}}"),
    "# A & {{y}}\n\nA & {{y}} and {{y}}\n```\n{{x}}\n```\n",
  );
  assert.equal(ph.fillPlaceholder(text, "none", "v"), text);
});

const NASTY = [
  'say "hi"',
  "back\\slash",
  "a: b",
  "# not a comment",
  "- dash",
  "* star",
  "& amp",
  "it's",
  "' ",
  "both ' and \"",
  "line1\nline2",
  "{curly}",
  "[sq]",
  "x: y # z",
  "@at",
  "`tick",
  "? q",
  "!tag",
  "true",
  "123",
  "null",
  " lead",
  "trail ",
  "%p",
  ">fold",
  "|lit",
];

const frontOf = (text) => {
  const read = fm.readFrontMatter(text);
  assert.ok(read.ok, "front matter reads");
  return read.value;
};

function fillAll(text, valueOf) {
  let out = text;
  for (const { name } of ph.findPlaceholders(text))
    out = ph.fillPlaceholder(out, name, valueOf(name));
  return out;
}

for (const [label, source] of [
  ["workspace/templates/solution-design.md", template],
  ...packTemplates,
  ...registry.DOCUMENT_KIND_IDS.map((id) => [
    `outline ${id}`,
    kinds.outlineFor(id, "Name"),
  ]),
])
  test(`filling every placeholder of ${label} keeps the front matter valid`, () => {
    const names = ph.findPlaceholders(source).map((p) => p.name);
    NASTY.forEach((value, i) => {
      const filled = fillAll(source, (name) =>
        names.indexOf(name) % 2 ? value : NASTY[(i + 3) % NASTY.length],
      );
      assert.equal(ph.findPlaceholders(filled).length, 0, value);
      const mapping = frontOf(filled);
      assert.ok(mapping && typeof mapping === "object");
      names.forEach((name, k) => {
        const expected = k % 2 ? value : NASTY[(i + 3) % NASTY.length];
        // Only fields that were exactly one placeholder compare to the input.
        for (const [key, was] of Object.entries(frontOf(source) ?? {})) {
          if (was === `{{${name}}}`)
            assert.equal(mapping[key], expected, `${key} <- ${value}`);
          if (Array.isArray(was) && was[0] === `{{${name}}}`)
            assert.deepEqual(mapping[key], [expected]);
        }
      });
      assert.deepEqual(registry.frontMatterDiagnostics(mapping), [], value);
    });
  });

test("a plain scalar that would not read back is rewritten alone; other lines are untouched", () => {
  const text =
    "---\nkind: research\ntitle: x {{unused}}\nnote: plain {{v}}\nother: keep   # c\n---\n";
  const filled = ph.fillPlaceholder(text, "v", "a: b");
  assert.equal(
    filled,
    '---\nkind: research\ntitle: x {{unused}}\nnote: "plain a: b"\nother: keep   # c\n---\n',
  );
  assert.equal(
    ph.fillPlaceholder(text, "v", "ok"),
    text.replace("{{v}}", "ok"),
  );
});

test("single-quoted scalars double the quote; control characters become double-quoted", () => {
  const text = "---\na: '{{v}}'\n---\n";
  assert.equal(ph.fillPlaceholder(text, "v", "it's"), "---\na: 'it''s'\n---\n");
  assert.equal(frontOf(ph.fillPlaceholder(text, "v", "x\ny")).a, "x\ny");
});

test("flow sequences and CRLF stay valid; the body takes the value as written", () => {
  const text = '---\r\nt: ["{{v}}", plain]\r\n---\r\n# {{v}} "q" \\\r\n';
  const filled = ph.fillPlaceholder(text, "v", 'a "b" \\ c');
  assert.deepEqual(frontOf(filled).t, ['a "b" \\ c', "plain"]);
  assert.ok(filled.endsWith('# a "b" \\ c "q" \\\r\n'));
  assert.ok(filled.includes("\r\n---\r\n"));
});

const fmOf = (text) => frontOf(text);

test("block scalars keep their value exactly, leading space and newline included", () => {
  for (const style of ["|", ">", "|-", ">-"])
    for (const v of [
      " Acme",
      "a\nb",
      "a\n---\nb",
      "x: y # z",
      "- dash",
      "\ttab",
      "end ",
    ]) {
      const text = `---\nnotes: ${style}\n  {{n}}\n  more\ntitle: T\n---\nbody {{n}}\n`;
      const filled = ph.fillPlaceholder(text, "n", v);
      assert.notEqual(filled, null, `${style} ${JSON.stringify(v)}`);
      const expected = fmOf(text.replace("{{n}}", "\u0001")).notes.replace(
        "\u0001",
        v,
      );
      assert.equal(
        fmOf(filled).notes,
        expected,
        `${style} ${JSON.stringify(v)}`,
      );
      assert.equal(fmOf(filled).title, "T");
      assert.ok(filled.endsWith("---\nbody " + v + "\n"));
    }
});

test("a multi-line flow sequence keeps its items", () => {
  // In a flow sequence a placeholder is only valid inside quotes (a bare {{x}} is a flow mapping).
  const text =
    "---\ntags: [\n  \"plain\n   {{x}}\",\n  'it''s {{x}}',\n  other\n  ]\nt: 1\n---\n";
  const filled = ph.fillPlaceholder(text, "x", "a, b]");
  assert.deepEqual(fmOf(filled).tags, ["plain a, b]", "it's a, b]", "other"]);
  assert.equal(fmOf(filled).t, 1);
});

test("a multi-line plain scalar and a comment after a value", () => {
  const text = "---\ndescription: long\n  more {{x}}   # note\nother: 2\n---\n";
  const filled = ph.fillPlaceholder(text, "x", "a #b");
  assert.equal(fmOf(filled).description, "long more a #b");
  assert.equal(fmOf(filled).other, 2);
  assert.ok(filled.includes("# note"));
});

test("a placeholder in a comment takes the value on one line", () => {
  const text = "---\na: 1 # for {{x}}\n---\n";
  const filled = ph.fillPlaceholder(text, "x", "p\nq");
  assert.equal(fmOf(filled).a, 1);
  assert.equal(ph.findPlaceholders(filled).length, 0);
});

test("a tagged scalar keeps its tag", () => {
  const text = "---\ntitle: !!str Plan {{x}}\n---\n";
  const filled = ph.fillPlaceholder(text, "x", "Q3: go");
  assert.equal(fmOf(filled).title, "Plan Q3: go");
  assert.ok(filled.includes("!!str"));
});

test("a refused fill returns null and the caller keeps its text", () => {
  // The front matter itself is not readable YAML, so no value can be placed safely.
  assert.equal(
    ph.fillPlaceholder("---\na: [\nb: {{x}}\n---\n", "x", "v"),
    null,
  );
  // The body alone never refuses.
  assert.equal(ph.fillPlaceholder("# {{x}}\n", "x", "v"), "# v\n");
  // An unreadable-size front matter is refused too.
  const big = "---\na: [" + "1,".repeat(30000) + "1]\nb: {{x}}\n---\n";
  assert.equal(ph.fillPlaceholder(big, "x", "v"), null);
});

test("fenced code at any depth is skipped", () => {
  const nested =
    "- a\n  - b\n\n    ```\n    <h1>{{title}}</h1>\n    ```\n\n{{real}}\n";
  assert.deepEqual(
    ph.findPlaceholders(nested).map((p) => p.name),
    ["real"],
  );
  const quote = "> ```\n> {{inquote}}\n> ```\n\n{{after}}\n";
  assert.deepEqual(
    ph.findPlaceholders(quote).map((p) => p.name),
    ["after"],
  );
  const filled = ph.fillPlaceholder(nested, "title", "X");
  assert.equal(filled, nested);
});

test("a plain value that would read as a number, boolean or null is written quoted", () => {
  assert.equal(
    ph.fillPlaceholder("---\nyear: 20{{yy}}\n---\n", "yy", "26"),
    '---\nyear: "2026"\n---\n',
  );
  assert.equal(
    ph.fillPlaceholder("---\nversion: 1.{{minor}}\n---\n", "minor", "5"),
    '---\nversion: "1.5"\n---\n',
  );
  assert.equal(
    ph.fillPlaceholder("---\nflag: tru{{x}}\n---\n", "x", "e"),
    '---\nflag: "true"\n---\n',
  );
});

test("a fill that would break readable front matter is refused", () => {
  // The placeholder sits in a key: filling it with an existing key makes a duplicate.
  const text = '---\n"{{k}}": 1\nb: 2\n---\n';
  assert.equal(fm.readFrontMatter(text).ok, true);
  assert.equal(ph.fillPlaceholder(text, "k", "b"), null);
  assert.deepEqual(fmOf(ph.fillPlaceholder(text, "k", "c")), { c: 1, b: 2 });
});

test("code in a block scalar of front matter closed with ... is not code", () => {
  const text = "---\nnotes: |\n  ```\n  {{x}}\n  ```\n...\n# Body\n";
  assert.deepEqual(
    ph.findPlaceholders(text).map((p) => p.name),
    ["x"],
  );
  const filled = ph.fillPlaceholder(text, "x", "v");
  assert.equal(fmOf(filled).notes, "```\nv\n```\n");
});

test("a leading BOM does not shift the code ranges", () => {
  const text = "\ufeff---\na: 1\n---\n\n```\n{{code}}\n```\n\n{{real}}\n";
  assert.deepEqual(
    ph.findPlaceholders(text).map((p) => p.name),
    ["real"],
  );
  const bodyOnly = "\ufeff# T\n\n```\n{{code}}\n```\n{{real}}\n";
  assert.deepEqual(
    ph.findPlaceholders(bodyOnly).map((p) => p.name),
    ["real"],
  );
});

test("a value holding its own placeholder is substituted once, in the front matter too", () => {
  const text = '---\na: "{{x}}" # about {{x}}\n---\n{{x}}\n';
  const filled = ph.fillPlaceholder(text, "x", "see {{x}}");
  assert.equal(fmOf(filled).a, "see {{x}}");
  assert.equal(
    filled,
    '---\na: "see {{x}}" # about see {{x}}\n---\nsee {{x}}\n',
  );
});

test("filling a CRLF front matter keeps CRLF, block scalars and multi-line values too", () => {
  const bareLf = /(?<!\r)\n/;
  for (const style of ["|", ">", "|-", ">-", "|+"])
    for (const v of ["Acme", "Acme\nCorp", "Acme\r\nCorp"]) {
      const text = `---\r\ntitle: T\r\nnotes: ${style}\r\n  Prepared for {{customer}}\r\n  by us\r\nwho: For {{customer}}\r\nquoted: "{{customer}}"\r\n---\r\n# Body\r\n`;
      const filled = ph.fillPlaceholder(text, "customer", v);
      const label = `${style} ${JSON.stringify(v)}`;
      assert.notEqual(filled, null, label);
      assert.equal(
        bareLf.test(filled),
        false,
        `${label}: ${JSON.stringify(filled)}`,
      );
      const lf = ph.fillPlaceholder(
        text.replaceAll("\r\n", "\n"),
        "customer",
        v,
      );
      assert.deepEqual(fmOf(filled), fmOf(lf), label);
      assert.ok(filled.endsWith("\r\n---\r\n# Body\r\n"), label);
    }
});

test("filling an LF front matter writes no CR", () => {
  const text = "---\nnotes: |\n  For {{c}}\nwho: For {{c}}\n---\n";
  const filled = ph.fillPlaceholder(text, "c", "Acme\nCorp");
  assert.equal(filled.includes("\r"), false);
  assert.equal(fmOf(filled).notes, "For Acme\nCorp\n");
});

// DG-144 step 3 fix: the code check is one sweep and the body fill one pass. The frozen copy of the
// module before that change is the oracle: on generated texts (front matter, fenced, tilde,
// indented and nested code, unclosed fences, repeated names, BOM, CRLF) both give identical results.
test("the linear sweep and one-pass fill give exactly the old results", async () => {
  const before = await load(
    "scripts/tests/helpers/document-placeholders-before.ts",
  );
  let seed = 144;
  const random = (n) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  const pick = (list) => list[random(list.length)];
  const fronts = [
    "",
    '---\ntitle: "{{title}}"\nstatus: proposed\n---\n',
    "---\ntitle: {{title}}\n# owner {{owner}}\ntags: [{{tag}}, b]\n---\n",
    '---\n"{{k}}": 1\nb: 2\nnote: |\n  {{owner}} wrote\n---\n',
    "---\ntitle: x\n",
  ];
  const pieces = [
    "# {{title}}\n\n",
    "Text for {{customer}} and {{customer}}.\n\n",
    "```\n{{code}} {{customer}}\n```\n\n",
    "~~~yaml\nk: {{tag}}\n~~~\n\n",
    "    indented {{customer}}\n\n",
    "- item {{owner}}\n\n  ```\n  {{owner}}\n  ```\n\n",
    "> quote {{k}}\n>\n> ```\n> {{k}}\n> ```\n\n",
    "Inline `{{code}}` and {{ notaname }} and {{tag}}{{tag}}.\n\n",
    "```\nunclosed {{title}}\n",
    "Plain line.\n\n",
  ];
  const names = ["title", "customer", "owner", "tag", "k", "code", "absent"];
  const values = ["ACME", 'say "hi"\n', "true", "{{customer}}", "b", ""];
  for (let round = 0; round < 300; round++) {
    let text = pick(fronts);
    const count = 1 + random(8);
    for (let i = 0; i < count; i++) text += pick(pieces);
    if (random(5) === 0) text = text.replaceAll("\n", "\r\n");
    if (random(6) === 0) text = `\uFEFF${text}`;
    assert.deepEqual(
      ph.findPlaceholders(text),
      before.findPlaceholders(text),
      JSON.stringify(text),
    );
    const name = pick(names);
    const value = pick(values);
    assert.equal(
      ph.fillPlaceholder(text, name, value),
      before.fillPlaceholder(text, name, value),
      JSON.stringify({ text, name, value }),
    );
  }
});
