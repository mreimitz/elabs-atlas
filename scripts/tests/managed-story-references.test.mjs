import assert from "node:assert/strict";
import test from "node:test";
import {
  STORY_USE_KINDS,
  storyReferenceTargets,
  storyLinkIds,
  storyUseAccepts,
} from "../../server/managed/story-references.mjs";

/**
 * DG-288 part b (RS-26 study 3): the items a story's `story:` envelope names, which a save pins
 * (source-selection.mjs `storyReferences`). The database behaviour (reference_edges, inbox,
 * approval, move lockout) is scripts/integration/managed-story-references.test.mjs.
 */

const LIB = "aaaaaaaa-1111-4111-8111-bbbbbbbbbbbb";
const DIAGRAM = "22222222-2222-4222-8222-222222222222";
const DOC = "33333333-3333-4333-8333-333333333333";
const IMAGE = "44444444-4444-4444-8444-444444444444";

const host = `---
kind: customer-pitch
template: corporate
title: Host
story:
  scenes:
    - type: slide
      id: s-open
    - type: diagram
      id: sc-arch
      ref: ws/${DIAGRAM}
    - type: illustration
      id: sc-pic
      ref: ws/${DIAGRAM}
    - type: document-excerpt
      id: sc-doc
      ref: ws/${DOC}
    - type: image
      id: sc-img
      ref: ws/${IMAGE}
      alt: "A picture"
    - type: demo
      id: sc-demo
      ref: https://example.invalid/app
    - type: diagram
      id: sc-fixture
      ref: ws/fixture-til-layers
  sections:
    - link: ws/${LIB}#se-gov
      id: in-first
      title: "Governance (first pass)"
      exits:
        done: s-close
    - link: ws/${LIB}#se-gov
      id: in-recap
      title: "Governance (recap)"
      exits:
        done: s-close
    - link: ws/${LIB}#se-risk
      id: in-risk
      title: "Risk"
      exits: {}
    - link: lib#se-gov
      id: in-key
      title: "A fixture key"
      exits: {}
---

--- {#s-open}
# Opening

--- {#s-close}
# Close
`;

const library = `---
kind: customer-pitch
template: corporate
title: Library
story:
  sections:
    - id: se-gov
      title: Governance
      scenes: [s-why]
      exits: [done]
    - id: se-untitled
      scenes: [s-how]
      exits: [done]
---

--- {#s-why}
# Why

--- {#s-how}
# How
`;

test("a story names its shared sections and asset scenes by ws/ id, grouped by target in order of first use", () => {
  const targets = storyReferenceTargets(host);
  assert.deepEqual(
    targets.map((t) => t.documentId),
    [DIAGRAM, DOC, IMAGE, LIB],
    "scenes come before the sections in this source; a target is listed once",
  );
  const byId = new Map(targets.map((t) => [t.documentId, t.uses]));
  assert.deepEqual(
    byId.get(DIAGRAM).map((u) => [u.use, u.id, u.fragment]),
    [
      ["diagram", "sc-arch", null],
      ["illustration", "sc-pic", null],
    ],
  );
  assert.deepEqual(
    byId.get(DOC).map((u) => u.use),
    ["document-excerpt"],
  );
  assert.deepEqual(
    byId.get(IMAGE).map((u) => u.use),
    ["image"],
  );
  assert.deepEqual(
    byId.get(LIB).map((u) => [u.use, u.id, u.fragment]),
    [
      ["section", "in-first", "se-gov"],
      ["section", "in-recap", "se-gov"],
      ["section", "in-risk", "se-risk"],
    ],
  );
  for (const t of targets)
    for (const u of t.uses) assert.equal(typeof u.line, "number");
});

test("only ws/<uuid> references are items: a fixture key, a URL, a slide and an unreadable source name nothing", () => {
  const ids = storyReferenceTargets(host).map((t) => t.documentId);
  assert.ok(!ids.some((id) => id.includes("fixture") || id.includes("lib")));
  assert.deepEqual(storyReferenceTargets("---\nstory: [\n---\n"), []);
  assert.deepEqual(storyReferenceTargets("# Slides only\n"), []);
  assert.deepEqual(storyReferenceTargets(null), []);
  // An upper-case id is not the canonical `ws/` form a save pins (nor one the resolver reads).
  assert.deepEqual(
    storyReferenceTargets(host.replaceAll(LIB, LIB.toUpperCase())).map(
      (t) => t.documentId,
    ),
    [DIAGRAM, DOC, IMAGE],
  );
});

test("each use takes exactly one dependency source kind", () => {
  assert.deepEqual(Object.keys(STORY_USE_KINDS).sort(), [
    "chart",
    "diagram",
    "document-excerpt",
    "illustration",
    "image",
    "section",
    "whiteboard",
  ]);
  assert.equal(storyUseAccepts("section", "story"), true);
  assert.equal(storyUseAccepts("section", "doc"), false);
  assert.equal(storyUseAccepts("diagram", "diagram"), true);
  assert.equal(storyUseAccepts("illustration", "diagram"), true);
  assert.equal(storyUseAccepts("document-excerpt", "doc"), true);
  assert.equal(storyUseAccepts("document-excerpt", "story"), false);
  assert.equal(storyUseAccepts("chart", "chart"), true);
  assert.equal(storyUseAccepts("chart", "diagram"), false);
  assert.equal(storyUseAccepts("image", "image"), true);
  assert.equal(storyUseAccepts("image", "diagram"), false);
  assert.equal(storyUseAccepts("whiteboard", "whiteboard"), true);
  assert.equal(storyUseAccepts("whiteboard", "chart"), false);
  assert.equal(storyUseAccepts("demo", "diagram"), false);
});

test("the ids a link may name in a source story: owned sections, scenes and routes, never its linked sections, and none for an unreadable envelope", () => {
  assert.deepEqual([...storyLinkIds(library)].sort(), [
    "s-how",
    "s-why",
    "se-gov",
    "se-untitled",
  ]);
  // DG-613: a scene and a route of another story are linked live as a section is, so a save
  // must not warn that the linked story lacks them.
  const routed = `---
kind: customer-pitch
template: corporate
title: Routed
story:
  scenes:
    - type: slide
      id: s-one
    - type: slide
      id: s-two
  routes:
    - id: rt-main
      title: Main
      stops: [s-one, s-two]
  sections:
    - link: ws/${LIB}#se-gov
      id: in-gov
      exits: {}
---

--- {#s-one}
# One

--- {#s-two}
# Two
`;
  assert.deepEqual([...storyLinkIds(routed)].sort(), [
    "rt-main",
    "s-one",
    "s-two",
  ]);
  assert.ok(
    !storyLinkIds(host).has("in-first"),
    "a linked section is not linkable",
  );
  assert.equal(storyLinkIds("---\nstory: [\n---\n"), null);
  assert.equal(storyLinkIds(42), null);
});
