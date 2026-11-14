/**
 * DG-95 E5 refine 2 — the ERD font primer (src/layout/families/erd-fonts.ts), with the browser
 * seams faked:
 *
 * - it asks `document.fonts.load` for the very strings the layout measures, per measured text
 *   class (a Latin Extended name such as `zamówienia_łączne` is in them, so its face is loaded);
 * - it waits at most its timeout and hands the rest back as `late`;
 * - a string set already primed under the same theme and density loads nothing again;
 * - `layoutWithFamily` passes `late` on, and a family without `prepare` is not touched.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: m } = await runnerImport(
  join(root, "scripts/tests/fixtures/erd-fonts-entry.ts"),
  { root, configFile: false, logLevel: "error" },
);

const TEXT = `diagram: "2"
kind: erd
title: Zamówienia
schemas:
  - name: sprzedaż
entities:
  - name: zamówienia_łączne
    schema: sprzedaż
    columns: [id int pk, název_položky text, klient_id int fk]
  - name: klienci
    columns: [id int pk, příjmení text pii]
relations:
  - zamówienia_łączne.klient_id -> klienci.id: many-one
`;
const scene = () => {
  const checked = m.checkText(TEXT, m.ICON_NAMES);
  assert.deepEqual(
    checked.issues.filter((i) => i.severity === "error"),
    [],
  );
  return { nodes: checked.spec.nodes, edges: checked.spec.edges };
};

/** A fake browser: records what is mounted and loaded; `load` answers through `answer`. */
function fakeEnv({
  context = "light|comfortable",
  timeoutMs = 50,
  answer,
} = {}) {
  const calls = { mounted: [], loads: [] };
  return {
    calls,
    env: {
      context: () => context,
      fonts: (lines) => {
        calls.mounted.push(lines);
        return lines.map((l) => `font-of(${l.className})`);
      },
      load: (font, text) => {
        calls.loads.push({ font, text });
        return answer ? answer(font, text) : Promise.resolve([]);
      },
      timeoutMs,
    },
  };
}

test("the layout's measured strings include the Latin Extended names, by role", () => {
  m.resetErdFontPriming();
  const texts = m.measuredTexts(scene());
  assert.ok(texts.get("title").has("zamówienia_łączne"));
  assert.ok(texts.get("title").has("sprzedaż"), "the schema title");
  assert.ok(texts.get("name").has("název_položky"));
  assert.ok(texts.get("name").has("příjmení"));
  assert.ok(texts.get("type").has("text"));
});

test("the primer asks for exactly those strings, once per measured text class", async () => {
  m.resetErdFontPriming();
  const { env, calls } = fakeEnv();
  const out = await m.primeErdFonts(m.measuredTexts(scene()), env);
  assert.deepEqual(out, {});
  assert.equal(calls.mounted.length, 1);
  assert.deepEqual(
    calls.mounted[0].map((l) => l.className).sort(),
    [...new Set(Object.values(m.ERD_TEXT_CLASS))].sort(),
    "one line per measured class list",
  );
  const byClass = new Map(calls.loads.map((l) => [l.font, l.text]));
  const name = byClass.get(`font-of(${m.ERD_TEXT_CLASS.name})`);
  const title = byClass.get(`font-of(${m.ERD_TEXT_CLASS.title})`);
  assert.match(name, /název_položky/);
  assert.match(name, /příjmení/);
  assert.match(title, /zamówienia_łączne/);
  // `name` and `meta` share a class list: one line holds both roles' strings.
  assert.equal(calls.loads.length, calls.mounted[0].length);
});

test("a primed string set loads nothing again; another theme or new text does", async () => {
  m.resetErdFontPriming();
  const texts = m.measuredTexts(scene());
  const first = fakeEnv();
  await m.primeErdFonts(texts, first.env);
  const again = fakeEnv();
  assert.deepEqual(await m.primeErdFonts(texts, again.env), {});
  assert.equal(again.calls.mounted.length, 0, "no reflow");
  assert.equal(again.calls.loads.length, 0, "no wait");
  const dark = fakeEnv({ context: "dark|comfortable" });
  await m.primeErdFonts(texts, dark.env);
  assert.ok(dark.calls.loads.length > 0, "a new theme primes again");
});

test("a face that never comes holds the layout for the timeout only; it arrives late", async () => {
  m.resetErdFontPriming();
  let release;
  const stalled = new Promise((resolve) => {
    release = resolve;
  });
  const { env } = fakeEnv({ timeoutMs: 40, answer: () => stalled });
  const texts = m.measuredTexts(scene());
  const started = Date.now();
  const out = await m.primeErdFonts(texts, env);
  const waited = Date.now() - started;
  assert.ok(out.late instanceof Promise, "late is handed back");
  assert.ok(waited >= 35 && waited < 1000, `waited ${waited} ms`);
  // While still loading, another layout waits again (bounded) and gets the same late promise.
  const second = await m.primeErdFonts(texts, fakeEnv({ timeoutMs: 10 }).env);
  assert.ok(second.late instanceof Promise);
  release([]);
  await out.late;
  // Loaded now: primed, nothing to wait for.
  const third = fakeEnv();
  assert.deepEqual(await m.primeErdFonts(texts, third.env), {});
  assert.equal(third.calls.loads.length, 0);
  assert.equal(m.PRIME_TIMEOUT_MS, 1500);
});

test("layoutWithFamily passes late on; a family without prepare is untouched", async () => {
  let release;
  const late = new Promise((resolve) => {
    release = resolve;
  });
  const seen = [];
  const base = {
    id: "fake",
    measure: () => new Map(),
    layout: async (scene) => ({
      nodes: scene.nodes,
      edges: scene.edges,
      engine: "none",
      ms: 0,
    }),
    relayout: async (scene) => ({
      nodes: scene.nodes,
      edges: scene.edges,
      engine: "none",
      ms: 0,
    }),
    route: (_scene, geometry) => geometry.edges,
    manual: "none",
    axes: { direction: false },
  };
  const options = { direction: "LR", noteAnchors: {}, collapse: [] };
  const plain = await m.layoutWithFamily(
    base,
    { nodes: [], edges: [] },
    options,
  );
  assert.equal("late" in plain, false);
  const withPrepare = {
    ...base,
    prepare: async (scene) => {
      seen.push(scene);
      return { late };
    },
  };
  const scene0 = { nodes: [], edges: [] };
  const result = await m.layoutWithFamily(withPrepare, scene0, options);
  assert.equal(result.late, late);
  assert.equal(seen[0], scene0, "prepare gets the scene");
  release();
  // In Node the ERD family's own prepare has no DOM: nothing to wait for.
  assert.deepEqual(await m.erdFamily.prepare(scene()), {});
});

test("the primed cache is bounded and least recently used", async () => {
  m.resetErdFontPriming();
  const texts = (n) => new Map([["title", new Set([`table_${n}`])]]);
  const limit = m.PRIMED_LIMIT;
  assert.equal(limit, 8);
  for (let n = 0; n < limit + 5; n++)
    await m.primeErdFonts(texts(n), fakeEnv().env);
  assert.equal(m.primedCount(), limit, "never more than the limit");
  // The newest sets are still memoised; the oldest was evicted and primes again.
  const recent = fakeEnv();
  await m.primeErdFonts(texts(limit + 4), recent.env);
  assert.equal(recent.calls.loads.length, 0);
  const old = fakeEnv();
  await m.primeErdFonts(texts(0), old.env);
  assert.ok(old.calls.loads.length > 0, "evicted: primes again");
  // Using an entry refreshes it: touch the oldest kept one, add one more, it survives.
  m.resetErdFontPriming();
  for (let n = 0; n < limit; n++)
    await m.primeErdFonts(texts(n), fakeEnv().env);
  await m.primeErdFonts(texts(0), fakeEnv().env); // refresh 0
  await m.primeErdFonts(texts(100), fakeEnv().env); // evicts 1, not 0
  const kept = fakeEnv();
  await m.primeErdFonts(texts(0), kept.env);
  assert.equal(kept.calls.loads.length, 0, "refreshed entry survives");
  const gone = fakeEnv();
  await m.primeErdFonts(texts(1), gone.env);
  assert.ok(gone.calls.loads.length > 0, "the least recently used went");
});

test("a late re-layout keeps a camera the reader moved, and fits otherwise", () => {
  const fit = { x: 10, y: 20, zoom: 0.8 };
  assert.equal(
    m.keepReaderView({ ...fit }, fit),
    false,
    "still on the fit: fit again",
  );
  assert.equal(
    m.keepReaderView({ x: 10.2, y: 20.1, zoom: 0.8 }, fit),
    false,
    "rounding",
  );
  assert.equal(m.keepReaderView({ ...fit, zoom: 1.6 }, fit), true, "zoomed");
  assert.equal(m.keepReaderView({ ...fit, x: 300 }, fit), true, "panned");
  assert.equal(
    m.keepReaderView({ ...fit }, undefined),
    false,
    "never fitted: fit",
  );
});
