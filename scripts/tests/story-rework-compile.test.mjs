// RS-32 stories rework, compiler part (DG-367, DG-368, DG-370, DG-363): the build keys, the
// five transition places, element links and the retired hidden flag, checked against the
// fixtures in tests/fixtures/stories-rework/ (the definition of done) and the motion contract
// (planning/Research/RS-32-stories-rework/outputs/2026-11-21-contract-motion.md §1, §2, §6-§8).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { parse } from "yaml";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
// A namespace import, so the file links on a base without `effectiveStops` and each test that
// needs it fails on its own there.
import * as envelope from "../../server/managed/story-envelope.mjs";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import {
  contractFromManifest,
  parseTemplate,
  requiredBump,
  validateTemplate,
} from "../../server/managed/story-template.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import { CORPORATE_1_1_2 } from "../../tests/fixtures/presentation-contract/corporate-sample-1.1.2.mjs";

const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const json = (path) => JSON.parse(read(path));
const rework = "tests/fixtures/stories-rework/";
const designMotion = parse(read(`${rework}motion/motion.design.yaml`)).motion;
/** The corporate contract with the motion block of motion.design.yaml. */
const motionContract = { ...contract, motion: designMotion };
const compile = (text, c = motionContract) =>
  compilePresentation(text, c, undefined, { purpose: "save" });
/** A diagnostic in the fixtures' `todayDiagnostics` line format. */
const line = (d) =>
  `${d.severity} ${d.code} ${d.slide ?? ""} L${d.range?.line}: ${d.message}`;
const brief = ({ severity, code, slide, element, message }) => ({
  severity,
  code,
  slide,
  element,
  message,
});

test("DG-368: the build keys on directives with an id compile with no diagnostic", () => {
  const expected = json(`${rework}motion/build-attributes.expected.json`);
  assert.equal(expected.design, `${rework}motion/motion.design.yaml`);
  const { diagnostics, tree } = compile(read(expected.accepted.source));
  assert.deepEqual(diagnostics, expected.accepted.diagnostics);
  const card = JSON.stringify(tree);
  for (const fragment of [
    '"exit":"shrink"',
    '"speed":"fast"',
    '"delay":2',
    '"easing":"enter"',
  ])
    assert.ok(card.includes(fragment), `the tree carries ${fragment}`);
});

test("DG-368: unknown names, a delay out of range and an exit that never plays are the fixture's diagnostics", () => {
  const expected = json(`${rework}motion/build-attributes.expected.json`);
  const { diagnostics } = compile(read(expected.refused.source));
  assert.deepEqual(diagnostics.map(brief), expected.refused.diagnostics);
});

test("DG-368: without exits, speeds and easings a design takes the section 1 defaults", () => {
  const text = read(`${rework}motion/build-attributes.md`);
  // corporate.mjs has no exits: only the default `disappear` is a valid exit name.
  const lines = compile(text, contract).diagnostics.map(line);
  assert.deepEqual(lines, [
    "error L-007 s-overview L59: Exit effect shrink is not in the template's list.",
  ]);
  const fine = text.replace("exit=shrink", "exit=disappear");
  assert.deepEqual(compile(fine, contract).diagnostics, []);
});

test("DG-368: a timing key on a directive without an id is still unknown (L-006)", () => {
  const text = read(`${rework}motion/build-attributes.md`).replace(
    ":::box{#b-engine ",
    ":::box{",
  );
  const lines = compile(text).diagnostics.map(line);
  assert.ok(
    lines.includes("error L-006 s-overview L59: :::box has no attribute exit."),
    lines.join("\n"),
  );
});

test("DG-368: an easing outside the fixed names is L-007", () => {
  const text = read(`${rework}motion/build-attributes.md`).replace(
    "easing=enter",
    "easing=bounce",
  );
  assert.deepEqual(compile(text).diagnostics.map(brief), [
    {
      severity: "error",
      code: "L-007",
      slide: "s-value",
      element: "p-aae",
      message: "Easing bounce is not in the template's list.",
    },
  ]);
});

test("every operations fixture's after state loses the syntax diagnostics it raised today and keeps the rest", () => {
  const dir = `${rework}operations/`;
  const syntax = (entry) =>
    / L-006 .*has no attribute (exit|speed|delay|easing|link)\.$/.test(entry) ||
    / L-001 .*unknown key transition\.$/.test(entry);
  const kept = [];
  const names = readdirSync(new URL(`../../${dir}`, import.meta.url))
    .filter((name) => name.endsWith(".after.md"))
    .sort();
  assert.ok(names.length >= 16, `found ${names.length} after states`);
  for (const name of names) {
    const fixture = json(`${dir}${name.replace(".after.md", ".json")}`);
    const lines = compile(read(`${dir}${name}`)).diagnostics.map(line);
    for (const entry of fixture.todayDiagnostics) {
      if (syntax(entry))
        assert.ok(!lines.includes(entry), `${name} still raises ${entry}`);
      else {
        assert.ok(lines.includes(entry), `${name} lost ${entry}`);
        kept.push(`${name}: ${entry}`);
      }
    }
  }
  assert.deepEqual(kept, [
    "detail-scene.after.md: warn L-003 s-detail L74: Region content of layout title-content is required.",
    "visibility-hidden-migrated.after.md: warn L-405 s-security L80: Scene s-security is on no route and no connection from a route leads to it.",
    "visibility-off.after.md: warn L-405 s-security L80: Scene s-security is on no route and no connection from a route leads to it.",
  ]);
});

test("DG-367: a transition on a connection or a native scene compiles, and an unknown name is L-007", () => {
  const dir = `${rework}operations/`;
  const connection = read(`${dir}transition-connection.after.md`);
  const scene = read(`${dir}transition-scene.after.md`);
  const ok = compile(connection);
  assert.deepEqual(ok.diagnostics, []);
  assert.equal(
    ok.story.connections.find((c) => c.id === "cn-query").transition,
    "zoom",
  );
  const native = compile(scene);
  assert.deepEqual(native.diagnostics, []);
  assert.equal(
    native.story.scenes.find((s) => s.id === "sc-arch").transition,
    "fade",
  );
  assert.deepEqual(
    compile(
      connection.replace("transition: zoom", "transition: spin"),
    ).diagnostics.map(line),
    ["error L-007  L33: Transition spin is not in the template's list."],
  );
  assert.deepEqual(
    compile(
      scene.replace("transition: fade", "transition: spin"),
    ).diagnostics.map(line),
    ["error L-007  L13: Transition spin is not in the template's list."],
  );
});

test("DG-370: an element link to a scene or a website compiles and is listed", () => {
  const dir = `${rework}operations/`;
  const scene = compile(read(`${dir}link-scene.after.md`));
  assert.deepEqual(scene.diagnostics, []);
  assert.deepEqual(scene.links, [
    {
      slide: "s-overview",
      element: "b-engine",
      line: 59,
      target: { scene: "sc-arch" },
    },
  ]);
  const web = compile(read(`${dir}link-website.after.md`));
  assert.deepEqual(web.diagnostics, []);
  assert.deepEqual(web.links, [
    {
      slide: "s-overview",
      element: "b-sources",
      line: 53,
      target: { url: "https://example.invalid/sources" },
    },
  ]);
});

test("DG-370: a link to a scene the story lacks is L-402; an address that is neither is L-006", () => {
  const text = read(`${rework}operations/link-scene.after.md`);
  const gone = compile(text.replace('link="#sc-arch"', 'link="#sc-gone"'));
  assert.deepEqual(
    gone.diagnostics.map((d) => [
      d.code,
      d.severity,
      d.element,
      d.message,
      d.repair,
    ]),
    [
      [
        "L-402",
        "error",
        "b-engine",
        "Link to #sc-gone: the story has no scene sc-gone.",
        "Link to an existing scene by its id, or remove the link.",
      ],
    ],
  );
  const bad = compile(text.replace('link="#sc-arch"', 'link="ftp://host/x"'));
  assert.deepEqual(bad.diagnostics.map(line), [
    'error L-006 s-overview L59: link="ftp://host/x" is neither a scene (#id) nor an http or https address.',
  ]);
  const noId = compile(
    text.replace(
      ':::box{#b-engine x=36 y=10 w=28 h=40 link="#sc-arch"}',
      ':::box{x=36 y=10 w=28 h=40 link="#sc-arch"}',
    ),
  );
  assert.ok(
    noId.diagnostics
      .map(line)
      .includes("error L-006 s-overview L59: :::box has no attribute link."),
  );
});

test("DG-370: a Markdown link to a scene id resolves, and one to a missing scene is L-402", () => {
  const text = read(`${rework}operations/link-scene.after.md`);
  const anchor = "Access follows the person, and every read is recorded.";
  const linked = text.replace(anchor, `${anchor} See [the design](#sc-arch).`);
  const ok = compile(linked);
  assert.deepEqual(ok.diagnostics, []);
  assert.deepEqual(
    ok.links.filter((l) => l.words),
    [
      {
        slide: "s-security",
        element: null,
        line: 84,
        target: { scene: "sc-arch" },
        words: true,
      },
    ],
  );
  const missing = compile(linked.replace("(#sc-arch).", "(#sc-gone)."));
  assert.deepEqual(missing.diagnostics.map(line), [
    "error L-402 s-security L84: Link to #sc-gone: the story has no scene sc-gone.",
  ]);
  // An image and an empty target are not scene links.
  for (const words of ["![the design](#sc-gone)", "[the design](#)"]) {
    const other = compile(linked.replace("[the design](#sc-arch)", words));
    assert.deepEqual(other.diagnostics, [], words);
    assert.deepEqual(
      other.links.filter((l) => l.words),
      [],
      words,
    );
  }
  // Code is not a link.
  const code = compile(
    linked.replace("[the design](#sc-arch)", "`[x](#sc-gone)`"),
  );
  assert.deepEqual(code.diagnostics, []);
});

test("DG-363: hidden=true in a routed story is L-413 with its fix, and the slide is off every route", () => {
  const expected = json(`${rework}motion/hidden-retired.expected.json`);
  const result = compile(read(expected.routed.source));
  assert.deepEqual(
    result.diagnostics.map(({ severity, code, slide, message, repair }) => ({
      severity,
      code,
      slide,
      message,
      repair,
    })),
    expected.routed.diagnostics,
  );
  assert.deepEqual(
    envelope.effectiveStops(result.story),
    expected.routed.effectiveStops,
  );
  // The fix's result: the migrated source, which keeps its L-405 (the backup scene) only.
  const fixed = compile(read(expected.routed.fixedSource));
  assert.deepEqual(
    fixed.diagnostics.map((d) => d.code),
    ["L-405"],
  );
});

test("DG-363: a slides-only story keeps hidden without a diagnostic", () => {
  const expected = json(`${rework}motion/hidden-retired.expected.json`);
  const text = read(expected.slidesOnly.source).replace(
    "--- {#s-second layout=title-content}",
    "--- {#s-second layout=title-content hidden=true}",
  );
  const result = compile(text, contract);
  assert.deepEqual(result.diagnostics, expected.slidesOnly.newDiagnostics);
  assert.deepEqual(result.story.routes[0].stops, ["s-first"]);
  assert.deepEqual(envelope.effectiveStops(result.story), {
    "rt-default": ["s-first"],
  });
});

// The template side (DG-367): schema, defaults, references and version diffing.
const corporate = () =>
  structuredClone(parseTemplate(CORPORATE_1_1_2).manifest);

test("DG-367: the design schema accepts the new motion keys and refuses unknown ones", () => {
  const manifest = corporate();
  manifest.motion = structuredClone(designMotion);
  assert.deepEqual(validateTemplate(manifest), []);
  const wrong = corporate();
  wrong.motion = { ...structuredClone(designMotion), easings: ["bounce"] };
  assert.ok(
    validateTemplate(wrong).some((d) => d.path.startsWith("/motion/easings")),
  );
  const slow = corporate();
  slow.motion = {
    ...structuredClone(designMotion),
    speeds: { fast: 200, base: 400, slow: 5000 },
  };
  assert.ok(
    validateTemplate(slow).some((d) => d.path.startsWith("/motion/speeds")),
  );
});

test("DG-367: a meaning must name one of the design's transitions", () => {
  const manifest = corporate();
  manifest.motion = {
    ...structuredClone(designMotion),
    meaning: { continue: "slide", explore: "spin" },
  };
  assert.deepEqual(
    validateTemplate(manifest).filter((d) => d.path.startsWith("/motion")),
    [
      {
        code: "template-reference",
        severity: "error",
        path: "/motion/meaning/explore",
        message:
          "Meaning explore: transition spin is not in motion.transitions.",
      },
    ],
  );
});

test("DG-367: the compiled contract carries the motion block with the section 1 defaults", () => {
  const manifest = corporate();
  const { motion } = contractFromManifest(manifest);
  assert.deepEqual(motion, {
    transitions: manifest.motion.transitions,
    animations: manifest.motion.animations,
    exits: ["disappear"],
    speeds: { fast: 200, base: 400, slow: 700 },
    easings: ["standard", "enter", "exit"],
    meaning: {},
  });
  manifest.motion = structuredClone(designMotion);
  assert.deepEqual(contractFromManifest(manifest).motion, designMotion);
});

test("DG-367: removing an exit is a major release; a changed speed or meaning is a patch", () => {
  const before = corporate();
  before.motion = structuredClone(designMotion);
  const removed = structuredClone(before);
  removed.motion.exits = ["disappear", "shrink"];
  const major = requiredBump(before, removed);
  assert.equal(major.bump, "major");
  assert.ok(
    major.reasons.some(
      (r) =>
        r.path === "/motion/exits" &&
        r.message === "Exit effect slide-down was removed.",
    ),
  );
  const tuned = structuredClone(before);
  tuned.motion.speeds.slow = 800;
  tuned.motion.meaning.goto = "slide";
  const patch = requiredBump(before, tuned);
  assert.equal(patch.bump, "patch");
  assert.deepEqual(
    patch.reasons.map((r) => r.path).filter((p) => p.startsWith("/motion")),
    ["/motion/speeds/slow", "/motion/meaning/goto"],
  );
  // A design that writes the defaults out changes nothing.
  const explicit = corporate();
  explicit.motion = {
    ...explicit.motion,
    exits: ["disappear"],
    speeds: { fast: 200, base: 400, slow: 700 },
    easings: ["standard", "enter", "exit"],
  };
  assert.deepEqual(
    requiredBump(corporate(), explicit).reasons.filter((r) =>
      r.path.startsWith("/motion"),
    ),
    [],
  );
});

// DG-366: L-010 (identity contract §7) is a warning per incoming scene, paired by the four rules.
const base = () => read(`${rework}base.md`);
const autoAnimate = (text, id) =>
  text.replace(`--- {#${id} `, `--- {#${id} auto-animate=true `);
const l010 = (text) =>
  compile(text)
    .diagnostics.filter((d) => d.code === "L-010")
    .map(({ severity, slide, range, message, repair }) => ({
      severity,
      slide,
      line: range?.line,
      message,
      repair,
    }));
const pilot = "A two-week pilot on your own data";
const security = "Access follows the person, and every read is recorded.";

test("DG-366: an auto-animate slide that pairs with no scene leading into it is an L-010 warning", () => {
  assert.deepEqual(l010(autoAnimate(base(), "s-next")), [
    {
      severity: "warn",
      slide: "s-next",
      line: 86,
      message:
        "auto-animate pairs no element with a scene that leads into it (s-value, s-security); it plays the ordinary transition.",
      repair:
        "Give an element the id it has on the scene before, keep the title or the same text, or turn auto-animate off.",
    },
  ]);
});

test("DG-366: one incoming scene that pairs (here by text) is enough", () => {
  const text = autoAnimate(base(), "s-next").replace(security, pilot);
  assert.deepEqual(l010(text), []);
});

test("DG-366: a connection's source leads into the slide as a route predecessor does", () => {
  const offRoute = autoAnimate(base(), "s-next")
    .replace(security, pilot)
    .replace(
      "stops: [s-open, s-overview, sc-arch, s-security, s-next]",
      "stops: [s-open, s-overview, sc-arch, s-next]",
    )
    .replace("      optional: [s-security]\n", "");
  assert.deepEqual(
    l010(offRoute).map((d) => d.message),
    [
      "auto-animate pairs no element with a scene that leads into it (s-value, sc-arch); it plays the ordinary transition.",
    ],
  );
  const connected = offRoute.replace(
    "  routes:\n",
    "    - id: cn-pilot\n      from: s-security\n      to: s-next\n      meaning: goto\n  routes:\n",
  );
  assert.deepEqual(l010(connected), []);
});

test("DG-366: a slide nothing leads into is not checked, and a duplicated slide pairs with its source", () => {
  assert.deepEqual(l010(autoAnimate(base(), "s-open")), []);
  // Titles pair by role whatever their words.
  assert.deepEqual(l010(autoAnimate(base(), "s-value")), []);
  assert.deepEqual(
    l010(read(`${rework}operations/duplicate-slide.after.md`)),
    [],
  );
  assert.deepEqual(
    l010(
      read("tests/fixtures/presentations/lint/L-010-shared-across-slides.md"),
    ),
    [],
  );
});

test("DG-363: hidden is retired in every envelope with routes, rt-default among them", () => {
  const text = [
    "---",
    "kind: k",
    "template: t",
    "story:",
    "  routes:",
    "    - id: rt-default",
    '      title: "Main"',
    "      default: true",
    "      stops: [s-a, s-c]",
    "    - id: rt-b",
    '      title: "Long"',
    "      stops: [s-a, s-b, s-c]",
    "---",
    "",
    "--- {#s-a}",
    "# A",
    "",
    "--- {#s-b hidden=true}",
    "# B",
    "",
    "--- {#s-c}",
    "# C",
    "",
  ].join("\n");
  const { story, diagnostics } = envelope.compileStory(
    text,
    parsePresentation(text).slides,
  );
  assert.deepEqual(
    diagnostics.map((d) => [d.code, d.severity, d.sceneId, d.line]),
    [["L-413", "warn", "s-b", 18]],
  );
  assert.deepEqual(envelope.effectiveStops(story), {
    "rt-default": ["s-a", "s-c"],
    "rt-b": ["s-a", "s-c"],
  });
  // The compiled stops stay as written: the story operations rewrite the source from them.
  assert.deepEqual(story.routes.find((r) => r.id === "rt-b").stops, [
    "s-a",
    "s-b",
    "s-c",
  ]);
});

test("on the shipped corporate design the operations after states keep only their L-003 and L-405 entries, and build-set's exit is the recorded contradiction", () => {
  const { manifest } = parseTemplate(
    read("pack/neutral/workspace/templates/corporate.story-template.yaml"),
  );
  assert.ok(manifest, "the shipped corporate design parses");
  const shipped = contractFromManifest(manifest);
  const dir = `${rework}operations/`;
  const names = readdirSync(new URL(`../../${dir}`, import.meta.url))
    .filter((name) => name.endsWith(".after.md"))
    .sort();
  for (const name of names) {
    const fixture = json(`${dir}${name.replace(".after.md", ".json")}`);
    const expected = fixture.todayDiagnostics.filter((entry) =>
      / L-(003|405) /.test(entry),
    );
    // Owner contradiction (RS-32 review round 1): build-set sets exit=shrink, which a design
    // without motion.exits does not offer (motion contract section 1 default [disappear]).
    if (name === "build-set.after.md")
      expected.push(
        "error L-007 s-overview L59: Exit effect shrink is not in the template's list.",
      );
    assert.deepEqual(
      compile(read(`${dir}${name}`), shipped).diagnostics.map(line),
      expected,
      name,
    );
  }
});
