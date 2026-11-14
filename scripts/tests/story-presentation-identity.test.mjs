import assert from "node:assert/strict";
import { test, after } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const account = { tenantId: "tenant", id: "presenter" };
const originalPerformance = globalThis.performance.getEntriesByType;
const originalStorage = globalThis.sessionStorage;
const originalLocation = globalThis.location;
const windows = [];
after(() => {
  Object.defineProperty(globalThis.performance, "getEntriesByType", {
    configurable: true,
    value: originalPerformance,
  });
  if (originalStorage === undefined) delete globalThis.sessionStorage;
  else globalThis.sessionStorage = originalStorage;
  if (originalLocation === undefined) delete globalThis.location;
  else globalThis.location = originalLocation;
  windows.forEach((dom) => dom.window.close());
});
async function documentSession(type = "navigate", cloned = [], hash = "") {
  const dom = new JSDOM("", { url: `https://atlas.test/${hash}` });
  globalThis.location = dom.window.location;
  windows.push(dom);
  globalThis.sessionStorage = dom.window.sessionStorage;
  for (const [key, value] of cloned) sessionStorage.setItem(key, value);
  Object.defineProperty(globalThis.performance, "getEntriesByType", {
    configurable: true,
    value: () => [{ type }],
  });
  const entry = "/@presentation-identity-test";
  const { module: api } = await runnerImport(entry, {
    root,
    configFile: false,
    logLevel: "error",
    plugins: [
      {
        name: "presentation-identity-test",
        resolveId(id) {
          if (id === entry) return "\0" + entry;
        },
        load(id) {
          if (id === "\0" + entry)
            return `export * from "${root}src/story-player/present/session-identity.ts"; export * from "${root}src/managed/account-storage.ts";`;
        },
      },
    ],
  });
  api.setStorageAccount(account);
  return api;
}
const storageEntries = () =>
  Array.from({ length: sessionStorage.length }, (_, n) => {
    const key = sessionStorage.key(n);
    return [key, sessionStorage.getItem(key)];
  });

test("fresh launches and copied tabs with cloned storage remain independent, while own reload rejoins", async () => {
  const first = await documentSession();
  const id = first.newPresentationSession("story");
  const other = first.newPresentationSession("story");
  assert.notEqual(id, other);
  assert.equal(first.isPresentationSessionId(id), true);
  const hash = first.withPresentationSession(
    "#story/story/s-open&present&view=revision-live&revision=revision-1",
    id,
  );
  assert.equal(
    first.ensurePresentationSession("story", hash),
    id,
    "the explicit launch is retained during mount replay",
  );
  first.rememberPresentationBlank(id, true, "story");
  const clone = storageEntries();
  for (const navigation of ["navigate", "back_forward"]) {
    const copied = await documentSession(navigation, clone, hash);
    const fresh = copied.ensurePresentationSession("story", hash);
    assert.notEqual(
      fresh,
      id,
      `${navigation} must not silently take over copied ownership`,
    );
    assert.equal(copied.presentationBlank(fresh), false);
    assert.equal(
      copied.ensurePresentationSession("story", hash),
      fresh,
      "StrictMode re-entry keeps the newly created instance",
    );
  }
  const reload = await documentSession("reload", clone, hash);
  assert.equal(reload.ensurePresentationSession("story", hash), id);
  assert.equal(reload.presentationBlank(id), true);
  const wrongStory = await documentSession("reload", clone, hash);
  assert.notEqual(
    wrongStory.ensurePresentationSession("another-story", hash),
    id,
  );
});

test("bare links stabilize during mount replay; invalid audience ids and old account ownership are rejected", async () => {
  const api = await documentSession();
  const hash = "#story/story&present";
  const id = api.ensurePresentationSession("story", hash);
  assert.equal(api.ensurePresentationSession("story", hash), id);
  assert.equal(api.presentationSessionFromHash(hash), null);
  assert.equal(
    api.presentationSessionFromHash(`${hash}&session=invalid`),
    null,
  );
  assert.equal(
    api.presentationSessionFromHash(`${hash}&session=${id}&session=${id}`),
    null,
  );
  assert.equal(api.presentationSessionFromHash(`${hash}&session=${id}`), id);
  api.setStorageAccount({ tenantId: "tenant", id: "other" });
  assert.notEqual(
    api.ensurePresentationSession("story", `${hash}&session=${id}`),
    id,
  );
});
