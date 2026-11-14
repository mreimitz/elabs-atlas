/**
 * DG-329: the count the account keeps of each kind's designs (and whether one is the default), and
 * the read the menu holding Properties starts. The count outlives the tab, under the account's
 * prefix that sign-out clears; it is a guess every read corrects. A read made at the menu answers
 * the opening that follows it (one read, not two); a read already made in this page means no read
 * at the menu; a failed read is not kept, and blocked storage costs only the shape of the next
 * opening. Scripted reads, no server, no browser.
 */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const held = new Map();
const working = {
  get length() {
    return held.size;
  },
  key: (index) => [...held.keys()][index] ?? null,
  getItem: (key) => held.get(key) ?? null,
  setItem: (key, value) => held.set(key, String(value)),
  removeItem: (key) => held.delete(key),
};
globalThis.sessionStorage = working;
globalThis.localStorage = working;
globalThis.window = {
  location: { hash: "#home", pathname: "/", replace() {} },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({ matches: false }),
};
const ui = (
  await runnerImport(
    `${root}/scripts/tests/helpers/prepare-properties-entry.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
    },
  )
).module;

const design = (isDefault = false) => ({ isDefault });
const hosted = (
  stories,
  documents,
  defaults = { story: true, document: true },
) => ({
  data: {
    storyDesigns: Array.from({ length: stories }, (_, index) =>
      design(defaults.story && index === 0),
    ),
    documentDesigns: Array.from({ length: documents }, (_, index) =>
      design(defaults.document && index === 0),
    ),
  },
});
const counted = (answer) => {
  const read = () => {
    read.calls += 1;
    return answer();
  };
  read.calls = 0;
  return read;
};
const tick = () => new Promise((resolve) => setImmediate(resolve));

// Each test is a person signed in for the first time on this page.
let people = 0;
const signIn = () => {
  people += 1;
  ui.setStorageAccount({ tenantId: "tenant", id: `person-${people}` });
  return `atlas.managed.design-count.v1:tenant:person-${people}`;
};
let key = "";

beforeEach(() => {
  held.clear();
  globalThis.localStorage = working;
  key = signIn();
  ui.takePreparedDesigns();
});

test("the count and the default are kept per kind, and none is known before a read", () => {
  assert.equal(ui.lastDesignCount("story"), null);
  assert.equal(ui.lastHadDefault("story"), null);
  assert.equal(ui.lastDesignCount("document"), null);
  ui.rememberDesignCounts(hosted(1, 3, { story: true, document: false }).data);
  assert.equal(ui.lastDesignCount("story"), 1);
  assert.equal(ui.lastHadDefault("story"), true);
  assert.equal(ui.lastDesignCount("document"), 3);
  assert.equal(ui.lastHadDefault("document"), false);
});

test("the count outlives the tab: it is in the account's local storage, not the tab's", () => {
  ui.rememberDesignCounts(hosted(1, 2).data);
  assert.ok(held.has(key), [...held.keys()].join(", "));
  assert.equal(
    [...held.keys()].filter((name) => name.includes("design-count")).length,
    1,
  );
});

test("another account on this browser reads none of it, and with no account none is kept", () => {
  ui.rememberDesignCounts(hosted(1, 1).data);
  signIn();
  assert.equal(ui.lastDesignCount("story"), null);
  ui.setStorageAccount(null);
  ui.rememberDesignCounts(hosted(1, 1).data);
  assert.equal(ui.lastDesignCount("story"), null);
  assert.equal(ui.designsReadHere(), false);
});

test("sign-out clears the kept count", () => {
  ui.rememberDesignCounts(hosted(1, 1).data);
  ui.clearAccountStorage();
  assert.equal(ui.lastDesignCount("story"), null);
  assert.equal(held.has(key), false);
});

test("a kept value that is not a count is no count", () => {
  for (const value of [
    "two",
    { story: { count: "two", hasDefault: true } },
    { story: { count: 1.5, hasDefault: true } },
    { story: { count: -1, hasDefault: true } },
    { story: { count: 1 } },
    [1, 2],
  ]) {
    held.set(key, JSON.stringify(value));
    assert.equal(ui.lastDesignCount("story"), null, JSON.stringify(value));
    assert.equal(ui.lastHadDefault("story"), null, JSON.stringify(value));
  }
});

test("blocked storage throws nowhere: no count is known and the next opening draws several", () => {
  globalThis.localStorage = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("blocked");
    },
  };
  assert.doesNotThrow(() => ui.rememberDesignCounts(hosted(1, 1).data));
  assert.equal(ui.lastDesignCount("story"), null);
});

test("the menu reads once with no read in this page; the opening takes that read, once", async () => {
  const answer = hosted(1, 2);
  const read = counted(() => Promise.resolve(answer));
  ui.prepareProperties("story", read);
  ui.prepareProperties("story", read);
  assert.equal(read.calls, 1, "a second opening of the menu reads nothing");
  const taken = ui.takePreparedDesigns();
  assert.equal(await taken, answer);
  assert.equal(ui.takePreparedDesigns(), null, "taken once");
  await tick();
  assert.equal(ui.lastDesignCount("story"), 1, "the read keeps the count");
  assert.equal(ui.lastDesignCount("document"), 2);
});

test("a count kept from an earlier visit is a guess: the menu still reads once, and the read corrects it", async () => {
  held.set(
    key,
    JSON.stringify({
      story: { count: 1, hasDefault: true },
      document: { count: 1, hasDefault: true },
    }),
  );
  assert.equal(ui.lastDesignCount("story"), 1);
  const read = counted(() => Promise.resolve(hosted(3, 2)));
  ui.prepareProperties("story", read);
  assert.equal(read.calls, 1);
  await ui.takePreparedDesigns();
  await tick();
  assert.equal(ui.lastDesignCount("story"), 3);
  ui.prepareProperties("doc", read);
  assert.equal(read.calls, 1, "read in this page: the menu reads nothing more");
});

test("after a read in this page the menu reads nothing", () => {
  ui.rememberDesignCounts(hosted(1, 1).data);
  const read = counted(() => Promise.resolve(hosted(1, 1)));
  ui.prepareProperties("story", read);
  ui.prepareProperties("doc", read);
  assert.equal(read.calls, 0);
  assert.equal(ui.takePreparedDesigns(), null);
});

test("a diagram's menu or an unknown kind reads no designs", () => {
  const read = counted(() => Promise.resolve(hosted(1, 1)));
  ui.prepareProperties("project", read);
  ui.prepareProperties(null, read);
  ui.prepareProperties("diagram", read);
  assert.equal(read.calls, 0);
  assert.equal(ui.takePreparedDesigns(), null);
});

test("a failed read is not kept: the next menu reads again, and no count is written", async () => {
  const read = counted(() => Promise.reject(new Error("offline")));
  ui.prepareProperties("doc", read);
  await tick();
  assert.equal(ui.takePreparedDesigns(), null);
  assert.equal(ui.lastDesignCount("document"), null);
  ui.prepareProperties("doc", read);
  assert.equal(read.calls, 2);
  await tick();
});

test("a read older than a minute answers no opening", async (t) => {
  const start = Date.now();
  t.mock.method(Date, "now", () => start);
  const read = counted(() => new Promise(() => {}));
  ui.prepareProperties("doc", read);
  Date.now.mock.mockImplementation(() => start + 60_001);
  assert.equal(ui.takePreparedDesigns(), null);
});
