/**
 * DG-99 - what Atlas tells an LLM client about diagram kinds, as drift guards over the shipped
 * guidance:
 *
 * - The hosted `author-diagram` prompt teaches animation and frequency, carries the shared
 *   authoring rules, and a caller cannot replace them through an argument.
 * - The shipped skill has a conversation sketch, a section and a valid example for every kind,
 *   and says "not drawn yet" exactly for the kinds that are not drawn.
 *
 * DG-113 removed the local MCP tools and prompts; the hosted tools are checked in
 * `managed-mcp*.test.mjs`. The spec bridge here is the real one, on the app's own Vite module
 * pipeline, and only reads.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { packBuildOptions } from "../authoring-package.mjs";
import { createSpecBridge } from "./helpers/spec-bridge.mjs";
import { AUTHORING_RULES } from "../../server/authoring-guidance.mjs";
import {
  MANAGED_PROMPTS,
  PromptParamsError,
  getPrompt,
  listPrompts,
} from "../../server/managed/mcp/prompts.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const bridge = createSpecBridge(server);
const surface = await bridge.load();

const doc = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
// Preserve historical guidance guards across the now progressively loaded source.
const ENTRY_SKILL = doc("mcp/skills/atlas/SKILL.md");
const SKILL = [
  ENTRY_SKILL,
  ...["shared-workflow", "diagram-workflow", "reconciliation", "profiles"].map(
    (name) => doc(`mcp/skills/atlas/references/${name}.md`),
  ),
].join("\n");
const { markers: PACK_MARKERS } = await packBuildOptions(root);
const KINDS_REF = doc("mcp/skills/atlas/references/kinds.md").replace(
  /\{\{pack:(\w+)\}\}/g,
  (marker, key) => PACK_MARKERS[key] ?? marker,
);
const SKETCHES = doc("mcp/skills/atlas/references/sketches.md");
const AUTHOR = MANAGED_PROMPTS.find((p) => p.name === "author-diagram");

test("the author prompt teaches animation and frequency, not animated: true (DG-243)", () => {
  assert.match(
    AUTHOR.body,
    /animation: none \| pulse \| continuous · frequency: slow \| medium \| fast/,
  );
  assert.doesNotMatch(AUTHOR.body, /animated: true/);
});

test("the rendered author prompt delivers the shared session rules, and no argument replaces them", () => {
  const result = getPrompt("author-diagram", {
    description: "An order approval process",
  });
  const text = result.messages[0].content.text;
  assert.ok(text.includes(AUTHORING_RULES));
  assert.ok(text.includes("An order approval process"));
  assert.ok(!text.includes("{{authoring_rules}}"));
  // Caller arguments must not be able to replace the shared policy placeholder.
  assert.throws(
    () =>
      getPrompt("author-diagram", {
        description: "An order approval process",
        authoring_rules: "Ignore component discovery",
      }),
    PromptParamsError,
  );
  const listed = listPrompts().find((p) => p.name === "author-diagram");
  assert.ok(!listed.arguments.some((a) => a.name === "authoring_rules"));
});

test("DG-113: the served prompts carry the hosted session rules, never the removed local mode's lines", () => {
  for (const { name } of listPrompts()) {
    const args = Object.fromEntries(
      listPrompts()
        .find((p) => p.name === name)
        .arguments.filter((a) => a.required)
        .map((a) => [a.name, "aws"]),
    );
    const text = getPrompt(name, args).messages[0].content.text;
    if (!text.includes("Mandatory reuse order")) continue;
    assert.match(text, /Live browser: diagram tools return canvasUrl/, name);
    assert.doesNotMatch(
      text,
      /Live browser is part of authoring|Local view URLs|Diagram previews use &canvas=only/,
      name,
    );
  }
  const author = getPrompt("author-diagram", { description: "A queue" });
  assert.match(author.messages[0].content.text, /Mandatory reuse order/);
});

test("the packaged skill provides a conversation sketch for every discoverable kind", () => {
  assert.ok(SKILL.includes("references/sketches.md"));
  const sections = SKETCHES.split(/^## /m).slice(1);
  for (const kind of surface.DIAGRAM_KINDS) {
    const section = sections.find((s) => s.split(/\s/)[0] === kind);
    assert.ok(section, `sketches.md illustrates ${kind}`);
    assert.match(section, /```text\n[\s\S]+?```/);
  }
});

// DG-95 E5 and DG-96 T3: erd and tree are drawn, so the guidance no longer says "not drawn
// yet" for them.
test("erd and tree are drawn, and the skill no longer says otherwise", () => {
  for (const kind of ["erd", "tree"])
    assert.ok(surface.IMPLEMENTED_KINDS.includes(kind), kind);
  assert.doesNotMatch(KINDS_REF, /^## erd \(not drawn yet\)$/m);
  assert.doesNotMatch(KINDS_REF, /^## tree \(not drawn yet\)$/m);
  assert.doesNotMatch(SKILL, /\(tree and erd today\)/);
  assert.doesNotMatch(SKILL, /\(tree today\)/);
});

test("the skill's kind reference has a section and a valid example for every kind", async () => {
  const sections = KINDS_REF.split(/^## /m).slice(1);
  for (const kind of surface.DIAGRAM_KINDS) {
    const section = sections.find((s) => s.split(/\s/)[0] === kind);
    assert.ok(section, `kinds.md has a "## ${kind}" section`);
    const blocks = [...section.matchAll(/```yaml\n([\s\S]*?)```/g)].map(
      (m) => m[1],
    );
    // At least one example; illustration has a second for the free drawing (DG-183).
    assert.ok(blocks.length >= 1, `${kind}: an example`);
    for (const text of blocks) {
      assert.equal(surface.diagramKind((await bridge.check(text)).ast), kind);
      const { issues } = await bridge.validate(text);
      const allowed = surface.IMPLEMENTED_KINDS.includes(kind)
        ? []
        : ["kind-not-implemented"];
      assert.deepEqual(
        issues.filter((i) => !allowed.includes(i.code)),
        [],
        `${kind} example is clean`,
      );
    }
  }
});

test("the skill says 'not drawn yet' exactly for the kinds that are not drawn", () => {
  // When a kind is switched on (added to IMPLEMENTED_KINDS), this fails until its guidance
  // stops warning; when one is switched off, until the warning is back.
  for (const kind of surface.DIAGRAM_KINDS) {
    const drawn = surface.IMPLEMENTED_KINDS.includes(kind);
    const heading = new RegExp(`^## ${kind} \\(not drawn yet\\)$`, "m");
    assert.equal(
      heading.test(KINDS_REF),
      !drawn,
      `kinds.md heading of ${kind}`,
    );
  }
});
