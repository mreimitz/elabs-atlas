// DG-625: the Design overview waits on one request. The page asks the Design area read for its
// sections' designs (`include: "designs"`); a server that answers a section in full spares that
// section's library list and its per-design published reads, so the requests the overview waits
// on stay the same however many designs a section holds. A section the server could not finish
// (`complete: false`), or a server that sends no `designs` at all, is read as before, and the
// screens get the same designs either way.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { stringify } from "yaml";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root, { plugins: [atlasPack()] });
after(() => server.close());
const source = await server.ssrLoadModule("/src/design/design-source.ts");
const { PLAIN_DOCUMENT_DESIGN } =
  await import("../../src/themes/corporate/document-designs.mjs");

const SECTIONS = {
  "design-themes": "11111111-1111-4111-8111-111111111111",
  "design-stories": "22222222-2222-4222-8222-222222222222",
  "design-documents": "33333333-3333-4333-8333-333333333333",
};
const DOCUMENTS = SECTIONS["design-documents"];

/** `count` published document designs in Document designs, each with its own name. */
function documentDesigns(count) {
  return Array.from({ length: count }, (_, index) => ({
    document: {
      id: `d${index}`,
      folderId: DOCUMENTS,
      kind: "document-design",
      title: `Design ${index}`,
      publicationId: `p${index}`,
      publicationNumber: 1,
      owner: { id: "o", displayName: "Owner" },
      publishedAt: "2026-12-20T00:00:00Z",
      displayMetadataStatus: "recorded",
    },
    source: stringify({ ...PLAIN_DOCUMENT_DESIGN, design: `design-${index}` }),
  }));
}

/**
 * A client that answers the area read, the library lists and the published reads from
 * `designs`, and records every request. `answer(folderId)` is what the area read sends for a
 * section in `designs` (`undefined`: no entry), or `null` for no `designs` at all.
 */
function client(designs, answer) {
  const requests = [];
  const items = Object.entries(SECTIONS).map(([slot, id]) => ({ id, slot }));
  return {
    requests,
    async getDesignArea(options) {
      requests.push(["area", options?.include]);
      const value = {
        children: { items },
        viewer: { administrator: false, sections: [] },
      };
      if (answer !== null)
        value.designs = Object.values(SECTIONS)
          .map((folderId) => answer(folderId))
          .filter(Boolean);
      return { value };
    },
    async listLibrary({ folderId }) {
      requests.push(["list", folderId]);
      return {
        items: designs
          .filter(({ document }) => document.folderId === folderId)
          .map(({ document }) => document),
      };
    },
    async getPublishedDocument(id) {
      requests.push(["published", id]);
      const found = designs.find(({ document }) => document.id === id);
      return { snapshot: { root: { yaml: found.source } } };
    },
  };
}

const full = (designs) => (folderId) => ({
  folderId,
  complete: true,
  items: designs.filter(({ document }) => document.folderId === folderId),
});
const names = (read) =>
  read.data.documentDesigns.map((design) => design.name).sort();

test("the overview asks the area read for its designs and waits on that one request, for one design or many", async () => {
  for (const count of [1, 12]) {
    const designs = documentDesigns(count);
    const answered = client(designs, full(designs));
    const read = await source.loadHostedDesign(answered, []);
    assert.deepEqual(answered.requests, [["area", "designs"]], `${count}`);
    assert.equal(read.data.documentDesigns.length, count);
    // The same designs the earlier chain reads, request by request.
    const older = client(designs, null);
    assert.deepEqual(
      names(await source.loadHostedDesign(older, [])),
      names(read),
    );
    assert.equal(older.requests.length, 1 + 3 + count, `${count}`);
  }
});

test("a section the server did not finish is listed and read as before; the others are not", async () => {
  const designs = documentDesigns(3);
  const partial = client(designs, (folderId) =>
    folderId === DOCUMENTS
      ? { folderId, complete: false, items: designs.slice(0, 1) }
      : full(designs)(folderId),
  );
  const read = await source.loadHostedDesign(partial, []);
  assert.deepEqual(partial.requests, [
    ["area", "designs"],
    ["list", DOCUMENTS],
    ["published", "d0"],
    ["published", "d1"],
    ["published", "d2"],
  ]);
  assert.equal(read.data.documentDesigns.length, 3);
});

test("a section the server left out is listed and read as before", async () => {
  const designs = documentDesigns(2);
  const missing = client(designs, (folderId) =>
    folderId === DOCUMENTS ? undefined : full(designs)(folderId),
  );
  const read = await source.loadHostedDesign(missing, []);
  assert.deepEqual(
    missing.requests.filter(([kind]) => kind !== "area"),
    [
      ["list", DOCUMENTS],
      ["published", "d0"],
      ["published", "d1"],
    ],
  );
  assert.equal(read.data.documentDesigns.length, 2);
});

test("an answered design of another kind is left out, as the section's list leaves it out", async () => {
  const designs = documentDesigns(2);
  designs[1].document.kind = "theme";
  const answered = client(designs, full(designs));
  const read = await source.loadHostedDesign(answered, []);
  assert.deepEqual(answered.requests, [["area", "designs"]]);
  assert.deepEqual(names(read), ["design-0"]);
});
