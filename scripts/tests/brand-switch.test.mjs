/**
 * DG-610: the switch in Properties › Design that takes a diagram off brand. The line edit keeps
 * the person's text, the colours that hold a diagram off brand are listed as text, the server's
 * refusal reads the same way, the header says off brand in one chip, and the source editor
 * completes the key. Static rendering, no browser.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { brandFacts } from "../../server/managed/brand-mode.mjs";
import {
  STYLE_ATTACKS,
  STYLE_IN_CODE,
  storyText,
} from "./helpers/story-colour-cases.mjs";
import {
  documentBody,
  managedSession,
  revision,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "", origin: "http://x" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};

// Static rendering reads the client snapshot of `useSyncExternalStore`.
const SHIM = "/@brand-switch-react-shim";
const plugins = [
  {
    name: "brand-switch-react-shim",
    enforce: "pre",
    transform(code, id) {
      if (!id.startsWith(`${root}src/`)) return;
      const next = code.replace(/from "react";/g, `from "${SHIM}";`);
      return next === code ? undefined : { code: next, map: null };
    },
    resolveId(id) {
      if (id === SHIM) return `\0${SHIM}`;
    },
    load(id) {
      if (id !== `\0${SHIM}`) return;
      return [
        'import * as React from "react";',
        'export * from "react";',
        "export default React.default ?? React;",
        "export function useSyncExternalStore(subscribe, get, server) {",
        "  return React.useSyncExternalStore(subscribe, get, server ?? get);",
        "}",
      ].join("\n");
    },
  },
];
const ui = (
  await runnerImport(`${root}scripts/tests/helpers/brand-switch-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
    plugins,
  })
).module;
ui.setManagedRoutes(true);

const ON = [
  "# a comment",
  'diagram: "1"',
  "title: Shop # kept",
  "nodes:",
  "  - { id: a, title: A }",
  "",
].join("\n");

test("off adds one line, on takes it out again, and nothing else changes", () => {
  const off = ui.setBrandLine(ON, "diagram", true);
  assert.equal(off, ON.replace('diagram: "1"\n', 'diagram: "1"\nbrand: off\n'));
  assert.equal(ui.setBrandLine(off, "diagram", false), ON);
  const crlf = ON.replaceAll("\n", "\r\n");
  const offCrlf = ui.setBrandLine(crlf, "diagram", true);
  assert.equal(
    offCrlf,
    crlf.replace('diagram: "1"\r\n', 'diagram: "1"\r\nbrand: off\r\n'),
  );
  assert.equal(ui.setBrandLine(offCrlf, "diagram", false), crlf);
});

test("a wrong or doubled brand line is replaced, and its comment stays", () => {
  const text = 'diagram: "1"\nBrand: Off # why\ntitle: A\n';
  const off = ui.setBrandLine(text, "diagram", true);
  assert.equal(ui.brandOfText(off, "diagram").brand.state, "off");
  assert.equal(off.match(/brand:/gi).length, 1);
  assert.ok(off.includes("# why"));
  assert.equal(
    ui.setBrandLine('diagram: "1"\nbrand: nope # why\n', "diagram", true),
    'diagram: "1"\nbrand: off # why\n',
  );
  assert.equal(
    ui.setBrandLine('diagram: "1"\nbrand: off # why\n', "diagram", false),
    'diagram: "1"\n# why\n',
  );
});

test("a text the line cannot be written into safely is left alone", () => {
  assert.equal(ui.setBrandLine("{ diagram: '1' }\n", "diagram", true), null);
  assert.equal(ui.setBrandLine("diagram: [\n", "diagram", true), null);
  assert.equal(ui.setBrandLine("# Title\n", "doc", true), null);
});

test("a document's line lives in its front matter", () => {
  const text = "---\ntitle: A\nbrand: off\n---\n\n# brand: off\n";
  assert.equal(ui.brandOfText(text, "doc").brand.state, "off");
  assert.equal(
    ui.setBrandLine(text, "doc", false),
    "---\ntitle: A\n---\n\n# brand: off\n",
  );
});

const COLOURED =
  'diagram: "1"\nbrand: off\nnodes:\n  - { id: a, title: A, fill: "#b4232a" }\n';

test("colours that are left stop the way back before anything is written", () => {
  assert.deepEqual(ui.brandChange(COLOURED, "diagram", false), {
    held: { values: ["#b4232a"], more: false },
  });
  const many = [
    'diagram: "1"',
    "brand: off",
    "nodes:",
    ...Array.from(
      { length: 21 },
      (_, i) => `  - { id: n${i}, fill: "#0000${10 + i}" }`,
    ),
    "",
  ].join("\n");
  const { held } = ui.brandChange(many, "diagram", false);
  assert.equal(held.values.length, 20);
  assert.equal(held.more, true);
});

test("a story's colours are counted as the server counts them", () => {
  const span = (style) => `<span style="${style}">word</span>`;
  const bodies = [
    ...STYLE_ATTACKS,
    ...STYLE_IN_CODE,
    ["two colours", span("color: #f00; background-color: rgb(1, 2, 3)")],
    ["the same in two cases", `${span("color: #ABC")} ${span("color: #abc")}`],
    ["entities", '<span style="color: &#35;f00">word</span>'],
    ["a colour name", '<font color="teal">word</font>'],
    ["prose", "The old green was #1f5f32."],
    [
      "many",
      Array.from({ length: 23 }, (_, i) => span(`color: #0000${10 + i}`)).join(
        " ",
      ),
    ],
  ];
  const texts = [
    ...bodies.map(([name, body]) => [name, storyText(body, "brand: off")]),
    ["front matter", storyText("Body", 'brand: off\naccent: "#b4232a"')],
    [
      "waiting screen",
      storyText(
        "Body",
        'brand: off\nwaitingScreen:\n  source: |\n    <span style="color: #123456">x</span>',
      ),
    ],
    ["a wrong line", storyText(span("color: #f00"), "brand: nope")],
    ["unreadable", "---\ntitle: [\n---\n\n--- {#s-a}\ncolor #b4232a\n"],
  ];
  let found = 0;
  for (const [name, text] of texts) {
    const server = brandFacts("story", text).colourValues;
    const { colours } = ui.brandOfText(text, "story");
    assert.deepEqual(colours.slice(0, 20), [...server], name);
    found += server.length;
    // What the way back says is what the server's refusal would say.
    if (name === "many")
      assert.equal(ui.brandChange(text, "story", false).held.more, true);
  }
  assert.ok(found > 40, `${found} colours`);
});

test("an on-brand story is not counted", () => {
  const text = storyText('<span style="color: #f00">word</span>');
  assert.deepEqual(ui.brandOfText(text, "story").colours, []);
});

test("a colour in a story's wrong brand line does not hold up the way back", () => {
  const text = storyText("Plain words.", 'brand: "#ffffff"');
  const change = ui.brandChange(text, "story", false);
  assert.equal(change.next, storyText("Plain words."));
  assert.deepEqual(brandFacts("story", change.next).colourValues, []);
  // One in the body still does.
  const body = storyText(
    '<span style="color: #f00">word</span>',
    'brand: "#ffffff"',
  );
  assert.deepEqual(ui.brandChange(body, "story", false).held.values, ["#f00"]);
});

const view = (props) =>
  renderToStaticMarkup(
    h(ui.BrandSwitchView, {
      kind: "diagram",
      system: "Acme",
      state: "off",
      problem: null,
      canChange: true,
      reason: null,
      status: null,
      blocked: null,
      whatToDo: true,
      onToggle() {},
      ...props,
    }),
  );

test("the switch is named after the system and says dark mode keeps the colour", () => {
  const html = view({});
  assert.match(
    html,
    /role="switch"[^>]*aria-checked="true"|aria-checked="true"/,
  );
  assert.match(html, /Allow colours outside Acme/);
  assert.match(html, /does not change in dark mode/);
  assert.equal(html.match(/role="status"/g).length, 1);
});

test("without the right to change it there are words and no switch", () => {
  const html = view({ canChange: false, reason: "Only editors can." });
  assert.doesNotMatch(html, /role="switch"/);
  assert.match(html, /This diagram is off brand/);
  assert.match(html, /Only editors can\./);
});

test("the values left are shown as text, never as a style", () => {
  const html = view({
    blocked: { values: ['red;x:"<img src=x>'], more: true },
  });
  assert.match(html, /<code>red;x:&quot;&lt;img src=x&gt;<\/code>/);
  assert.match(html, /and more/);
  assert.doesNotMatch(html, /<img|style="[^"]*red/);
  assert.match(html, /switch again/);
});

test("the save's state is said in the switch's words", () => {
  assert.equal(ui.brandSaveWords({ kind: "saving" }), "Saving…");
  assert.equal(ui.brandSaveWords({ kind: "saved" }), "Saved.");
  assert.match(
    ui.brandSaveWords({ kind: "conflict" }),
    /someone else saved.*Your choice is kept/,
  );
  assert.equal(
    ui.brandSaveWords({ kind: "failed", message: "Offline." }),
    "Not saved. Offline.",
  );
});

test("the server's refusal names the colours left", () => {
  const body = ui.parseErrorBody({
    error: "Refused.",
    code: "invalid-request",
    requestId: uuid(1),
    rule: "brand-colours-left",
    brandColours: { values: ["#b4232a", "teal"], more: true },
  });
  assert.deepEqual(body.brandColours, {
    values: ["#b4232a", "teal"],
    more: true,
  });
  const error = new ui.ManagedApiError(
    400,
    body.code,
    body.error,
    body.requestId,
    [],
    body.rule,
    null,
    null,
    [],
    null,
    body.brandColours,
  );
  const message = ui.managedErrorMessage(error);
  assert.match(message, /"#b4232a", "teal", and more\./);
  assert.equal(ui.isColoursLeft(message), true);
  assert.equal(ui.isColoursLeft("Something else."), false);
  const line = ui.parseErrorBody({
    error: 'Write "brand: off" at the top level.',
    code: "invalid-request",
    requestId: uuid(2),
    rule: "brand-line-invalid",
  });
  assert.equal(line.rule, "brand-line-invalid");
});

test("the refusal's sentence stays short, whatever the server names", () => {
  const message = ui.managedErrorMessage(
    new ui.ManagedApiError(
      400,
      "invalid-request",
      "Refused.",
      null,
      [],
      "brand-colours-left",
      null,
      null,
      [],
      null,
      {
        values: Array.from({ length: 20 }, (_, i) => `${i}-${"x".repeat(117)}`),
        more: false,
      },
    ),
  );
  assert.ok(message.length < 320, String(message.length));
  assert.equal(message.match(/"[^"]*"/g).length, 3);
  assert.match(message, /"0-x{38}…", "1-x{38}…", "2-x{38}…", and more\./);
  assert.doesNotMatch(message, /switch/);
});

test("every comment of the brand line is kept", () => {
  for (const line of [
    "brand: # why\n  off\n",
    "brand:\n  # why\n  off\n",
    "brand: >- # why\n  off\n",
    "brand: &b # why\n  off\n",
    "brand: [a, # why\n  b] # two\n",
  ])
    for (const off of [true, false]) {
      const next = ui.setBrandLine(
        `diagram: "1"\n${line}title: A\n`,
        "diagram",
        off,
      );
      assert.ok(next?.includes("# why"), `${off} ${line}: ${next}`);
      assert.equal(next.includes("# two"), line.includes("# two"), next);
    }
  // A "#" inside a value is no comment.
  assert.equal(
    ui.setBrandLine('diagram: "1"\nbrand: "a # b"\n', "diagram", false),
    'diagram: "1"\n',
  );
});

test("a byte order mark stays in front", () => {
  const bom = "\uFEFF";
  assert.equal(
    ui.setBrandLine(`${bom}title: A\ndiagram: "1"\n`, "diagram", true),
    `${bom}title: A\ndiagram: "1"\nbrand: off\n`,
  );
  assert.equal(
    ui.setBrandLine(`${bom}brand: off\ndiagram: "1"\n`, "diagram", false),
    `${bom}diagram: "1"\n`,
  );
  assert.equal(
    ui.setBrandLine(`${bom}nodes: []\n`, "diagram", true),
    `${bom}brand: off\nnodes: []\n`,
  );
  assert.equal(
    ui.setBrandLine(`${bom}---\nbrand: off\n---\n`, "doc", false),
    `${bom}---\n---\n`,
  );
});

test("the source editor completes brand in every diagram version", () => {
  const keys = (text) =>
    ui.schemasAt([], text).flatMap((s) => Object.keys(s.properties ?? {}));
  assert.ok(keys('diagram: "2"\n').includes("brand"));
  assert.ok(keys('diagram: "1"\n').includes("brand"));
  assert.ok(keys('diagram: "0"\n').includes("brand"));
});

const badges = (text) => {
  const document = documentBody({ id: uuid(610), kind: "diagram" });
  const path = ui.managedPath(document.id);
  const head = revision({
    id: document.headRevisionId,
    documentId: document.id,
  });
  ui.managedDocumentActions.show({
    path,
    document,
    head,
    permissions: { ...managedSession().permissions, edit: true },
    settled: true,
  });
  ui.managedEditing().store.set({
    documentId: document.id,
    loaded: { document, etag: '"e"', head: { ...head, yaml: text } },
    savedText: text,
    status: { kind: "saved" },
  });
  ui.diagramStore.set({ path, text, loadedText: text });
  return renderToStaticMarkup(h(ui.ManagedDocumentBadges, { path }));
};

test("the header says off brand in one chip, and nothing new on brand", () => {
  const off = badges('diagram: "1"\nbrand: off\ntheme: midnight\n');
  assert.match(off, /data-slot="off-brand-badge"[^>]*>midnight · off brand</);
  assert.doesNotMatch(off, /design-chosen-badge/);
  const on = badges('diagram: "1"\ntheme: midnight\n');
  assert.doesNotMatch(on, /off-brand-badge|off brand/);
  assert.match(on, /design-chosen-badge/);
});
