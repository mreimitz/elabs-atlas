/**
 * DG-295 (b): the readiness report over a resolver inspection. The database half (criteria 1,
 * 3, 4 and 9 on the endpoint) is scripts/integration/managed-story-readiness.test.mjs; this file
 * pins the report's rules: one row per class under the route that holds it, the default route
 * first, positions, restricted rows without a key, source changed never blocking, and demo
 * framing honest about what it could not ask.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { compileStory } from "../../server/managed/story-envelope.mjs";
import { LinkInfoError } from "../../server/managed/link-info.mjs";
import {
  ALWAYS_NOT_CHECKED,
  MAX_DEMO_CHECKS,
  READINESS_CLASSES,
  createStoryReadiness,
} from "../../server/managed/story-readiness.mjs";

const LIB = "00000000-0000-4000-8000-000000000001";
const TEXT = `---
title: Every class
story:
  scenes:
    - { type: diagram, id: sc-gone, title: Gone, ref: "ws/00000000-0000-4000-8000-000000000002", fallback: Gone picture }
    - { type: diagram, id: sc-secret, title: Secret, ref: "ws/00000000-0000-4000-8000-000000000003", fallback: Secret picture }
    - { type: demo, id: sc-demo, title: Demo, ref: "https://refuses.example/app", fallback: Demo picture }
    - { type: demo, id: sc-local, title: Local, ref: "https://127.0.0.1/app", fallback: Local picture }
    - { type: demo, id: sc-ok, title: Fine demo, ref: "https://frames.example/app", fallback: Fine picture }
    - { type: video, id: sc-vid, title: Video, src: "https://media.example/v.mp4", fallback: Video picture }
  sections:
    - { link: "ws/${LIB}#se-lib", id: in-lib, exits: {} }
    - { link: "ws/${LIB}#se-lib", id: in-big, exits: {} }
  routes:
    - { id: rt-side, title: Side, stops: [sc-ok, s-gone] }
    - { id: rt-main, title: Main, default: true, stops: [sc-gone, sc-secret, sc-demo, sc-local, sc-vid, in-lib, in-big] }
    - { id: rt-clean, title: Clean, stops: [sc-ok] }
---
`;

const envelope = (text = TEXT) => compileStory(text, []).story;
const ok = (id, type, extra = {}) => ({
  id,
  status: "ok",
  type,
  title: id,
  documentId: "d",
  revisionId: "r",
  ...extra,
});
const hole = (id, status) => ({ id, status, fallback: "" });

function inspection(text = TEXT) {
  const story = envelope(text);
  const entries = new Map(
    story.scenes
      .filter((s) => s.type === "demo" || s.type === "video")
      .map((s) => [s.id, { type: s.type, entry: s.entry }]),
  );
  entries.set("in-lib/sc-inner-vid", {
    type: "video",
    entry: {
      src: "http://media.example/v.mp4",
      poster: "https://p.example/p.png",
    },
  });
  return {
    manifest: {
      story: "story-1",
      title: "Every class",
      revisionId: "rev-1",
      scenes: [
        hole("sc-gone", "withdrawn"),
        hole("sc-secret", "restricted"),
        ok("sc-demo", "demo"),
        ok("sc-local", "demo"),
        ok("sc-ok", "demo"),
        ok("sc-vid", "video"),
        ok("in-lib/s-intro", "slide"),
        ok("in-lib/sc-inner-vid", "video"),
      ],
      sections: [
        {
          id: "in-lib",
          status: "ok",
          title: "Library",
          parent: null,
          scenes: ["in-lib/s-intro", "in-lib/sc-inner-vid"],
          details: [],
          complete: null,
          documentId: LIB,
          revisionId: "lib-r2",
        },
        hole("in-big", "over-budget"),
      ],
      routes: [],
      connections: [],
      diagnostics: [],
    },
    envelope: story,
    entries,
    settled: new Map([
      ["sc-gone", { status: "withdrawn", budget: null, limit: null }],
      ["sc-secret", { status: "restricted", budget: null, limit: null }],
      ["in-big", { status: "over-budget", budget: "embeds", limit: 60 }],
    ]),
    changed: new Set(["in-lib"]),
  };
}

const linkInfo = (calls = []) => ({
  async lookup({ url }) {
    calls.push(url);
    if (url.includes("127.0.0.1")) throw new LinkInfoError("disallowed");
    return { url, frameable: !url.includes("refuses") };
  },
});

const readiness = (overrides = {}) =>
  createStoryReadiness({
    resolution: { inspect: async () => inspection() },
    linkInfo: linkInfo(),
    clock: () => Date.parse("2026-11-07T10:00:00Z"),
    ...overrides,
  });

const run = (service = readiness()) =>
  service.check({ actor: { id: "p" }, documentId: "story-1" });

test("one row per problem class under the route that holds it, default route first", async () => {
  const report = await run();
  assert.deepEqual(
    report.routes.map((r) => [r.id, r.default]),
    [
      ["rt-main", true],
      ["rt-side", false],
      ["rt-clean", false],
    ],
  );
  const [main, side, clean] = report.routes;
  assert.deepEqual(
    main.problems.map((p) => [p.class, p.cause, p.stop, p.position]),
    [
      ["unavailable", "withdrawn", 1, 1],
      ["restricted", "restricted", 2, 2],
      ["demo-unframeable", "refused", 3, 3],
      ["demo-unframeable", "address", 4, 4],
      ["media-missing", "poster", 5, 5],
      ["source-changed", "republished", 6, null],
      ["media-missing", "source", 6, 7],
      ["over-budget", "embeds", 7, 8],
    ],
  );
  // Six classes on the default route, the seventh only on its own route.
  assert.deepEqual(
    side.problems.map((p) => [p.class, p.cause, p.stop, p.stopId]),
    [["unreachable", "unknown", 2, "s-gone"]],
  );
  const classes = new Set(
    report.routes.flatMap((r) => r.problems.map((p) => p.class)),
  );
  // `unfinished` needs a saved revision's finding: its own test below.
  assert.deepEqual(
    [...classes].sort(),
    READINESS_CLASSES.filter((name) => name !== "unfinished").sort(),
  );
  assert.equal(main.ready, false);
  assert.deepEqual(clean.problems, []);
  assert.equal(clean.ready, true);
  assert.equal(report.scope, "this-device");
  assert.equal(report.ready, false);
  assert.deepEqual(report.notChecked, [...ALWAYS_NOT_CHECKED]);
  assert.equal(report.checkedAt, "2026-11-07T10:00:00.000Z");
  assert.equal(report.view, "publication-live");
  for (const route of report.routes)
    for (const row of route.problems)
      assert.ok(row.fix.length > 20, `${row.class} has a fix`);
});

test("a restricted row carries no key; the over-budget fix names its budget", async () => {
  const [main] = (await run()).routes;
  const restricted = main.problems.find((p) => p.class === "restricted");
  assert.deepEqual(Object.keys(restricted).sort(), [
    "blocking",
    "cause",
    "class",
    "fix",
    "position",
    "stop",
  ]);
  const over = main.problems.find((p) => p.class === "over-budget");
  assert.equal(over.sceneId, "in-big");
  assert.match(over.fix, /more than 60 stops/);
});

test("source changed is informational: the route with only it is ready", async () => {
  const report = await run(
    readiness({
      resolution: {
        async inspect() {
          const seen = inspection();
          seen.envelope.routes = [
            { id: "rt-lib", title: "Lib", default: true, stops: ["in-lib"] },
          ];
          seen.envelope.defaultRoute = "rt-lib";
          seen.entries.set("in-lib/sc-inner-vid", {
            type: "video",
            entry: {
              src: "https://media.example/v.mp4",
              poster: "https://p.example/p.png",
            },
          });
          return seen;
        },
      },
    }),
  );
  const [route] = report.routes;
  assert.deepEqual(route.problems, [
    {
      class: "source-changed",
      cause: "republished",
      stop: 1,
      position: null,
      sceneId: "in-lib",
      source: LIB,
      blocking: false,
      fix: route.problems[0].fix,
    },
  ]);
  assert.match(route.problems[0].fix, /Open source.*Preview my story/);
  assert.equal(route.ready, true);
  assert.equal(report.ready, true);
});

test("demo framing that could not be asked is named, never reported as fine or as a refusal", async () => {
  const busy = await run(
    readiness({
      linkInfo: {
        async lookup() {
          throw new LinkInfoError("rate-limited", { retryAfterSeconds: 5 });
        },
      },
    }),
  );
  assert.ok(busy.notChecked.includes("demo-framing"));
  assert.ok(
    !busy.routes.some((r) =>
      r.problems.some((p) => p.class === "demo-unframeable"),
    ),
  );
  const none = await run(readiness({ linkInfo: undefined }));
  assert.ok(none.notChecked.includes("demo-framing"));
});

test("DG-622: a demo that opens in a new tab clears a refused frame; an address problem stays", async () => {
  const tabbed = TEXT.replace(
    'ref: "https://refuses.example/app", fallback',
    'ref: "https://refuses.example/app", open: tab, fallback',
  ).replace(
    'ref: "https://127.0.0.1/app", fallback',
    'ref: "https://127.0.0.1/app", open: tab, fallback',
  );
  assert.notEqual(tabbed, TEXT);
  const story = envelope(tabbed);
  assert.equal(story.scenes.find((s) => s.id === "sc-demo").entry.open, "tab");
  const report = await run(
    readiness({ resolution: { inspect: async () => inspection(tabbed) } }),
  );
  const demos = report.routes[0].problems
    .filter((p) => p.class === "demo-unframeable")
    .map((p) => [p.cause, p.sceneId]);
  assert.deepEqual(demos, [["address", "sc-local"]]);
  // Without open: tab the same story reports both rows (the main test above).
  const plain = await run();
  assert.equal(
    plain.routes[0].problems.filter((p) => p.class === "demo-unframeable")
      .length,
    2,
  );
});

test("each distinct demo address is asked once, at most MAX_DEMO_CHECKS per report", async () => {
  const calls = [];
  await run(readiness({ linkInfo: linkInfo(calls) }));
  assert.deepEqual(calls.sort(), [
    "https://127.0.0.1/app",
    "https://frames.example/app",
    "https://refuses.example/app",
  ]);
  const capped = [];
  const report = await run(
    readiness({ linkInfo: linkInfo(capped), maxDemoChecks: 2 }),
  );
  assert.equal(capped.length, 2);
  assert.ok(report.notChecked.includes("demo-framing"));
  assert.ok(MAX_DEMO_CHECKS < 30, "inside link-info's per-person burst");
});

test("a refused read passes through: the route maps it to the uniform not-found", async () => {
  const refused = new Error("not-found");
  await assert.rejects(
    run(
      readiness({
        resolution: {
          async inspect() {
            throw refused;
          },
        },
      }),
    ),
    (error) => error === refused,
  );
});

test("an over-budget row with no known limit gets a fix without a number", async () => {
  const fixOf = async (settled) => {
    const report = await run(
      readiness({
        resolution: {
          async inspect() {
            const seen = inspection();
            seen.settled = settled;
            return seen;
          },
        },
      }),
    );
    const over = report.routes[0].problems.find(
      (p) => p.class === "over-budget",
    );
    assert.equal(over.sceneId, "in-big");
    return over;
  };
  // The resolver heard no budget: the embeds advice, with no number in it.
  const unheard = await fixOf(new Map());
  assert.equal(unheard.cause, "embeds");
  assert.equal(
    unheard.fix,
    "The story embeds more stops and shared sections than one story may. Remove some, or split the story.",
  );
  // A named budget without a limit keeps its own advice, still with no number.
  const pins = await fixOf(
    new Map([
      ["in-big", { status: "over-budget", budget: "pins", limit: null }],
    ]),
  );
  assert.equal(pins.cause, "pins");
  assert.equal(
    pins.fix,
    "One story text refers to more documents than one story may. Remove some references, or move stops into a shared section.",
  );
  for (const row of [unheard, pins]) assert.doesNotMatch(row.fix, /\d|null/);
});

test("an unfinished slide is a blocking row that names the slide; off every route it lists under the default route", async () => {
  const sentence =
    "Slide 3, “New slide” needs content: its content area is empty.";
  const seen = inspection();
  const onRoute = [...seen.manifest.scenes].find((s) => s.status === "ok")?.id;
  assert.ok(onRoute, "the fixture has a readable scene");
  const report = await run(
    readiness({
      resolution: {
        inspect: async () => ({
          ...seen,
          unfinished: new Map([
            [onRoute, [sentence]],
            [
              "s-off-every-route",
              ["Slide 9 needs content: its content area is empty."],
            ],
          ]),
        }),
      },
    }),
  );
  const rows = report.routes.flatMap((route) =>
    route.problems
      .filter((p) => p.class === "unfinished")
      .map((p) => ({ route: route.id, ...p })),
  );
  const named = rows.find((row) => row.sceneId === onRoute);
  assert.equal(named.cause, "required-region");
  assert.equal(named.blocking, true);
  // P2: the row's header names the slide, so its sentence says only what is missing (round 2).
  assert.match(
    named.fix,
    /^Its content area is empty\. Fill it or remove the stop\. /,
  );
  assert.match(named.fix, /cannot be approved or published/);
  const off = rows.find((row) => row.sceneId === "s-off-every-route");
  assert.equal(off.route, "rt-main");
  assert.equal(off.stop, 1);
  assert.equal(off.position, null);
  assert.equal(report.ready, false);
});

test("a section row under its stop's header names only the input, not the section again (critic round 3, POLISH 5)", async () => {
  const seen = inspection();
  const sectionKey = seen.manifest.sections.find((s) => s.status === "ok")?.id;
  const report = await run(
    readiness({
      resolution: {
        inspect: async () => ({
          ...seen,
          unfinished: new Map([
            [
              sectionKey,
              [
                "“Customer brief” needs a value for Customer name.",
                "A shared section needs text for Tagline.",
              ],
            ],
          ]),
        }),
      },
    }),
  );
  const fixes = report.routes
    .flatMap((route) => route.problems)
    .filter((p) => p.class === "unfinished" && p.sceneId === sectionKey)
    .map((p) => p.fix);
  assert.ok(fixes.length >= 2, JSON.stringify(fixes));
  assert.ok(
    fixes.some((fix) =>
      fix.startsWith(
        "Customer name needs a value. Fill it or remove the stop. ",
      ),
    ),
    JSON.stringify(fixes),
  );
  assert.ok(
    fixes.some((fix) =>
      fix.startsWith("Tagline needs text. Fill it or remove the stop. "),
    ),
    JSON.stringify(fixes),
  );
  assert.ok(
    fixes.every((fix) => !fix.includes("Customer brief")),
    JSON.stringify(fixes),
  );
});

test("a section with an empty required input is a blocking row; one this reader may not read says nothing", async () => {
  const seen = inspection();
  const sectionKey = seen.manifest.sections.find((s) => s.status === "ok")?.id;
  assert.ok(sectionKey, "the fixture has a readable section");
  const report = await run(
    readiness({
      resolution: {
        inspect: async () => ({
          ...seen,
          manifest: {
            ...seen.manifest,
            sections: [
              ...seen.manifest.sections,
              { id: "in-hidden", status: "restricted" },
            ],
          },
          unfinished: new Map([
            [sectionKey, ["Section “Core” needs its customer input."]],
            ["in-hidden", ["Section “Secret” needs its customer input."]],
          ]),
        }),
      },
    }),
  );
  const rows = report.routes.flatMap((route) =>
    route.problems.filter((p) => p.class === "unfinished"),
  );
  const row = rows.find((p) => p.sceneId === sectionKey);
  assert.equal(row.cause, "required-input");
  assert.equal(row.blocking, true);
  // N2: a section is a stop too, never "the slide" (round 2).
  assert.match(
    row.fix,
    /^Section “Core” needs its customer input\. Fill it or remove the stop\. /,
  );
  assert.equal(report.ready, false);
  assert.ok(
    !JSON.stringify(report).includes("Secret"),
    "an off-route section the reader may not read leaks nothing",
  );
});
