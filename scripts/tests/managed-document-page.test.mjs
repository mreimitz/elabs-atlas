/**
 * DG-136 step 6: the Document page of a Markdown document (kind `doc`). Its text goes through
 * the managed editing session byte for byte (no `flowOnSave`, no version rewriting, no
 * reference pins) in a text store of its own; YAML kinds keep today's save rules exactly;
 * the page chooses the Markdown workspace for `doc` alone; and its preview renders through
 * the safe Markdown renderer (no raw HTML, no script, no media fetch). Driven through the real
 * managed client over a scripted fetch; every save body is checked against
 * schema/managed-api.v1.json. No network, no server, no browser.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { packFixturesPath } from "./helpers/dialect-fixtures.mjs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { ASSET_KINDS } from "../../server/managed/asset-kinds.mjs";
import {
  EMBED_CONTAINERS,
  EMBED_LEAVES,
} from "../../server/managed/story-source.mjs";
import {
  CSRF,
  documentBody,
  managedValidator,
  respond,
  revision,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { createManagedClient } = await load("src/managed/client.ts");
const {
  createManagedEditing,
  managedPath,
  maxSourceBytes,
  saveCodec,
  sourceFormat,
  EDITING_LABELS,
} = await load("src/managed/editing/managed-editing.ts");
const { workspaceFor, diagnosticIssues, MarkdownPreview } = await load(
  "src/managed/markdown-document-workspace.tsx",
);

const DELAY = 800;
const KINDS = ["diagram", "component", "catalog-entry", "doc"];

/** A stored diagram written before DG-122 (as managed-flow-on-save.test.mjs pins it). */
const LEGACY = `diagram: "2"
title: Flow
direction: LR
zones:
  - id: outer
    title: Outer
    owner: customer
    direction: TB # keep this comment
    children:
      - { id: a, title: A }
      - { id: b, title: B }
flows:
  - a -> b
`;
const CONVERTED = LEGACY.replace("direction: TB #", "flow: across #");
const BROKEN = 'diagram: "1"\ntitle: [unclosed\n';

/** A Markdown document with a byte order mark, CRLF line ends and trailing spaces. */
const MARKDOWN =
  "﻿---\r\ntitle: Runbook\r\n---\r\n# Runbook  \r\n\r\n- step one   \r\n- step two\t\r\n";
const EDITED = MARKDOWN.replace(
  "- step two\t\r\n",
  "- step two\t\r\n- three  \r\n",
);

/** A text store as an editor would drive it. */
function fakeText() {
  let state = { text: "", path: null };
  const listeners = new Set();
  const log = [];
  const emit = () => listeners.forEach((listener) => listener());
  return {
    log,
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load(text, path) {
      state = { text, path };
      log.push(["load", path]);
      emit();
    },
    markPersisted(text) {
      log.push(["persisted", text]);
    },
    replace(text) {
      state = { ...state, text };
      log.push(["replace", text]);
      emit();
    },
    rewrite(text) {
      state = { ...state, text };
      log.push(["replace", text]);
      emit();
    },
    flush: () => true,
    type(text) {
      state = { ...state, text };
      emit();
    },
  };
}

function manualTimers() {
  const pending = new Map();
  let next = 0;
  return {
    set(callback, ms) {
      pending.set(++next, { callback, ms });
      return next;
    },
    clear(handle) {
      pending.delete(handle);
    },
    fire() {
      const due = [...pending.values()];
      pending.clear();
      for (const t of due) t.callback();
    },
  };
}

/** One document of `kind` on a scripted server that accepts every save. */
function setup({ kind, yaml, visibility = "shared" }) {
  const head = revision({ yaml });
  const document = documentBody({ kind, visibility, headRevisionId: head.id });
  head.documentId = document.id;
  const server = { document, head, etag: '"doc-1"' };
  const saves = [];
  const pinLookups = [];
  const fetcher = async (input, init = {}) => {
    const method = init.method ?? "GET";
    const url = String(input);
    if (method === "GET" && url === "/api/auth/csrf")
      return respond(200, { token: CSRF });
    if (
      method === "POST" &&
      url === `/api/v1/documents/${document.id}/revisions`
    ) {
      const body = JSON.parse(init.body);
      saves.push({ body, headers: new Headers(init.headers ?? {}) });
      const saved = revision({
        documentId: document.id,
        parentRevisionId: server.head.id,
        yaml: body.yaml,
        schemaVersion: body.schemaVersion,
      });
      server.head = saved;
      server.etag = `"doc-${saves.length + 1}"`;
      return respond(201, saved, { ETag: server.etag });
    }
    throw new Error(`unexpected request ${method} ${url}`);
  };
  const client = createManagedClient(fetcher);
  const text = fakeText();
  const markdown = fakeText();
  const timers = manualTimers();
  const editing = createManagedEditing({
    client: () => client,
    text,
    markdown,
    delayMs: DELAY,
    timers,
    addedPins: async (typed) => {
      pinLookups.push(typed);
      return [];
    },
  });
  editing.open({ document, etag: server.etag, head });
  return { editing, text, markdown, timers, saves, pinLookups, document };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
async function flush(editing) {
  for (let i = 0; i < 10; i++) await settle();
  await editing.saveNow().catch(() => {});
}

test("a doc opens in its own text store; the diagram store is never loaded", () => {
  const { editing, text, markdown, document } = setup({
    kind: "doc",
    yaml: MARKDOWN,
  });
  assert.deepEqual(markdown.get(), {
    text: MARKDOWN,
    path: managedPath(document.id),
  });
  assert.deepEqual(text.log, [], "the YAML text store is untouched");
  assert.deepEqual(text.get(), { text: "", path: null });
  assert.equal(editing.heldText(), markdown);
  assert.deepEqual(editing.store.get().status, { kind: "saved" });
  assert.equal(editing.dirty(), false);
});

/** The text without the heading ids a save added (DG-137). */
const withoutIds = (text) => text.replace(/ \{#s-[a-z0-9]+\}/g, "");

test("a doc's text round-trips byte for byte through edit and autosave, apart from heading ids", async () => {
  const { editing, markdown, text, timers, saves, pinLookups } = setup({
    kind: "doc",
    yaml: MARKDOWN,
  });
  markdown.type(EDITED);
  assert.equal(editing.store.get().status.kind, "pending");
  assert.equal(editing.dirty(), true);
  timers.fire();
  await flush(editing);
  assert.equal(saves.length, 1);
  const [{ body, headers }] = saves;
  assert.equal(managedValidator("SaveRevision")(body), true);
  assert.equal(headers.get("If-Match"), '"doc-1"');
  assert.equal(
    withoutIds(body.yaml),
    EDITED,
    "CRLF, BOM and trailing spaces kept; only heading ids added",
  );
  assert.match(body.yaml, /# Runbook \{#s-[a-z0-9]+\} {2}\r\n/);
  assert.equal(body.yaml.charCodeAt(0), 0xfeff);
  assert.equal(body.schemaVersion, "1");
  assert.equal(Object.hasOwn(body, "addedDependencySelections"), false);
  assert.deepEqual(pinLookups, [], "no reference pins are looked for");
  assert.deepEqual(editing.store.get().status, { kind: "saved" });
  assert.equal(editing.store.get().savedText, body.yaml);
  // The editor took the sent text (with the ids) as one edit before the request.
  assert.equal(markdown.get().text, body.yaml);
  assert.equal(markdown.log.filter(([step]) => step === "replace").length, 1);
  assert.deepEqual(text.log, []);
});

// The long story these cases edit: the active pack's pilot story where it ships one (26 `#` lines),
// else the base concept story (10 `#` lines). Both have an `s-value` scene.
const PACK_PILOT = packFixturesPath("presentations/pilot-ai-analysis.md");
const HAS_PILOT = existsSync(PACK_PILOT);
const STORY = HAS_PILOT
  ? relative(root, PACK_PILOT)
  : "tests/fixtures/stories/concept-data-to-decisions.md";

// The active pack's shipped story design (its YAML comments start with `#`) when it ships one,
// else a short design written the same way.
const PACK_DESIGN = join(
  packFixturesPath(),
  "../../workspace/templates/corporate.story-template.yaml",
);
const STORY_DESIGN = existsSync(PACK_DESIGN)
  ? relative(root, PACK_DESIGN)
  : {
      text: [
        "# A story design: the brand of every story that names it.",
        "# Each region below is one zone of the slide frame.",
        "template: corporate",
        "name: Corporate",
        "# Colours",
        "tokens:",
        "  # The page and its ink",
        '  surface: "#ffffff"',
        '  ink: "#1a1a1a"',
        "",
      ].join("\n"),
    };

// RS-32 identity contract §3: "The pass gives a `{#p-…}` to every container (`:::name`) or leaf
// (`::name`) directive without an id, except: `box` (its own prefix), the embeds (`EMBED_LEAVES`,
// `EMBED_CONTAINERS`), and `slot`, `notes`, `internal`, `guidance`, `incremental`." The fixture
// stories predate it, so the cases below first bring a story to its fully identified form the
// way a save does, and check that this first pass changed nothing but those ids.
const NOT_PRIMITIVES = new Set([
  "box",
  "slot",
  "notes",
  "internal",
  "guidance",
  "incremental",
  ...EMBED_LEAVES,
  ...EMBED_CONTAINERS,
]);
/** The primitive directive lines of `source` without an id, read line by line (not the pass). */
function untaggedPrimitives(source) {
  let fence = false;
  let notes = false;
  let count = 0;
  for (const line of source.split(/\r?\n/)) {
    if (/^ {0,3}(```|~~~)/.test(line)) fence = !fence;
    if (fence) continue;
    if (notes) {
      if (/^ {0,3}::[ \t]*$/.test(line)) notes = false;
      continue;
    }
    if (/^ {0,3}::notes[ \t]*$/.test(line)) {
      notes = true;
      continue;
    }
    const directive =
      /^ {0,3}:::?([A-Za-z][A-Za-z0-9-]*)[ \t]*(\{.*\})?[ \t]*$/.exec(line);
    if (!directive || NOT_PRIMITIVES.has(directive[1])) continue;
    if (directive[2] && /^\{#|\s#/.test(directive[2])) continue;
    count++;
  }
  return count;
}
/**
 * `source` as its first save stores it (the real codec), asserting that this pass only gave
 * each primitive without an id a `p-` id: removing exactly the new `#p-xxx ` / `{#p-xxx}`
 * tokens gives back the original bytes.
 */
function identified(source) {
  const once = saveCodec("story").prepare(source, source);
  const had = new Set(source.match(/#p-[a-z0-9]+/g) ?? []);
  const added = (once.match(/#p-[a-z0-9]+/g) ?? []).filter(
    (token) => !had.has(token),
  );
  assert.equal(
    added.length,
    untaggedPrimitives(source),
    "the first save gives every primitive without an id its p- id",
  );
  let stripped = once;
  for (const token of added)
    stripped = stripped.replace(`${token} `, "").replace(`{${token}}`, "");
  assert.equal(stripped, source, "the first save changed nothing but p- ids");
  return once;
}

// DG-225: "typing in the title rewrites only the `#` line". The pilot story has 26 `#` lines and
// the brand template's YAML comments start with `#`; a save keeps every one of them as written.
for (const [kind, file, edit] of [
  [
    "story",
    STORY,
    (source) =>
      // The story's title: its first `#` line.
      source.replace(/^(# .+)\n/m, "$1 now\n"),
  ],
  [
    "story-template",
    STORY_DESIGN,
    (source) => source.replace("template: corporate", "template: corporate2"),
  ],
])
  test(`a ${kind}'s save stores the typed text, with no heading ids added`, async () => {
    const read =
      typeof file === "string"
        ? readFileSync(join(root, file), "utf8")
        : file.text;
    // A story is first stored fully identified (contract §3, above); a design has no id pass.
    const source = kind === "story" ? identified(read) : read;
    const { editing, markdown, timers, saves } = setup({ kind, yaml: source });
    const typed = edit(source);
    assert.notEqual(typed, source, "the edit applies to the fixture");
    markdown.type(typed);
    timers.fire();
    await flush(editing);
    assert.equal(saves.length, 1);
    assert.equal(saves[0].body.yaml, typed);
    assert.equal(
      markdown.get().text,
      typed,
      "the editor's text stays as typed",
    );
    assert.equal(editing.store.get().savedText, typed);
  });

// DG-225, DG-287: the documented id passes run on a story's save, through the real codec.
const NEW_SLIDE_ID = /^--- \{#(s-[a-z0-9]+)\}$/m;
const STORY_FRONT = "---\nkind: customer-pitch\ntitle: A story\n---\n";
const fixture = (path) => readFileSync(join(root, path), "utf8");
/** The story the hosted walk edits: the pilot with a box slide, 28 `#` lines (ids as typed). */
function pilotWithBoxes() {
  const pilot = fixture(STORY);
  const box = fixture("tests/fixtures/story-player/box-slide.md");
  const boxes = box
    .slice(box.indexOf("--- {#s-layer"))
    .replace("--- {#s-layer", "--- {#s-boxes");
  const at = pilot.indexOf("--- {#s-value");
  return `${pilot.slice(0, at)}${boxes}\n${pilot.slice(at)}`;
}
/** Every three-character id of a prefix: a new id that avoids them all has four. */
function everyShortId(prefix) {
  const base36 = "0123456789abcdefghijklmnopqrstuvwxyz";
  const ids = [];
  for (const a of base36)
    for (const b of base36)
      for (const c of base36) ids.push(`${prefix}${a}${b}${c}`);
  return ids;
}

test("a hand-typed scene gets its id on its separator through the save, and the editor takes it", async () => {
  const source = identified(fixture(STORY));
  const { editing, markdown, timers, saves } = setup({
    kind: "story",
    yaml: source,
  });
  const typed = `${source}\n---\n# A new scene\n## Its subtitle\n\nSome text.\n`;
  markdown.type(typed);
  assert.equal(editing.dirty(), true);
  timers.fire();
  await flush(editing);
  assert.equal(saves.length, 1, "one save; the ids do not cause another");
  const sent = saves[0].body.yaml;
  const [line] = sent.slice(source.length).match(NEW_SLIDE_ID);
  assert.equal(
    sent,
    `${source}\n${line}\n# A new scene\n## Its subtitle\n\nSome text.\n`,
    "only the separator changed: no id on the title or subtitle, none elsewhere",
  );
  assert.equal(markdown.get().text, sent, "the editor shows the sent text");
  assert.equal(
    markdown.log.filter(([step]) => step === "replace").length,
    1,
    "taken once, through rewrite",
  );
  assert.equal(editing.store.get().savedText, sent);
  assert.equal(editing.dirty(), false);
  assert.equal(
    saveCodec("story").prepare(sent, sent),
    sent,
    "a second prepare adds nothing",
  );
  markdown.type(`${sent}x`);
  timers.fire();
  await flush(editing);
  assert.equal(
    saves[1]?.body.yaml,
    `${sent}x`,
    "typing after the stamp keeps the id",
  );
});

test("a story's content heading gets an id, its title and subtitle never", () => {
  const typed = `${STORY_FRONT}--- {#s-one}\n# Title\n## Subtitle\n\n### A content heading\n`;
  assert.match(
    saveCodec("story").prepare(typed, typed),
    /^# Title\n## Subtitle\n\n### A content heading \{#h-[a-z0-9]+\}\n$/m,
  );
});

test("a fully identified story comes back byte for byte", () => {
  const { prepare } = saveCodec("story");
  // Fully identified: every primitive holds its p- id (contract §3), as a first save leaves it.
  const pilot = identified(fixture(STORY));
  const walked = identified(pilotWithBoxes());
  // The box slide's two cards have no id, so the first save above did give p- ids.
  assert.ok(untaggedPrimitives(pilotWithBoxes()) >= 2);
  assert.equal(
    walked.split("\n").filter((line) => line.startsWith("#")).length,
    HAS_PILOT ? 28 : 12,
    "the case one title edit stamped in full",
  );
  for (const source of [
    pilot,
    walked,
    identified(fixture("tests/fixtures/stories/concept-data-to-decisions.md")),
    identified(fixture("tests/fixtures/stories/minimal-mixed.md")),
    identified(fixture(STORY).replace(/\n/g, "\r\n")),
  ]) {
    assert.equal(prepare(source), source);
    assert.equal(prepare(source, pilot), source);
  }
});

test("a section, connection and route typed in the envelope get their id lines", () => {
  const typed = [
    "---",
    "kind: customer-pitch",
    "story:",
    "  scenes:",
    "    - { id: s-one, type: slide }",
    "    - { id: s-two, type: slide }",
    "    - type: diagram",
    "      title: The architecture",
    "      ref: atlas:diagrams/ai-stack",
    "  sections:",
    "    - title: Part one",
    "      members: [s-one]",
    "  connections:",
    "    - from: s-one",
    "      to: s-two",
    "      meaning: continue",
    "    - { from: s-two, to: s-one, meaning: back }",
    "  routes:",
    "    - title: Main",
    "      default: true",
    "      stops: [s-one, s-two]",
    "---",
    "--- {#s-one}",
    "# One",
    "--- {#s-two}",
    "# Two",
    "",
  ].join("\n");
  const prepared = saveCodec("story").prepare(typed, typed);
  const wanted = (prefix) => new RegExp(`id: ${prefix}[a-z0-9]+`, "g");
  assert.equal(prepared.match(wanted("sc-")).length, 1, "the diagram scene");
  assert.equal(prepared.match(wanted("se-")).length, 1, "the section");
  assert.equal(prepared.match(wanted("cn-")).length, 2, "both connections");
  assert.equal(prepared.match(wanted("rt-")).length, 1, "the route");
  assert.match(prepared, /- title: Part one\n {6}id: se-[a-z0-9]+\n/);
  assert.match(prepared, /- title: Main\n {6}id: rt-[a-z0-9]+\n/);
  assert.equal(
    prepared
      .replace(/^ +id: (?:sc|se|cn|rt)-[a-z0-9]+\n/gm, "")
      .replace(/, id: cn-[a-z0-9]+/, ""),
    typed,
    "every other byte stays",
  );
  assert.equal(saveCodec("story").prepare(prepared, prepared), prepared);
});

for (const [what, head, typed, pattern] of [
  [
    "a slide's",
    `${STORY_FRONT}${everyShortId("s-")
      .map((id) => `--- {#${id}}\n# A\n`)
      .join("")}`,
    `${STORY_FRONT}---\n# New\n`,
    /^--- \{#s-([a-z0-9]+)\}$/m,
  ],
  [
    "a slide scene entry's",
    `---\nkind: k\nstory:\n  scenes:\n${everyShortId("s-")
      .map((id) => `    - { id: ${id}, type: slide }\n`)
      .join("")}---\n--- {#s-only}\n# A\n`,
    `${STORY_FRONT}---\n# New\n`,
    /^--- \{#s-([a-z0-9]+)\}$/m,
  ],
  [
    "a section's",
    `---\nkind: k\nstory:\n  sections:\n${everyShortId("se-")
      .map((id) => `    - { id: ${id}, title: A }\n`)
      .join("")}---\n--- {#s-only}\n# A\n`,
    "---\nkind: k\nstory:\n  sections:\n    - title: New\n---\n--- {#s-only}\n# A\n",
    /id: se-([a-z0-9]+)/,
  ],
])
  test(`a new id never takes ${what} id the server's text has`, () => {
    const prepared = saveCodec("story").prepare(typed, head);
    assert.equal(
      prepared.match(pattern)?.[1].length,
      4,
      "every three-character id is the head's, so the new id has four",
    );
  });

test("a new slide id never takes one a typed slide scene entry holds", () => {
  const typed = `---\nkind: k\nstory:\n  scenes:\n${everyShortId("s-")
    .map((id) => `    - { id: ${id}, type: slide }\n`)
    .join("")}---\n--- {#s-only}\n# A\n---\n# New\n`;
  assert.equal(
    saveCodec("story")
      .prepare(typed)
      .match(/^--- \{#s-([a-z0-9]+)\}$/gm)?.[1].length,
    "--- {#s-}".length + 4,
    "every three-character id is taken by the text itself, so the new id has four",
  );
});

for (const [what, front] of [
  ["an alias", "kind: k\nnote: &n one\nstory:\n  note: *n\n  scenes:\n"],
  ["front matter that does not parse", "kind: [k\nstory:\n  scenes:\n"],
])
  test(`a new id never takes an id of a server's text with ${what} in its envelope`, () => {
    const head = `---\n${front}${everyShortId("s-")
      .map((id) => `    - { id: ${id}, type: slide }\n`)
      .join("")}---\n--- {#s-only}\n# A\n`;
    const prepared = saveCodec("story").prepare(
      `${STORY_FRONT}--- {#s-only}\n# A\n---\n# New\n`,
      head,
    );
    assert.equal(
      prepared.match(/^--- \{#s-([a-z0-9]+)\}$/gm)?.[1].length,
      "--- {#s-}".length + 4,
      "every three-character id is the head's, so the new id has four",
    );
  });

test("a story that opens without a separator gets one in its own line ending", () => {
  for (const eol of ["\r\n", "\n"]) {
    const prepared = saveCodec("story").prepare(
      `---${eol}kind: k${eol}---${eol}# Title${eol}${eol}body${eol}`,
    );
    assert.match(
      prepared,
      new RegExp(`^--- \\{#s-[a-z0-9]+\\}${eol}# Title${eol}`, "m"),
    );
    assert.equal(
      prepared.split("\n").length,
      `---${eol}kind: k${eol}---${eol}# Title${eol}${eol}body${eol}`.split("\n")
        .length + 1,
      "one line added",
    );
    if (eol === "\r\n")
      assert.doesNotMatch(prepared, /[^\r]\n/, "no bare line feed");
  }
});

for (const [what, typed] of [
  [
    "front matter that does not parse",
    "---\nkind: [a\n---\n--- {#s-a}\n# T\n---\n# New\n",
  ],
  ["front matter still being typed", "---\nkind: a\n--- {#s-a}\n# T\n"],
  ["front matter that is not a map", "---\n- a\n---\n---\n# New\n"],
  ["no front matter", "# T\n\nbody\n---\n# New\n"],
])
  test(`a story with ${what} is saved exactly as typed`, async () => {
    const { prepare } = saveCodec("story");
    assert.equal(prepare(typed), typed);
    const { editing, markdown, timers, saves } = setup({
      kind: "story",
      yaml: `${STORY_FRONT}--- {#s-a}\n# T\n`,
    });
    markdown.type(typed);
    timers.fire();
    await flush(editing);
    assert.equal(saves[0]?.body.yaml, typed);
  });

test("a separator whose attributes do not parse stays its author's", () => {
  const prepared = saveCodec("story").prepare(
    `${STORY_FRONT}--- {=}\n# Broken\n---\n# New\n`,
  );
  assert.match(
    prepared,
    /^--- \{=\}\n# Broken\n--- \{#s-[a-z0-9]+\}\n# New\n$/m,
  );
});

test("an unedited older story without ids is not dirty and saves nothing", async () => {
  const older = `${STORY_FRONT}---\n# A scene without an id\n`;
  const { editing, markdown, timers, saves } = setup({
    kind: "story",
    yaml: older,
  });
  assert.match(saveCodec("story").prepare(older, older), NEW_SLIDE_ID);
  assert.equal(editing.dirty(), false);
  assert.equal(editing.store.get().status.kind, "saved");
  timers.fire();
  await flush(editing);
  assert.deepEqual(saves, [], "opening never writes the ids");
  assert.equal(markdown.get().text, older);
});

test("an undo in the source editor keeps its text, and its save's ids fix once", async () => {
  const head = `${STORY_FRONT}--- {#s-a}\n# T\n`;
  const { editing, markdown, timers, saves } = setup({
    kind: "story",
    yaml: head,
  });
  markdown.undone = () => true;
  const undone = `${head}---\n# New\n`;
  markdown.type(undone);
  timers.fire();
  await flush(editing);
  assert.equal(saves.length, 1);
  assert.match(saves[0].body.yaml.slice(head.length), NEW_SLIDE_ID);
  assert.equal(markdown.get().text, undone, "the undone text stays shown");
  assert.equal(editing.dirty(), false, "the sent ids count for the shown text");
  await editing.saveNow();
  assert.equal(saves.length, 1, "nothing saves again, no new random ids");
});

test("a doc that reads like legacy YAML is still stored exactly, at schema version 1", async () => {
  const { editing, markdown, timers, saves } = setup({
    kind: "doc",
    yaml: MARKDOWN,
  });
  markdown.type(LEGACY);
  timers.fire();
  await flush(editing);
  assert.equal(saves[0].body.yaml, LEGACY, "no flowOnSave for Markdown");
  assert.equal(saves[0].body.schemaVersion, "1", "no declared-version rewrite");
});

test("a shared doc is not refused on the client for text that is not YAML", async () => {
  const { editing, markdown, timers, saves } = setup({
    kind: "doc",
    yaml: MARKDOWN,
  });
  markdown.type(BROKEN);
  timers.fire();
  await flush(editing);
  assert.equal(saves.length, 1);
  assert.equal(saves[0].body.yaml, BROKEN);
});

test("a diagram keeps today's save rules (pinned outputs)", async () => {
  const { editing, text, markdown, timers, saves, pinLookups } = setup({
    kind: "diagram",
    yaml: CONVERTED.replace("title: Flow", "title: Start"),
  });
  assert.deepEqual(markdown.log, [], "the Markdown store is untouched");
  text.type(LEGACY);
  timers.fire();
  await flush(editing);
  assert.equal(saves.length, 1);
  assert.equal(managedValidator("SaveRevision")(saves[0].body), true);
  assert.equal(saves[0].body.yaml, CONVERTED, "flowOnSave still converts");
  assert.equal(
    saves[0].body.schemaVersion,
    "2",
    "the declared version is sent",
  );
  assert.deepEqual(pinLookups, [CONVERTED], "new references are still pinned");
  // The editor shows exactly what was stored.
  assert.equal(text.get().text, CONVERTED);
  assert.equal(editing.heldText(), text);
});

test("the save codec per kind", () => {
  for (const kind of ["diagram", "component", "catalog-entry"]) {
    const codec = saveCodec(kind);
    assert.equal(codec.stored(LEGACY), CONVERTED, kind);
    assert.equal(codec.schemaVersion(LEGACY, { schemaVersion: "1" }), "2");
    assert.equal(codec.sharedRefusal(BROKEN), EDITING_LABELS.yamlBroken);
    assert.equal(codec.pins, true);
  }
  const doc = saveCodec("doc");
  for (const sample of [LEGACY, MARKDOWN, BROKEN, "", "a  \r\n"])
    assert.equal(doc.stored(sample), sample);
  assert.equal(doc.schemaVersion(LEGACY, { schemaVersion: "7" }), "1");
  assert.equal(doc.sharedRefusal(BROKEN), null);
  assert.equal(doc.pins, false);
  for (const kind of ["story", "story-template"]) {
    const codec = saveCodec(kind);
    for (const sample of [LEGACY, MARKDOWN, BROKEN, "", "a  \r\n"])
      assert.equal(codec.stored(sample), sample, kind);
    assert.equal(codec.schemaVersion(LEGACY, { schemaVersion: "7" }), "1");
    assert.equal(codec.sharedRefusal(BROKEN), null);
    assert.equal(codec.pins, false);
  }
  const idLess = "---\nkind: k\n---\n---\n# New\n";
  assert.equal(saveCodec("story-template").prepare(idLess, idLess), idLess);
  assert.notEqual(saveCodec("story").prepare(idLess, idLess), idLess);
});

// DG-533: a whiteboard's text is kept exactly as stored: no diagram pass, no ids, no pins.
test("a whiteboard is held as plain text and stored byte for byte", () => {
  assert.equal(sourceFormat("whiteboard"), "descriptor");
  const codec = saveCodec("whiteboard");
  const board =
    "# kept\ntitle: Ingest review\nwhiteboard: 1\nobjects: [] # also kept\n";
  for (const sample of [board, "", "a  \r\n"]) {
    assert.equal(codec.stored(sample), sample);
    assert.equal(codec.prepare(sample, sample), sample);
  }
  assert.equal(codec.pins, false);
});

// DG-554: a chart's text is kept exactly as stored: no diagram pass, no ids, no pins.
test("a chart is held as plain text and stored byte for byte", () => {
  assert.equal(sourceFormat("chart"), "descriptor");
  const codec = saveCodec("chart");
  const chart = "# kept\nchart: 1\ntitle: On-time delivery # also kept\n";
  for (const sample of [chart, "", "a  \r\n"]) {
    assert.equal(codec.stored(sample), sample);
    assert.equal(codec.prepare(sample, sample), sample);
  }
  assert.equal(codec.pins, false);
});

test("page selection: doc chooses the Markdown workspace, every YAML kind today's view", () => {
  assert.deepEqual(
    Object.fromEntries(KINDS.map((kind) => [kind, workspaceFor(kind)])),
    {
      diagram: "diagram",
      component: "diagram",
      "catalog-entry": "diagram",
      doc: "markdown",
    },
  );
});

test("the client's source format and size limit follow the server's kind registry", () => {
  assert.deepEqual(
    ASSET_KINDS.map((kind) => kind.id).sort(),
    // DG-145: an Image asset is a YAML descriptor of at most 8,000 bytes.
    // DG-221: a Presentation and a brand template are held as plain text.
    // DG-260: a Project's profile is a YAML descriptor of at most 16,000 bytes.
    // DG-256: a Product's profile likewise (RS-22 §4).
    // DG-320: a theme and a document design are YAML sources (RS-27 §3.6).
    [
      ...KINDS,
      "image",
      "story",
      "story-template",
      "project",
      "product",
      "theme",
      "document-design",
      // DG-533: a whiteboard is a YAML board held as plain text, read by the board view only.
      "whiteboard",
      // DG-554: a chart is a YAML source held as plain text, drawn by the chart sheet only.
      "chart",
      // DG-547: a theme package is a YAML source held as plain text.
      "design-package",
      // DG-584: a table keeps its rows in a row store and is its own asset kind.
      "table",
      // DG-587: a workbook holds tables that belong together; its text is plain text too.
      "workbook",
      // DG-590: a form is plain text here; nothing opens one yet.
      "form",
    ].sort(),
  );
  // DG-326: both design kinds are held as plain text, so a draft saves exactly what was typed
  // rather than through the diagram or story codecs.
  assert.equal(sourceFormat("theme"), "descriptor");
  assert.equal(sourceFormat("document-design"), "descriptor");
  for (const kind of ASSET_KINDS) {
    assert.equal(
      sourceFormat(kind.id),
      kind.format === "markdown" ||
        kind.format === "story" ||
        kind.format === "story-template"
        ? "markdown"
        : kind.format === "image-descriptor" ||
            kind.format === "profile-descriptor" ||
            kind.id === "theme" ||
            kind.id === "document-design" ||
            kind.id === "whiteboard" ||
            kind.id === "chart" ||
            kind.id === "design-package" ||
            kind.id === "workbook" ||
            kind.id === "form"
          ? "descriptor"
          : "yaml",
      kind.id,
    );
    assert.equal(maxSourceBytes(kind.id), kind.maxBytes, kind.id);
  }
});

test("server diagnostics point at lines and columns like a compile's issues", () => {
  const text = "---\ntitle: [x\n---\n# A\n";
  const [issue] = diagnosticIssues(
    [
      {
        severity: "error",
        message: "Front matter must be a YAML mapping.",
        code: "front-matter-invalid",
        range: [4, 13],
      },
    ],
    text,
  );
  assert.equal(issue.severity, "error");
  assert.equal(issue.code, "front-matter-invalid");
  assert.deepEqual(issue.range.start, { line: 2, col: 1 });
  assert.deepEqual(issue.range.end, { line: 2, col: 10 });
  const [plain] = diagnosticIssues([{ severity: "warning", message: "x" }], "");
  assert.equal(plain.range, undefined);
  assert.equal(plain.code, "document");
});

const render = (text) =>
  renderToStaticMarkup(createElement(MarkdownPreview, { text }));

test("the preview renders headings, lists, code and links", () => {
  const html = render(
    [
      "# Runbook",
      "",
      "## Steps",
      "",
      "- one",
      "- two",
      "",
      "1. first",
      "",
      "```sh",
      "pnpm check",
      "```",
      "",
      "Inline `code` and a [guide](https://example.com/guide).",
      "",
    ].join("\n"),
  );
  assert.match(html, /data-slot="markdown-preview"/);
  assert.match(html, /<h3[^>]*>Runbook<\/h3>/);
  assert.match(html, /<h4[^>]*>Steps<\/h4>/);
  assert.match(html, /<ul[^>]*>[\s\S]*one[\s\S]*two[\s\S]*<\/ul>/);
  assert.match(html, /<ol[^>]*>[\s\S]*first[\s\S]*<\/ol>/);
  assert.match(html, /pnpm check/);
  assert.match(
    html,
    /<a[^>]*href="https:\/\/example\.com\/guide"[^>]*>guide<\/a>/,
  );
});

test("the preview drops raw HTML, script, unsafe links and media", () => {
  const html = render(
    [
      "<script>alert(1)</script>",
      "",
      '<img src="https://tracker.example/x.png" onerror="alert(2)">',
      "",
      "![diagram](https://tracker.example/y.png)",
      "",
      "[bad](javascript:alert(3))",
      "",
    ].join("\n"),
  );
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /<img/i);
  assert.doesNotMatch(html, /onerror="/i);
  assert.doesNotMatch(html, /href="javascript:/i);
  assert.doesNotMatch(html, /src="https:\/\/tracker/i);
});

test("an empty document shows an empty state, not a blank pane", () => {
  const html = render("  \n");
  assert.match(html, /This document is empty/);
});

test("showing a doc holds its path in the diagram store with no placeholder problem", async () => {
  // The stores read the location and storage when they load.
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  globalThis.window = {
    location: { hash: "#home", pathname: "/", search: "" },
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }),
    localStorage: globalThis.localStorage,
  };
  const { markdownTextActions, markdownTextStore, diagramStore } = await load(
    "scripts/tests/helpers/managed-document-page-entry.ts",
  );
  const path = managedPath("00000000-0000-4000-8000-0000000000d0");
  markdownTextActions.show(MARKDOWN, path);
  assert.equal(markdownTextStore.get().text, MARKDOWN);
  assert.equal(markdownTextStore.get().path, path);
  const shown = diagramStore.get();
  assert.equal(shown.path, path, "the top bar and tabs see this document");
  assert.equal(shown.text, "", "the diagram store never holds the Markdown");
  // The top bar's problem count reads this compile: the placeholder is not a problem.
  assert.deepEqual(shown.compiled.issues, []);
  const loads = markdownTextStore.get().loadCount;
  markdownTextActions.show(MARKDOWN, path);
  assert.equal(markdownTextStore.get().loadCount, loads, "shown text is kept");
});
