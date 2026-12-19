/**
 * DG-475 milestone 2 (data half): a beat of an illustration scene names a figure progress or
 * state (`figure:`), the envelope reads its shape (L-001), the resolver checks its part and
 * state against the illustration's figure model (L-317) and the manifest carries it as the
 * scene's `beatFigures`. Pure: the resolver runs over an in-memory lookup.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  beatFigureProblem,
  figureTargets,
  readBeatFigure,
} from "../../server/managed/story-figure.mjs";
import { compileStory } from "../../server/managed/story-envelope.mjs";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import { resolveStory } from "../../server/managed/story-resolution.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const MODELS = `${root}src/illustration/figure/models/`;
// The figure models the figure model round trip keeps: a single hero `lid` with the states
// `ajar` and `open`, and a hero family `key-1`..`key-6` with `ready` and `pressed`.
const LID_CASE = readFileSync(`${MODELS}hinged-lid-case.figure.yaml`, "utf8");
const KEYS = readFileSync(`${MODELS}key-family-device.figure.yaml`, "utf8");
const PLAIN = `diagram: "2"\nkind: illustration\ntitle: Drawn, not a model\nsvg: "<svg/>"\n`;

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const compile = (text) => compileStory(text, parsePresentation(text).slides);

const story = (scenes) => `---
kind: k
template: t
story:
  scenes:
${scenes}
  routes:
    - { id: rt-a, title: A, default: true, stops: [sc-a] }
---
`;

test("readBeatFigure: a progress, a state, or both; a state alone is the settled figure", () => {
  assert.deepEqual(readBeatFigure({ progress: 0.4 }), {
    figure: { progress: 0.4 },
    problems: [],
  });
  assert.deepEqual(readBeatFigure({ progress: 0 }).figure, { progress: 0 });
  assert.deepEqual(readBeatFigure({ state: { part: "lid", name: "open" } }), {
    figure: { progress: 1, state: { part: "lid", name: "open" } },
    problems: [],
  });
  assert.deepEqual(
    readBeatFigure({ progress: 0.5, state: { part: "lid", name: null } })
      .figure,
    { progress: 0.5, state: { part: "lid", name: null } },
  );
});

test("readBeatFigure: every malformed value is refused with a sentence naming it", () => {
  const cases = [
    [null, /figure must be a map/],
    [0.5, /figure must be a map/],
    [[], /figure must be a map.*not a list/],
    [{}, /figure needs progress \(0 to 1\), state/],
    [{ progress: 1.5 }, /progress must be a number from 0 to 1, not 1.5/],
    [{ progress: -0.1 }, /progress must be a number from 0 to 1/],
    [{ progress: "0.5" }, /progress must be a number from 0 to 1, not 0.5/],
    [{ progress: Infinity }, /progress must be a number from 0 to 1/],
    [{ progress: 0.5, speed: 2 }, /figure: unknown key speed/],
    [{ state: "lid" }, /state must be a map \{ part, name \}/],
    [{ state: { name: "open" } }, /state needs part/],
    [{ state: { part: "lid" } }, /state needs name.*null for its rest pose/],
    [{ state: { part: "1lid", name: "open" } }, /part 1lid is not a part id/],
    [
      { state: { part: "lid", name: "op en" } },
      /name op en is not a state name/,
    ],
    [{ state: { part: "lid", name: "rest" } }, /name rest is written null/],
    [{ state: { part: "lid", name: "open", at: 1 } }, /state: unknown key at/],
  ];
  for (const [value, pattern] of cases) {
    const { figure, problems } = readBeatFigure(value);
    assert.equal(figure, null, JSON.stringify(value));
    assert.ok(
      problems.some((p) => pattern.test(p)),
      `${JSON.stringify(value)}: ${problems.join(" | ")}`,
    );
  }
});

test("figureTargets: the hero parts that declare states, in model order; null without a model", () => {
  const lid = figureTargets({
    model: "atlas-figure/1",
    hero: "lid",
    parts: [
      { id: "body", states: { up: {} } },
      { id: "lid", states: { ajar: {}, open: {} } },
    ],
  });
  // `body` declares states but is no hero: the live figure never moves it.
  assert.deepEqual([...lid], [["lid", ["ajar", "open"]]]);
  const family = figureTargets({
    model: "atlas-figure/1",
    hero: ["a", "b"],
    parts: [
      { id: "a", states: { pressed: {} } },
      { id: "b", states: { pressed: {} } },
    ],
  });
  assert.deepEqual([...family.keys()], ["a", "b"]);
  assert.equal(figureTargets(null), null);
  assert.equal(figureTargets({ model: "atlas-figure/2", parts: [] }), null);
  assert.equal(figureTargets({ model: "atlas-figure/1" }), null);
  assert.equal(
    figureTargets({ model: "atlas-figure/1", hero: "x", parts: [{ id: "x" }] })
      .size,
    0,
  );
});

test("beatFigureProblem: names the part or state the model lacks, never accepts an invented one", () => {
  const targets = new Map([["lid", ["ajar", "open"]]]);
  assert.equal(beatFigureProblem({ progress: 0.3 }, targets), null);
  assert.equal(
    beatFigureProblem(
      { progress: 1, state: { part: "lid", name: "open" } },
      targets,
    ),
    null,
  );
  assert.equal(
    beatFigureProblem(
      { progress: 1, state: { part: "lid", name: null } },
      targets,
    ),
    null,
  );
  assert.equal(
    beatFigureProblem(
      { progress: 1, state: { part: "lid", name: "shut" } },
      targets,
    ),
    "part lid has no state shut; its states are ajar and open",
  );
  assert.equal(
    beatFigureProblem(
      { progress: 1, state: { part: "body", name: null } },
      targets,
    ),
    "the figure has no part body with states; the part with states is lid",
  );
  assert.equal(
    beatFigureProblem(
      { progress: 1, state: { part: "lid", name: null } },
      new Map(),
    ),
    "the figure has no part lid with states; none of its parts has states",
  );
  assert.match(
    beatFigureProblem({ progress: 0.5 }, null),
    /not a figure model/,
  );
});

test("the envelope compiles an illustration beat's figure, normalized; a beat without one has no figure key", () => {
  const { story: compiled, diagnostics } = compile(
    story(`    - type: illustration
      id: sc-a
      ref: ws/${uuid(1)}
      beats:
        - { id: bt-one, label: Assembled }
        - id: bt-two
          figure: { progress: 0.25 }
        - id: bt-three
          figure: { state: { part: lid, name: open } }
        - id: bt-four
          figure: { progress: 0.5, state: { part: lid, name: null } }`),
  );
  assert.deepEqual(diagnostics, []);
  const beats = compiled.scenes.find((s) => s.id === "sc-a").beats;
  assert.ok(!("figure" in beats[0]));
  assert.deepEqual(
    beats.slice(1).map((b) => b.figure),
    [
      { progress: 0.25 },
      { progress: 1, state: { part: "lid", name: "open" } },
      { progress: 0.5, state: { part: "lid", name: null } },
    ],
  );
});

test("the envelope refuses figure on another scene's beat and a malformed figure (L-001, at its line)", () => {
  const { story: compiled, diagnostics } = compile(
    story(`    - type: diagram
      id: sc-a
      ref: ws/${uuid(1)}
      beats:
        - id: bt-one
          figure: { progress: 0.5 }
    - type: illustration
      id: sc-b
      ref: ws/${uuid(2)}
      beats:
        - id: bt-two
          figure: { progress: 2 }
        - id: bt-three
          figure: { state: { part: lid } }`),
  );
  assert.deepEqual(
    diagnostics
      .filter((d) => d.code === "L-001")
      .map((d) => [d.line, d.sceneId, d.message]),
    [
      [
        11,
        "sc-a",
        "Scene sc-a, beat 1: figure names a figure progress or state, which only a beat of an illustration scene takes.",
      ],
      [
        17,
        "sc-b",
        "Scene sc-b, beat 1: figure: progress must be a number from 0 to 1, not 2.",
      ],
      [
        19,
        "sc-b",
        "Scene sc-b, beat 2: figure: state needs name, a state of the part, or null for its rest pose.",
      ],
    ],
  );
  for (const scene of compiled.scenes)
    for (const beat of scene.beats) assert.ok(!("figure" in beat), beat.id);
});

/** One illustration asset per id: `texts` id to its source text. */
function assets(texts) {
  const calls = [];
  const lookup = async (input) => {
    calls.push(input);
    const text = texts[input.documentId];
    if (text === undefined || input.kind !== "diagram") return null;
    return {
      status: "published",
      target: {
        documentId: input.documentId,
        revisionId: uuid(500 + Number(input.documentId.slice(-3))),
        publicationId: uuid(700 + Number(input.documentId.slice(-3))),
      },
      text,
    };
  };
  return { lookup, calls };
}
const resolve = (text, store, budgets) =>
  resolveStory({
    root: { documentId: uuid(999), revisionId: uuid(998), text },
    lookup: store.lookup,
    budgets,
  });
const FIGURE_STORY = `---
kind: k
template: t
story:
  scenes:
    - type: illustration
      id: sc-case
      ref: ws/${uuid(1)}
      beats:
        - { id: bt-build, figure: { progress: 0.5 } }
        - { id: bt-plain, label: Just the case }
        - { id: bt-open, figure: { state: { part: lid, name: open } } }
        - { id: bt-shut, figure: { progress: 1, state: { part: lid, name: null } } }
    - type: illustration
      id: sc-keys
      ref: ws/${uuid(2)}
      beats:
        - { id: bt-k1, figure: { state: { part: key-3, name: pressed } } }
        - { id: bt-k2, figure: { state: { part: body, name: pressed } } }
        - { id: bt-k3, figure: { state: { part: key-1, name: open } } }
    - type: illustration
      id: sc-drawn
      ref: ws/${uuid(3)}
      beats:
        - { id: bt-d1, figure: { progress: 0.2 } }
    - type: illustration
      id: sc-none
      ref: ws/${uuid(1)}
      beats:
        - { id: bt-n1 }
  routes:
    - { id: rt-a, title: A, default: true, stops: [sc-case, sc-keys, sc-drawn, sc-none] }
---
`;

test("the manifest carries each beat's figure aligned with the beats; one the model lacks is null and L-317", async () => {
  const store = assets({
    [uuid(1)]: LID_CASE,
    [uuid(2)]: KEYS,
    [uuid(3)]: PLAIN,
  });
  const out = await resolve(FIGURE_STORY, store);
  const scene = new Map(out.scenes.map((s) => [s.id, s]));
  assert.deepEqual(scene.get("sc-case").beatFigures, [
    { progress: 0.5 },
    null,
    { progress: 1, state: { part: "lid", name: "open" } },
    { progress: 1, state: { part: "lid", name: null } },
  ]);
  assert.deepEqual(scene.get("sc-case").beatIds, [
    "bt-build",
    "bt-plain",
    "bt-open",
    "bt-shut",
  ]);
  assert.deepEqual(scene.get("sc-keys").beatFigures, [
    { progress: 1, state: { part: "key-3", name: "pressed" } },
    null,
    null,
  ]);
  // Every beat's figure refused: no beatFigures at all, as a scene without figure beats.
  assert.ok(!("beatFigures" in scene.get("sc-drawn")));
  assert.ok(!("beatFigures" in scene.get("sc-none")));
  assert.equal(scene.get("sc-drawn").status, "ok");
  assert.deepEqual(
    out.diagnostics.map((d) => [
      d.code,
      d.severity,
      d.stage,
      d.key,
      d.beat,
      d.message,
    ]),
    [
      [
        "L-317",
        "error",
        "references",
        "sc-keys",
        2,
        "sc-keys, beat 2: the figure has no part body with states; the parts with states are key-1, key-2, key-3, key-4, key-5 and key-6.",
      ],
      [
        "L-317",
        "error",
        "references",
        "sc-keys",
        3,
        "sc-keys, beat 3: part key-1 has no state open; its states are ready and pressed.",
      ],
      [
        "L-317",
        "error",
        "references",
        "sc-drawn",
        1,
        "sc-drawn, beat 1: the illustration is not a figure model (atlas-figure/1), so it has no progress or states to name.",
      ],
    ],
  );
  // The manifest never holds the compiled envelope's objects.
  const again = await resolve(FIGURE_STORY, store);
  assert.notEqual(again.scenes[0].beatFigures[0], out.scenes[0].beatFigures[0]);
  // The manifest, diagnostics included, is a valid StoryManifest.
  const { usage, ...rest } = out;
  assert.ok(usage.sourceBytes > 0);
  assert.doesNotThrow(() =>
    validateManagedModel("StoryManifest", {
      story: uuid(999),
      revisionId: uuid(998),
      resolvedAt: "2026-12-19T00:00:00.000Z",
      ...rest,
    }),
  );
});

test("an illustration is read for its figures only when a beat names one, charged once per revision", async () => {
  const plain = `---
kind: k
template: t
story:
  scenes:
    - type: illustration
      id: sc-a
      ref: ws/${uuid(1)}
      beats:
        - { id: bt-a }
  routes:
    - { id: rt-a, title: A, default: true, stops: [sc-a] }
---
`;
  const store = assets({
    [uuid(1)]: LID_CASE,
    [uuid(2)]: KEYS,
    [uuid(3)]: PLAIN,
  });
  const none = await resolve(plain, store);
  assert.equal(none.usage.sourceBytes, 0);
  assert.ok(!("beatFigures" in none.scenes[0]));
  const out = await resolve(FIGURE_STORY, store);
  // sc-case and sc-none read one revision: charged once; sc-none names no figure anyway.
  const bytes = (t) => Buffer.byteLength(t, "utf8");
  assert.equal(
    out.usage.sourceBytes,
    bytes(LID_CASE) + bytes(KEYS) + bytes(PLAIN),
  );
  // Past the source budget the scene is the over-budget placeholder, as a chart's is.
  const tight = await resolve(FIGURE_STORY, store, {
    sourceBytes: bytes(LID_CASE),
  });
  const scene = new Map(tight.scenes.map((s) => [s.id, s]));
  assert.ok(scene.get("sc-case").beatFigures);
  assert.deepEqual(scene.get("sc-keys"), {
    id: "sc-keys",
    status: "over-budget",
    fallback: "",
  });
});

test("the manifest schema refuses a beat figure outside its shape", () => {
  const manifest = (beatFigures) => ({
    story: uuid(999),
    revisionId: uuid(998),
    resolvedAt: "2026-12-19T00:00:00.000Z",
    title: "",
    scenes: [
      {
        id: "sc-a",
        status: "ok",
        type: "illustration",
        title: "Illustration",
        capabilities: ["show", "open-in-atlas"],
        documentId: uuid(1),
        revisionId: uuid(2),
        revisionKind: "publication",
        beatFigures,
      },
    ],
    sections: [],
    routes: [{ id: "rt-a", title: "A", default: true, stops: ["sc-a"] }],
    connections: [],
    diagnostics: [],
  });
  assert.doesNotThrow(() =>
    validateManagedModel(
      "StoryManifest",
      manifest([null, { progress: 1, state: { part: "lid", name: null } }]),
    ),
  );
  for (const bad of [
    [{ progress: 2 }],
    [{ state: { part: "lid", name: "open" } }],
    [{ progress: 1, state: { part: "lid" } }],
    [{ progress: 1, state: { part: "lid", name: "open" }, extra: true }],
    [],
  ])
    assert.throws(
      () => validateManagedModel("StoryManifest", manifest(bad)),
      undefined,
      JSON.stringify(bad),
    );
});
