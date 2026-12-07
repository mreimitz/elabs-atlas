/**
 * DG-537: which pasted text is Atlas links, and what the links name for the person who pastes them.
 * The paste itself is in whiteboard-placement-editor.test.mjs.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ENTRY = "virtual:whiteboard-links-test";
const { atlasLinks, readLinkedAssets, setManagedRoutes } = (
  await runnerImport(ENTRY, {
    root,
    configFile: false,
    logLevel: "error",
    plugins: [
      {
        name: "entry",
        resolveId: (id) => (id === ENTRY ? `\0${ENTRY}` : null),
        load: (id) =>
          id === `\0${ENTRY}`
            ? [
                `export { atlasLinks } from "${root}src/whiteboard/editor/atlas-links.ts";`,
                `export { readLinkedAssets } from "${root}src/whiteboard/editor/managed-links.ts";`,
                `export { setManagedRoutes } from "${root}src/routes/use-hash.ts";`,
              ].join("\n")
            : null,
      },
    ],
  })
).module;
setManagedRoutes(true);

const A = uuid(701);
const B = uuid(702);
const PAGE = { origin: "https://atlas.example", pathname: "/app/" };
const HERE = `${PAGE.origin}${PAGE.pathname}`;
const doc = (id, more = "") => `${HERE}#m/doc/${id}${more}`;
const story = (id, more = "") => `${HERE}#story/${id}${more}`;
const links = (text) => atlasLinks(text, PAGE);

test("one link, or lines that are all links, in their order", () => {
  assert.deepEqual(links(doc(A)), [{ assetId: A }]);
  assert.deepEqual(links(`  ${doc(A)}\r\n\r\n${story(B)}\n`), [
    { assetId: A },
    { assetId: B, story: { at: null } },
  ]);
  assert.deepEqual(links(story(A, "/opening/2&present")), [
    { assetId: A, story: { at: "opening/2" } },
  ]);
  // A place in a document names the document.
  assert.equal(links(doc(A, "&section=costs"))?.[0].assetId, A);
  const many = (n) => Array.from({ length: n }, () => doc(A)).join("\n");
  assert.equal(links(many(20)).length, 20);
  assert.equal(links(many(21)), null);
});

test("anything else is text: words, another origin or path, one version, a page of Atlas", () => {
  for (const text of [
    "",
    "\n \n",
    "Words",
    A,
    `#m/doc/${A}`,
    `See ${doc(A)}`,
    `${doc(A)} and more`,
    `${doc(A)}&x=1 and more`,
    `${doc(A)}\nWords`,
    `${doc(A)}\nhttps://elsewhere.example/app/#m/doc/${A}`,
    `http://atlas.example/app/#m/doc/${A}`,
    `${PAGE.origin}/other/#m/doc/${A}`,
    `${HERE}#m/doc/not-an-id`,
    `${HERE}#m/pub/${A}`,
    `${HERE}#m/trash`,
    HERE,
    doc(A, `&history=${B}`),
    story(A, `&revision=${B}`),
    story(A, "&print-pdf"),
    "javascript:alert(1)",
  ])
    assert.equal(links(text), null, JSON.stringify(text));
});

const STORY = readFileSync(
  new URL("../../tests/fixtures/stories/minimal-mixed.md", import.meta.url),
  "utf8",
);
const SCENE = "sc-arch";

/** A client that knows `kinds` by ID; everything else is refused as the server does it. */
function client(kinds) {
  const asked = [];
  return {
    asked,
    getDocument: async (id) => {
      asked.push(`document ${id}`);
      if (!kinds[id]) throw new Error("not found");
      return {
        value: { id, kind: kinds[id], headRevisionId: "r1" },
        etag: "1",
      };
    },
    getPublishedDocument: async () => {
      throw new Error("not found");
    },
    getRevision: async (id, revision) => {
      asked.push(`revision ${id} ${revision}`);
      return { yaml: STORY };
    },
  };
}
const read = (from, ...list) =>
  readLinkedAssets(from, list, new AbortController().signal);

test("a link is its document's kind; a story's link is the story, its scene, or the scene of a step", async () => {
  const from = client({ [A]: "diagram", [B]: "story" });
  assert.deepEqual(
    await read(
      from,
      { assetId: A },
      { assetId: B },
      { assetId: B, story: { at: null } },
      { assetId: B, story: { at: SCENE } },
      { assetId: B, story: { at: `${SCENE}/2` } },
      { assetId: A },
    ),
    [
      { assetId: A, kind: "diagram" },
      { assetId: B, kind: "story" },
      { assetId: B, kind: "story" },
      { assetId: B, kind: "story", part: SCENE },
      { assetId: B, kind: "story", part: SCENE },
      { assetId: A, kind: "diagram" },
    ],
  );
  assert.deepEqual(
    from.asked.sort(),
    [`document ${A}`, `document ${B}`, `revision ${B} r1`].sort(),
    "each source is read once",
  );
});

test("a scene the story does not have, and a story's address of another kind, name nothing", async () => {
  const from = client({ [A]: "diagram", [B]: "story" });
  const gone = { assetId: B, story: { at: "no-such-scene" } };
  assert.equal(await read(from, gone), null);
  assert.equal(await read(from, { assetId: A }, gone), null);
  assert.equal(await read(from, { assetId: A, story: { at: null } }), null);
  await assert.rejects(read(from, { assetId: uuid(799) }));
});
