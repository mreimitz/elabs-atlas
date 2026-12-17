/**
 * DG-329: choosing a design writes one line and leaves every other byte; a story or document that
 * names none draws with the tenant's default and is told so.
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/design-picker.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import fixtureContract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import {
  documentChosenDesign,
  documentDesignOf,
} from "../../server/managed/document-kinds.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const M = (
  await runnerImport(`${root}scripts/tests/helpers/design-picker-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

/** The lines that differ, with what each side holds. */
function changed(before, after) {
  const a = before.split("\n");
  const b = after.split("\n");
  const removed = a.filter((line) => !b.includes(line));
  const added = b.filter((line) => !a.includes(line));
  return { removed, added };
}

const STORY = `---
kind: story
# the house look
template: corporate # chosen by the sales team
title: Pitch   # keep this spacing
---

# Slide one
`;

test("switching a design changes one front matter line; its comment and the rest stay", () => {
  const next = M.setDesignName(STORY, "template", "second");
  assert.deepEqual(changed(STORY, next), {
    removed: ["template: corporate # chosen by the sales team"],
    added: ["template: second # chosen by the sales team"],
  });
  assert.equal(M.namedDesign(next, "template"), "second");
  assert.equal(M.setDesignName(next, "template", "second"), next, "no write");
});

test("a line ending stays what the file uses", () => {
  const crlf = STORY.replaceAll("\n", "\r\n");
  const next = M.setDesignName(crlf, "template", "second");
  assert.ok(next.includes("template: second # chosen by the sales team\r\n"));
  assert.equal(next.split("\n").length, crlf.split("\n").length);
  assert.ok(
    next
      .split("\n")
      .slice(0, -1)
      .every((l) => l.endsWith("\r")),
  );
  const unnamed = crlf.replace(/template:.*\r\n/, "");
  const named = M.setDesignName(unnamed, "template", "second");
  assert.ok(named.includes("kind: story\r\ntemplate: second\r\n"));
});

test("naming a design where none was adds one line after kind", () => {
  const text = STORY.replace(/template:.*\n/, "");
  const next = M.setDesignName(text, "template", "second");
  assert.deepEqual(changed(text, next), {
    removed: [],
    added: ["template: second"],
  });
  assert.ok(next.startsWith("---\nkind: story\ntemplate: second\n"));
});

test("a pin belongs to the design it was set on: switching removes it, and says so by two lines", () => {
  const text = M.setDesignPin(STORY, "template", "1.2.0");
  assert.deepEqual(changed(STORY, text), {
    removed: [],
    added: ["template-version: 1.2.0"],
  });
  assert.equal(M.designPin(text, "template"), "1.2.0");
  const next = M.setDesignName(text, "template", "second");
  assert.equal(M.designPin(next, "template"), null);
  assert.deepEqual(changed(text, next), {
    removed: [
      "template: corporate # chosen by the sales team",
      "template-version: 1.2.0",
    ],
    added: ["template: second # chosen by the sales team"],
  });
  assert.equal(
    M.setDesignPin(text, "template", null),
    STORY,
    "back to the bytes",
  );
});

test("a document without front matter gets one, and keeps its text", () => {
  const next = M.setDesignName("# Notes\n\nText.\n", "design", "whitepaper");
  assert.equal(next, "---\ndesign: whitepaper\n---\n# Notes\n\nText.\n");
  assert.equal(M.namedDesign(next, "design"), "whitepaper");
  assert.equal(M.setDesignName("# Story", "template", "x"), "# Story");
});

test("a name that is not a plain word stays one YAML value", () => {
  const next = M.setDesignName(STORY, "template", "two words: yes");
  assert.equal(M.namedDesign(next, "template"), "two words: yes");
});

test("a diagram's theme is one root line, in place or after the first key", () => {
  const diagram = `# Comment
version: 1
title: T
nodes: []
`;
  const next = M.setDiagramTheme(diagram, "corporate");
  assert.deepEqual(changed(diagram, next), {
    removed: [],
    added: ["theme: corporate"],
  });
  assert.ok(next.startsWith("# Comment\nversion: 1\ntheme: corporate\n"));
  assert.equal(M.diagramTheme(next), "corporate");
  const kept = "version: 1\ntheme: base # mine\nnodes: []\n";
  assert.equal(
    M.setDiagramTheme(kept, "corporate"),
    "version: 1\ntheme: corporate # mine\nnodes: []\n",
  );
  assert.equal(M.diagramTheme("version: 1\n"), null);
  // A nested `theme:` is not the diagram's.
  assert.equal(M.diagramTheme("nodes:\n  theme: x\n"), null);
});

const BODY = "\n\n# Slide\n";
const unnamedStory = `---\nkind: story\ntitle: T\n---${BODY}`;

test("a story that names no design compiles only when its default was resolved", () => {
  const names = (result) =>
    result.diagnostics.some(
      (d) => d.message === "The front matter names no template.",
    );
  assert.ok(names(compilePresentation(unnamedStory, fixtureContract)));
  assert.ok(
    !names(
      compilePresentation(unnamedStory, fixtureContract, null, {
        defaultTemplate: true,
      }),
    ),
  );
  // Without a contract there is no default to draw with: still refused.
  assert.ok(
    names(
      compilePresentation(unnamedStory, null, null, { defaultTemplate: true }),
    ),
  );
});

test("the diagnostic: the default's note is information, and never a count on Done", () => {
  const entries = M.editorDiagnostics({
    source: unnamedStory,
    saved: null,
    contract: fixtureContract,
    defaulted: true,
  });
  const note = entries.find((d) => d.message === M.USES_DEFAULT_DESIGN);
  assert.ok(note, "the note is there");
  assert.equal(note.severity, "info");
  assert.ok(
    !entries.some((d) => d.message === "The front matter names no template."),
  );
  assert.equal(M.validationCount([note]).total, 0);
  const named = M.editorDiagnostics({
    source: `---\nkind: story\ntemplate: corporate\ntitle: T\n---${BODY}`,
    saved: null,
    contract: fixtureContract,
  });
  assert.ok(!named.some((d) => d.message === M.USES_DEFAULT_DESIGN));
});

test("a document's design: its own, then its kind's, then the tenant's default", () => {
  assert.equal(
    documentDesignOf({ design: "whitepaper" }, "plain"),
    "whitepaper",
  );
  assert.equal(documentDesignOf({}, "whitepaper"), "whitepaper");
  assert.equal(documentDesignOf({}, null), "plain");
  assert.equal(documentChosenDesign({}), null);
  assert.equal(documentChosenDesign({ design: "whitepaper" }), "whitepaper");
  assert.equal(M.designOf({}, "whitepaper"), "whitepaper");
  assert.equal(M.designOf({ design: "plain" }, "whitepaper"), "plain");
});

test("the preselection: the default, else the only one; never the first of several", () => {
  const names = ["plain", "whitepaper"];
  const text = "# Plain\n";
  assert.equal(M.documentPreselection(text, names, "whitepaper"), "whitepaper");
  assert.equal(M.documentPreselection(text, names, null), null);
  assert.equal(M.documentPreselection(text, ["plain"], null), "plain");
  assert.equal(
    M.documentPreselection("---\ndesign: plain\n---\n", names, "whitepaper"),
    "plain",
    "what the text chose stays",
  );
});

test("the tenant's default is read once, by name; a failed read draws nothing as if it had one", async () => {
  let reads = 0;
  const client = {
    getDesignArea: async () => {
      reads += 1;
      return { value: { defaults: { "story-template": "doc-1" } } };
    },
    getPublishedDocument: async () => ({
      snapshot: { root: { yaml: "template: corporate\nversion: 1.0.0\n" } },
    }),
  };
  assert.equal(
    await M.defaultDesignName(client, "story-template"),
    "corporate",
  );
  assert.equal(
    await M.defaultDesignName(client, "story-template"),
    "corporate",
  );
  assert.equal(reads, 1);
  const failing = {
    getDesignArea: async () => {
      throw new Error("404");
    },
    getPublishedDocument: async () => {
      throw new Error("no");
    },
  };
  assert.equal(await M.defaultDesignName(failing, "document-design"), null);
  assert.equal(
    M.designTextName("---\ndesign: plain\n---\n", "document-design"),
    "plain",
  );
});

test("DG-547: a package pin and a design's own pin are one pin: writing either takes the other away", () => {
  const own = M.setDesignPin(STORY, "template", "1.2.0").replace(
    "template-version: 1.2.0",
    "template-version: 1.2.0  # held for the board",
  );
  const packaged = M.setPackagePin(own, "template", "1.1.0");
  assert.deepEqual(changed(own, packaged), {
    removed: ["template-version: 1.2.0  # held for the board"],
    added: ["package-version: 1.1.0  # held for the board"],
  });
  assert.equal(M.packagePin(packaged), "1.1.0");
  assert.equal(M.designPin(packaged, "template"), null);
  // And back, which the version compare relies on to draw one version of the design.
  assert.equal(M.setDesignPin(packaged, "template", "1.2.0"), own);
  // Both lines in a hand-written file: one is left.
  const both = own.replace(
    "template-version:",
    "package-version: 1.0.0\ntemplate-version:",
  );
  const settled = M.setPackagePin(both, "template", "1.1.0");
  assert.equal(M.packagePin(settled), "1.1.0");
  assert.equal(M.designPin(settled, "template"), null);
  // Following latest takes either away, through either call.
  for (const text of [own, packaged, both])
    for (const follow of [M.setPackagePin, M.setDesignPin])
      assert.equal(follow(text, "template", null), STORY);
});

test("DG-547: a new package pin is one line after the design's name, in the file's line ending", () => {
  const next = M.setPackagePin(STORY, "template", "1.0.0");
  assert.deepEqual(changed(STORY, next), {
    removed: [],
    added: ["package-version: 1.0.0"],
  });
  const crlf = STORY.replace(/\n/g, "\r\n");
  assert.equal(
    M.setPackagePin(crlf, "template", "1.0.0"),
    next.replace(/\n/g, "\r\n"),
  );
  const unnamed = STORY.replace(/template:.*\n/, "");
  assert.equal(M.setPackagePin(unnamed, "template", "1.0.0"), unnamed);
  // Switching the design removes a package pin as it removes the design's own.
  const switched = M.setDesignName(next, "template", "second");
  assert.equal(M.packagePin(switched), null);
});
