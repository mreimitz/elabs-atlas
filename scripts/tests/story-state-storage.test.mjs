/**
 * DG-289b, tab-only story state (src/story-player/state-storage.ts), acceptance 8 at unit level:
 * the controller state round-trips through the URL form and a sessionStorage stand-in under the
 * account prefix; a second account's key reads nothing; sign-out (`clearAccountStorage`) removes
 * it; a corrupt or stale entry is discarded with a notice and the scene opens as a deep link;
 * no request is made. The browser proof is scripts/tests/story-chrome-browser.mjs.
 *
 * Run: node --test scripts/tests/story-state-storage.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// Another tab's state under the active pack's storage prefix (docs/organization-pack.md, "Theme").
const OTHER_TAB_KEY = `${loadOrganizationPack({ root }).manifest.theme.storagePrefix}-other-tab-state`;
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

/** A Storage stand-in that records every call (the test's own "sessionStorage"). */
function memoryStorage() {
  const map = new Map();
  return {
    map,
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
  };
}

// Any request made while these modules run fails the test.
const requests = [];
globalThis.fetch = (...args) => {
  requests.push(args);
  throw new Error("state-storage made a request");
};

const storage = await load("src/story-player/state-storage.ts");
const accountStorage = await load("src/managed/account-storage.ts");
const { createNavigator, MAX_HISTORY } = await load(
  "src/story-player/navigation.ts",
);

const manifest = JSON.parse(
  readFileSync(
    `${root}tests/fixtures/stories/nav/concept.manifest.json`,
    "utf8",
  ),
);
const A = "tenant-1:alice";
const B = "tenant-1:bob";

/** Main route to the overview, into the architecture detail, into security: two frames deep. */
function deepInDetour(nav) {
  let s = nav.start();
  s = nav.next(s); // s-overview
  s = nav.explore(s, "cn-arch", { capture: { camera: { x: 1, y: 2, z: 3 } } });
  s = nav.explore(s, "cn-security", { capture: { scroll: 40 } });
  return s;
}

test("a session round-trips: the URL carries scene and beat, the tab entry the stack and history", () => {
  const nav = createNavigator(manifest);
  const area = memoryStorage();
  const s = deepInDetour(nav);
  assert.equal(s.stack.length, 2);
  assert.ok(storage.saveStorySession(nav, s, { account: A, storage: area }));
  const key = storage.storySessionKey(manifest.story, A);
  assert.equal(key, `atlas.managed.story.${manifest.story}.v1:${A}`);
  assert.deepEqual([...area.map.keys()], [key]);

  const hash = nav.hashFor(s);
  assert.equal(hash, `#story/${manifest.story}/s-security`);
  const restored = storage.restoreStorySession(nav, hash, {
    account: A,
    storage: area,
  });
  assert.equal(restored.source, "session");
  const { state } = restored;
  assert.equal(state.node, s.node);
  assert.equal(state.beat, s.beat);
  assert.equal(state.entry, "start");
  assert.deepEqual(state.stack, s.stack);
  assert.deepEqual(state.history, s.history);
  // Return after the reload hands back the captured camera, as before it.
  const back = nav.return(nav.return(state));
  assert.equal(back.node, "s-overview");
  assert.deepEqual(back.restore, { camera: { x: 1, y: 2, z: 3 } });
  assert.deepEqual(requests, []);
});

test("another account on the browser reads nothing: the scene opens as a deep link", () => {
  const nav = createNavigator(manifest);
  const area = memoryStorage();
  const s = deepInDetour(nav);
  storage.saveStorySession(nav, s, { account: A, storage: area });
  const other = storage.restoreStorySession(nav, nav.hashFor(s), {
    account: B,
    storage: area,
  });
  assert.equal(other.source, "deep-link");
  assert.equal(other.state.entry, "deep-link");
  assert.deepEqual(other.state.stack, []);
  assert.deepEqual(other.state.history, []);
  assert.equal(other.state.notice, undefined);
  const ops = nav.available(other.state).map((o) => o.op);
  assert.ok(ops.includes("overview") && ops.includes("start-main-route"));
  assert.ok(!ops.includes("back") && !ops.includes("return"), ops.join());
  // Without an account nothing is written or read.
  assert.equal(
    storage.saveStorySession(nav, s, { account: null, storage: area }),
    false,
  );
});

test("sign-out removes the tab's story entries with the rest of atlas.managed.*", () => {
  const nav = createNavigator(manifest);
  const area = memoryStorage();
  const local = memoryStorage();
  globalThis.sessionStorage = area;
  globalThis.localStorage = local;
  try {
    storage.saveStorySession(nav, deepInDetour(nav), { account: A });
    storage.saveStorySession(nav, nav.start(), { account: B });
    area.setItem(OTHER_TAB_KEY, "kept");
    assert.equal(area.map.size, 3);
    accountStorage.clearAccountStorage();
    assert.deepEqual([...area.map.keys()], [OTHER_TAB_KEY]);
  } finally {
    delete globalThis.sessionStorage;
    delete globalThis.localStorage;
  }
});

test("the URL wins: a hash naming another scene is a deep link, the beat comes from the URL", () => {
  const nav = createNavigator(manifest);
  const area = memoryStorage();
  const s = deepInDetour(nav);
  storage.saveStorySession(nav, s, { account: A, storage: area });
  const elsewhere = storage.restoreStorySession(
    nav,
    `#story/${manifest.story}/s-evidence`,
    { account: A, storage: area },
  );
  assert.equal(elsewhere.source, "deep-link");
  assert.equal(elsewhere.state.node, "s-evidence");
  assert.deepEqual(elsewhere.state.history, []);
  // A hash that is no scene of this story restores nothing.
  assert.deepEqual(
    storage.restoreStorySession(nav, "#present", { account: A, storage: area }),
    { state: null, source: "none" },
  );
});

test("a corrupt or stale entry is discarded with a one-line notice", () => {
  const nav = createNavigator(manifest);
  const key = storage.storySessionKey(manifest.story, A);
  const s = deepInDetour(nav);
  const hash = nav.hashFor(s);
  const cases = {
    "not JSON": "{oops",
    "wrong shape": JSON.stringify({ v: 1, story: manifest.story }),
    "another story": JSON.stringify({ v: 1, story: "other", node: s.node }),
    "origin gone": (() => {
      const area = memoryStorage();
      storage.saveStorySession(nav, s, { account: A, storage: area });
      const stored = JSON.parse(area.getItem(key));
      stored.stack[0].origin = "s-deleted";
      return JSON.stringify(stored);
    })(),
    "stack over the bound": (() => {
      const area = memoryStorage();
      storage.saveStorySession(nav, s, { account: A, storage: area });
      const stored = JSON.parse(area.getItem(key));
      stored.stack = Array.from({ length: 9 }, () => stored.stack[0]);
      return JSON.stringify(stored);
    })(),
  };
  for (const [name, text] of Object.entries(cases)) {
    const area = memoryStorage();
    area.setItem(key, text);
    const r = storage.restoreStorySession(nav, hash, {
      account: A,
      storage: area,
    });
    assert.equal(r.source, "deep-link", name);
    assert.equal(r.state.node, "s-security", name);
    assert.deepEqual(r.state.history, [], name);
    assert.equal(r.state.notice?.code, "session-discarded", name);
    assert.equal(
      r.state.notice?.message,
      storage.SESSION_DISCARDED_MESSAGE,
      name,
    );
    assert.equal(area.getItem(key), null, `${name}: the entry is removed`);
  }
});

test("captures that JSON cannot keep are dropped; a refused write retries without captures", () => {
  const nav = createNavigator(manifest);
  let s = nav.start();
  s = nav.next(s);
  const cyclic = {};
  cyclic.self = cyclic;
  s = nav.explore(s, "cn-arch", { capture: cyclic });
  const area = memoryStorage();
  assert.ok(storage.saveStorySession(nav, s, { account: A, storage: area }));
  const r = storage.restoreStorySession(nav, nav.hashFor(s), {
    account: A,
    storage: area,
  });
  assert.equal(r.source, "session");
  assert.equal(r.state.stack[0].capture, undefined);

  // Quota: the first write (with a large capture) is refused, the second succeeds without.
  const big = nav.explore(nav.next(nav.start()), "cn-arch", {
    capture: { blob: "x".repeat(4096) },
  });
  const writes = [];
  const tight = memoryStorage();
  const setItem = tight.setItem;
  tight.setItem = (k, v) => {
    writes.push(v.length);
    if (v.length > 2048) throw new Error("QuotaExceededError");
    setItem(k, v);
  };
  assert.ok(storage.saveStorySession(nav, big, { account: A, storage: tight }));
  assert.equal(writes.length, 2);
  assert.ok(writes[0] > 2048 && writes[1] < 2048);
});

test("a full history (the 100-snapshot cap) round-trips", () => {
  const nav = createNavigator(manifest);
  let s = nav.start();
  // Jumps add history; the controller keeps the newest 100 snapshots.
  for (let i = 0; i < MAX_HISTORY + 20; i++)
    s = nav.jump(s, s.node === "s-open" ? "s-next" : "s-open");
  s = nav.jump(s, "s-demo");
  assert.equal(s.history.length, MAX_HISTORY);
  const area = memoryStorage();
  assert.ok(storage.saveStorySession(nav, s, { account: A, storage: area }));
  const r = storage.restoreStorySession(nav, nav.hashFor(s), {
    account: A,
    storage: area,
  });
  assert.equal(r.source, "session");
  assert.equal(r.state.history.length, MAX_HISTORY);
  assert.deepEqual(requests, []);
});

// DG-520: the reader rewrites the address on every step (`syncStoryUrl`). A search's `&find=`
// part stays through it, so the marks' words remain until the marks are cleared.
test("rewriting the scene keeps a search's find words in the address", () => {
  const nav = createNavigator(manifest);
  const written = [];
  const previous = globalThis.window;
  globalThis.window = {
    location: { hash: `#story/${manifest.story}&find=ledger+audit` },
    history: {
      state: null,
      replaceState(_state, _title, hash) {
        written.push(hash);
        globalThis.window.location.hash = hash;
      },
    },
  };
  try {
    const s = nav.next(nav.start());
    storage.syncStoryUrl(nav, s);
    assert.deepEqual(written, [`${nav.hashFor(s)}&find=ledger+audit`]);
    // A later step keeps them; an address without them writes none.
    const t = nav.next(s);
    storage.syncStoryUrl(nav, t);
    assert.equal(written.at(-1), `${nav.hashFor(t)}&find=ledger+audit`);
    globalThis.window.location.hash = nav.hashFor(t);
    const u = nav.next(t);
    storage.syncStoryUrl(nav, u);
    assert.equal(written.at(-1), nav.hashFor(u));
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});
