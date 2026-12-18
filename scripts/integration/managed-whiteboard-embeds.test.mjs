import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";
import { FLATTEN_NOTES } from "../../server/managed/document-flatten.mjs";
import { exportPartSet } from "../../server/managed/export-record-parts.mjs";
import { flowAdapter } from "../../server/managed/routes/mcp.mjs";
import { backfillSearchText } from "../../server/managed/search-text.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { serveMcp } from "./mcp-keys-fixture.mjs";
import { templateWorld } from "./template-versions-fixture.mjs";

/**
 * DG-540: a Markdown document shows a whiteboard, or one part of it, with
 * `::whiteboard{ref="ws/<id>" scope="…"}`, on PostgreSQL through the real managed server.
 *
 * - D5: the references route answers each board embed with `scope: {value, found}`; the live
 *   view follows the board's head after its steps are renamed and reordered, the pinned view
 *   keeps the pinned revision, and a deleted named area answers `found: false` live only.
 * - D6 ◆: a person who may read the document and the board, but not a source placed on the
 *   board, finds neither the document nor the board by a word of that source, and the
 *   document's flattened text holds no word of the board at all (a board figure is never read).
 * - D7 ◆: a person who may read the document but not the board gets each board embed as
 *   `restricted`, with no title and no scope, from the references route, from MCP
 *   `document_read` (`boards`) and in the flattened text.
 * - D9: the document's save writes part edges (frame, area, step) for the board, so Used in
 *   on frame f-ingest and on step st-1 names the document, and on step st-3 does not.
 * - D12: with the author's key, `document_write` adds a step-scoped directive and
 *   `document_read` answers its scope, resolved revision and access; a Reader's key is refused.
 * - The snapshot route a figure draws from serves the board's text to a person who may read
 *   it, and is not-found for one who may not.
 * - D8 ◆, the export half: an export drawn while its person could read the board is not
 *   recorded once that access is gone (409 `export-parts-changed`, no record, so the browser
 *   hands over no file); the references read again answer the board restricted, and the export
 *   made from them records the board as a restricted part with no target.
 *
 * The board is wb-small (frames f-ingest and f-store, area "Hot path", steps st-1 to st-3)
 * with one placement of a source only its author may read.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-whiteboard-embeds
 */
const WB_SMALL = await readFile(
  new URL("../tests/fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
const SECRET_WORD = "Hollowtern";
const BOARD_WORDS = [
  "Latency budget",
  "Who owns retries",
  "Retention 30 days",
  "Every write passes",
  "Ingest API",
];

/** wb-small with `placement` before its areas, checked to load without errors. */
const boardText = (text) => {
  assert.deepEqual(
    loadWhiteboard(text).diagnostics.filter((d) => d.severity === "error"),
    [],
  );
  return text;
};

test("DG-540: a document shows a whiteboard part: scope found, pins, restricted readers, part edges, MCP", async (t) => {
  const w = await templateWorld(t);
  const { owner, author } = w;
  const viewer = await w.employee("Board viewer");
  const peer = await w.employee("Document peer");
  const reader = await w.employee("Document reader");
  const boards = await w.restricted("Boards", owner, [
    [author, "contributor"],
    [viewer, "contributor"],
  ]);
  const closed = await w.restricted("Closed", owner, [[author, "contributor"]]);
  const shared = await w.restricted("Shared notes", owner, [
    [author, "contributor"],
    [viewer, "contributor"],
    [peer, "contributor"],
    [reader, "reader"],
  ]);
  // document_write needs the content engine's flow adapter, which the real server passes to
  // its own /mcp (managed-mcp-document-write.test.mjs builds it the same way).
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-board-embeds-engine-"));
  t.after(() => rm(engineDir, { recursive: true, force: true }));
  await buildManagedEngine({ outDir: engineDir });
  const engine = await import(
    pathToFileURL(join(engineDir, "content-engine.mjs")).href
  );
  const logged = [];
  const tool = await serveMcp(
    t,
    {
      ...w,
      dependencies: {
        ...w.dependencies,
        flow: flowAdapter({ loadEngine: async () => engine }),
      },
    },
    logged,
    "whiteboards,documents",
  );

  const create = async (who, folder, kind, title, yaml) => {
    const response = await w.post(who, "/api/v1/documents", {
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
  const head = async (id) => (await w.record(id)).headRevisionId;

  const source = await create(
    author,
    closed,
    "doc",
    `${SECRET_WORD} notes`,
    `# ${SECRET_WORD} notes\n\nThe ${SECRET_WORD} figures stay closed.\n`,
  );
  const placed = boardText(
    WB_SMALL.replace(
      "\nareas:\n",
      () =>
        `\n  - { id: p-secret, type: placement, asset: ${source}, resolution: live, box: { x: 0, y: 600, w: 300, h: 200 } }\nareas:\n`,
    ),
  );
  const board = await create(
    author,
    boards,
    "whiteboard",
    "Ingest review",
    placed,
  );
  const boardHead = await head(board);

  const DIRECTIVES = [
    `::whiteboard{ref="ws/${board}" scope="steps:st-1,st-2" caption="The walk"}`,
    `::whiteboard{ref="ws/${board}" scope="area:Hot path"}`,
    `::whiteboard{ref="ws/${board}" scope="frame:f-ingest"}`,
  ];
  const docText = (directives = DIRECTIVES) =>
    `# Board notes\n\n${directives.join("\n\n")}\n`;
  const doc = await create(author, shared, "doc", "Board notes", docText());
  const pinnedAt = await head(doc);
  await backfillSearchText(w.store);

  const references = async (who, revisionId, view = "live") => {
    const response = await w.get(
      who,
      `/api/v1/documents/${doc}/revisions/${revisionId}/references?view=${view}`,
    );
    assert.equal(response.status, 200, response.body);
    return response.json;
  };
  const embed = (directive, revisionId, value, found) => ({
    directive,
    name: "whiteboard",
    reference: `ws/${board}`,
    status: "draft",
    target: {
      documentId: board,
      kind: "whiteboard",
      title: "Ingest review",
      revisionId,
      publicationId: null,
    },
    scope: { value, found },
  });
  const flattened = async (who) => {
    const answer = await tool(who, "document_read_flattened", {
      documentId: doc,
    });
    assert.equal(answer.ok, true, answer.body);
    return answer.value.markdown;
  };

  await t.test(
    "the save pins the board's head as a whiteboard dependency",
    async () => {
      const pins = await w.db.query(
        "SELECT reference, kind, document_id, dependency_revision_id FROM revision_dependencies WHERE revision_id=$1",
        [pinnedAt],
      );
      assert.deepEqual(pins.rows, [
        {
          reference: `ws/${board}`,
          kind: "whiteboard",
          document_id: board,
          dependency_revision_id: boardHead,
        },
      ]);
    },
  );

  await t.test(
    "D9: part edges for the frame, the area and each step; Used in on frame f-ingest and on step st-1 names the document",
    async () => {
      const edges = await w.db.query(
        "SELECT role, target_document_id, kind, revision_id, target_scope, target_scope_ref FROM reference_edges WHERE source_document_id=$1 AND source_object_id<>'' ORDER BY target_scope, target_scope_ref",
        [doc],
      );
      assert.deepEqual(
        edges.rows,
        [
          ["area", "Hot path"],
          ["frame", "f-ingest"],
          ["step", "st-1"],
          ["step", "st-2"],
        ].map(([scope, ref]) => ({
          role: "head",
          target_document_id: board,
          kind: "whiteboard",
          revision_id: pinnedAt,
          target_scope: scope,
          target_scope_ref: ref,
        })),
      );
      const usedIn = async (part) => {
        const response = await w.get(
          author,
          `/api/v1/documents/${board}/used-in?part=${encodeURIComponent(part)}`,
        );
        assert.equal(response.status, 200, response.body);
        return response.json.items.map((item) => item.documentId);
      };
      assert.deepEqual(await usedIn("frame:f-ingest"), [doc]);
      assert.deepEqual(await usedIn("step:st-1"), [doc]);
      // The control: a step no embed shows names nothing.
      assert.deepEqual(await usedIn("step:st-3"), []);
    },
  );

  await t.test(
    "D7 ◆: a reader of the document who may not read the board gets each embed restricted, with no title and no scope",
    async () => {
      const forPeer = await references(peer, pinnedAt);
      assert.deepEqual(
        forPeer.embeds,
        [0, 1, 2].map((directive) => ({
          directive,
          name: "whiteboard",
          reference: `ws/${board}`,
          status: "restricted",
        })),
      );
      const embeds = JSON.stringify(forPeer.embeds);
      for (const word of ["Ingest review", "Hot path", "st-1", "f-ingest"])
        assert.ok(!embeds.includes(word), word);
      assert.ok(!JSON.stringify(forPeer).includes(boardHead));

      const read = await tool(peer, "document_read", { documentId: doc });
      assert.equal(read.ok, true, read.body);
      assert.deepEqual(read.value.boards, [
        { directive: 0, access: "restricted" },
        { directive: 1, access: "restricted" },
        { directive: 2, access: "restricted" },
      ]);
      assert.ok(!JSON.stringify(read.value.boards).includes("st-1"));

      const text = await flattened(peer);
      assert.ok(text.includes(FLATTEN_NOTES.unavailable), text);
      assert.ok(!text.includes("Ingest review"), text);
      assert.ok(!text.includes("Whiteboard figure"), text);
    },
  );

  await t.test(
    "D6 ◆: no word of a restricted placement or of the board reaches the document's search hit or flattened text",
    async () => {
      // The viewer may read the document and the board, not the placed source.
      const search = async (who, word) => {
        const response = await w.get(
          who,
          `/api/v1/search?query=${encodeURIComponent(word)}`,
        );
        assert.equal(response.status, 200, response.body);
        return response.json.items.map((item) => item.id);
      };
      assert.deepEqual(await search(viewer, SECRET_WORD), []);
      // The control: its author finds the source, and neither the board nor the document.
      assert.deepEqual(await search(author, SECRET_WORD), [source]);
      for (const word of ["Retention", "Latency"]) {
        const ids = await search(viewer, word);
        assert.ok(ids.includes(board), `${word}: the board is found`);
        assert.ok(!ids.includes(doc), `${word}: the document is not`);
      }

      for (const who of [viewer, author]) {
        const text = await flattened(who);
        assert.ok(text.includes("Ingest review"), text);
        assert.ok(
          text.includes("Whiteboard figure: steps st\\-1, st\\-2."),
          text,
        );
        assert.ok(text.includes("Whiteboard figure: area Hot path."), text);
        assert.ok(text.includes("Whiteboard figure: frame f\\-ingest."), text);
        assert.ok(text.includes("> The walk"), text);
        assert.ok(!text.includes(SECRET_WORD), text);
        for (const word of BOARD_WORDS)
          assert.ok(!text.includes(word), `${word}: ${text}`);
      }
    },
  );

  await t.test(
    "the snapshot a figure draws from serves the board's text to a person who may read it, and not to one who may not",
    async () => {
      const path = `/api/v1/documents/${board}/revisions/${boardHead}/snapshot`;
      const forViewer = await w.get(viewer, path);
      assert.equal(forViewer.status, 200, forViewer.body);
      assert.ok(forViewer.body.includes("Latency budget is 200 ms"));
      const forPeer = await w.get(peer, path);
      assert.equal(forPeer.status, 404, forPeer.body);
      assert.ok(!forPeer.body.includes("Latency"));
    },
  );

  await t.test(
    "D5: live follows renamed and reordered steps, pinned keeps the pinned revision, a deleted area is found false",
    async () => {
      const before = await references(author, pinnedAt);
      assert.deepEqual(before.embeds, [
        embed(0, boardHead, "steps:st-1,st-2", true),
        embed(1, boardHead, "area:Hot path", true),
        embed(2, boardHead, "frame:f-ingest", true),
      ]);
      assert.deepEqual(before.stalePins, []);

      // The steps renamed and reordered, the named area deleted (st-2 now views a frame).
      const [top] = placed.split("\nareas:\n");
      const changed = boardText(
        `${top}\nsteps:\n` +
          "  - id: st-2\n    title: Storage first\n    view: { frame: f-store }\n" +
          "  - id: st-1\n    title: Where requests arrive\n    view: { frame: f-ingest }\n" +
          "  - id: st-3\n    view: { objects: [s-db, n3] }\n",
      );
      await w.save(author, board, changed);
      const newHead = await head(board);
      assert.notEqual(newHead, boardHead);

      const live = await references(author, pinnedAt);
      assert.deepEqual(live.embeds, [
        embed(0, newHead, "steps:st-1,st-2", true),
        embed(1, newHead, "area:Hot path", false),
        embed(2, newHead, "frame:f-ingest", true),
      ]);
      assert.deepEqual(
        live.stalePins.map((pin) => [
          pin.reference,
          pin.kind,
          pin.pinned.revisionId,
          pin.head.revisionId,
        ]),
        [[`ws/${board}`, "whiteboard", boardHead, newHead]],
      );
      const pinned = await references(author, pinnedAt, "pinned");
      assert.deepEqual(pinned.embeds, [
        embed(0, boardHead, "steps:st-1,st-2", true),
        embed(1, boardHead, "area:Hot path", true),
        embed(2, boardHead, "frame:f-ingest", true),
      ]);

      // A step the board never had is found false as well.
      const read = await tool(author, "document_read", { documentId: doc });
      assert.equal(read.ok, true, read.body);
      assert.deepEqual(
        read.value.boards.map((b) => [b.directive, b.scope]),
        [
          [0, { value: "steps:st-1,st-2", found: true }],
          [1, { value: "area:Hot path", found: false }],
          [2, { value: "frame:f-ingest", found: true }],
        ],
      );
    },
  );

  await t.test(
    "D12: the author's key writes a step-scoped directive and reads its scope, resolved revision and access; a Reader's key is refused",
    async () => {
      const current = await tool(author, "document_read", { documentId: doc });
      assert.equal(current.ok, true, current.body);
      const line = `::whiteboard{ref="ws/${board}" scope="steps:st-3"}`;
      const text = docText([...DIRECTIVES, line]);
      const args = {
        documentId: doc,
        etag: current.value.etag,
        expectedRevisionId: current.value.document.headRevisionId,
        text,
      };
      const refused = await tool(reader, "document_write", args);
      assert.equal(refused.ok, false, refused.body);
      assert.equal(await head(doc), current.value.document.headRevisionId);

      const written = await tool(author, "document_write", args);
      assert.equal(written.ok, true, written.body);
      const boardHeadNow = await head(board);
      const read = await tool(author, "document_read", { documentId: doc });
      assert.equal(read.ok, true, read.body);
      // The line is stored as written (the heading gains its {#id}).
      assert.ok(read.value.markdown.endsWith(`\n\n${line}\n`), read.body);
      assert.deepEqual(read.value.boards[3], {
        directive: 3,
        reference: `ws/${board}`,
        access: "readable",
        status: "draft",
        view: "live",
        resolvedRevisionId: boardHeadNow,
        scope: { value: "steps:st-3", found: true },
      });
      // The browser's answer for the same embed is the same revision and scope.
      const route = await references(author, await head(doc));
      assert.deepEqual(
        route.embeds[3],
        embed(3, boardHeadNow, "steps:st-3", true),
      );
      // The written step is a part edge too.
      const usedIn = await w.get(
        author,
        `/api/v1/documents/${board}/used-in?part=step:st-3`,
      );
      assert.equal(usedIn.status, 200, usedIn.body);
      assert.deepEqual(
        usedIn.json.items.map((item) => item.documentId),
        [doc],
      );
    },
  );

  await t.test(
    "D8 ◆: an export drawn before the board's access went is not recorded; made again, the board is a restricted part",
    async () => {
      const revisionId = await head(doc);
      const record = (parts) =>
        w.post(viewer, `/api/v1/documents/${doc}/export-records`, {
          acknowledgeUngoverned: true,
          format: "pdf",
          audience: "internal",
          revisionId,
          parts,
        });
      const exportsOf = async () =>
        Number(
          (
            await w.db.query(
              "SELECT count(*) AS n FROM exports WHERE document_id=$1",
              [doc],
            )
          ).rows[0].n,
        );
      const boardParts = (parts) =>
        parts.filter((part) => part.name === "whiteboard");
      // The export starts while the viewer may read the board: its parts name the board.
      const drawn = exportPartSet(await references(viewer, revisionId), {
        audience: "internal",
      });
      assert.equal(boardParts(drawn).length, 4);
      for (const part of boardParts(drawn))
        assert.equal(part.documentId, board, JSON.stringify(part));
      // The control: recorded while the access holds.
      const before = await record(drawn);
      assert.equal(before.status, 201, before.body);
      const recorded = await exportsOf();

      // The board's folder stops being shared with the viewer while the next export is drawn.
      await w.db.query(
        "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
        [boards.id, viewer.actor.objectId],
      );
      const stopped = await record(drawn);
      assert.equal(stopped.status, 409, stopped.body);
      assert.equal(stopped.json.code, "export-parts-changed", stopped.body);
      assert.equal(await exportsOf(), recorded);

      // Read again, the board is restricted: the export made from that records no board.
      const again = exportPartSet(await references(viewer, revisionId), {
        audience: "internal",
      });
      assert.equal(boardParts(again).length, 4);
      for (const part of boardParts(again)) {
        assert.equal(part.status, "restricted", JSON.stringify(part));
        assert.equal(part.documentId, null, JSON.stringify(part));
      }
      const after = await record(again);
      assert.equal(after.status, 201, after.body);
      assert.equal(await exportsOf(), recorded + 1);
      const stored = JSON.stringify(
        (
          await w.db.query(
            "SELECT p.* FROM export_parts p WHERE p.export_id=$1",
            [after.json.id],
          )
        ).rows,
      );
      assert.ok(!stored.includes(board), stored);
    },
  );
});
