/**
 * Writes tests/fixtures/stories-rework/ (all but base.md and README.md) for the RS-32
 * contracts. An `after` that existing operations can produce is produced by running them; the
 * rest is spliced under the contract's rules. See lib.mjs for how to run it.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { read, root, diags, dispatch, src } from "./lib.mjs";
const DIR = "tests/fixtures/stories-rework/";
const out = (p, text) => {
  mkdirSync(root + DIR + p.split("/").slice(0, -1).join("/"), {
    recursive: true,
  });
  writeFileSync(root + DIR + p, text);
};
const json = (p, v) => out(p, JSON.stringify(v, null, 2) + "\n");
const base = read(DIR + "base.md");
const run = (text, ops) => {
  const r = dispatch.dispatchStoryOperations(text, ops);
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.text;
};
const once = (text, from, to) => {
  const i = text.indexOf(from);
  if (i < 0 || text.indexOf(from, i + 1) >= 0)
    throw new Error("not once: " + from);
  return text.slice(0, i) + to + text.slice(i + from.length);
};
const parses = (text) => {
  const p = src.parsePresentation(text);
  const probs = [...p.problems, ...p.slides.flatMap((s) => s.problems ?? [])];
  if (probs.length)
    throw new Error("parse problems " + JSON.stringify(probs).slice(0, 300));
};
const report = {};
const today = (name, text) => {
  parses(text);
  report[name] = diags(text);
  return report[name];
};

// ---- identity: ids on primitives -------------------------------------------------------------
const EXCLUDED = new Set([
  "box",
  "slot",
  "notes",
  "internal",
  "guidance",
  "incremental",
  ...src.EMBED_LEAVES,
  ...src.EMBED_CONTAINERS,
]);
function addPrimitiveIds(text, ids) {
  const lines = text.split("\n");
  const added = [];
  let k = 0;
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^ {0,3}(```|~~~)/.test(lines[i])) fence = !fence;
    if (fence) continue;
    const m = /^( {0,3}:::?)([A-Za-z][A-Za-z0-9-]*)(\{.*\})?[ \t]*$/.exec(
      lines[i],
    );
    if (!m || EXCLUDED.has(m[2]) || (m[3] && /\{#|\s#/.test(m[3]))) continue;
    const id = "p-" + ids[k++];
    lines[i] = m[3]
      ? m[1] + m[2] + (m[3] === "{}" ? `{#${id}}` : `{#${id} ` + m[3].slice(1))
      : m[1] + m[2] + `{#${id}}`;
    added.push({ kind: "primitive", id, line: i + 1 });
  }
  return { text: lines.join("\n"), added };
}
const idsPass = addPrimitiveIds(base, ["aaa", "aab", "aac", "aad", "aae"]);
const withIds = idsPass.text;
out("identity/ids-primitives.after.md", withIds);
json("identity/ids-primitives.json", {
  description:
    "The save-time id pass also gives every primitive directive (any container or leaf directive that is not a box, an embed, slot, notes, internal, guidance or incremental) a generated {#p-…} id. Only those lines change; a second run adds nothing.",
  before: DIR + "base.md",
  randomIds: ["aaa", "aab", "aac", "aad", "aae"],
  after: DIR + "identity/ids-primitives.after.md",
  added: idsPass.added,
  secondRunAdded: [],
  todayDiagnostics: today("ids-primitives", withIds),
});
if (addPrimitiveIds(withIds, ["zzz"]).added.length)
  throw new Error("not idempotent");

json("identity/matching.cases.json", {
  description:
    "Pairing the elements of the scene left (from) with the scene entered (to). Rules in order: 1 same id; 2 same role (title, subtitle); 3 same region kind and identical normalized text, in document order; 4 same embed kind and reference. Each element pairs at most once; the rest is unmatched. An element is {key, id?, role?, kind, text?, ref?, inside?}: key only names it in this file, inside is the key of its nearest matched-capable ancestor.",
  cases: [
    {
      name: "same id pairs, whatever moved",
      from: [{ key: "a", id: "b-engine", kind: "box" }],
      to: [{ key: "x", id: "b-engine", kind: "box" }],
      pairs: [["a", "x", "id"]],
      enter: [],
      leave: [],
    },
    {
      name: "id pairs across kinds",
      from: [{ key: "a", id: "b-engine", kind: "box" }],
      to: [{ key: "x", id: "b-engine", kind: "card" }],
      pairs: [["a", "x", "id"]],
      enter: [],
      leave: [],
    },
    {
      name: "titles pair by role even when the words changed",
      from: [{ key: "t", role: "title", kind: "heading", text: "Before" }],
      to: [{ key: "u", role: "title", kind: "heading", text: "After" }],
      pairs: [["t", "u", "role"]],
      enter: [],
      leave: [],
    },
    {
      name: "identical paragraph pairs by text",
      from: [
        {
          key: "p",
          kind: "paragraph",
          text: "One model that  every app reads",
        },
      ],
      to: [
        { key: "q", kind: "paragraph", text: "One model that every app reads" },
      ],
      pairs: [["p", "q", "text"]],
      enter: [],
      leave: [],
    },
    {
      name: "changed paragraph does not pair",
      from: [{ key: "p", kind: "paragraph", text: "One model" }],
      to: [{ key: "q", kind: "paragraph", text: "Two models" }],
      pairs: [],
      enter: ["q"],
      leave: ["p"],
    },
    {
      name: "same text of another kind does not pair",
      from: [{ key: "p", kind: "paragraph", text: "Sources" }],
      to: [{ key: "q", kind: "list", text: "Sources" }],
      pairs: [],
      enter: ["q"],
      leave: ["p"],
    },
    {
      name: "equal texts pair in document order",
      from: [
        { key: "p1", kind: "paragraph", text: "Same" },
        { key: "p2", kind: "paragraph", text: "Same" },
      ],
      to: [{ key: "q1", kind: "paragraph", text: "Same" }],
      pairs: [["p1", "q1", "text"]],
      enter: [],
      leave: ["p2"],
    },
    {
      name: "id wins over text",
      from: [
        { key: "a", id: "p-aaa", kind: "card", text: "Sources" },
        { key: "b", kind: "paragraph", text: "Sources" },
      ],
      to: [
        { key: "x", id: "p-aaa", kind: "card", text: "Changed" },
        { key: "y", kind: "paragraph", text: "Sources" },
      ],
      pairs: [
        ["a", "x", "id"],
        ["b", "y", "text"],
      ],
      enter: [],
      leave: [],
    },
    {
      name: "embeds without a shared id pair by kind and reference",
      from: [
        {
          key: "e",
          id: "e-one",
          kind: "diagram",
          ref: "ws/fixture-til-layers",
        },
      ],
      to: [
        {
          key: "f",
          id: "e-two",
          kind: "diagram",
          ref: "ws/fixture-til-layers",
        },
      ],
      pairs: [["e", "f", "ref"]],
      enter: [],
      leave: [],
    },
    {
      name: "a new element enters, a removed one leaves",
      from: [
        { key: "a", id: "b-sources", kind: "box" },
        { key: "b", id: "b-old", kind: "box" },
      ],
      to: [
        { key: "x", id: "b-sources", kind: "box" },
        { key: "y", id: "b-new", kind: "box" },
      ],
      pairs: [["a", "x", "id"]],
      enter: ["y"],
      leave: ["b"],
    },
    {
      name: "a matched child of a matched parent keeps its pair and moves with the parent",
      from: [
        { key: "a", id: "b-engine", kind: "box" },
        { key: "c", id: "p-aab", kind: "card", inside: "a" },
      ],
      to: [
        { key: "x", id: "b-engine", kind: "box" },
        { key: "z", id: "p-aab", kind: "card", inside: "x" },
      ],
      pairs: [
        ["a", "x", "id"],
        ["c", "z", "id"],
      ],
      geometry: ["x"],
      enter: [],
      leave: [],
    },
  ],
});

// ---- motion ----------------------------------------------------------------------------------
json("motion/transition-resolution.cases.json", {
  description:
    "Which transition and direction a scene change plays. Order: 1 the connection's transition; 2 the entered scene's own transition; 3 the story default; 4 the design's transition for the navigation meaning; 5 the design's stage transition; 6 fade. back and return play the transition that led into the scene being left, reversed. auto replaces the result when the entered scene (or, going back, the scene being left) has auto-animate and at least one pair matches. Reduced motion always gives none.",
  designs: {
    plain: { stage: { transition: "fade" } },
    meaning: {
      stage: { transition: "fade" },
      motion: { meaning: { continue: "slide", explore: "zoom", goto: "fade" } },
    },
  },
  cases: [
    {
      name: "nothing set anywhere",
      design: null,
      story: null,
      scene: null,
      connection: null,
      nav: "continue",
      expect: { transition: "fade", direction: "forward" },
    },
    {
      name: "the stage default",
      design: "plain",
      story: null,
      scene: null,
      connection: null,
      nav: "continue",
      expect: { transition: "fade", direction: "forward" },
    },
    {
      name: "meaning beats the stage default",
      design: "meaning",
      story: null,
      scene: null,
      connection: null,
      nav: "continue",
      expect: { transition: "slide", direction: "forward" },
    },
    {
      name: "explore zooms in",
      design: "meaning",
      story: null,
      scene: null,
      connection: null,
      nav: "explore",
      expect: { transition: "zoom", direction: "forward" },
    },
    {
      name: "return plays the explore transition backwards",
      design: "meaning",
      story: null,
      scene: null,
      connection: null,
      nav: "return",
      entered: { transition: "zoom" },
      expect: { transition: "zoom", direction: "back" },
    },
    {
      name: "back plays the continue transition backwards",
      design: "meaning",
      story: null,
      scene: null,
      connection: null,
      nav: "back",
      entered: { transition: "slide" },
      expect: { transition: "slide", direction: "back" },
    },
    {
      name: "the story default beats the design",
      design: "meaning",
      story: "fade",
      scene: null,
      connection: null,
      nav: "continue",
      expect: { transition: "fade", direction: "forward" },
    },
    {
      name: "the scene beats the story default",
      design: "meaning",
      story: "fade",
      scene: "zoom",
      connection: null,
      nav: "continue",
      expect: { transition: "zoom", direction: "forward" },
    },
    {
      name: "the connection beats the scene",
      design: "meaning",
      story: "fade",
      scene: "zoom",
      connection: "none",
      nav: "continue",
      expect: { transition: "none", direction: "forward" },
    },
    {
      name: "a route step with no connection uses the scene",
      design: "plain",
      story: null,
      scene: "slide",
      connection: null,
      nav: "continue",
      expect: { transition: "slide", direction: "forward" },
    },
    {
      name: "goto by meaning",
      design: "meaning",
      story: null,
      scene: null,
      connection: null,
      nav: "goto",
      expect: { transition: "fade", direction: "forward" },
    },
    {
      name: "auto-animate with a pair",
      design: "meaning",
      story: null,
      scene: "zoom",
      connection: null,
      nav: "continue",
      autoAnimate: true,
      pairs: 2,
      expect: { transition: "auto", direction: "forward" },
    },
    {
      name: "auto-animate without a pair falls back",
      design: "meaning",
      story: null,
      scene: null,
      connection: null,
      nav: "continue",
      autoAnimate: true,
      pairs: 0,
      expect: { transition: "slide", direction: "forward" },
    },
    {
      name: "auto-animate backwards",
      design: "plain",
      story: null,
      scene: null,
      connection: null,
      nav: "back",
      entered: { transition: "auto" },
      pairs: 2,
      expect: { transition: "auto", direction: "back" },
    },
    {
      name: "reduced motion",
      design: "meaning",
      story: null,
      scene: "zoom",
      connection: "slide",
      nav: "continue",
      reducedMotion: true,
      expect: { transition: "none", direction: "forward" },
    },
  ],
});
json("motion/build-beats.cases.json", {
  description:
    "What one element shows at each beat. states: gone (takes no space), hidden (keeps its space), enter:<effect>, shown, exit:<effect>. Beat 0 is the scene as opened. The default enter effect is appear, the default exit effect is disappear.",
  cases: [
    { build: {}, beats: 3, states: ["shown", "shown", "shown"] },
    {
      build: { reveal: "1-" },
      beats: 3,
      states: ["hidden", "enter:appear", "shown"],
    },
    {
      build: { reveal: "1-", animate: "slide-up" },
      beats: 3,
      states: ["hidden", "enter:slide-up", "shown"],
    },
    {
      build: { reveal: "2-" },
      beats: 3,
      states: ["hidden", "hidden", "enter:appear"],
    },
    {
      build: { reveal: "1-2" },
      beats: 4,
      states: ["hidden", "enter:appear", "shown", "exit:disappear"],
    },
    {
      build: { reveal: "1-2", exit: "shrink" },
      beats: 4,
      states: ["hidden", "enter:appear", "shown", "exit:shrink"],
    },
    {
      build: { only: "1-2", animate: "grow", exit: "shrink" },
      beats: 4,
      states: ["gone", "enter:grow", "shown", "exit:shrink"],
    },
    {
      build: { only: "1,3" },
      beats: 4,
      states: ["gone", "enter:appear", "exit:disappear", "enter:appear"],
    },
    {
      build: { exit: "disappear", reveal: "0-1" },
      beats: 3,
      refused: "L-009",
      note: "0 is no step; an element that is there at the start and leaves writes only=… or reveal=… from 1.",
    },
  ],
  going_back:
    "Stepping back one beat plays nothing: the element takes its state at that beat at once.",
});
const buildSrc = once(
  withIds,
  ":::box{#b-engine x=36 y=10 w=28 h=40}",
  ":::box{#b-engine x=36 y=10 w=28 h=40 only=1-2 exit=shrink}",
);
const buildOk = once(
  buildSrc,
  ':::card{#p-aae title="Faster answers" tone=neutral}',
  ':::card{#p-aae title="Faster answers" tone=neutral reveal=1- animate=slide-up speed=fast delay=2 easing=enter}',
);
out("motion/build-attributes.md", buildOk);
const buildBad = once(
  once(
    once(
      withIds,
      ':::card{#p-aad title="Fewer reports" tone=neutral}',
      ':::card{#p-aad title="Fewer reports" tone=neutral reveal=1- exit=explode}',
    ),
    ':::card{#p-aae title="Faster answers" tone=neutral}',
    ':::card{#p-aae title="Faster answers" tone=neutral reveal=1- speed=warp delay=31}',
  ),
  ":::box{#b-engine x=36 y=10 w=28 h=40}",
  ":::box{#b-engine x=36 y=10 w=28 h=40 exit=shrink}",
);
out("motion/build-attributes-refused.md", buildBad);
json("motion/build-attributes.expected.json", {
  description:
    "The build keys exit, speed, delay and easing on any directive with an id. Names come from the design's motion block (motion.design.yaml); delay is a whole number of tenths of a second, 0 to 30.",
  design: DIR + "motion/motion.design.yaml",
  accepted: {
    source: DIR + "motion/build-attributes.md",
    diagnostics: [],
    todayDiagnostics: today("build-attributes", buildOk),
  },
  refused: {
    source: DIR + "motion/build-attributes-refused.md",
    diagnostics: [
      {
        severity: "error",
        code: "L-007",
        slide: "s-value",
        element: "p-aad",
        message: "Exit effect explode is not in the template's list.",
      },
      {
        severity: "error",
        code: "L-007",
        slide: "s-value",
        element: "p-aae",
        message: "Speed warp is not in the template's list.",
      },
      {
        severity: "error",
        code: "L-009",
        slide: "s-value",
        element: "p-aae",
        message: 'delay="31" is not a whole number from 0 to 30.',
      },
      {
        severity: "warn",
        code: "L-009",
        slide: "s-overview",
        element: "b-engine",
        message:
          "exit=shrink has no effect: the element never leaves (give it only= or a closed reveal=).",
      },
    ],
    todayDiagnostics: today("build-attributes-refused", buildBad),
  },
});
out(
  "motion/motion.design.yaml",
  [
    "# The motion block of a Story design under the RS-32 motion contract. transitions and",
    "# animations are today's keys; exits, speeds, easings and meaning are new and optional.",
    "motion:",
    "  transitions: [none, fade, slide, zoom]",
    "  animations: [appear, slide-up, grow]",
    "  exits: [disappear, slide-down, shrink]",
    "  speeds: { fast: 200, base: 400, slow: 700 }",
    "  easings: [standard, enter, exit]",
    "  meaning: { continue: slide, explore: zoom, goto: fade }",
    "",
  ].join("\n"),
);
const hiddenRouted = run(base, [
  { op: "setSlideHeader", slideId: "s-security", set: { hidden: true } },
]);
out("motion/hidden-retired.md", hiddenRouted);
json("motion/hidden-retired.expected.json", {
  description:
    "In a story with routes the hidden flag is retired: the compiler warns, keeps the slide off every route, and the Validation fix runs setSceneVisibility. A slides-only story keeps hidden without a diagnostic.",
  routed: {
    source: DIR + "motion/hidden-retired.md",
    diagnostics: [
      {
        severity: "warn",
        code: "L-413",
        slide: "s-security",
        message:
          "hidden is retired in a story with routes; the slide is off a route when no route lists it.",
        repair: "Take the slide off the routes and remove hidden.",
      },
    ],
    effectiveStops: {
      "rt-exec": ["s-open", "s-overview", "s-value", "s-next"],
      "rt-tech": ["s-open", "s-overview", "sc-arch", "s-next"],
    },
    fix: [
      { op: "setSceneVisibility", id: "s-security", route: "*", state: "off" },
    ],
    fixedSource: DIR + "operations/visibility-hidden-migrated.after.md",
    todayDiagnostics: today("hidden-retired", hiddenRouted),
  },
  slidesOnly: {
    source: "tests/fixtures/stories/slides-only.md",
    newDiagnostics: [],
  },
});

// ---- operations ------------------------------------------------------------------------------
const op = (name, v) => json(`operations/${name}.json`, v);
const fx = (
  name,
  description,
  before,
  beforeText,
  operations,
  afterText,
  previews,
  repeat,
  extra = {},
) => {
  out(`operations/${name}.after.md`, afterText);
  op(name, {
    description,
    before,
    operations,
    after: DIR + `operations/${name}.after.md`,
    previews,
    newStoryDiagnostics: [],
    repeat,
    ...extra,
    todayDiagnostics: today(name, afterText),
  });
};
const BASE = DIR + "base.md";
const IDS = DIR + "identity/ids-primitives.after.md";

// duplicateScene, a slide
{
  const body = base.slice(
    base.indexOf("# One platform"),
    base.indexOf("--- {#s-value"),
  );
  let t = run(base, [
    {
      op: "insertScene",
      scene: {
        kind: "slide",
        id: "s-overview-2",
        layout: "title-content",
        title: "X",
      },
      after: "s-overview",
      route: "rt-exec",
    },
    { op: "addStop", route: "rt-tech", stop: "s-overview-2", at: 2 },
    {
      op: "setSlideHeader",
      slideId: "s-overview-2",
      set: { autoAnimate: true },
    },
  ]);
  t = once(t, "# X\n\n", body);
  fx(
    "duplicate-slide",
    "Duplicate a slide and turn auto-animate on in the copy. The copy follows its source in the text and on every route that stops at the source; its element ids are the source's, so the two slides pair by id.",
    BASE,
    base,
    [
      {
        op: "duplicateScene",
        id: "s-overview",
        newId: "s-overview-2",
        autoAnimate: true,
      },
    ],
    t,
    [
      "Scene s-overview duplicated as s-overview-2 on 2 routes, auto-animate on.",
    ],
    "duplicate-id",
  );
}
// duplicateScene, an asset scene
{
  const entry = base.slice(
    base.indexOf("    - type: diagram"),
    base.indexOf("    - type: image"),
  );
  const copy = entry
    .replace("id: sc-arch", "id: sc-arch-2")
    .replace("id: bt-src", "id: bt-src-2")
    .replace("id: bt-eng", "id: bt-eng-2");
  let t = once(base, entry, entry + copy);
  t = run(t, [{ op: "addStop", route: "rt-tech", stop: "sc-arch-2", at: 3 }]);
  fx(
    "duplicate-asset-scene",
    "Duplicate a diagram scene. The copy's entry follows its source's; its beats take new ids (given here, generated otherwise); connections are not copied.",
    BASE,
    base,
    [
      {
        op: "duplicateScene",
        id: "sc-arch",
        newId: "sc-arch-2",
        ids: { "bt-src": "bt-src-2", "bt-eng": "bt-eng-2" },
      },
    ],
    t,
    ["Scene sc-arch duplicated as sc-arch-2 on 1 route."],
    "duplicate-id",
  );
}
// duplicateBlock
{
  const block =
    ':::box{#b-engine x=36 y=10 w=28 h=40}\n:::card{title="Engine" tone=neutral}\nOne model that every app reads\n:::\n:::\n\n';
  const copy = block.replace("#b-engine x=36 y=10", "#b-engine-2 x=38 y=12");
  const t = once(base, block, block + copy);
  fx(
    "duplicate-block",
    "Duplicate a box. The copy follows its source with one blank line between, takes a new id and sits 2 per cent right and down (kept inside its region).",
    BASE,
    base,
    [
      {
        op: "duplicateBlock",
        slideId: "s-overview",
        blockId: "b-engine",
        id: "b-engine-2",
      },
    ],
    t,
    ["Slide s-overview: box b-engine duplicated as b-engine-2."],
    "duplicate-id",
  );
}
// setBuild
fx(
  "build-set",
  "Set build attributes on a primitive and on a box. Each element's line gains the keys at the end of its braces, in the order reveal, only, animate, exit, speed, delay, easing.",
  IDS,
  withIds,
  [
    {
      op: "setBuild",
      slideId: "s-value",
      elementId: "p-aae",
      set: {
        reveal: "1-",
        animate: "slide-up",
        speed: "fast",
        delay: 2,
        easing: "enter",
      },
    },
    {
      op: "setBuild",
      slideId: "s-overview",
      elementId: "b-engine",
      set: { only: "1-2", exit: "shrink" },
    },
  ],
  buildOk,
  [
    "Slide s-value: element p-aae reveal, animate, speed, delay, easing set.",
    "Slide s-overview: element b-engine only, exit set.",
  ],
  "no-op",
);
// setBuildOrder
fx(
  "build-order",
  "Give the elements of a slide their build order: the first group enters at step 1, the second at step 2. An element left out loses its open reveal.",
  BASE,
  base,
  [
    {
      op: "setBuildOrder",
      slideId: "s-overview",
      order: [["b-sources"], ["b-engine"]],
    },
  ],
  run(base, [
    {
      op: "setBox",
      slideId: "s-overview",
      boxId: "b-sources",
      set: { reveal: "1-" },
    },
    {
      op: "setBox",
      slideId: "s-overview",
      boxId: "b-engine",
      set: { reveal: "2-" },
    },
  ]),
  ["Slide s-overview: build order set, 2 steps."],
  "no-op",
);
// setSceneVisibility
fx(
  "visibility-off",
  "Take a scene off one route. Its optional mark goes with the stop; the scene stays in the story.",
  BASE,
  base,
  [
    {
      op: "setSceneVisibility",
      id: "s-security",
      route: "rt-tech",
      state: "off",
    },
  ],
  run(base, [{ op: "removeStop", route: "rt-tech", stop: "s-security" }]),
  ["Scene s-security is off Technical tour."],
  "no-op",
  { newStoryDiagnostics: ["L-405"] },
);
fx(
  "visibility-optional",
  "Make a stop optional on one route.",
  BASE,
  base,
  [
    {
      op: "setSceneVisibility",
      id: "s-value",
      route: "rt-exec",
      state: "optional",
    },
  ],
  run(base, [{ op: "markStopOptional", route: "rt-exec", stop: "s-value" }]),
  ["Scene s-value is optional on Executive walkthrough."],
  "no-op",
);
fx(
  "visibility-stop",
  "Put a scene on a route at a position (the end when no position is given).",
  BASE,
  base,
  [
    {
      op: "setSceneVisibility",
      id: "s-security",
      route: "rt-exec",
      state: "stop",
      at: 3,
    },
  ],
  run(base, [{ op: "addStop", route: "rt-exec", stop: "s-security", at: 3 }]),
  ["Scene s-security is a stop of Executive walkthrough."],
  "no-op",
);
fx(
  "visibility-hidden-migrated",
  "Off every route, on a slide that still carries the retired hidden flag: the stops go and the flag is removed from the header.",
  DIR + "motion/hidden-retired.md",
  hiddenRouted,
  [{ op: "setSceneVisibility", id: "s-security", route: "*", state: "off" }],
  run(hiddenRouted, [
    { op: "removeStop", route: "rt-tech", stop: "s-security" },
    { op: "setSlideHeader", slideId: "s-security", unset: ["hidden"] },
  ]),
  ["Scene s-security is off every route; hidden removed."],
  "no-op",
  { newStoryDiagnostics: ["L-405"] },
);
// addDetailScene
{
  const t = run(base, [
    {
      op: "insertScene",
      scene: {
        kind: "slide",
        id: "s-detail",
        layout: "title-content",
        title: "Architecture in detail",
      },
      after: "s-overview",
      route: "rt-exec",
    },
    { op: "removeStop", route: "rt-exec", stop: "s-detail" },
    {
      op: "createConnection",
      id: "cn-detail",
      from: "s-overview",
      to: "s-detail",
      meaning: "explore",
      label: "Architecture in detail",
    },
  ]);
  fx(
    "detail-scene",
    "Add a detail scene under a scene: a new slide after its parent in the text, on no route, reached by a labelled explore connection.",
    BASE,
    base,
    [
      {
        op: "addDetailScene",
        from: "s-overview",
        scene: {
          kind: "slide",
          id: "s-detail",
          layout: "title-content",
          title: "Architecture in detail",
        },
        label: "Architecture in detail",
        connectionId: "cn-detail",
      },
    ],
    t,
    [
      'New detail scene s-detail from s-overview, labelled "Architecture in detail".',
    ],
    "duplicate-id",
  );
}
// setTransition
fx(
  "transition-connection",
  "A connection's own transition: a new last key of the connection.",
  BASE,
  base,
  [
    {
      op: "setTransition",
      target: { connection: "cn-query" },
      transition: "zoom",
    },
  ],
  once(
    base,
    '      label: "How a query runs"\n',
    '      label: "How a query runs"\n      transition: zoom\n',
  ),
  ["Connection cn-query: transition zoom."],
  "no-op",
);
fx(
  "transition-scene",
  "A native scene's transition: an envelope key after the scene's entry keys and before its explanation.",
  BASE,
  base,
  [{ op: "setTransition", target: { scene: "sc-arch" }, transition: "fade" }],
  once(
    base,
    "      lens: technical\n",
    "      lens: technical\n      transition: fade\n",
  ),
  ["Scene sc-arch: transition fade."],
  "no-op",
);
fx(
  "transition-slide",
  "A slide scene's transition is its header key; the same bytes setSlideHeader writes.",
  BASE,
  base,
  [{ op: "setTransition", target: { scene: "s-value" }, transition: "zoom" }],
  run(base, [
    { op: "setSlideHeader", slideId: "s-value", set: { transition: "zoom" } },
  ]),
  ["Slide s-value: header transition=zoom."],
  "no-op",
);
fx(
  "transition-story",
  "The story default; the same bytes setFrontmatter writes.",
  BASE,
  base,
  [{ op: "setTransition", target: "story", transition: "slide" }],
  run(base, [
    { op: "setFrontmatter", set: { defaults: { transition: "slide" } } },
  ]),
  ["Front matter: defaults set."],
  "no-op",
);
// linkElement
fx(
  "link-scene",
  "Link an element to a scene: a link attribute naming the scene id. Activating it in the player is a go-to.",
  BASE,
  base,
  [
    {
      op: "linkElement",
      slideId: "s-overview",
      elementId: "b-engine",
      target: { scene: "sc-arch" },
    },
  ],
  once(
    base,
    ":::box{#b-engine x=36 y=10 w=28 h=40}",
    ':::box{#b-engine x=36 y=10 w=28 h=40 link="#sc-arch"}',
  ),
  ["Slide s-overview: element b-engine links to scene sc-arch."],
  "no-op",
);
fx(
  "link-website",
  "Link an element to a web address.",
  BASE,
  base,
  [
    {
      op: "linkElement",
      slideId: "s-overview",
      elementId: "b-sources",
      target: { url: "https://example.invalid/sources" },
    },
  ],
  once(
    base,
    ":::box{#b-sources x=4 y=10 w=28 h=40}",
    ':::box{#b-sources x=4 y=10 w=28 h=40 link="https://example.invalid/sources"}',
  ),
  [
    "Slide s-overview: element b-sources links to https://example.invalid/sources.",
  ],
  "no-op",
);

// refusals
const refusal = (
  name,
  description,
  before,
  operations,
  reason,
  messageIncludes,
) =>
  json(`operations/refusals/${name}.json`, {
    description,
    before,
    operations,
    index: operations.length - 1,
    reason,
    messageIncludes,
  });
refusal(
  "duplicate-unknown",
  "Duplicating a scene the story lacks.",
  BASE,
  [{ op: "duplicateScene", id: "s-nope" }],
  "unknown-scene",
  ["s-nope"],
);
refusal(
  "duplicate-taken-id",
  "A new id the story already has.",
  BASE,
  [{ op: "duplicateScene", id: "s-overview", newId: "s-value" }],
  "duplicate-id",
  ["s-value"],
);
refusal(
  "duplicate-auto-animate-asset",
  "auto-animate belongs to slides.",
  BASE,
  [
    {
      op: "duplicateScene",
      id: "sc-arch",
      newId: "sc-arch-2",
      autoAnimate: true,
    },
  ],
  "invalid-value",
  ["auto-animate"],
);
refusal(
  "build-unknown-element",
  "A build on an element the slide lacks.",
  IDS,
  [
    {
      op: "setBuild",
      slideId: "s-value",
      elementId: "p-zzz",
      set: { reveal: "1-" },
    },
  ],
  "unknown-id",
  ["p-zzz"],
);
refusal(
  "build-bad-step",
  "A step that is no step, range or list.",
  IDS,
  [
    {
      op: "setBuild",
      slideId: "s-value",
      elementId: "p-aae",
      set: { reveal: "0-" },
    },
  ],
  "invalid-value",
  ["reveal"],
);
refusal(
  "build-order-has-only",
  "Build order cannot reorder an element that also leaves; set it with setBuild.",
  DIR + "motion/build-attributes.md",
  [
    {
      op: "setBuildOrder",
      slideId: "s-overview",
      order: [["b-engine"], ["b-sources"]],
    },
  ],
  "invalid-value",
  ["b-engine", "only"],
);
refusal(
  "visibility-last-stop",
  "A route keeps its last stop.",
  DIR + "operations/refusals/one-stop-route.md",
  [{ op: "setSceneVisibility", id: "s-open", route: "rt-one", state: "off" }],
  "last-stop",
  ["rt-one"],
);
out(
  "operations/refusals/one-stop-route.md",
  run(base, [
    { op: "createRoute", id: "rt-one", title: "One", stops: ["s-open"] },
  ]),
);
refusal(
  "detail-without-label",
  "An explore connection needs a label.",
  BASE,
  [
    {
      op: "addDetailScene",
      from: "s-overview",
      scene: {
        kind: "slide",
        id: "s-detail",
        layout: "title-content",
        title: "Detail",
      },
      label: "",
    },
  ],
  "invalid-value",
  ["label"],
);
refusal(
  "transition-unknown-target",
  "A transition on a connection the story lacks.",
  BASE,
  [
    {
      op: "setTransition",
      target: { connection: "cn-nope" },
      transition: "zoom",
    },
  ],
  "unknown-connection",
  ["cn-nope"],
);
refusal(
  "link-unknown-scene",
  "A link to a scene the story lacks.",
  BASE,
  [
    {
      op: "linkElement",
      slideId: "s-overview",
      elementId: "b-engine",
      target: { scene: "s-nope" },
    },
  ],
  "unknown-scene",
  ["s-nope"],
);
refusal(
  "link-unsafe-address",
  "Only http and https addresses.",
  BASE,
  [
    {
      op: "linkElement",
      slideId: "s-overview",
      elementId: "b-engine",
      target: { url: "javascript:alert(1)" },
    },
  ],
  "invalid-value",
  ["address"],
);

console.log(JSON.stringify(report, null, 1));
