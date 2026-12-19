// DG-294 P1: reusable sections in the story compiler. The section interface (purpose, typed
// inputs, estimate, audience) parses into the compiled section; compileStorySections builds the
// instance tree (instance path plus source scene id), checks each instance's inputs, the depth
// budget, link cycles, section islands and the exit-route mismatch. Every fixture under
// tests/fixtures/stories/sections/ compiles to its `<name>.expected.json` byte for byte; the
// tests below then name the exact diagnostics, so none passes on "something was reported".
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import { compileStory } from "../../server/managed/story-envelope.mjs";
import {
  compilePresentation,
  compileStorySections,
} from "../../server/managed/story-compile.mjs";
import {
  SECTION_CODES,
  SECTION_DEPTH_BUDGET,
  STORY_CODES,
  sectionDiagnostic,
} from "../../server/managed/story-diagnostics.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import { storyOf } from "./helpers/story-fixtures.mjs";
import { testFixtureEntries } from "./helpers/dialect-fixtures.mjs";

// The section fixtures: the base folder and the active pack's
// (pack/<id>/checks/fixtures/stories/sections/), by file name.
const sectionFiles = new Map(
  testFixtureEntries("tests/fixtures/stories/sections/").map(
    ({ name, file }) => [name, file],
  ),
);
const read = (name) => readFileSync(sectionFiles.get(`${name}.md`), "utf8");
const loadStory = (ref) => (sectionFiles.has(`${ref}.md`) ? read(ref) : null);
const compiled = (name) =>
  compileStorySections(read(name), { self: name, loadStory });
const codes = (result) => result.diagnostics.map((d) => d.code);

const names = [...sectionFiles.keys()]
  .filter((name) => name.endsWith(".md"))
  .map((name) => name.replace(/\.md$/, ""))
  .sort();

test("the section fixtures are valid stories: the story stage reports nothing on any of them", () => {
  for (const name of names)
    assert.deepEqual(storyOf(read(name)).diagnostics, [], name);
});

test("every section fixture compiles to its expected.json byte for byte", () => {
  for (const name of names) {
    const expected = sectionFiles.get(`${name}.expected.json`);
    assert.ok(expected, `${name} has an expected.json`);
    assert.equal(
      JSON.stringify(compiled(name), null, 2) + "\n",
      readFileSync(expected, "utf8"),
      name,
    );
  }
});

test("the pilot island: a detail linked to none of the section is refused with L-501 naming it", () => {
  assert.deepEqual(compiled("pilot-sections").diagnostics, []);
  const { diagnostics } = compiled("pilot-island");
  assert.deepEqual(
    diagnostics.map(({ code, sectionId, line, message }) => ({
      code,
      sectionId,
      line,
      message,
    })),
    [
      {
        code: "L-501",
        sectionId: "se-island",
        line: 16,
        message:
          "Section se-island is not one connected set: sc-perf is linked to none of the rest.",
      },
    ],
  );
});

test("the section interface compiles: purpose, typed inputs, estimate, audience", () => {
  const { story } = storyOf(read("brief"));
  const section = story.sections.find((s) => s.id === "se-brief");
  assert.equal(section.purpose, "Introduce the customer and what they ask for");
  assert.equal(section.estimate, 4);
  assert.equal(section.audience, "Account team");
  assert.deepEqual(
    section.inputSchema.map(({ line: _line, ...input }) => input),
    [
      {
        name: "customer",
        type: "text",
        label: "Customer name",
        required: true,
      },
      { name: "logo", type: "asset", label: "Customer logo", required: false },
    ],
  );
  // A section that writes none of them compiles without the keys (existing fixtures unchanged).
  const plain = storyOf(read("outer")).story.sections.find(
    (s) => s.id === "se-outer",
  );
  for (const key of ["purpose", "estimate", "audience", "inputSchema"])
    assert.equal(key in plain, false, key);
});

test("a malformed section interface is a shape error on its line", () => {
  const brief = read("brief");
  const cases = [
    ["          type: text\n", "          type: number\n"],
    ["          required: true\n", "          required: yes please\n"],
    ["        - name: logo\n", "        - name: customer\n"],
    ["      estimate: 4\n", "      estimate: 0\n"],
  ];
  for (const [from, to] of cases) {
    assert.ok(brief.includes(from), from);
    const text = brief.replace(from, to);
    const { diagnostics } = compileStory(text, parsePresentation(text).slides);
    assert.deepEqual(
      diagnostics.map((d) => d.code),
      ["L-001"],
      `${to.trim()}: ${JSON.stringify(diagnostics)}`,
    );
  }
});

test("instances are named by instance path plus source scene id; one section used twice gets distinct ids", () => {
  const { instances, scenes } = compiled("brief-host");
  const acme = instances.find((i) => i.path === "in-acme");
  const beta = instances.find((i) => i.path === "in-beta");
  assert.deepEqual(acme.scenes, ["in-acme/s-intro", "in-acme/s-ask"]);
  assert.deepEqual(beta.scenes, ["in-beta/s-intro", "in-beta/s-ask"]);
  assert.deepEqual(acme.details, ["in-acme/sc-estate"]);
  assert.equal(new Set(scenes).size, scenes.length, "no runtime id twice");
  assert.ok(
    scenes.includes("in-acme/s-intro") && scenes.includes("in-beta/s-intro"),
  );
  assert.deepEqual(acme.exits, { done: "in-beta" });
  assert.deepEqual(acme.inputs, {
    customer: "Acme Retail",
    logo: "ws/assets/acme-logo.png",
  });
});

test("a section nested one level deep compiles with its instance path", () => {
  const { instances, scenes } = compiled("brief-host");
  const nested = instances.find((i) => i.path === "in-outer/in-nested");
  assert.equal(nested.parent, "in-outer");
  assert.equal(nested.depth, 2);
  assert.deepEqual(nested.scenes, [
    "in-outer/in-nested/s-intro",
    "in-outer/in-nested/s-ask",
  ]);
  assert.ok(scenes.includes("in-outer/in-nested/s-intro"));
  assert.deepEqual(instances.find((i) => i.path === "in-outer").scenes, [
    "in-outer/s-o-intro",
    "in-outer/in-nested",
  ]);
});

test("a required input left empty makes the instance incomplete, naming the field; wrong types and undeclared inputs are refused", () => {
  const { diagnostics } = compiled("brief-host");
  assert.deepEqual(
    diagnostics.map((d) => [d.code, d.severity, d.sectionId, d.message]),
    [
      [
        "L-502",
        "error",
        "in-beta",
        "Section instance in-beta is incomplete: input customer (“Customer name”) is required and empty.",
      ],
      [
        "L-503",
        "error",
        "in-beta",
        "Section instance in-beta: input logo (“Customer logo”) must be an asset reference (ws/…).",
      ],
      [
        "L-503",
        "error",
        "in-beta",
        "Section instance in-beta sets input region, which brief#se-brief does not declare.",
      ],
    ],
  );
  // The complete instances (text and asset set, nested text set) report nothing.
  assert.equal(
    diagnostics.some((d) => /in-acme|in-nested/.test(d.message)),
    false,
  );
});

test("nesting beyond the depth budget gives the budget message", () => {
  assert.equal(SECTION_DEPTH_BUDGET, 3);
  const { diagnostics, instances } = compiled("depth-root");
  assert.deepEqual(
    diagnostics.map((d) => [d.code, d.severity, d.message]),
    [
      [
        "L-314",
        "error",
        "Section instance in-d1/in-d2/in-d3/in-d4 is nested 4 levels deep; shared sections nest at most 3 levels.",
      ],
    ],
  );
  assert.deepEqual(
    instances.map((i) => i.path),
    ["in-d1", "in-d1/in-d2", "in-d1/in-d2/in-d3"],
  );
  // Exactly three levels is within the budget.
  assert.deepEqual(codes(compiled("depth-1")), []);
  assert.equal(compiled("depth-1").instances.at(-1).path, "in-d2/in-d3/in-d4");
});

test("a direct or indirect link cycle gives the cycle path", () => {
  assert.deepEqual(
    compiled("cycle-host").diagnostics.map((d) => [d.code, d.message]),
    [
      [
        "L-312",
        "Section instance in-a/in-b/in-a links cycle-a, which is already on its link path: cycle-host → cycle-a → cycle-b → cycle-a.",
      ],
    ],
  );
  assert.deepEqual(
    compiled("self-loop").diagnostics.map((d) => [d.code, d.message]),
    [
      [
        "L-312",
        "Section instance in-self links self-loop, which is already on its link path: self-loop → self-loop.",
      ],
    ],
  );
  assert.equal(SECTION_CODES["L-312"].stage, "references");
});

test("an instance whose done exit is not the next stop is a warning, not a refusal (owner decision 2026-11-06)", () => {
  const { diagnostics } = compiled("mismatch");
  assert.deepEqual(
    diagnostics.map((d) => [
      d.code,
      d.severity,
      d.routeId ?? null,
      d.sectionId,
    ]),
    [["L-504", "warn", null, "in-x"]],
  );
  assert.match(
    diagnostics[0].message,
    /continues to s-b, but its done exit leads to s-c\. Continue follows route rt-main/,
  );
  assert.equal(SECTION_CODES["L-504"].severity, "warn");
});

// A source whose own section holds an instance that maps done past its next member; a host
// linking that source sees the nested mismatch with the instance path (the nested checkSequence).
const nestedMismatch = `---
kind: customer-pitch
template: corporate
title: "Nested mismatch library"
story:
  sections:
    - title: "Wrapper"
      id: se-wrap
      scenes: [in-n, s-w-next, s-w-last]
      exits: [done]
    - link: brief#se-brief
      id: in-n
      title: "Brief"
      exits:
        done: s-w-last
      inputs:
        customer: "Acme Retail"
  routes:
    - title: "All"
      id: rt-lib
      default: true
      stops: [se-wrap]
---

--- {#s-w-next}
# Next

--- {#s-w-last}
# Last
`;
const hostOf = (link, inputs) => `---
kind: customer-pitch
template: corporate
title: "Host"
story:
  sections:
    - link: ${link}
      id: in-h
      title: "Linked"
      exits: {}
      inputs:${inputs}
  routes:
    - title: "Main"
      id: rt-main
      default: true
      stops: [s-h, in-h]
---

--- {#s-h}
# Host
`;
const withLibrary = (name, text) => (ref) =>
  ref === name ? text : loadStory(ref);

test("a done mismatch inside a linked source's own section is reported with its instance path", () => {
  const host = hostOf("nest#se-wrap", " {}");
  assert.deepEqual(storyOf(nestedMismatch).diagnostics, []);
  assert.deepEqual(storyOf(host).diagnostics, []);
  const { diagnostics } = compileStorySections(host, {
    loadStory: withLibrary("nest", nestedMismatch),
  });
  assert.deepEqual(
    diagnostics.map((d) => [d.code, d.severity, d.sectionId, d.message]),
    [
      [
        "L-504",
        "warn",
        "in-h",
        "Section instance in-h/in-n is a stop of section in-h, which continues to in-h/s-w-next, but its done exit leads to in-h/s-w-last. Continue follows section in-h; the exit applies only when the instance is reached off it.",
      ],
    ],
  );
});

test("a text input given a number is the wrong type", () => {
  const host = hostOf("brief#se-brief", "\n        customer: 42");
  assert.deepEqual(
    compileStorySections(host, { loadStory }).diagnostics.map((d) => [
      d.code,
      d.message,
    ]),
    [
      [
        "L-503",
        "Section instance in-h: input customer (“Customer name”) must be text.",
      ],
    ],
  );
});

// A source section that lists its nested instance both as a member and as a detail: the
// instance path is built once, so it appears once with one set of diagnostics.
const doubledNest = `---
kind: customer-pitch
template: corporate
title: "Doubled nest library"
story:
  sections:
    - title: "Doubled"
      id: se-dup
      scenes: [s-d, in-dn]
      details: [in-dn]
      exits: [done]
    - link: brief#se-brief
      id: in-dn
      title: "Brief"
      exits: {}
      inputs: {}
  routes:
    - title: "All"
      id: rt-lib
      default: true
      stops: [se-dup]
---

--- {#s-d}
# Doubled
`;

test("a nested instance listed as both member and detail is instantiated once", () => {
  const host = hostOf("dup#se-dup", " {}");
  const result = compileStorySections(host, {
    loadStory: withLibrary("dup", doubledNest),
  });
  assert.deepEqual(
    result.instances.map((i) => [i.path, i.scenes, i.details]),
    [
      ["in-h", ["in-h/s-d", "in-h/in-dn"], ["in-h/in-dn"]],
      [
        "in-h/in-dn",
        ["in-h/in-dn/s-intro", "in-h/in-dn/s-ask"],
        ["in-h/in-dn/sc-estate"],
      ],
    ],
  );
  assert.deepEqual(result.scenes, [
    "in-h/s-d",
    "in-h/in-dn/s-intro",
    "in-h/in-dn/s-ask",
    "in-h/in-dn/sc-estate",
  ]);
  assert.deepEqual(
    result.diagnostics.map((d) => [d.code, d.message]),
    [
      [
        "L-502",
        "Section instance in-h/in-dn is incomplete: input customer (“Customer name”) is required and empty.",
      ],
    ],
  );
});

test("the save stage reports section diagnostics when the resolver can load stories, and only then", () => {
  const text = read("brief-host");
  const without = compilePresentation(text, contract);
  assert.equal(
    without.diagnostics.some((d) => /^L-5/.test(d.code)),
    false,
  );
  const withLoader = compilePresentation(text, contract, {
    self: "brief-host",
    loadStory,
  });
  const found = withLoader.diagnostics.filter((d) => /^L-5/.test(d.code));
  assert.deepEqual(
    found.map((d) => [d.code, d.element, d.range?.line]),
    [
      ["L-502", "in-beta", 15],
      ["L-503", "in-beta", 15],
      ["L-503", "in-beta", 15],
    ],
  );
});

test("section codes are their own table: the story codes are unchanged and an unknown code throws", () => {
  assert.deepEqual(Object.keys(SECTION_CODES), [
    "L-501",
    "L-502",
    "L-503",
    "L-504",
    "L-312",
    "L-314",
  ]);
  for (const code of Object.keys(SECTION_CODES))
    assert.equal(Object.hasOwn(STORY_CODES, code), false, code);
  assert.throws(() => sectionDiagnostic("L-599", "x", {}), RangeError);
  assert.equal(
    sectionDiagnostic("L-502", "m", { line: 3 }).repair.length > 0,
    true,
  );
});

// DG-613: a link may name a scene or a route of another story, not only an owned section. Scene,
// section and route ids share one namespace, so the id alone says which it is.
test("a linked scene or route compiles to an instance; a route's owned sections and nested links come with it", () => {
  const { instances, diagnostics } = compiled("reuse-scene-route");
  assert.deepEqual(
    instances.map((i) => [i.path, i.link, i.depth, i.title, i.scenes]),
    [
      [
        "in-intro",
        "brief#s-intro",
        1,
        "Who the customer is",
        ["in-intro/s-intro"],
      ],
      [
        "in-all",
        "outer#rt-lib",
        1,
        "The partner library, whole",
        ["in-all/s-o-intro", "in-all/in-nested"],
      ],
      [
        "in-all/in-nested",
        "brief#se-brief",
        2,
        "Partner brief",
        ["in-all/in-nested/s-intro", "in-all/in-nested/s-ask"],
      ],
      [
        "in-estate",
        "brief#sc-estate",
        1,
        "Their estate, reused",
        ["in-estate/sc-estate"],
      ],
    ],
  );
  // A scene or route declares no inputs: setting one is refused like an undeclared section input.
  assert.deepEqual(
    diagnostics.map((d) => [d.code, d.sectionId, d.line, d.message]),
    [
      [
        "L-503",
        "in-estate",
        16,
        "Section instance in-estate sets input customer, which brief#sc-estate does not declare.",
      ],
    ],
  );
});

test("a link to an id the source does not own as a section, scene or route makes no instance", () => {
  const host = read("reuse-scene-route");
  for (const target of ["brief#nope", "outer#in-nested"]) {
    const { instances } = compileStorySections(
      host.replace("brief#s-intro", target),
      { self: "reuse-scene-route", loadStory },
    );
    assert.deepEqual(
      instances.map((i) => i.path),
      ["in-all", "in-all/in-nested", "in-estate"],
      target,
    );
  }
});

test("a link cycle through a route gives the cycle path", () => {
  const viaRoute = read("cycle-a").replace("cycle-b#se-b", "cycle-b#rt-lib");
  const { diagnostics } = compileStorySections(read("cycle-host"), {
    self: "cycle-host",
    loadStory: (ref) => (ref === "cycle-a" ? viaRoute : loadStory(ref)),
  });
  assert.deepEqual(
    diagnostics.map((d) => [d.code, d.message]),
    [
      [
        "L-312",
        "Section instance in-a/in-b/in-a links cycle-a, which is already on its link path: cycle-host → cycle-a → cycle-b → cycle-a.",
      ],
    ],
  );
});

test("a cycle through a route of a story the reader cannot read is the fixed sentence, and the loader keeps only that route's links", async () => {
  const { loadStorySections, storySectionLoader } =
    await import("../../server/managed/story-embeds.mjs");
  const A = "00000000-0000-4000-8000-00000000000a";
  const B = "00000000-0000-4000-8000-00000000000b";
  const storyA = read("cycle-a").replace("cycle-b#se-b", `ws/${B}#rt-lib`);
  const storyB = read("cycle-b").replace("cycle-a#se-a", `ws/${A}#se-a`);
  const loaded = await loadStorySections({
    text: storyA,
    self: A,
    lookup: async (id) =>
      id === B ? { restricted: true, text: storyB } : null,
  });
  const linksOnly = [{ id: "in-a", link: `ws/${A}#se-a` }];
  assert.deepEqual(loaded.stories[B], {
    restricted: true,
    sections: { "se-b": linksOnly, "rt-lib": linksOnly },
  });
  assert.ok(!JSON.stringify(loaded).includes("Cycle b"));
  const { diagnostics } = compileStorySections(storyA, {
    self: `ws/${A}`,
    loadStory: storySectionLoader(loaded),
  });
  assert.deepEqual(
    diagnostics.map((d) => d.message),
    ["Section instance in-b forms a cycle through a part you cannot read."],
  );
});
