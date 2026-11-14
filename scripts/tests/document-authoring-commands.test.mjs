/**
 * DG-139 step 1: Atlas's slash commands for a Markdown document. Every snippet, once its
 * reference is filled, parses with DG-137's parser and no error; the caret lands in the empty
 * `ref` value; a read-only editor gets no commands.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  parseDocumentBody,
  documentBodyStart,
} from "../../server/managed/document-references.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const commands = (
  await runnerImport(`${root}src/managed/authoring/commands.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const DOC = "0b9c1c2e-5d6f-4a1b-8c3d-1e2f3a4b5c6d";
const FILL = {
  "atlas.diagram": { ref: `ws/${DOC}` },
  "atlas.story-step": { ref: `ws/${DOC}`, fragment: "st-2m1" },
  "atlas.story": { ref: `ws/${DOC}` },
  "atlas.element": { ref: `ws/${DOC}`, fragment: "orders-db" },
  "atlas.catalog": { ref: "catalog/aws/databases/rds" },
  "atlas.section": { ref: `ws/${DOC}`, fragment: "intro" },
  "atlas.documentation": { ref: `ws/${DOC}` },
  "atlas.internal": {},
};

const errorsOf = (text) =>
  parseDocumentBody(text, documentBodyStart(text)).diagnostics.filter(
    (d) => d.severity === "error",
  );

test("the command list is the eight Atlas commands, Image and the reference picker", () => {
  assert.deepEqual(
    commands.AUTHORING_COMMANDS.map((c) => c.label),
    [
      "Insert reference…",
      "Insert diagram",
      "Story step",
      "Whole story",
      "Element",
      "Catalog entry",
      "Section of a document",
      "Diagram documentation",
      "Internal block",
      "Image",
    ],
  );
  assert.equal(
    new Set(commands.AUTHORING_COMMANDS.map((c) => c.id)).size,
    commands.AUTHORING_COMMANDS.length,
  );
});

test("every snippet parses with no error once its values are filled", () => {
  for (const command of commands.AUTHORING_COMMANDS) {
    const text = commands.snippetOf(command, FILL[command.id]);
    assert.deepEqual(errorsOf(text), [], `${command.id}: ${text}`);
  }
});

test("each snippet writes the directive it promises", () => {
  const written = Object.fromEntries(
    commands.AUTHORING_COMMANDS.map((c) => [
      c.id,
      parseDocumentBody(commands.snippetOf(c, FILL[c.id]), 0).directives[0],
    ]),
  );
  assert.equal(written["atlas.diagram"].name, "diagram");
  assert.equal(written["atlas.story-step"].fragment.step, "st-2m1");
  assert.equal(written["atlas.story"].name, "story");
  assert.equal(written["atlas.story"].fragment?.step, undefined);
  assert.equal(written["atlas.element"].fragment.node, "orders-db");
  assert.equal(written["atlas.catalog"].ref.form, "catalog");
  assert.equal(written["atlas.section"].fragment.section, "intro");
  assert.equal(written["atlas.documentation"].fragment.part, "documentation");
  assert.equal(written["atlas.internal"].name, "internal");
  assert.equal(written["atlas.internal"].container, true);
});

test("an unfilled reference snippet is not yet valid (the person fills it)", () => {
  const diagram = commands.AUTHORING_COMMANDS.find(
    (c) => c.id === "atlas.diagram",
  );
  assert.ok(errorsOf(commands.snippetOf(diagram)).length > 0);
});

test("the caret lands in the empty ref value and opens the completion", () => {
  for (const command of commands.AUTHORING_COMMANDS) {
    // The Image command opens the file chooser and inserts no snippet (images test); the
    // Reference command opens the picker dialog (DG-160).
    if (command.upload || command.picker) continue;
    const plan = commands.planInsert(command, 1);
    if (command.id === "atlas.internal") {
      assert.deepEqual(
        [plan.caretLine, plan.caretColumn, plan.opensCompletion],
        [1, 1, false],
      );
      assert.equal(plan.text, ":::internal\n\n:::");
      continue;
    }
    assert.equal(plan.opensCompletion, true, command.id);
    assert.equal(plan.caretLine, 0);
    // Between the quotes of `ref=""`.
    assert.equal(
      plan.text.slice(plan.caretColumn - 6, plan.caretColumn - 1),
      'ref="',
    );
    assert.equal(plan.text[plan.caretColumn - 1], '"');
  }
  const indented = commands.planInsert(commands.AUTHORING_COMMANDS[0], 3);
  // Starting at column 3, the caret moves by the same text length.
  assert.equal(
    indented.caretColumn,
    3 + commands.AUTHORING_COMMANDS[0].before.length,
  );
});

test("a read-only editor gets no aids", async () => {
  const { runnerImport } = await import("vite");
  const { fileURLToPath } = await import("node:url");
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const { module } = await runnerImport(
    `${root}src/managed/authoring/acceptance.ts`,
    { root, configFile: false, logLevel: "error" },
  );
  assert.equal(module.aidsEnabled(true), false);
  assert.equal(module.aidsEnabled(false), true);
  assert.equal(commands.AUTHORING_COMMANDS.length, 10);
});
