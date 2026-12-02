import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { call, templateWorld } from "./template-versions-fixture.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { initializeResponse } from "../../server/managed/http.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import {
  MCP_PATH,
  mcpAdapter,
  mcpMethodNotAllowed,
  mcpRoutes,
} from "../../server/managed/routes/mcp.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { HEADER_TITLE_BYTES } from "../../server/managed/repositories/content.mjs";

/**
 * DG-523 on PostgreSQL through the real managed server and `/mcp`: a
 * document whose stored title is longer than the contract's 512 characters
 * (written before Atlas capped titles: a legacy title) is answered on every
 * read surface, its title shown as its first 511 characters and "…": the
 * folder and view listings, opening it, search, the Trash, Home pins and
 * MCP's document_list. The stored title never changes by being read.
 * Writes (W1): the document saves and a rename that sends the shown form
 * back, both leaving the stored title byte for byte; proposing it is refused
 * (P2) until a rename to a short title fixes it; it moves to the Trash; a
 * rename to a new title still caps at 512 characters; and a title past the
 * mutation header's 64 KiB ceiling is still refused.
 */
const DIAGRAM =
  'diagram: "1"\ntitle: Shop\nkind: architecture\nnodes:\n  - id: a\n  - id: b\nflows:\n  - a -> b\n';

/** `length` random characters outside the Basic Multilingual Plane (4 bytes each). */
const wide = (length) =>
  Array.from({ length }, () =>
    String.fromCodePoint(0x20000 + randomInt(0, 0xa000)),
  ).join("");

/**
 * `shown` is the shown form of `stored`, checked from its definition: 512
 * characters (code points), the first 511 of the stored title and "…".
 */
function assertShown(shown, stored, label) {
  const s = [...shown];
  assert.equal(s.length, 512, `${label}: not 512 characters`);
  assert.equal(s.at(-1), "…", `${label}: no marker`);
  assert.equal(
    s.slice(0, 511).join(""),
    [...stored].slice(0, 511).join(""),
    `${label}: not the start of the stored title`,
  );
  assert.ok(Buffer.byteLength(shown) <= 2048, `${label}: past 2048 bytes`);
}

async function serveMcp(t, dependencies) {
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    if ((req.url ?? "").split("?")[0] !== MCP_PATH) {
      res.writeHead(404);
      return res.end();
    }
    const route = mcpRoutes.find((entry) => entry.method === req.method);
    await (route?.handler ?? mcpMethodNotAllowed)({
      req,
      res,
      requestId,
      dependencies,
      logger: () => {},
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return server.address().port;
}

test("DG-523: a legacy title over 512 characters is shown shortened on every read, and never stored shortened", async (t) => {
  const w = await templateWorld(t);
  const { owner, brand } = w;
  const ok = (response, label, status = 200) => {
    assert.equal(response.status, status, `${label}: ${response.body}`);
    return response.json;
  };
  const get = async (path, label) => ok(await w.get(owner, path), label);
  const sendAs = (who, method, path, body, extra = {}) => {
    const text = JSON.stringify(body);
    return call(w.port, path, {
      method,
      headers: w.headers(who, {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
        ...extra,
      }),
      body: text,
    });
  };
  const send = (...args) => sendAs(owner, ...args);
  const storedTitle = async (id) =>
    (await w.db.query("SELECT title FROM documents WHERE id=$1", [id])).rows[0]
      .title;
  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: String((await w.record(id)).version),
    });
  const diagram = async (title) =>
    (
      await w.content.create({
        actor: owner.actor,
        input: {
          folderId: brand.id,
          title,
          kind: "diagram",
          yaml: DIAGRAM,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  // Written directly, as Atlas wrote titles before it capped them.
  const legacy = (id, title) =>
    w.store.transaction(async (tx) => {
      const { rows } = await tx.query(
        "UPDATE documents SET title=$2,version=version+1 WHERE id=$1 RETURNING version",
        [id, title],
      );
      await tx.audit.append({
        actorId: owner.actor.id,
        action: "legacy-title.fixture",
        requestId: randomUUID(),
        resourceId: id,
        resourceVersion: String(rows[0].version),
      });
    });

  // Published: 607 characters, 600 of them four bytes each (2407 bytes),
  // past both the 512 characters and the 2048 bytes the contract allows.
  const published = await diagram("Legacy published");
  const publishedTitle = "Legacy " + wide(600);
  await legacy(published.id, publishedTitle);
  // A draft of the same size; later moved to the Trash. (A title over 512
  // Latin characters, within 2048 bytes, is proven in
  // managed-folder-title-order.test.mjs.)
  const draft = await diagram("Legacy draft");
  const draftTitle = "Legacy " + wide(600);
  await legacy(draft.id, draftTitle);
  const short = await diagram("Short");
  const titleOf = new Map([
    [published.id, publishedTitle],
    [draft.id, draftTitle],
    [short.id, "Short"],
  ]);
  /** Each listed document of ours is shown as its stored title allows. */
  const assertListed = (items, label) => {
    const ours = items.filter((item) => titleOf.has(item.id));
    assert.deepEqual(
      ours.map((item) => item.id).sort(),
      [...titleOf.keys()].sort(),
      `${label}: a missing document`,
    );
    for (const item of ours)
      if (item.id === short.id) assert.equal(item.title, "Short", label);
      else assertShown(item.title, titleOf.get(item.id), label);
  };

  // The folder listing and the view listing (no folder), on pages of 1.
  for (const [label, query] of [
    ["folder", `view=shared-drafts&folderId=${brand.id}`],
    ["view", "view=shared-drafts"],
  ]) {
    const items = [];
    let cursor = null;
    do {
      const page = await get(
        `/api/v1/documents?${query}&limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
        label,
      );
      items.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    assertListed(items, label);
  }
  // The shown title differs from the listing position, the stored title's
  // first 512 characters, only in its last character.
  const { rows: positions } = await w.db.query(
    "SELECT id,left(title, 512) AS sort_title FROM documents WHERE id=ANY($1)",
    [[published.id, draft.id]],
  );
  for (const { id, sort_title } of positions) {
    const shown = (await get(`/api/v1/documents/${id}`, "open")).title;
    assertShown(shown, titleOf.get(id), "open");
    assert.equal([...sort_title].length, 512);
    assert.equal(
      [...shown].slice(0, 511).join(""),
      [...sort_title].slice(0, 511).join(""),
      "the shown title and the position differ before their last character",
    );
  }

  // Search finds both by the word their titles start with.
  const found = await get(`/api/v1/search?query=Legacy&limit=50`, "search");
  const hits = found.items.filter(
    (hit) => hit.id === published.id || hit.id === draft.id,
  );
  assert.equal(hits.length, 2, JSON.stringify(found.items.map((h) => h.id)));
  for (const hit of hits) assertShown(hit.title, titleOf.get(hit.id), "search");

  // MCP's document_list, on the person's key, as the browser's listing.
  const key = `atlas_${randomBytes(48).toString("base64url")}`;
  const mcpPort = await serveMcp(t, {
    mcp: mcpAdapter({
      ...w.dependencies,
      rateLimit: {
        capacity: 10000,
        refillPerMinute: 100000,
        personCapacity: 10000,
        personRefillPerMinute: 100000,
      },
      authenticateBearer: async (secret) => {
        if (secret !== key) throw new IdentityError("authentication-required");
        return owner.actor;
      },
    }),
  });
  const rpc = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: {
      name: "document_list",
      arguments: { view: "shared-drafts", folderId: brand.id, limit: 50 },
    },
  });
  const mcp = await call(mcpPort, MCP_PATH, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "Content-Length": Buffer.byteLength(rpc),
    },
    body: rpc,
  });
  assert.equal(mcp.status, 200, mcp.body);
  const result = mcp.json.result;
  assert.notEqual(result.isError, true, result.content[0].text);
  assertListed(JSON.parse(result.content[0].text).items, "mcp document_list");

  // Home pins: the draft's own title, the published one's as its author.
  const pins = ok(
    await send("PUT", "/api/v1/me/pins", {
      items: [
        { type: "document", id: published.id },
        { type: "document", id: draft.id },
      ],
    }),
    "set pins",
  ).items;
  for (const pin of pins) assertShown(pin.title, titleOf.get(pin.id), "pins");
  for (const pin of (await get("/api/v1/me/pins", "pins")).items)
    assertShown(pin.title, titleOf.get(pin.id), "pins read");

  // Writes (DG-523 W1): the mutation header carries a legacy title whole,
  // so the document saves, renames, is proposed and moves to the Trash.
  // 1. A save leaves the stored title byte for byte.
  await w.save(w.author, published.id, DIAGRAM.replace("Shop", "Shop 1"));
  assert.equal(await storedTitle(published.id), publishedTitle, "save stored");
  // 2. A rename that sends back the shown form keeps the stored title.
  const shownBack = (await get(`/api/v1/documents/${published.id}`, "open"))
    .title;
  assertShown(shownBack, publishedTitle, "before the echo");
  const echoed = ok(
    await send(
      "PATCH",
      `/api/v1/documents/${published.id}`,
      { title: shownBack },
      { "If-Match": await etagOf(published.id) },
    ),
    "rename echo",
  );
  assertShown(echoed.title, publishedTitle, "rename echo");
  assert.equal(
    await storedTitle(published.id),
    publishedTitle,
    "rename echo stored",
  );
  // 3. Proposing it is refused (DG-523 P2): a proposal's title is capped at
  // 512 characters and 2048 bytes in the database, and is captured whole.
  const proposeBody = async () => {
    const d = await w.record(published.id);
    return {
      targetDocumentId: published.id,
      submittedDocumentId: published.id,
      submittedRevisionId: d.headRevisionId,
      expectedPublicationId: d.publicationId ?? null,
      summary: "Legacy title",
    };
  };
  const refusedProposal = await sendAs(
    w.author,
    "POST",
    "/api/v1/proposals",
    await proposeBody(),
  );
  assert.equal(refusedProposal.status, 400, refusedProposal.body);
  assert.equal(refusedProposal.json.code, "invalid-request");
  // DG-525 M1: the refusal names its rule, so the browser and MCP can say
  // to rename the document.
  assert.equal(refusedProposal.json.rule, "title-too-long");
  assert.equal(
    (
      await w.db.query(
        "SELECT count(*)::int AS n FROM proposals WHERE submitted_document_id=$1",
        [published.id],
      )
    ).rows[0].n,
    0,
    "no proposal recorded",
  );
  // 4. Renaming it to a short title fixes it; 5. it is then proposed.
  ok(
    await send(
      "PATCH",
      `/api/v1/documents/${published.id}`,
      { title: "Legacy fixed" },
      { "If-Match": await etagOf(published.id) },
    ),
    "rename short",
  );
  assert.equal(await storedTitle(published.id), "Legacy fixed");
  const proposed = await sendAs(
    w.author,
    "POST",
    "/api/v1/proposals",
    await proposeBody(),
  );
  assert.equal(proposed.status, 201, proposed.body);
  assert.equal(
    (
      await w.db.query(
        "SELECT submitted_title FROM proposal_display_metadata WHERE proposal_id=$1",
        [proposed.json.id],
      )
    ).rows[0]?.submitted_title,
    "Legacy fixed",
  );

  // Renaming still caps: 513 characters are refused, 512 are kept whole.
  const refused = await send(
    "PATCH",
    `/api/v1/documents/${short.id}`,
    { title: "x".repeat(513) },
    { "If-Match": await etagOf(short.id) },
  );
  assert.equal(refused.status, 400, refused.body);
  const full = "y".repeat(512);
  ok(
    await send(
      "PATCH",
      `/api/v1/documents/${short.id}`,
      { title: full },
      { "If-Match": await etagOf(short.id) },
    ),
    "rename 512",
  );
  assert.equal(await storedTitle(short.id), full);

  // The draft moves to the Trash, which lists it shortened; its stored
  // title is unchanged.
  ok(
    await call(w.port, `/api/v1/documents/${draft.id}`, {
      method: "DELETE",
      headers: w.headers(owner, { "If-Match": await etagOf(draft.id) }),
    }),
    "delete",
    204,
  );
  const trash = await get("/api/v1/deleted-documents", "trash");
  const deleted = trash.items.find((item) => item.id === draft.id);
  assert.ok(deleted, "in the Trash");
  assertShown(deleted.title, draftTitle, "trash");
  assert.equal(await storedTitle(draft.id), draftTitle, "trash stored");

  // Past the header's ceiling (64 KiB of UTF-8) a title is still refused,
  // unread: the header stays bounded.
  const huge = await diagram("Legacy huge");
  await legacy(huge.id, "Legacy " + "h".repeat(HEADER_TITLE_BYTES));
  await assert.rejects(
    w.save(owner, huge.id, DIAGRAM.replace("Shop", "Shop 3")),
    (e) => e.code === "read-budget-exceeded",
  );
  // At the ceiling, the same save is accepted.
  const edge = await diagram("Legacy edge");
  const edgeTitle = "e".repeat(HEADER_TITLE_BYTES);
  await legacy(edge.id, edgeTitle);
  await w.save(owner, edge.id, DIAGRAM.replace("Shop", "Shop 4"));
  assert.equal(await storedTitle(edge.id), edgeTitle, "edge stored");
});
