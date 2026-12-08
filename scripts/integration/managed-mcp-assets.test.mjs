import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { call, templateWorld } from "./template-versions-fixture.mjs";
import { initializeResponse } from "../../server/managed/http.mjs";
import {
  MCP_PATH,
  flowAdapter,
  mcpAdapter,
  mcpMethodNotAllowed,
  mcpRoutes,
} from "../../server/managed/routes/mcp.mjs";
import { createMcpRetries } from "../../server/managed/mcp-retries.mjs";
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
import { validateIdentityConfig } from "../../server/managed/identity-config.mjs";
import { eligibilityVersion } from "../../server/managed/directory.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import {
  configInput,
  groupId,
  tenantId,
} from "../tests/helpers/identity-harness.mjs";

/**
 * What an external AI client does with charts and whiteboards, end to end: every step is a
 * `tools/call` on `/mcp` with the person's own API key (the real key service on PostgreSQL), and
 * every result is read back over `/mcp`, also by people with fewer rights.
 *
 * - A library chart and a chart that belongs to its document are placed in a document, a story
 *   and on a whiteboard.
 * - A chart that belongs to a document is changed by operations; the document shows the change.
 * - A chart and a whiteboard are renamed, moved, shared, proposed, approved, proposed and approved
 *   again, compared with and set back to an earlier version, trashed and restored.
 * - A board placed on itself and two boards placed on each other answer like any other board.
 * - A reader gets the published versions and is refused every change; a person without access
 *   gets not-found, the answer of an unknown ID.
 *
 * MCP never decides a proposal of a document or a story (a person does, in Atlas): those two are
 * approved through the app's own route.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-mcp-assets
 */
const CHART = CHART_STARTERS["chart-only"];
const BOARD = `whiteboard: 1
title: Review
objects:
  - { id: n1, type: sticky, box: { x: 0, y: 0, w: 160, h: 160 }, text: Who owns retries? }
`;
const figure = (id) => `::chart-asset{ref=ws/${id} caption="By region"}`;

/** `/mcp` over the world's services, authenticated by the real key service. */
async function serveMcp(t, w) {
  const config = validateIdentityConfig(configInput);
  const pepper = Buffer.alloc(32, 11);
  // The document write tools need the content engine, as the server builds it.
  const dir = await mkdtemp(join(tmpdir(), "atlas-mcp-assets-engine-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await buildManagedEngine({ outDir: dir });
  const engine = await import(
    pathToFileURL(join(dir, "content-engine.mjs")).href
  );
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
        name: "assistant",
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
      flow: flowAdapter({ loadEngine: async () => engine }),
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
      logger: () => {},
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
        "Atlas-Tool-Groups":
          "charts, whiteboards, stories, diagrams, documents",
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

test("an assistant with a person's API key creates, places, changes and manages charts and whiteboards", async (t) => {
  const w = await templateWorld(t);
  const { owner, author, stranger } = w;
  const reader = await w.employee("Reader");
  const guest = await w.employee("Guest");
  const team = await w.restricted("Team", owner, [
    [author, "contributor"],
    [reader, "reader"],
  ]);
  const archive = await w.restricted("Archive", owner, [
    [author, "contributor"],
    [reader, "reader"],
  ]);
  await w.grant(w.brand, reader, "reader");
  const design = await w.createTemplate(
    author,
    "Story design",
    w.manifest("1.0.0"),
  );
  assert.equal((await w.publish(design.id)).status, 201);

  const tool = await serveMcp(t, w);
  const ok = async (who, name, args) => {
    const answer = await tool(who, name, args);
    assert.equal(answer.ok, true, `${name} ${args.verb ?? ""}: ${answer.body}`);
    return answer.value;
  };
  const refused = async (who, name, args, code) => {
    const answer = await tool(who, name, args);
    assert.equal(
      answer.ok,
      false,
      `${name} ${args.verb ?? ""}: ${answer.body}`,
    );
    assert.equal(answer.value.code, code, `${name}: ${answer.body}`);
    return answer.value;
  };
  /** The board as `who` reads it: its overview and every object of its pages. */
  const readBoard = async (who, documentId) => {
    const overview = await ok(who, "whiteboard", { verb: "read", documentId });
    const objects = [];
    for (let cursor = overview.nextCursor, pages = 0; cursor; pages += 1) {
      assert.ok(pages < 20, "a small board ends");
      const page = await ok(who, "whiteboard", {
        verb: "read",
        documentId,
        cursor,
      });
      objects.push(...page.objects);
      cursor = page.nextCursor;
    }
    return { ...overview, objects };
  };
  const readChart = (who, documentId) =>
    ok(who, "chart", { verb: "read", documentId });
  /** The head of a chart or board as its author's next write names it. */
  const pins = async (kind, documentId) => {
    const { etag, headRevisionId } = await ok(author, kind, {
      verb: "read",
      documentId,
    });
    return { documentId, etag, expectedRevisionId: headRevisionId };
  };
  /** The document as the author's list of `folder` shows it: its place and publication. */
  const listed = async (folder, documentId) => {
    const { items } = await ok(author, "document_list", {
      view: "shared-drafts",
      folderId: folder.id,
    });
    return items.find((item) => item.id === documentId);
  };
  const libraryChart = async (title, text = CHART) =>
    (
      await ok(author, "chart", {
        verb: "create",
        folderId: team.id,
        title,
        text,
      })
    ).document.id;
  const ownChart = async (parentDocumentId, title) =>
    (
      await ok(author, "chart", {
        verb: "create",
        parentDocumentId,
        title,
        text: CHART,
      })
    ).document.id;
  const boardOf = async (title, text = BOARD) =>
    (
      await ok(author, "whiteboard", {
        verb: "create",
        folderId: team.id,
        title,
        text,
      })
    ).document.id;
  const place = async (board, assetIds) =>
    ok(author, "whiteboard", {
      verb: "write",
      ...(await pins("whiteboard", board)),
      operations: assetIds.map((assetId, index) => ({
        op: "place",
        assetId,
        at: { x: 400 * index, y: 400 },
      })),
    });

  const free = await libraryChart("On-time delivery");
  const made = {};

  await t.test(
    "a library chart and a document's own chart stand in the document",
    async () => {
      const created = await ok(author, "document_create", {
        folderId: team.id,
        title: "Quarterly report",
        from: { kind: "text", text: "# Quarterly report\n" },
      });
      made.doc = created.document.id;
      made.docChart = await ownChart(made.doc, "Report chart");
      const text = `# Quarterly report {#s-report}\n\n${figure(free)}\n\n${figure(made.docChart)}\n`;
      await ok(author, "document_write", {
        documentId: made.doc,
        etag: created.etag,
        expectedRevisionId: created.revisionId,
        text,
      });
      const read = await ok(author, "document_read", { documentId: made.doc });
      assert.equal(read.markdown.includes(figure(free)), true);
      assert.deepEqual(
        read.references.embeds.map((e) => [
          e.name,
          e.status,
          e.target?.documentId,
          e.target?.kind,
        ]),
        [
          ["chart-asset", "draft", free, "chart"],
          ["chart-asset", "draft", made.docChart, "chart"],
        ],
      );
    },
  );

  await t.test(
    "a library chart and a story's own chart stand on its slides",
    async () => {
      const created = await ok(author, "story", {
        verb: "create",
        folderId: team.id,
        title: "Pitch",
        text: w.deck("Pitch"),
      });
      made.story = created.document.id;
      made.storyChart = await ownChart(made.story, "Pitch chart");
      const before = await ok(author, "story", {
        verb: "read",
        documentId: made.story,
      });
      const slide = (id, chart) =>
        `\n--- {#${id} layout=title-content}\n# The chart\n\n${figure(chart)}\n`;
      const text = `${before.text}${slide("s-free", free)}${slide("s-own", made.storyChart)}`;
      const written = await ok(author, "story", {
        verb: "write",
        documentId: made.story,
        etag: before.etag,
        expectedRevisionId: before.revisionId,
        text,
      });
      assert.equal(written.valid, true, JSON.stringify(written.diagnostics));
      const read = await ok(author, "story", {
        verb: "read",
        documentId: made.story,
      });
      assert.equal(read.text, text);
      assert.deepEqual(
        read.slides.map((s) => s.id),
        ["s-a", "s-free", "s-own"],
      );
      // The save pinned both charts, as a save in the studio does.
      const { rows } = await w.db.query(
        "SELECT document_id AS id FROM revision_dependencies WHERE revision_id=$1 AND kind='chart'",
        [read.revisionId],
      );
      assert.deepEqual(
        rows.map((r) => r.id).sort(),
        [free, made.storyChart].sort(),
      );
    },
  );

  await t.test(
    "a library chart and a board's own chart stand on the board",
    async () => {
      made.board = await boardOf("Delivery review");
      made.boardChart = await ownChart(made.board, "Board chart");
      await place(made.board, [free, made.boardChart]);
      const placed = (await readBoard(author, made.board)).objects.filter(
        (o) => o.type === "placement",
      );
      assert.deepEqual(
        placed.map((o) => o.asset),
        [free, made.boardChart],
      );
    },
  );

  await t.test(
    "a stroke is drawn on that board and erased, and the charts stay as they were",
    async () => {
      const before = (await readBoard(author, made.board)).objects;
      const drawn = await ok(author, "whiteboard", {
        verb: "write",
        ...(await pins("whiteboard", made.board)),
        operations: [
          {
            op: "ink",
            points: [
              [0, 900],
              [60, 940],
              [140, 910],
            ],
            brush: "marker",
            width: 6,
            color: "accent-2",
            ref: "mark",
          },
        ],
      });
      const id = drawn.refs.mark;
      const withInk = (await readBoard(author, made.board)).objects;
      const stroke = withInk.find((o) => o.id === id);
      assert.deepEqual(
        [stroke.type, stroke.brush, stroke.width, stroke.color],
        ["ink", "marker", 6, "accent-2"],
      );
      assert.equal(stroke.points.length, 3);
      assert.deepEqual(
        withInk.filter((o) => o.id !== id),
        before,
      );
      const erased = await ok(author, "whiteboard", {
        verb: "write",
        ...(await pins("whiteboard", made.board)),
        operations: [{ op: "erase", ids: [id] }],
      });
      assert.deepEqual(erased.erased, [id]);
      const after = (await readBoard(author, made.board)).objects;
      assert.deepEqual(after, before);
      assert.deepEqual(
        after.filter((o) => o.type === "placement").map((o) => o.asset),
        [free, made.boardChart],
      );
    },
  );

  await t.test(
    "a document's own chart is changed by operations and the document shows it",
    async () => {
      const before = await readChart(author, made.docChart);
      assert.equal(before.document.parentDocumentId, made.doc);
      await ok(author, "chart", {
        verb: "write",
        ...(await pins("chart", made.docChart)),
        summary: "Name the question",
        operations: [
          { op: "setText", slot: "headline", text: "South fell behind" },
        ],
      });
      const after = await readChart(author, made.docChart);
      assert.match(after.text, /South fell behind/);
      assert.notEqual(after.headRevisionId, before.headRevisionId);
      const { references } = await ok(author, "document_read", {
        documentId: made.doc,
      });
      assert.equal(
        references.embeds[1].target.revisionId,
        after.headRevisionId,
      );
      // It moves, is shared and is trashed with its document only.
      const { etag } = await pins("chart", made.docChart);
      const kept = await refused(
        author,
        "diagram_trash",
        { documentId: made.docChart, etag },
        "conflict",
      );
      assert.match(kept.error, /Move it to the library first/);
    },
  );

  /** What both kinds go through alike; `change` gives the next text of the asset. */
  const managed = {
    chart: {
      create: () => libraryChart("Managed chart"),
      text: async (who, id) => (await readChart(who, id)).text,
      versions: [
        CHART,
        CHART.replace("label: Target", "label: Goal"),
        CHART.replace("label: Target", "label: Limit"),
      ],
      words: ["label: Target", "label: Goal", "label: Limit"],
    },
    whiteboard: {
      create: () => boardOf("Managed board"),
      text: async (who, id) =>
        JSON.stringify((await readBoard(who, id)).objects),
      versions: [
        BOARD,
        BOARD.replace("Who owns retries?", "The platform team"),
        BOARD.replace("Who owns retries?", "Decided on Monday"),
      ],
      words: ["Who owns retries?", "The platform team", "Decided on Monday"],
    },
  };
  for (const [kind, sample] of Object.entries(managed))
    await t.test(
      `a ${kind} is renamed, moved, shared, approved twice, set back, trashed and restored`,
      async () => {
        const id = await sample.create();
        const shows = async (who, version) => {
          const text = await sample.text(who, id);
          sample.words.forEach((word, index) =>
            assert.equal(
              text.includes(word),
              index === version,
              `${who.actor.displayName}: ${word}`,
            ),
          );
        };
        const hidden = (who) =>
          refused(who, kind, { verb: "read", documentId: id }, "not-found");

        // Rename and find again.
        const renamed = await ok(author, "diagram_rename", {
          documentId: id,
          etag: (await pins(kind, id)).etag,
          title: `Renamed ${kind}`,
        });
        assert.equal(renamed.document.title, `Renamed ${kind}`);
        const recent = await ok(author, "activity", { verb: "recent", kind });
        assert.ok(
          JSON.stringify(recent.items).includes(id),
          JSON.stringify(recent),
        );

        // Move: a folder owner's right, a preview and then the commit it names.
        const target = {
          resourceType: "document",
          resourceId: id,
          destinationFolderId: archive.id,
        };
        await refused(author, "diagram_move", target, "not-found");
        const { preview } = await ok(owner, "diagram_move", target);
        await ok(owner, "diagram_move", {
          ...target,
          step: "commit",
          previewId: preview.id,
          sourceEtag: preview.sourceEtag,
          destinationEtag: preview.destinationEtag,
        });
        assert.equal(await listed(team, id), undefined);
        assert.equal((await listed(archive, id)).folderId, archive.id);

        // Share it alone with a person who has no access to the folder, a folder owner's
        // right too. It opens for that person as last saved (DG-301); the folder's reader
        // sees approved versions only, so nothing yet.
        await hidden(guest);
        const mine = { documentId: id };
        await refused(author, "asset_access_get", mine, "not-found");
        const access = await ok(owner, "asset_access_get", mine);
        assert.deepEqual(access.grants, []);
        await ok(owner, "asset_access_set", {
          documentId: id,
          etag: access.etag,
          grants: [
            {
              principal: {
                type: "user",
                objectId: guest.actor.objectId,
                tenantId,
              },
              role: "reader",
            },
          ],
        });
        const shared = await ok(owner, "asset_access_get", mine);
        assert.deepEqual(
          shared.grants.map((g) => [g.principal.objectId, g.role]),
          [[guest.actor.objectId, "reader"]],
        );
        await shows(guest, 0);
        await hidden(reader);

        // Propose as the author, approve as the owner.
        const approve = async (expectedPublicationId) => {
          const { expectedRevisionId } = await pins(kind, id);
          const { proposal } = await ok(author, "proposal_submit", {
            targetDocumentId: id,
            submittedRevisionId: expectedRevisionId,
            expectedPublicationId,
          });
          const seen = await ok(owner, "proposal_review", {
            proposalId: proposal.id,
          });
          const { publication } = await ok(owner, "proposal_approve", {
            proposalId: proposal.id,
            etag: seen.etag,
            submittedRevisionId: expectedRevisionId,
            expectedPublicationId,
          });
          const { publicationId } = await listed(archive, id);
          assert.equal(publicationId, publication.id);
          return publicationId;
        };
        const first = (await pins(kind, id)).expectedRevisionId;
        const publication = await approve(null);
        for (const who of [guest, reader]) await shows(who, 0);

        // A change without the approved version as its base is refused with the way out.
        const write = async (version, args = {}) =>
          ok(author, kind, {
            verb: "write",
            ...(await pins(kind, id)),
            text: sample.versions[version],
            ...args,
          });
        await write(1);
        const stale = await refused(
          author,
          "proposal_submit",
          {
            targetDocumentId: id,
            submittedRevisionId: (await pins(kind, id)).expectedRevisionId,
            expectedPublicationId: publication,
          },
          "invalid-request",
        );
        assert.ok(
          stale.issues.some(
            (issue) =>
              issue.includes(`${kind} (verb write)`) &&
              issue.includes(`reviewBasePublicationId ${publication}`),
          ),
          JSON.stringify(stale),
        );
        await write(2, { reviewBasePublicationId: publication });
        for (const who of [author, guest]) await shows(who, 2);
        await shows(reader, 0);
        const second = await approve(publication);
        for (const who of [guest, reader]) await shows(who, 2);

        // History: every save is there, two versions compare, the first comes back.
        const head = await pins(kind, id);
        const history = await ok(author, "history_list", { documentId: id });
        const revisions = history.items.map((r) => r.id);
        assert.equal(revisions[0], head.expectedRevisionId);
        assert.equal(revisions.at(-1), first);
        assert.equal(revisions.length, 3);
        const compared = await ok(author, "history_compare", {
          documentId: id,
          baseRevisionId: first,
          targetRevisionId: head.expectedRevisionId,
        });
        assert.equal(
          JSON.stringify(compared).includes('"semanticStatus":"available"'),
          true,
          JSON.stringify(compared),
        );
        await ok(author, "history_restore", { ...head, revisionId: first });
        for (const who of [author, guest]) await shows(who, 0);
        await shows(reader, 2);

        // Trash and back, with the same ID, history and publication.
        const gone = await ok(author, "diagram_trash", {
          documentId: id,
          etag: (await pins(kind, id)).etag,
        });
        for (const who of [author, reader, guest]) await hidden(who);
        const deleted = await ok(author, "deleted_list", {});
        assert.ok(JSON.stringify(deleted.items).includes(id));
        await ok(author, "deleted_restore", {
          documentId: id,
          etag: gone.etag,
        });
        for (const who of [author, guest]) await shows(who, 0);
        await shows(reader, 2);
        assert.equal((await listed(archive, id)).publicationId, second);
      },
    );

  await t.test(
    "a board placed on itself, and two boards on each other, answer like any board",
    async () => {
      const one = await boardOf("Board one");
      const two = await boardOf("Board two");
      for (const [board, asset] of [
        [one, one],
        [one, two],
        [two, one],
      ]) {
        await ok(author, "whiteboard", {
          verb: "write",
          ...(await pins("whiteboard", board)),
          operations: [{ op: "place", assetId: asset, at: { x: 0, y: 400 } }],
        });
      }
      // Each placement reads back once, as a reference to the other board's latest version.
      const heads = {};
      for (const board of [one, two])
        heads[board] = (await pins("whiteboard", board)).expectedRevisionId;
      for (const [board, assets] of [
        [one, [one, two]],
        [two, [one]],
      ])
        assert.deepEqual(
          (await readBoard(author, board)).objects
            .filter((o) => o.type === "placement")
            .map((o) => [o.asset, o.access, o.resolvedRevisionId]),
          assets.map((asset) => [asset, "ok", heads[asset]]),
        );
    },
  );

  await t.test(
    "a reader gets what was approved, a person without access nothing",
    async () => {
      const everything = [
        ["document_read", { documentId: made.doc }],
        ["story", { verb: "read", documentId: made.story }],
        ["whiteboard", { verb: "read", documentId: made.board }],
        ...[free, made.docChart, made.storyChart, made.boardChart].map(
          (documentId) => ["chart", { verb: "read", documentId }],
        ),
      ];
      // Nothing of the team's work is approved yet.
      for (const who of [reader, stranger])
        for (const [name, args] of everything)
          await refused(who, name, args, "not-found");

      for (const id of [free, made.doc, made.story, made.board]) {
        const approved = await w.approve(owner, await w.propose(author, id));
        assert.equal(approved.status, 201, approved.body);
      }
      const doc = await ok(reader, "document_read", { documentId: made.doc });
      assert.equal(doc.source, "publication");
      assert.deepEqual(
        doc.references.embeds.map((e) => [e.status, e.target?.documentId]),
        [
          ["published", free],
          ["published", made.docChart],
        ],
      );
      const board = await readBoard(reader, made.board);
      assert.deepEqual(
        board.objects.filter((o) => o.type === "placement").map((o) => o.asset),
        [free, made.boardChart],
      );
      for (const id of [free, made.docChart, made.storyChart, made.boardChart])
        assert.match((await readChart(reader, id)).text, /^chart:/m);
      for (const [name, args] of everything)
        await refused(stranger, name, args, "not-found");

      // No change by either, and no revision or chart from the attempts.
      const count = async () =>
        (await w.db.query("SELECT count(*)::int AS n FROM revisions")).rows[0]
          .n;
      const before = await count();
      const chartPins = await pins("chart", free);
      const boardPins = await pins("whiteboard", made.board);
      for (const who of [reader, stranger])
        for (const [name, args] of [
          ["chart", { verb: "write", ...chartPins, text: `${CHART}# no\n` }],
          [
            "chart",
            { verb: "create", parentDocumentId: made.doc, title: "No" },
          ],
          [
            "whiteboard",
            {
              verb: "write",
              ...boardPins,
              operations: [
                { op: "place", assetId: free, at: { x: 0, y: 900 } },
              ],
            },
          ],
          [
            "diagram_rename",
            { documentId: free, etag: chartPins.etag, title: "No" },
          ],
          ["diagram_trash", { documentId: free, etag: chartPins.etag }],
          ["history_list", { documentId: free }],
          ["asset_access_get", { documentId: made.board }],
        ]) {
          await refused(who, name, args, "not-found");
        }
      assert.equal(await count(), before);
    },
  );
});
