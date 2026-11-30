/**
 * DG-279 (owner decision 2026-10-29): an administrator's design change reaches a page that is
 * already open within a few seconds, without a reload; an unchanged state costs a 304; a 401
 * (the session ended) stops the asking. Its own file: the design state is one module instance,
 * and this test leaves it polling-stopped.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mock, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const M = (
  await runnerImport(`${root}/scripts/tests/helpers/design-changes-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

/** One shared poll period (DG-338: 30 s, was 4 s). */
const FEW_SECONDS = 30_000;
const STORED = "d".repeat(64);
const released = {
  pieces: [],
  layouts: {},
  added: [],
  retired: [],
  editable: false,
};
const replaced = {
  ...released,
  pieces: [
    {
      slug: "swoosh",
      revision: STORED,
      mediaType: "image/svg+xml",
      changedAt: "2026-10-29T10:00:00.000Z",
      canUndo: true,
    },
  ],
};
/** The undo: the release's picture again, itself a change that can be undone. */
const undone = {
  ...released,
  pieces: [
    { ...replaced.pieces[0], revision: null, mediaType: null, canUndo: true },
  ],
};

/** Lets the fetch answers and their installs settle (real immediates; only intervals are mocked). */
const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((done) => setImmediate(done));
};

test("an open page picks up an administrator's change and its undo; unchanged is a 304; a 401 stops it", async () => {
  let state = released;
  let ended = false;
  const asked = [];
  const tag = (body) =>
    `"${createHash("sha256").update(JSON.stringify(body)).digest("hex")}"`;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    assert.equal(String(url), "/api/catalog/design");
    const known = new Headers(init.headers).get("If-None-Match");
    asked.push(known);
    if (ended)
      return new Response(
        JSON.stringify({
          error: "Authentication is required.",
          code: "authentication-required",
        }),
        { status: 401, headers: { "Content-Type": "application/json" } },
      );
    const etag = tag(state);
    if (known === etag)
      return new Response(null, { status: 304, headers: { ETag: etag } });
    return new Response(JSON.stringify(state), {
      status: 200,
      headers: { "Content-Type": "application/json", ETag: etag },
    });
  };
  // A visible tab.
  const events = { add() {}, remove() {} };
  globalThis.document = {
    visibilityState: "visible",
    addEventListener: events.add,
    removeEventListener: events.remove,
  };
  globalThis.window = {
    addEventListener: events.add,
    removeEventListener: events.remove,
  };
  mock.timers.enable({ apis: ["setInterval"] });
  M.setCatalogSession(true);
  let told = 0;
  let off = () => undefined;
  try {
    await M.designOverrides.load();
    assert.equal(M.designArtUrl("swoosh"), "/icons/design/swoosh.svg");
    const first = M.designOverrides.state.version;
    // A view uses the changes (the paged view's `useDesignOverrides`).
    off = M.designOverrides.subscribe(() => told++);

    // Nothing changed: the page asks with the last ETag and installs nothing.
    mock.timers.tick(FEW_SECONDS);
    await settle();
    assert.equal(
      asked.length,
      2,
      "the open page asks again within a few seconds",
    );
    assert.equal(asked[1], tag(released));
    assert.equal(M.designOverrides.state.version, first);
    assert.equal(told, 0);

    // The administrator replaces the swoosh: the open page draws the stored picture.
    state = replaced;
    mock.timers.tick(FEW_SECONDS);
    await settle();
    assert.equal(
      M.designArtUrl("swoosh"),
      `/api/catalog/design-art/swoosh/${STORED}.svg`,
    );
    const second = M.designOverrides.state.version;
    assert.ok(second > first, "the views lay out again");
    assert.ok(told > 0);

    // ...and undoes it: the release's picture again.
    state = undone;
    mock.timers.tick(FEW_SECONDS);
    await settle();
    assert.equal(M.designArtUrl("swoosh"), "/icons/design/swoosh.svg");
    assert.ok(M.designOverrides.state.version > second);

    // The session ends: one 401, then no more asking.
    ended = true;
    mock.timers.tick(FEW_SECONDS);
    await settle();
    const afterEnd = asked.length;
    mock.timers.tick(FEW_SECONDS * 3);
    await settle();
    assert.equal(asked.length, afterEnd, "a 401 must not loop");
    assert.equal(M.designArtUrl("swoosh"), "/icons/design/swoosh.svg");
  } finally {
    off();
    mock.timers.reset();
    globalThis.fetch = realFetch;
    delete globalThis.document;
    delete globalThis.window;
    M.setCatalogSession(false);
  }
});
