/**
 * DG-294 (RS-26 study 3, S22) without a database, on modules that exist before the branch: the
 * `exitAliases` grammar of an owned section (story-envelope) and the resolver's mapping of a
 * renamed exit through it (story-resolution). Kept apart from story-consumers.test.mjs, which
 * imports the new consumer modules, so a revert of the branch's source still loads this file.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { compileStory } from "../../server/managed/story-envelope.mjs";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import { resolveStory } from "../../server/managed/story-resolution.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (name) =>
  readFileSync(`${root}tests/fixtures/stories/${name}`, "utf8");
const ALIAS = read("compat/linked-section-library-v2-alias.md");
const SOURCE = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";

const compiled = (text) => compileStory(text, parsePresentation(text).slides);
const errors = (text) =>
  compiled(text).diagnostics.filter((d) => d.severity === "error");

/** A host linking `se-gov` of SOURCE twice, mapping `done` (and optionally `deep`). */
const host = ({ exits = "done: s-close", inputs = "" } = {}) => `---
kind: customer-pitch
template: corporate
title: Host
story:
  sections:
    - link: ws/${SOURCE}#se-gov
      id: in-first
      exits: { ${exits} }${inputs ? `\n      inputs: { ${inputs} }` : ""}
    - link: ws/${SOURCE}#se-gov
      id: in-recap
      exits: {}
    - link: ws/${OTHER}#se-gov
      id: in-other
      exits: { done: s-close }
  routes:
    - title: Main
      id: rt-main
      default: true
      stops: [s-open, in-first, s-close, in-recap, in-other]
---

--- {#s-open}
# Open

--- {#s-close}
# Close
`;

test("exitAliases: an owned section keeps old exit names mapped to current exits; a live or unknown target is refused", () => {
  assert.deepEqual(errors(ALIAS), []);
  const section = compiled(ALIAS).story.sections.find((s) => s.id === "se-gov");
  assert.deepEqual(section.exitAliases, { done: "finished" });
  // An alias named like a live exit, and one naming no current exit, are shape errors.
  const shadow = ALIAS.replace("done: finished", "deep: finished");
  assert.ok(errors(shadow).some((d) => /exit alias deep/.test(d.message)));
  const dangling = ALIAS.replace("done: finished", "done: nowhere");
  assert.ok(errors(dangling).some((d) => /exit alias done/.test(d.message)));
  const notMap = ALIAS.replace(
    "exitAliases:\n        done: finished",
    "exitAliases: [done]",
  );
  assert.ok(errors(notMap).some((d) => /exitAliases must map/.test(d.message)));
});

const lookupOf = (text) => async (input) =>
  input.documentId === SOURCE && input.kind === "story"
    ? {
        status: "published",
        target: { documentId: SOURCE, revisionId: "r1", publicationId: "p1" },
        text,
        pins: [],
      }
    : null;
const resolveHost = (text, source) =>
  resolveStory({
    root: { documentId: OTHER, revisionId: "host-root", text },
    lookup: lookupOf(source),
  });

test("resolver: a host's renamed exit maps through the source's alias, completion kept; without the alias it is L-316", async () => {
  const hostText = host().replace(`ws/${OTHER}#se-gov`, `ws/${SOURCE}#se-gov`);
  const aliased = await resolveHost(hostText, ALIAS);
  const first = aliased.sections.find((s) => s.id === "in-first");
  assert.equal(first.status, "ok");
  assert.ok(first.complete, "the host's done mapping is the completion");
  assert.ok(
    !aliased.diagnostics.some(
      (d) => d.code === "L-316" && d.key === "in-first",
    ),
  );
  // The same rename without the alias drops the mapping (study 3: never retargeted).
  const removed = await resolveHost(
    hostText,
    ALIAS.replace("      exitAliases:\n        done: finished\n", ""),
  );
  const bare = removed.sections.find((s) => s.id === "in-first");
  assert.equal(bare.complete, null);
  assert.ok(
    removed.diagnostics.some(
      (d) => d.code === "L-316" && d.key === "in-first" && d.exit === "done",
    ),
  );
});
