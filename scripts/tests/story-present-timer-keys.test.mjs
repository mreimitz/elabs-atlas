/**
 * DG-291: the Present timer and pace arithmetic (src/story-player/present/timer.ts), Present's
 * keys (present-keys.ts: remote-clicker PageDown/PageUp, B, N, S, with the chrome's focus
 * rules) and their rows in the "Stories" section of docs/keyboard.md.
 *
 * Run: node --test scripts/tests/story-present-timer-keys.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const dom = new JSDOM("<!doctype html><body></body>");
for (const name of [
  "Element",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLTextAreaElement",
  "HTMLSelectElement",
  "HTMLIFrameElement",
  "HTMLMediaElement",
])
  globalThis[name] = dom.window[name];

const { formatClock, paceAt, paceLabel, createPresentTimer } = await load(
  "src/story-player/present/timer.ts",
);
const { presentKeyOperation, PRESENT_KEYS } = await load(
  "src/story-player/present/present-keys.ts",
);

const MIN = 60_000;

test("formatClock: m:ss, then h:mm:ss; never negative", () => {
  assert.equal(formatClock(0), "0:00");
  assert.equal(formatClock(65_400), "1:05");
  assert.equal(formatClock(59 * MIN + 59_999), "59:59");
  assert.equal(formatClock(3_600_000 + 2 * MIN + 3000), "1:02:03");
  assert.equal(formatClock(-5000), "0:00");
  assert.equal(formatClock(Number.NaN), "0:00");
});

test("pace: ahead before the stop's planned start, behind after its planned end, else on time", () => {
  const stops = ["s-open", "s-overview", "in-plat", "s-next"];
  const planned = { "s-open": 2, "s-overview": 3, "in-plat": 10 };
  // At the third stop: 5 min planned before it, 15 through it.
  assert.deepEqual(paceAt(stops, 2, planned, 4 * MIN), {
    kind: "ahead",
    by: MIN,
    plannedBefore: 5 * MIN,
    plannedThrough: 15 * MIN,
  });
  assert.equal(paceAt(stops, 2, planned, 7 * MIN).kind, "on-time");
  const late = paceAt(stops, 2, planned, 16 * MIN + 30_000);
  assert.equal(late.kind, "behind");
  assert.equal(late.by, 90_000);
  assert.equal(paceLabel(late), "Behind by 1:30");
  assert.equal(paceLabel(paceAt(stops, 2, planned, 4 * MIN)), "Ahead by 1:00");
  assert.equal(paceLabel(paceAt(stops, 2, planned, 7 * MIN)), "On time");
  // A stop without planned time counts as 0; the last stop is past every plan.
  assert.equal(paceAt(stops, 3, planned, 16 * MIN).kind, "behind");
  // No plan at all, no position, an invalid value: no pace line.
  assert.equal(paceAt(stops, 1, undefined, MIN), null);
  assert.equal(paceAt(stops, 1, {}, MIN), null);
  assert.equal(paceAt(stops, null, planned, MIN), null);
  assert.equal(
    paceAt(stops, 1, { "s-open": -3, "s-overview": Number.NaN }, MIN),
    null,
  );
  assert.equal(paceLabel(null), null);
});

test("the timer counts from Present's start, on the injected clock", () => {
  let now = 50_000;
  const timer = createPresentTimer(() => now);
  assert.equal(timer.elapsed(), 0);
  now += 125_000;
  assert.equal(timer.elapsed(), 125_000);
  assert.equal(formatClock(timer.elapsed()), "2:05");
});

const doc = dom.window.document;
doc.body.innerHTML = `
  <nav><button id="btn">Continue</button></nav>
  <div role="dialog"><input id="search" type="search" /></div>
  <section data-story-stage><div id="stage" tabindex="0"></div><iframe id="frame"></iframe></section>`;
const at = (id) => doc.getElementById(id);
const key = (k, target, extra = {}) => ({
  key: k,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  target,
  ...extra,
});

test("Present keys: clicker PageDown/PageUp advance and go back; B, N, S; arrows as the story map", () => {
  assert.equal(presentKeyOperation(key("PageDown", at("stage"))), "continue");
  assert.equal(presentKeyOperation(key("PageUp", at("stage"))), "back");
  assert.equal(presentKeyOperation(key("ArrowRight", at("stage"))), "continue");
  assert.equal(presentKeyOperation(key("ArrowLeft", at("stage"))), "back");
  assert.equal(presentKeyOperation(key("ArrowUp", at("stage"))), "return");
  assert.equal(presentKeyOperation(key("ArrowDown", at("stage"))), "explore");
  assert.equal(presentKeyOperation(key("b", at("stage"))), "blank");
  assert.equal(presentKeyOperation(key("B", at("stage"))), "blank");
  assert.equal(presentKeyOperation(key("n", at("btn"))), "notes");
  assert.equal(presentKeyOperation(key("s", at("stage"))), "search");
  // A focused button keeps Space; the clicker keys still reach the story.
  assert.equal(presentKeyOperation(key(" ", at("btn"))), null);
  assert.equal(presentKeyOperation(key("PageDown", at("btn"))), "continue");
  // Explore's map and overview are not Present's.
  assert.equal(presentKeyOperation(key("m", at("stage"))), null);
  assert.equal(presentKeyOperation(key("Home", at("stage"))), null);
});

test("Present keys stop in the search field, in a dialog, in a frame, on repeat and with a modifier", () => {
  for (const k of ["PageDown", "b", "s", "ArrowRight"]) {
    assert.equal(
      presentKeyOperation(key(k, at("search"))),
      null,
      `${k} in the search field`,
    );
    assert.equal(
      presentKeyOperation(key(k, at("frame"))),
      null,
      `${k} in a frame`,
    );
    assert.equal(
      presentKeyOperation(key(k, at("stage"), { repeat: true })),
      null,
    );
    assert.equal(
      presentKeyOperation(key(k, at("stage"), { metaKey: true })),
      null,
    );
  }
  // Escape in the search dialog is the dialog's (it closes); it never steps the story.
  assert.equal(presentKeyOperation(key("Escape", at("search"))), null);
  assert.equal(presentKeyOperation(key("Escape", at("stage"))), null);
  assert.equal(presentKeyOperation(key("Escape", at("frame"))), "leave-frame");
  // A native scene keeps its letters while focus is inside it.
  assert.equal(
    presentKeyOperation(key("b", at("stage")), { stageKeysLocal: true }),
    null,
  );
});

test("docs/keyboard.md Stories lists every Present key with what it does", () => {
  const text = readFileSync(`${root}docs/keyboard.md`, "utf8");
  const section = /^## Stories\n([\s\S]*?)(?=^## )/m.exec(text)?.[1] ?? "";
  const present = /^### Present\n([\s\S]*)$/m.exec(section)?.[1];
  assert.ok(present, 'the Stories section has a "### Present" part');
  const words = {
    continue: "advance",
    back: "go back",
    blank: "waiting screen",
    notes: "notes",
    search: "Search",
  };
  for (const row of PRESENT_KEYS) {
    const line = present.split("\n").find((l) => l.includes(`\`${row.name}\``));
    assert.ok(line, `\`${row.name}\` is documented under Present`);
    assert.ok(
      line.includes(words[row.op]),
      `the \`${row.name}\` line says "${words[row.op]}": ${line}`,
    );
  }
});
