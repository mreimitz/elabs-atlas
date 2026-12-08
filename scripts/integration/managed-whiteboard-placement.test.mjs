import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loadavg, tmpdir } from "node:os";
import {
  assertError,
  call,
  templateWorld,
} from "./template-versions-fixture.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { initializeResponse } from "../../server/managed/http.mjs";
import {
  MCP_PATH,
  mcpAdapter,
  mcpMethodNotAllowed,
  mcpRoutes,
} from "../../server/managed/routes/mcp.mjs";
import { createMcpRetries } from "../../server/managed/mcp-retries.mjs";
import { backfillSearchText } from "../../server/managed/search-text.mjs";
import {
  apiKeyPrefix,
  createApiKeyAuthentication,
  generateApiKeySecret,
  hashApiKeySecret,
  registerApiKeyRevocation,
} from "../../server/managed/api-keys.mjs";
import {
  createCredentialRevocations,
  principalInspection,
} from "../../server/managed/identity.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { ASSET_KIND_IDS } from "../../server/managed/asset-kinds.mjs";
import { validateIdentityConfig } from "../../server/managed/identity-config.mjs";
import { eligibilityVersion } from "../../server/managed/directory.mjs";
import { FACTS_READ_BUDGET } from "../../server/managed/facts.mjs";
import { createServiceContext } from "../../server/managed/service-context.mjs";
import { readChecks } from "../../server/managed/used-in-services.mjs";
import { createWhiteboardPlacements } from "../../server/managed/whiteboard-placements.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import {
  WHITEBOARD_LIMITS,
  loadWhiteboard,
} from "../../src/spec/whiteboard-source.mjs";
import {
  configInput,
  groupId,
  tenantId,
} from "../tests/helpers/identity-harness.mjs";

/**
 * DG-537: documents placed on a whiteboard, on PostgreSQL through the real managed server and
 * `/mcp` with real personal API keys.
 *
 * - A6: a reader of the board who may not read a placed diagram gets `restricted` from the
 *   placements route, no search hit for its words, and not-found from its own read routes.
 * - A5: after a newer, unapproved revision of a source its live placement shows the new revision
 *   and its approved placement the last approved one; one whose approval is gone still reads.
 * - A7: the same through the reader's key: `whiteboard read` and `find`.
 * - A12: `place` stores one live placement however often its retry key is sent; a reader is
 *   refused; an author who cannot read the source gets the answer of an unknown ID. The same with
 *   `resolution: approved`, on `place` and on `update`, which a source without an approved version
 *   refuses.
 * - A13: one reference edge per placement with its part, gone with the placement.
 * - A source in the Trash is `missing` for who sees it there and `restricted` for a former
 *   reader; a person who reads only a publication is a reader; a board the caller may not read
 *   is not-found.
 * - A source over the read budget of one document is `restricted`, and takes no other source's
 *   answer away.
 * - The search a board's picker asks (`partTypes=asset`) finds a chart, and counts no whiteboard.
 *   It finds another whiteboard, also one that places the asking board, but not the board itself
 *   nor one the person may not open. The kinds the other pickers ask for find no whiteboard.
 * - A board of 200 sources is read by a reader and an author on both paths; the times are printed
 *   as diagnostics and not asserted.
 *
 * Fixtures: `wb-small` is scripts/tests/fixtures/whiteboards/wb-small.yaml (12 objects, 2
 * frames); `wb-placed` is it with one placement of each source, two of the diagram.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-whiteboard-placement
 */
const WB_SMALL = await readFile(
  new URL("../tests/fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
// Words that occur in the restricted diagram only: in its title, and in a node.
const SECRET_TITLE = "Umbrafinch ledger";
const SECRET_WORDS = ["Umbrafinch", "Quillmarsh"];
const BOX = { x: 0, y: 600, w: 300, h: 200 };

const diagramText = (title, node = "Gateway") =>
  `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a\n    title: ${node}\n  - id: b\n`;
const placementLine = ({ id, asset, part, resolution = "live" }) =>
  `  - { id: ${id}, type: placement, asset: ${asset}, ${part ? `part: ${part}, ` : ""}resolution: ${resolution}, box: { x: 0, y: 600, w: 300, h: 200 } }\n`;
/** wb-small with `placements` at the top of its z-order. */
const boardText = (placements = []) => {
  const text = WB_SMALL.replace(
    "\nareas:\n",
    () => `\n${placements.map(placementLine).join("")}areas:\n`,
  );
  assert.deepEqual(
    loadWhiteboard(text).diagnostics.filter((d) => d.severity === "error"),
    [],
  );
  return text;
};

/** The managed server over the world's services, its log entries collected in `logged`. */
async function serveLogged(t, w, people, logged) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-whiteboard-placement-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies: {
      ...w.dependencies,
      identity: {
        ...w.dependencies.identity,
        authenticate: async ({ sessionToken }) => {
          const who = people.find((p) => p.token === sessionToken);
          if (!who) throw new IdentityError("authentication-required");
          return who.actor;
        },
      },
    },
    logger: (...entry) => logged.push(JSON.stringify(entry)),
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  return server.address().port;
}

/** `/mcp` over the world's services, authenticated by the real key service. */
async function serveMcp(t, w, logged) {
  const config = validateIdentityConfig(configInput);
  const pepper = Buffer.alloc(32, 11);
  const keys = new Map();
  const { authenticateApiKey } = createApiKeyAuthentication({
    store: w.store,
    config,
    // The world's directory answers with the time the world was made; a key whose evidence has
    // aged is only renewed by an answer of now, as a real directory gives.
    principals: principalInspection({
      ...w.directory,
      inspect: async (objectId) => {
        const found = await w.directory.inspect(objectId);
        const at = Date.now();
        return {
          ...found,
          groupIds: [groupId],
          identityVersion: eligibilityVersion(config, objectId, [groupId]),
          verifiedAt: at,
          expiresAt: at + config.evidenceMaxAgeMs,
        };
      },
    }),
    pepper,
    credentialRevocations: registerApiKeyRevocation(
      createCredentialRevocations(),
    ),
  });
  const keyOf = async (who) => {
    if (keys.has(who)) return keys.get(who);
    const id = randomUUID();
    const secret = generateApiKeySecret(id);
    await w.store.transaction((tx) =>
      tx.apiKeys.create({
        id,
        tenantId,
        subjectId: who.actor.id,
        name: "whiteboard placements",
        prefix: apiKeyPrefix(secret),
        secretHash: hashApiKeySecret(pepper, secret),
        createdAt: new Date(),
        expiresAt: null,
        evidence: {
          checkedAt: new Date(),
          identityVersion: eligibilityVersion(config, who.actor.objectId, [
            groupId,
          ]),
          groupIds: [groupId],
        },
      }),
    );
    keys.set(who, secret);
    return secret;
  };
  const dependencies = {
    mcp: mcpAdapter({
      ...w.dependencies,
      stories: {
        contract: (args) => w.dependencies.presentationContracts.contract(args),
        manifest: (args) => w.dependencies.storyManifests.manifest(args),
      },
      retries: createMcpRetries({
        store: w.store,
        tenantId,
        clock: Date.now,
        administratorEvidence: w.administratorEvidence,
      }),
      rateLimit: {
        capacity: 10000,
        refillPerMinute: 100000,
        personCapacity: 10000,
        personRefillPerMinute: 100000,
      },
      authenticateBearer: authenticateApiKey,
    }),
  };
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const route = mcpRoutes.find((entry) => entry.method === req.method);
    await (route?.handler ?? mcpMethodNotAllowed)({
      req,
      res,
      requestId,
      dependencies,
      logger: (...entry) => logged.push(JSON.stringify(entry)),
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;
  /** One tool call with `who`'s key: `{ok, value, body}`, `body` the whole HTTP answer. */
  return async (who, name, args) => {
    const rpc = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    });
    const response = await call(port, MCP_PATH, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${await keyOf(who)}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "Content-Length": Buffer.byteLength(rpc),
        "Atlas-Tool-Groups": "whiteboards",
      },
      body: rpc,
    });
    assert.equal(response.status, 200, response.body);
    const result = response.json.result;
    assert.ok(result, response.body);
    return {
      ok: result.isError !== true,
      value: JSON.parse(result.content[0].text),
      body: response.body,
    };
  };
}

test("DG-537: documents placed on a whiteboard are shown, hidden, placed and indexed as their readers' rights say", async (t) => {
  const w = await templateWorld(t);
  const { owner, author, stranger } = w;
  const reader = await w.employee("Reader");
  const writer = await w.employee("Writer");
  const boards = await w.restricted("Boards", owner, [
    [author, "contributor"],
    [writer, "contributor"],
    [reader, "reader"],
  ]);
  const closed = await w.restricted("Closed", owner, [[author, "contributor"]]);
  // The story's design: its readers read the story's scenes with it.
  await w.grant(w.brand, reader, "reader");
  await w.grant(w.brand, writer, "contributor");

  const logged = [];
  const loggedPort = await serveLogged(
    t,
    w,
    [owner, author, stranger, reader, writer],
    logged,
  );
  const tool = await serveMcp(t, w, logged);
  const get = (who, path) =>
    call(loggedPort, path, { headers: w.headers(who) });
  const create = async (kind, title, yaml, folder = boards) => {
    const response = await w.post(author, "/api/v1/documents", {
      folderId: folder.id,
      title,
      kind,
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
    assert.equal(response.status, 201, response.body);
    return response.json.id;
  };
  const publish = async (id) => {
    const response = await w.publish(id);
    assert.equal(response.status, 201, response.body);
  };
  const head = async (id) => (await w.record(id)).headRevisionId;
  const publishedRevision = async (id) =>
    (
      await w.db.query(
        "SELECT p.revision_id AS id FROM documents d JOIN publications p ON p.id=d.publication_id WHERE d.id=$1",
        [id],
      )
    ).rows[0].id;
  const headBoard = async (id) =>
    loadWhiteboard(
      (
        await w.db.query(
          "SELECT convert_from(r.source_bytes,'UTF8') AS yaml FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
          [id],
        )
      ).rows[0].yaml,
    ).board;
  const revisionCount = async (id) =>
    (
      await w.db.query(
        "SELECT count(*)::int AS n FROM revisions WHERE document_id=$1",
        [id],
      )
    ).rows[0].n;
  const edges = async (id, role) =>
    (
      await w.db.query(
        "SELECT source_object_id AS object, target_document_id AS target, kind, target_scope AS scope, target_scope_ref AS ref FROM reference_edges WHERE source_document_id=$1 AND role=$2 ORDER BY source_object_id",
        [id, role],
      )
    ).rows;
  const states = async (who, id) => {
    const response = await get(who, `/api/v1/documents/${id}/placements`);
    assert.equal(response.status, 200, response.body);
    return response;
  };
  /** The board's objects as `whiteboard read` pages them to `who`, and every answer's text. */
  const readBoard = async (who, documentId) => {
    const overview = await tool(who, "whiteboard", {
      verb: "read",
      documentId,
    });
    assert.equal(overview.ok, true, overview.body);
    const bodies = [overview.body];
    const objects = [];
    let cursor = overview.value.nextCursor;
    while (cursor) {
      const page = await tool(who, "whiteboard", {
        verb: "read",
        documentId,
        cursor,
      });
      assert.equal(page.ok, true, page.body);
      bodies.push(page.body);
      objects.push(...page.value.objects);
      cursor = page.value.nextCursor;
    }
    return { overview: overview.value, objects, body: bodies.join("\n") };
  };

  // The sources. The diagram has a newer draft than its publication.
  const srcDiagram = await create(
    "diagram",
    "Placed diagram",
    diagramText("Placed diagram"),
  );
  const srcDoc = await create("doc", "Placed document", "# Placed document\n");
  const bytes = randomBytes(64);
  const hash = createHash("sha256").update(bytes).digest("hex");
  const assetId = randomUUID();
  await w.db.query(
    "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status) VALUES($1,$2,$3,$4,'image/png','validated')",
    [assetId, `image/${assetId}`, `sha256:${hash}`, bytes.length],
  );
  await w.db.query("INSERT INTO asset_bytes(object_key,bytes) VALUES($1,$2)", [
    `image/${assetId}`,
    bytes,
  ]);
  const srcImage = (
    await w.content.createImage({
      actor: author.actor,
      folderId: boards.id,
      title: "Placed image",
      descriptor: `asset: sha256:${hash}\ntitle: Placed image\nalt: Boxes and arrows\ncaption: "A caption"\n`,
      assetId,
      requestId: randomUUID(),
    })
  ).value.id;
  const design = await w.createTemplate(
    author,
    "Placement design",
    w.manifest("1.0.0"),
  );
  await publish(design.id);
  const srcStory = (
    await w.presentation(
      author,
      boards.id,
      "Placed story",
      w.deck("Placed story", { slides: ["s-a", "s-b"] }),
    )
  ).id;
  const srcRestricted = await create(
    "diagram",
    SECRET_TITLE,
    diagramText(SECRET_TITLE, SECRET_WORDS[1]),
    closed,
  );
  for (const id of [srcDiagram, srcDoc, srcImage, srcStory, srcRestricted])
    await publish(id);
  await w.save(
    author,
    srcDiagram,
    diagramText("Placed diagram", "Gateway, newer"),
  );
  await w.save(author, srcDoc, "# Placed document\n\nA newer draft.\n");
  assert.notEqual(await head(srcDiagram), await publishedRevision(srcDiagram));

  const placed = [
    { id: "p-diagram", asset: srcDiagram },
    { id: "p-diagram-part", asset: srcDiagram, part: "b" },
    { id: "p-doc", asset: srcDoc, resolution: "approved" },
    { id: "p-image", asset: srcImage },
    { id: "p-scene", asset: srcStory, part: "s-b" },
    { id: "p-restricted", asset: srcRestricted },
  ];
  const wbPlaced = await create(
    "whiteboard",
    "Board with placements",
    boardText(placed),
  );
  await publish(wbPlaced);
  await backfillSearchText(w.store);

  await t.test(
    "A6: the placements route gives a reader the restricted state and nothing else of a source they may not read; its author sees every source",
    async () => {
      const ok = (id, resolvedRevisionId) => ({
        id,
        access: "ok",
        resolvedRevisionId,
      });
      const forReader = await states(reader, wbPlaced);
      // The reader reads publications only, and is a reader of each source that has one.
      assert.deepEqual(forReader.json, {
        revisionId: await publishedRevision(wbPlaced),
        placements: [
          // wb-small's own placement names no document.
          { id: "p-schema", access: "restricted" },
          ok("p-diagram", await publishedRevision(srcDiagram)),
          ok("p-diagram-part", await publishedRevision(srcDiagram)),
          ok("p-doc", await publishedRevision(srcDoc)),
          ok("p-image", await publishedRevision(srcImage)),
          ok("p-scene", await publishedRevision(srcStory)),
          { id: "p-restricted", access: "restricted" },
        ],
      });
      for (const hidden of [srcRestricted, SECRET_TITLE, "kind"])
        assert.ok(!forReader.body.includes(hidden), hidden);
      const forAuthor = await states(author, wbPlaced);
      assert.deepEqual(forAuthor.json, {
        revisionId: await head(wbPlaced),
        placements: [
          { id: "p-schema", access: "restricted" },
          ok("p-diagram", await head(srcDiagram)),
          ok("p-diagram-part", await head(srcDiagram)),
          // Approved: the publication, though this person reads the newer draft.
          ok("p-doc", await publishedRevision(srcDoc)),
          ok("p-image", await head(srcImage)),
          ok("p-scene", await head(srcStory)),
          ok("p-restricted", await head(srcRestricted)),
        ],
      });
    },
  );

  await t.test(
    "A6: search gives a reader no hit for a word of the restricted source, and nobody the board for it",
    async () => {
      for (const word of SECRET_WORDS) {
        const path = `/api/v1/search?query=${word}`;
        const forReader = await get(reader, path);
        assert.equal(forReader.status, 200, forReader.body);
        assert.deepEqual(forReader.json.items, [], word);
        assert.ok(!forReader.body.includes(srcRestricted), word);
        assert.ok(!forReader.body.includes(SECRET_TITLE), word);
        // The control: its author finds the diagram, and not the board it is placed on.
        const forAuthor = await get(author, path);
        assert.equal(forAuthor.status, 200, forAuthor.body);
        assert.deepEqual(
          forAuthor.json.items.map((item) => item.id),
          [srcRestricted],
          word,
        );
      }
    },
  );

  await t.test(
    "A6: the read routes a tile loads its preview from are not-found for a reader who may not read the source",
    async () => {
      const revision = await head(srcRestricted);
      const base = `/api/v1/documents/${srcRestricted}`;
      for (const path of [
        base,
        `${base}/published`,
        `${base}/revisions/${revision}`,
        `${base}/revisions/${revision}/snapshot`,
      ]) {
        assertError(await get(reader, path), 404, "not-found");
        // The control: the path is a real one, which its author reads.
        const forAuthor = await get(author, path);
        assert.equal(forAuthor.status, 200, `${path}: ${forAuthor.body}`);
      }
    },
  );

  await t.test(
    "A7: with the reader's key, whiteboard read gives the restricted placement as id, box and access, and find has no hit; neither answer names the source",
    async () => {
      const forReader = await readBoard(reader, wbPlaced);
      const byId = (objects, id) => objects.find((o) => o.id === id);
      assert.equal(forReader.objects.length, 12 + placed.length);
      assert.deepEqual(byId(forReader.objects, "p-restricted"), {
        id: "p-restricted",
        box: BOX,
        access: "restricted",
      });
      assert.deepEqual(byId(forReader.objects, "p-scene"), {
        id: "p-scene",
        type: "placement",
        asset: srcStory,
        part: "s-b",
        resolution: "live",
        box: BOX,
        locked: false,
        access: "ok",
        resolvedRevisionId: await publishedRevision(srcStory),
      });
      const found = [];
      for (const query of SECRET_WORDS) {
        const answer = await tool(reader, "find", { verb: "search", query });
        assert.equal(answer.ok, true, answer.body);
        assert.deepEqual(answer.value.items, [], query);
        found.push(answer.body);
        const control = await tool(author, "find", { verb: "search", query });
        assert.ok(
          control.value.items?.some((item) => item.id === srcRestricted),
          control.body,
        );
      }
      for (const body of [forReader.body, ...found])
        for (const hidden of [SECRET_TITLE, srcRestricted])
          assert.ok(!body.includes(hidden), hidden);
      // The control: the author's key reads the same placement whole.
      const forAuthor = await readBoard(author, wbPlaced);
      const whole = byId(forAuthor.objects, "p-restricted");
      assert.deepEqual(
        [whole.asset, whole.access, whole.resolvedRevisionId],
        [srcRestricted, "ok", await head(srcRestricted)],
      );
    },
  );

  await t.test(
    "A12: place stores one live placement however often its retry key is sent; a reader is refused, and an author who cannot read the source is answered as for an unknown ID",
    async () => {
      const board = await create("whiteboard", "Small board", boardText());
      const { overview } = await readBoard(author, board);
      const write = (who, at, operation, extra = {}) =>
        tool(who, "whiteboard", {
          verb: "write",
          documentId: board,
          etag: at.etag,
          expectedRevisionId: at.headRevisionId,
          operations: [operation],
          ...extra,
        });
      const operation = {
        op: "place",
        assetId: srcStory,
        part: "s-a",
        box: BOX,
        ref: "scene",
      };
      const idempotencyKey = randomUUID();
      const once = await write(author, overview, operation, { idempotencyKey });
      assert.equal(once.ok, true, once.body);
      const again = await write(author, overview, operation, {
        idempotencyKey,
      });
      assert.equal(again.ok, true, again.body);
      assert.equal(again.value.replayed, true, again.body);
      const stored = (await headBoard(board)).objects.filter(
        (o) => o.asset === srcStory,
      );
      assert.equal(stored.length, 1);
      assert.deepEqual(stored[0], {
        id: once.value.refs.scene,
        type: "placement",
        asset: srcStory,
        part: "s-a",
        resolution: "live",
        box: BOX,
        locked: false,
      });
      assert.equal(await revisionCount(board), 2);
      assert.deepEqual(await edges(board, "head"), [
        {
          object: once.value.refs.scene,
          target: srcStory,
          kind: "story",
          scope: "scene",
          ref: "s-a",
        },
      ]);

      // A scene the story does not have.
      const now = (await readBoard(author, board)).overview;
      const noScene = await write(author, now, { ...operation, part: "s-z" });
      assert.equal(noScene.ok, false, noScene.body);

      // The source neither Reader nor Writer may read. Reader may not write the board at all.
      const secret = { op: "place", assetId: srcRestricted, box: BOX };
      const forReader = await write(reader, now, secret);
      assert.equal(forReader.ok, false, forReader.body);
      assert.ok(
        ["forbidden", "not-found"].includes(forReader.value.code),
        forReader.body,
      );
      // Both are made anew for every call, whatever it names.
      const same = ({ value }) => ({
        ...value,
        requestId: null,
        idempotencyKey: null,
      });
      const unreadable = await write(writer, now, secret);
      const unknown = await write(writer, now, {
        ...secret,
        assetId: randomUUID(),
      });
      assert.equal(unreadable.ok, false, unreadable.body);
      assert.equal(unreadable.value.code, "not-found", unreadable.body);
      assert.deepEqual(same(unreadable), same(unknown));
      for (const answer of [forReader, unreadable])
        for (const hidden of [SECRET_TITLE, srcRestricted])
          assert.ok(!answer.body.includes(hidden), hidden);
      assert.equal(await revisionCount(board), 2);
      // The control: the same writer may place a source they read.
      const readable = await write(writer, now, {
        op: "place",
        assetId: srcDiagram,
        at: { x: 10, y: 900 },
      });
      assert.equal(readable.ok, true, readable.body);
      assert.deepEqual(
        (await headBoard(board)).objects.find((o) => o.asset === srcDiagram)
          .box,
        { x: 10, y: 900, w: 480, h: 320 },
      );
    },
  );

  await t.test(
    "A12 with resolution: place stores one approved placement however often its retry key is sent, update changes it alone; a reader is refused, an unreadable source is an unknown ID, and one without an approved version is refused by validate and write alike",
    async () => {
      const board = await create(
        "whiteboard",
        "Board of approved versions",
        boardText([{ id: "p-closed", asset: srcRestricted }]),
      );
      const draft = await create(
        "diagram",
        "Never approved",
        diagramText("Never approved"),
      );
      const overviewOf = async () => (await readBoard(author, board)).overview;
      const write = (who, at, operation, extra = {}) =>
        tool(who, "whiteboard", {
          verb: "write",
          documentId: board,
          etag: at.etag,
          expectedRevisionId: at.headRevisionId,
          operations: [operation],
          ...extra,
        });
      const first = await overviewOf();
      const place = {
        op: "place",
        assetId: srcStory,
        part: "s-a",
        resolution: "approved",
        box: BOX,
        ref: "scene",
      };
      const idempotencyKey = randomUUID();
      const once = await write(author, first, place, { idempotencyKey });
      assert.equal(once.ok, true, once.body);
      const again = await write(author, first, place, { idempotencyKey });
      assert.equal(again.value.replayed, true, again.body);
      const id = once.value.refs.scene;
      const stored = async () =>
        (await headBoard(board)).objects.filter((o) => o.asset === srcStory);
      const expected = {
        id,
        type: "placement",
        asset: srcStory,
        part: "s-a",
        resolution: "approved",
        box: BOX,
        locked: false,
      };
      assert.deepEqual(await stored(), [expected]);
      assert.equal(await revisionCount(board), 2);

      const update = (set, target = id) => ({ op: "update", id: target, set });
      const box = { ...BOX, x: 40 };
      for (const [set, after] of [
        [{ box }, { ...expected, box }],
        [{ resolution: "live" }, { ...expected, box, resolution: "live" }],
        [{ resolution: "approved" }, { ...expected, box }],
      ]) {
        const answer = await write(author, await overviewOf(), update(set));
        assert.equal(answer.ok, true, answer.body);
        assert.deepEqual(await stored(), [after]);
      }
      const count = await revisionCount(board);
      const now = await overviewOf();

      const forReader = await write(
        reader,
        now,
        update({ resolution: "live" }),
      );
      assert.equal(forReader.ok, false, forReader.body);
      assert.ok(
        ["forbidden", "not-found"].includes(forReader.value.code),
        forReader.body,
      );

      // `requestId` and `idempotencyKey` are made anew for every call, whatever it names.
      const same = ({ value }) => ({
        ...value,
        verb: null,
        requestId: null,
        idempotencyKey: null,
      });
      const both = async (who, operation) => {
        const written = await write(who, now, operation);
        const validated = await tool(who, "whiteboard", {
          verb: "validate",
          documentId: board,
          operations: [operation],
        });
        assert.equal(written.ok, false, written.body);
        assert.equal(validated.ok, false, validated.body);
        assert.deepEqual(same(validated), same(written));
        return written;
      };
      const placeOf = (assetId) => ({
        op: "place",
        assetId,
        resolution: "approved",
        box: BOX,
      });
      const unknown = await both(writer, placeOf(randomUUID()));
      assert.equal(unknown.value.code, "not-found", unknown.body);
      const unreadable = await both(writer, placeOf(srcRestricted));
      assert.deepEqual(same(unreadable), same(unknown));
      const unreadableUpdate = await both(
        writer,
        update({ resolution: "approved" }, "p-closed"),
      );
      assert.equal(unreadableUpdate.value.code, "not-found");
      for (const answer of [unreadable, unreadableUpdate])
        for (const hidden of [SECRET_TITLE, srcRestricted])
          assert.ok(!answer.body.includes(hidden), hidden);
      const none = await both(author, placeOf(draft));
      assert.deepEqual(
        [none.value.code, none.value.operation],
        [
          "invalid-request",
          {
            index: 0,
            op: "place",
            reason: "not-approved",
            message: "Operation 0: this item has no approved version yet.",
          },
        ],
      );
      assert.equal(await revisionCount(board), count);
      // The control: the same document as a live placement, then an update to approved.
      const live = await write(author, now, {
        ...placeOf(draft),
        resolution: "live",
        ref: "draft",
      });
      assert.equal(live.ok, true, live.body);
      const refusedUpdate = await write(
        author,
        await overviewOf(),
        update({ resolution: "approved" }, live.value.refs.draft),
      );
      assert.equal(refusedUpdate.value.operation?.reason, "not-approved");
      assert.equal(await revisionCount(board), count + 1);
    },
  );

  await t.test(
    "A5: after a newer, unapproved revision the live placement shows it and the approved one the last approved revision; without an approval the approved one still reads, with no revision",
    async () => {
      const title = "Approved and live";
      const source = await create("diagram", title, diagramText(title));
      await publish(source);
      const board = await create(
        "whiteboard",
        "Board of two versions",
        boardText([
          { id: "p-live", asset: source },
          { id: "p-approved", asset: source, resolution: "approved" },
        ]),
      );
      await publish(board);
      /** `[live, approved]` for `who`: on the route, and the same in `whiteboard read`. */
      const shown = async (who) => {
        const ids = ["p-live", "p-approved"];
        const pick = (list) =>
          ids.map((id) => {
            const { access, resolvedRevisionId } = list.find(
              (p) => p.id === id,
            );
            return [access, resolvedRevisionId];
          });
        const route = pick((await states(who, board)).json.placements);
        assert.deepEqual(pick((await readBoard(who, board)).objects), route);
        return route;
      };
      const approved = await head(source);
      for (const who of [author, reader])
        assert.deepEqual(await shown(who), [
          ["ok", approved],
          ["ok", approved],
        ]);
      await w.save(author, source, diagramText(title, "Gateway, newer"));
      const newer = await head(source);
      assert.notEqual(newer, approved);
      assert.equal(await publishedRevision(source), approved);
      assert.deepEqual(await shown(author), [
        ["ok", newer],
        ["ok", approved],
      ]);
      // A reader of publications is shown the approved version by both.
      assert.deepEqual(await shown(reader), [
        ["ok", approved],
        ["ok", approved],
      ]);
      // The next approval moves the approved placement.
      await publish(source);
      assert.deepEqual(await shown(author), [
        ["ok", newer],
        ["ok", newer],
      ]);
      // No route takes an approval back; the row is written as if one had, triggers off.
      await w.db.query("BEGIN");
      await w.db.query("SET LOCAL session_replication_role = replica");
      await w.db.query(
        "UPDATE documents SET publication_id=NULL,version=version+1 WHERE id=$1",
        [source],
      );
      await w.db.query("COMMIT");
      assert.deepEqual(await shown(author), [
        ["ok", newer],
        ["ok", undefined],
      ]);
      assert.deepEqual(await shown(reader), [
        ["restricted", undefined],
        ["restricted", undefined],
      ]);
    },
  );

  await t.test(
    "A13: a save leaves one reference edge per placement with its part, and takes it away with the placement",
    async () => {
      const edge = (object, target, kind, scope = null, ref = null) => ({
        object,
        target,
        kind,
        scope,
        ref,
      });
      const expected = [
        edge("p-diagram", srcDiagram, "diagram"),
        edge("p-diagram-part", srcDiagram, "diagram", "part", "b"),
        edge("p-doc", srcDoc, "doc"),
        edge("p-image", srcImage, "image"),
        edge("p-restricted", srcRestricted, "diagram"),
        edge("p-scene", srcStory, "story", "scene", "s-b"),
      ];
      const sorted = (rows) =>
        [...rows].sort((a, b) => (a.object < b.object ? -1 : 1));
      assert.deepEqual(sorted(await edges(wbPlaced, "head")), expected);
      assert.deepEqual(sorted(await edges(wbPlaced, "publication")), expected);
      // Without one of the diagram's two placements and the image; the scene is another one.
      await w.save(
        author,
        wbPlaced,
        boardText(
          placed
            .filter((p) => !["p-diagram", "p-image"].includes(p.id))
            .map((p) => (p.id === "p-scene" ? { ...p, part: "s-a" } : p)),
        ),
      );
      assert.deepEqual(sorted(await edges(wbPlaced, "head")), [
        expected[1],
        expected[2],
        expected[4],
        edge("p-scene", srcStory, "story", "scene", "s-a"),
      ]);
      // The publication still shows them all.
      assert.deepEqual(sorted(await edges(wbPlaced, "publication")), expected);
    },
  );

  await t.test(
    "a source in the Trash is missing for a person who sees it there and restricted for a former reader, on the route and in whiteboard read",
    async () => {
      const source = await create(
        "diagram",
        "Trashed source",
        diagramText("Trashed source"),
      );
      await publish(source);
      const board = await create(
        "whiteboard",
        "Board of a trashed source",
        boardText([{ id: "p-trashed", asset: source }]),
      );
      await publish(board);
      const state = async (who) =>
        (await states(who, board)).json.placements.find(
          (p) => p.id === "p-trashed",
        );
      for (const who of [owner, writer, reader])
        assert.equal((await state(who)).access, "ok");
      const current = await w.get(owner, `/api/v1/documents/${source}`);
      assert.equal(current.status, 200, current.body);
      const deleted = await call(w.port, `/api/v1/documents/${source}`, {
        method: "DELETE",
        headers: w.headers(owner, { "If-Match": current.headers.etag }),
      });
      assert.ok([200, 204].includes(deleted.status), deleted.body);
      assert.deepEqual(await state(owner), {
        id: "p-trashed",
        access: "missing",
      });
      for (const who of [writer, reader])
        assert.deepEqual(await state(who), {
          id: "p-trashed",
          access: "restricted",
        });
      const object = async (who) =>
        (await readBoard(who, board)).objects.find((o) => o.id === "p-trashed");
      const forOwner = await object(owner);
      assert.deepEqual([forOwner.asset, forOwner.access], [source, "missing"]);
      assert.deepEqual(await object(reader), {
        id: "p-trashed",
        box: BOX,
        access: "restricted",
      });
    },
  );

  await t.test(
    "the placements of a board the caller may not read, of an unknown ID and of another kind are not-found",
    async () => {
      const path = (id) => `/api/v1/documents/${id}/placements`;
      assertError(await get(stranger, path(wbPlaced)), 404, "not-found");
      assertError(await get(author, path(randomUUID())), 404, "not-found");
      assertError(await get(author, path(srcDiagram)), 404, "not-found");
    },
  );

  await t.test(
    "a source over the read budget is restricted as an unknown ID is, readable or not, and the sources beside it keep their answers",
    async () => {
      const padded = (title, bytes) =>
        `${diagramText(title)}# ${"x".repeat(bytes)}\n`;
      const make = async (title, bytes, folder) => {
        const id = await create("diagram", title, padded(title, bytes), folder);
        await publish(id);
        return id;
      };
      const large = await make("Large source", 40_000);
      const largeHidden = await make("Large hidden source", 40_000, closed);
      // Its head and its publication each fit the budget below, not both.
      const medium = await make("Medium source", 12_000);
      const unknown = randomUUID();
      const board = await create(
        "whiteboard",
        "Board of large sources",
        boardText([
          { id: "p-hidden", asset: largeHidden },
          { id: "p-large", asset: large },
          { id: "p-medium", asset: medium },
          { id: "p-unknown", asset: unknown },
          { id: "p-ordinary", asset: srcDiagram },
        ]),
      );
      await publish(board);

      const settings = {
        store: w.store,
        tenantId,
        administratorEvidence: w.administratorEvidence,
      };
      /** The source bytes each read of `medium` takes from a whole budget. */
      const full = createServiceContext(settings);
      const { publicationId } = await w.record(medium);
      const spent = (action, resource) =>
        w.store.read(async (tx) => {
          const state = await full.authenticate(tx, reader.actor);
          const before = Number(state.readBudget.rawBytes);
          await full.load(tx, reader.actor, state, action, resource);
          return before - Number(state.readBudget.rawBytes);
        });
      const costs = [
        await spent("document.read", { kind: "document", id: medium }),
        await spent("publication.read", {
          kind: "publication",
          id: publicationId,
        }),
      ];
      assert.ok(
        costs.every((n) => n > 12_000),
        String(costs),
      );
      const rawBytes = Math.max(...costs);
      assert.ok(rawBytes < 40_000, String(costs));
      const readBudget = { ...FACTS_READ_BUDGET, rawBytes };

      // The control: with one budget for both reads the reader is refused both sources, and the
      // refusal leaves the transaction usable.
      const small = createServiceContext({ ...settings, readBudget });
      await w.store.read(async (tx) => {
        for (const id of [medium, large, largeHidden])
          await assert.rejects(
            readChecks(small).readAccess(
              tx,
              reader.actor,
              await small.authenticate(tx, reader.actor),
              id,
            ),
            (e) => e.code === "read-budget-exceeded",
          );
        assert.deepEqual((await tx.query("SELECT 1 AS one")).rows, [
          { one: 1 },
        ]);
      });

      const service = createWhiteboardPlacements({ ...settings, readBudget });
      for (const [who, revisionOf] of [
        [reader, publishedRevision],
        [author, head],
      ]) {
        const answer = await service.placements({
          actor: who.actor,
          documentId: board,
        });
        const restricted = (id) => ({ id, access: "restricted" });
        const ok = async (id, source) => ({
          id,
          access: "ok",
          resolvedRevisionId: await revisionOf(source),
        });
        assert.deepEqual(answer, {
          revisionId: await revisionOf(board),
          placements: [
            restricted("p-schema"),
            restricted("p-hidden"),
            restricted("p-large"),
            await ok("p-medium", medium),
            restricted("p-unknown"),
            await ok("p-ordinary", srcDiagram),
          ],
        });
        const [hidden, oversized, unknownId] = await service.sources({
          actor: who.actor,
          placements: [largeHidden, large, unknown].map((asset) => ({
            asset,
            resolution: "live",
          })),
        });
        assert.deepEqual(hidden, unknownId);
        assert.deepEqual(oversized, unknownId);
      }
      // With the server's own budget the same board shows the reader both readable sources.
      const normal = (await states(reader, board)).json.placements;
      assert.deepEqual(
        normal.filter((p) => p.access === "ok").map((p) => p.id),
        ["p-large", "p-medium", "p-ordinary"],
      );
    },
  );

  await t.test(
    "the search of a board's picker finds a chart, and counts no whiteboard as a use",
    async () => {
      const title = "Wrenfold throughput";
      const chart = await create(
        "chart",
        title,
        CHART_STARTERS["chart-only"].replace(
          "title: On-time delivery 2026",
          `title: ${title}`,
        ),
      );
      await publish(chart);
      const board = await create(
        "whiteboard",
        "Board of a chart",
        boardText([{ id: "p-chart", asset: chart }]),
      );
      await publish(board);
      await backfillSearchText(w.store);
      for (const role of ["head", "publication"])
        assert.equal((await edges(board, role))[0]?.target, chart, role);
      for (const who of [reader, author]) {
        const found = await get(
          who,
          "/api/v1/search?objective=reference&partTypes=asset&kinds=chart&query=Wrenfold",
        );
        assert.equal(found.status, 200, found.body);
        assert.deepEqual(
          found.json.items.map(({ id, kind, usedIn }) => ({
            id,
            kind,
            usedIn,
          })),
          [{ id: chart, kind: "chart", usedIn: 0 }],
        );
      }
    },
  );

  await t.test(
    "the search of a board's picker finds other whiteboards; no other picker's search does",
    async () => {
      const word = "Tarnwell";
      const plain = await create("whiteboard", `${word} plain`, boardText());
      const first = await create("whiteboard", `${word} first`, boardText());
      const second = await create(
        "whiteboard",
        `${word} second`,
        boardText([{ id: "p-board", asset: first }]),
      );
      await w.save(
        author,
        first,
        boardText([{ id: "p-board", asset: second }]),
      );
      const hidden = await create(
        "whiteboard",
        `${word} hidden`,
        boardText(),
        closed,
      );
      const diagram = await create(
        "diagram",
        `${word} diagram`,
        diagramText(`${word} diagram`),
      );
      const all = [plain, first, second, hidden, diagram];
      for (const id of all) await publish(id);
      await backfillSearchText(w.store);
      for (const role of ["head", "publication"]) {
        assert.equal((await edges(first, role))[0]?.target, second, role);
        assert.equal((await edges(second, role))[0]?.target, first, role);
      }

      const search = async (who, kinds, target) => {
        const found = await get(
          who,
          `/api/v1/search?objective=reference&partTypes=asset&query=${word}${kinds ? `&kinds=${kinds.join()}` : ""}${target ? `&target=${target}` : ""}`,
        );
        assert.equal(found.status, 200, found.body);
        return found.json.items.map(({ id }) => id).sort();
      };
      // The board's picker names every kind, and its own board as the target.
      for (const [name, who, readable] of [
        ["reader", reader, all.filter((id) => id !== hidden)],
        ["writer", writer, all.filter((id) => id !== hidden)],
        ["author", author, all],
      ]) {
        for (const self of [plain, first, second])
          assert.deepEqual(
            await search(who, ASSET_KIND_IDS, self),
            readable.filter((id) => id !== self).sort(),
            `${name}, from ${self}`,
          );
        for (const [picker, kinds] of [
          // `documentKindsFor("any")`, src/managed/authoring/items.ts.
          [
            "a document or a story",
            ["diagram", "component", "doc", "story", "project", "product"],
          ],
          // `IDENTITY_KINDS` and `LINK_KINDS`.
          ["a diagram's element", ["diagram", "component", "product"]],
          [
            "a diagram's link",
            ["diagram", "doc", "image", "project", "product"],
          ],
        ])
          assert.deepEqual(
            await search(who, kinds),
            [diagram],
            `${name}, ${picker}`,
          );
      }

      // MCP: a reference search offers what a directive inserts, so a whiteboard only when asked.
      const mcp = async (who, args) => {
        const answer = await tool(who, "find", {
          verb: "search",
          query: word,
          partTypes: ["asset"],
          ...args,
        });
        assert.ok(answer.ok, answer.body);
        return answer.value.items;
      };
      for (const who of [reader, author])
        assert.deepEqual(
          (await mcp(who, {})).map(({ id }) => id),
          [diagram],
        );
      const asked = await mcp(reader, { kind: "whiteboard", target: first });
      assert.deepEqual(
        asked.map(({ id }) => id).sort(),
        [plain, second].sort(),
      );
      for (const item of asked) assert.equal(item.directive, undefined);
    },
  );

  await t.test(
    "A6, A7, A12: the server's log of every request above, the refused ones included, holds neither the restricted title nor its words",
    () => {
      assert.ok(logged.length > 0, "the log is captured");
      const log = logged.join("\n");
      for (const hidden of [SECRET_TITLE, ...SECRET_WORDS])
        assert.ok(!log.includes(hidden), hidden);
    },
  );

  await t.test(
    "a board of 200 sources is read whole by a reader and by an author, on the route and in whiteboard read",
    async (t) => {
      const count = WHITEBOARD_LIMITS.placements;
      // Each part prints its times when it ends, also when it fails, so no failure hides them.
      const report = (what, times) =>
        t.diagnostic(
          `${what} ${times.join(", ")} ms; load ${loadavg()
            .map((n) => n.toFixed(1))
            .join(" ")}`,
        );
      const setup = performance.now();
      const sources = [];
      for (let n = 0; n < count; n++) {
        const nodes = Array.from(
          { length: 40 },
          (_, i) => `  - id: n${i}\n    title: Service ${n}.${i}\n`,
        ).join("");
        const id = await create(
          "diagram",
          `Source ${n}`,
          `diagram: "1"\ntitle: Source ${n}\nnodes:\n${nodes}`,
        );
        await publish(id);
        sources.push(id);
      }
      const board = await create(
        "whiteboard",
        "Board of 200 sources",
        `title: Board of 200 sources\nwhiteboard: 1\nobjects:\n${sources
          .map((asset, n) => placementLine({ id: `p${n}`, asset }))
          .join("")}`,
      );
      await publish(board);
      report(`setup of ${count} sources and the board:`, [
        Math.round(performance.now() - setup),
      ]);
      const timed = async (times, run) => {
        const start = performance.now();
        try {
          return await run();
        } finally {
          times.push(Math.round(performance.now() - start));
        }
      };
      for (const [name, who] of [
        ["reader", reader],
        ["author", author],
      ]) {
        const route = [];
        try {
          for (let n = 0; n < 3; n++) {
            const { json } = await timed(route, () => states(who, board));
            assert.equal(json.placements.length, count);
            assert.ok(json.placements.every((p) => p.access === "ok"));
          }
        } finally {
          report(`${name}: route`, route);
        }
        const pages = [];
        const objects = [];
        let cursor;
        try {
          do {
            const page = await timed(pages, () =>
              tool(who, "whiteboard", {
                verb: "read",
                documentId: board,
                ...(cursor ? { cursor } : {}),
              }),
            );
            assert.equal(page.ok, true, page.body);
            objects.push(...(page.value.objects ?? []));
            cursor = page.value.nextCursor;
          } while (cursor);
        } finally {
          report(`${name}: whiteboard read, per call`, pages);
        }
        assert.equal(objects.length, count);
        assert.ok(objects.every((o) => o.access === "ok"));
      }
    },
  );
});
