// DG-619: the phone check of theme-editor-browser.mjs must fail when an answer failed or the page
// was never read. Its two browser-free parts run here without the app. The answers have the fields
// of the API contract (schema/managed-api.v1.json) alone: a field the server does not send must not
// be read.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { phoneControlNames, settledFaults } from "./helpers/phone-controls.mjs";

const { schemas } = JSON.parse(
  readFileSync(new URL("../../schema/managed-api.v1.json", import.meta.url)),
).components;
/** `body` with a read of a field its contract does not name refused, so a guessed one throws. */
const answer = (schema, body, status = 200) => ({
  status,
  body: new Proxy(body, {
    get(target, key) {
      // `then`: an awaited value is asked for it.
      if (typeof key === "string" && key !== "then")
        assert.ok(
          key in schemas[schema].properties,
          `${schema} has no field ${key}`,
        );
      return target[key];
    },
  }),
});
const refused = (status) => ({ status, body: { code: "refused" } });

const DRAFT = { id: "d", publicationId: "p" };
const DOCUMENT = "/api/v1/documents/d";
const REVISION = "/api/v1/documents/d/revisions/r";
const SOURCE = "/api/v1/publications/p/snapshot";
const COPIED = "/api/v1/publications/c/snapshot";
const PREVIEW = "/api/v1/design-drafts/d/preview";
const snapshot = (theme) =>
  answer("PublicationSnapshot", {
    snapshot: { root: { yaml: `theme: ${theme}\n` } },
  });
const answers = ({
  source = "acme",
  samples = [{}],
  previous = null,
} = {}) => ({
  [DOCUMENT]: answer("Document", { headRevisionId: "r" }),
  [REVISION]: answer("Revision", { yaml: "theme: acme\n" }),
  [SOURCE]: snapshot(source),
  [PREVIEW]: answer("DesignDraftPreview", {
    designs: [{ kind: "theme", samples, previousVersion: previous }],
  }),
});
const names = (over, options) =>
  phoneControlNames(async (path) => {
    const all = { ...answers(options), ...over };
    assert.ok(path in all, `an answer for ${path}`);
    return all[path];
  }, DRAFT);
const copy = (over = {}) =>
  names(
    {
      [DOCUMENT]: answer("Document", {
        headRevisionId: "r",
        copiedFromPublicationId: "c",
      }),
      ...over,
    },
    { source: "other" },
  );

test("the expected names follow the server's answers", async () => {
  const author = await names({}, { previous: "1.0.0" });
  assert.equal(author["Only changed"].length, 1);
  assert.deepEqual(author["Preview scheme"], ["Light", "Dark", "Side by side"]);
  assert.deepEqual(author["Version shown"], ["Draft", "Published", "Compare"]);
  assert.deepEqual((await names({}))["Version shown"], ["Draft"]);
  assert.deepEqual((await names({}, { samples: [] }))["Version shown"], []);
  assert.deepEqual((await names({}, { source: "other" }))["Only changed"], []);

  const reader = await names({
    [DOCUMENT]: answer("Document", { headRevisionId: "r", canEdit: false }),
  });
  assert.deepEqual(reader["Preview scheme"], ["Light", "Dark"]);
  assert.deepEqual(reader["Version shown"], []);
});

for (const [what, path] of [
  ["document", DOCUMENT],
  ["text", REVISION],
  ["source publication", SOURCE],
  ["preview", PREVIEW],
])
  test(`a failed answer for the draft's ${what} throws and lowers nothing`, async () => {
    for (const status of [403, 404, 500])
      await assert.rejects(
        names({ [path]: refused(status) }),
        new RegExp(String(status)),
      );
  });

test("a preview without the theme, or a draft without its publication, throws", async () => {
  await assert.rejects(
    names({ [PREVIEW]: answer("DesignDraftPreview", { designs: [] }) }),
    /preview holds its theme/,
  );
  await assert.rejects(
    phoneControlNames(async (path) => answers()[path], { id: "d" }),
    /started from a publication/,
  );
});

test("only a copy's source may be unreadable, by 403 or 404", async () => {
  const switchOf = async (reply) =>
    (await copy({ [COPIED]: reply }))["Only changed"].length;
  assert.equal(await switchOf(snapshot("base")), 1);
  assert.equal(await switchOf(refused(403)), 0);
  assert.equal(await switchOf(refused(404)), 0);
  for (const status of [401, 429, 500])
    await assert.rejects(
      copy({ [COPIED]: refused(status) }),
      new RegExp(String(status)),
    );
});

const quick = { timeout: 60, interval: 5 };

test("a read that throws is a fault with the error's text, never a pass", async () => {
  const faults = await settledFaults(async () => {
    throw new Error("the page is closed");
  }, quick);
  assert.deepEqual(faults, ["the page was not read: the page is closed"]);
});

test("a read that never ends, or answers no list, is a fault", async () => {
  assert.match(
    (await settledFaults(() => new Promise(() => {}), quick)).join(),
    /the page was not read: no answer/,
  );
  assert.match(
    (await settledFaults(async () => undefined, quick)).join(),
    /the page was not read/,
  );
});

test("a later throw is told beside what an earlier read found, and only a finished read ends clean", async () => {
  let reads = 0;
  const later = await settledFaults(async () => {
    reads += 1;
    if (reads === 1) return ["a field"];
    throw new Error("gone");
  }, quick);
  assert.deepEqual(later, ["the page was not read: gone", "a field"]);

  reads = 0;
  const clean = await settledFaults(async () => {
    reads += 1;
    if (reads === 1) throw new Error("navigating");
    return reads === 2 ? ["not there yet"] : [];
  }, quick);
  assert.deepEqual(clean, []);
  assert.equal(reads, 3);
});
