// DG-295: the readiness list's order and words (src/managed/story-readiness-model.ts): the
// default route first, rows by stop with a scene's two problems kept apart, the place of a row,
// the clean sentence and the scenes it counts from the authored story.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (await runnerImport(`${root}${path}`, { server: { fs: { strict: false } } }))
    .module;
const {
  READINESS_LABELS,
  checkedWhen,
  classLabel,
  isClean,
  notCheckedSentence,
  orderedProblems,
  orderedRoutes,
  placeLabel,
  sceneCounts,
} = await load("src/managed/story-readiness-model.ts");
const { readStudio } = await load("src/story-studio/studio-model.ts");

const row = (stop, position, cls, extra = {}) => ({
  class: cls,
  cause: cls,
  stop,
  position,
  blocking: true,
  fix: `Fix ${cls}.`,
  ...extra,
});

test("the default route comes first, the rest keep the report's order", () => {
  const report = {
    routes: [
      { id: "b", default: false, problems: [] },
      { id: "main", default: true, problems: [] },
      { id: "c", default: false, problems: [] },
    ],
  };
  assert.deepEqual(
    orderedRoutes(report).map((route) => route.id),
    ["main", "b", "c"],
  );
});

test("rows go by stop; a scene with two problems is two rows in report order", () => {
  const route = {
    problems: [
      row(6, 7, "over-budget"),
      row(4, 4, "media-missing", { cause: "source" }),
      row(1, 1, "unavailable"),
      row(4, 4, "media-missing", { cause: "poster" }),
    ],
  };
  assert.deepEqual(
    orderedProblems(route).map((p) => `${p.stop}:${p.cause}`),
    ["1:unavailable", "4:source", "4:poster", "6:over-budget"],
  );
});

test("a row's place is always its stop; an unknown class is a Problem", () => {
  assert.equal(placeLabel(row(6, 7, "over-budget")), "Stop 6");
  assert.equal(placeLabel(row(5, null, "source-changed")), "Stop 5");
  assert.equal(READINESS_LABELS.openStopFor("Stop 6"), "Open stop 6");
  // One word for the first route, the outline's (P7).
  assert.equal(READINESS_LABELS.mainPath, "Default route");
  assert.equal(classLabel("demo-unframeable"), "Demo cannot be framed");
  assert.equal(classLabel("source-changed"), "Source changed");
  assert.equal(classLabel("added-later"), "Problem");
});

test("the clean sentence counts scenes and routes, singular and plural", () => {
  assert.equal(READINESS_LABELS.ready, "Ready on this device");
  assert.equal(
    READINESS_LABELS.readyDetail(8, 3, "just now"),
    "8 stops on 3 routes, checked just now",
  );
  assert.equal(
    READINESS_LABELS.readyDetail(1, 1, "at 10:00"),
    "1 stop on 1 route, checked at 10:00",
  );
  assert.equal(
    READINESS_LABELS.readyDetail(null, 2, "just now"),
    "2 routes, checked just now",
  );
});

test("a check within the minute is just now, an older one names its time", () => {
  const at = Date.parse("2026-11-07T10:00:00.000Z");
  assert.equal(
    checkedWhen("2026-11-07T10:00:00.000Z", at + 59_000),
    "just now",
  );
  assert.match(
    checkedWhen("2026-11-07T10:00:00.000Z", at + 5 * 60_000),
    /^at \d/,
  );
  assert.equal(checkedWhen("not a time", at), "just now");
});

test("the not-checked line lists what the server cannot check", () => {
  assert.equal(
    notCheckedSentence(["network-reach", "second-screen", "audience-devices"]),
    "Not checked: network reach, a second screen and the audience's devices.",
  );
  assert.equal(
    notCheckedSentence(["network-reach"]),
    "Not checked: network reach.",
  );
  assert.equal(notCheckedSentence([]), "");
});

test("a report is clean only when no route has a row, informational ones included", () => {
  assert.equal(isClean({ routes: [{ problems: [] }, { problems: [] }] }), true);
  assert.equal(
    isClean({
      routes: [
        { problems: [] },
        { problems: [{ ...row(5, null, "source-changed"), blocking: false }] },
      ],
    }),
    false,
  );
});

test("scenes are counted per route and once across routes", () => {
  const text = readFileSync(
    `${root}tests/fixtures/stories/readiness/every-class.md`,
    "utf8",
  );
  const story = readStudio(text).story;
  assert.ok(story, "the fixture story reads");
  const counts = sceneCounts(story);
  assert.equal(counts.total, 8);
  assert.equal(counts.byRoute.get("rt-clean"), 2);
  assert.deepEqual(sceneCounts(null), { total: 0, byRoute: new Map() });
});
