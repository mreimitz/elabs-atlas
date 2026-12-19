import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";
import { flowAdapter } from "../../server/managed/routes/mcp.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import {
  JOURNEY_FRAME_TITLE,
  JOURNEY_SHAPE,
  journeyShape,
} from "../tests/helpers/whiteboard-journey-shape.mjs";
import { serveMcp } from "./mcp-keys-fixture.mjs";
import { templateWorld } from "./template-versions-fixture.mjs";

/**
 * DG-544 G6 (its local half): the whiteboard launch journey through MCP tool calls with an
 * Author's key, on PostgreSQL through the real managed services, held to the shape the browser
 * walk (`whiteboardJourneyWalk`, G5) asserts of the same journey.
 *
 * - The Author creates a board, adds a sticky note, a grid layout whose cells hold a diagram, a
 *   document, an image and a source in a closed folder, a frame around the layout and three
 *   walkthrough steps (the frame, the note, a drawn area). The stored board has the journey
 *   shape (`whiteboard-journey-shape.mjs`), one revision per write.
 * - A Markdown document embeds the frame (`::whiteboard{scope="frame:…"}`), a story plays the
 *   board's walkthrough as one scene of three beats, a comment sits on the frame and the frame
 *   has a link; board, document and story are approved.
 * - The Reader (reads the journey folder, not the closed one) gets the closed source as the
 *   restricted placeholder from `whiteboard read`, the placements route and nowhere else a word
 *   of it; the document, its flattened text and the story's manifest name none of it. A second
 *   reader, who may read the closed folder, gets the source's approved version.
 * - Every write the Reader's key tries (whiteboard, document, story, a new board) is refused
 *   with not-found or forbidden, and nothing is stored.
 * - G7 (the server half): the source gains an unapproved revision. The live placement shows it
 *   to its Author (a draft reader) only; the second reader keeps the approved version, the Reader
 *   the placeholder; the story's approved route keeps the approved board.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-mcp-whiteboard-journey
 */
const SECRET_TITLE = "Sablewick ledger";
const SECRET_V1 = "Quorrelmoss";
const SECRET_V2 = "Thistlebrand";
const SECRETS = [SECRET_TITLE, SECRET_V1, SECRET_V2];

const diagramText = (title, node) =>
  `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a\n    title: ${node}\n  - id: b\n`;

test("DG-544 G6: the whiteboard journey over MCP stores the browser's shape; a Reader sees placeholders and writes nothing", async (t) => {
  const w = await templateWorld(t);
  const { owner, author } = w;
  const reader = await w.employee("Journey reader");
  const sourceReader = await w.employee("Source reader");
  const journey = await w.restricted("Journey", owner, [
    [author, "contributor"],
    [reader, "reader"],
    [sourceReader, "reader"],
  ]);
  const closed = await w.restricted("Closed", owner, [
    [author, "contributor"],
    [sourceReader, "reader"],
  ]);
  // The story's design: its readers read the story with it.
  await w.grant(w.brand, reader, "reader");
  await w.grant(w.brand, sourceReader, "reader");

  // document_write needs the content engine's flow adapter, which the real server passes to its
  // own /mcp (managed-whiteboard-embeds.test.mjs builds it the same way).
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-board-journey-"));
  t.after(() => rm(engineDir, { recursive: true, force: true }));
  await buildManagedEngine({ outDir: engineDir });
  const engine = await import(
    pathToFileURL(join(engineDir, "content-engine.mjs")).href
  );
  const tool = await serveMcp(
    t,
    {
      ...w,
      dependencies: {
        ...w.dependencies,
        flow: flowAdapter({ loadEngine: async () => engine }),
      },
    },
    [],
    "whiteboards,stories,comments",
  );
  const ok = async (who, name, args) => {
    const answer = await tool(who, name, args);
    assert.equal(answer.ok, true, `${name}: ${answer.body}`);
    return answer.value;
  };
  const refused = async (who, name, args) => {
    const answer = await tool(who, name, args);
    assert.equal(answer.ok, false, `${name}: ${answer.body}`);
    assert.ok(
      ["not-found", "forbidden"].includes(answer.value.code),
      `${name}: ${answer.body}`,
    );
    return answer;
  };
  const head = async (id) => (await w.record(id)).headRevisionId;
  const revisionsOf = async (id) =>
    (
      await w.db.query(
        "SELECT count(*)::int AS n FROM revisions WHERE document_id=$1",
        [id],
      )
    ).rows[0].n;
  const publishedRevision = async (id) =>
    (
      await w.db.query(
        "SELECT p.revision_id AS id FROM documents d JOIN publications p ON p.id=d.publication_id WHERE d.id=$1",
        [id],
      )
    ).rows[0]?.id ?? null;
  const headBoard = async (id) =>
    loadWhiteboard(
      (
        await w.db.query(
          "SELECT convert_from(r.source_bytes,'UTF8') AS yaml FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
          [id],
        )
      ).rows[0].yaml,
    ).board;
  const documentsIn = async (folder) =>
    (
      await w.db.query(
        "SELECT count(*)::int AS n FROM documents WHERE folder_id=$1",
        [folder.id],
      )
    ).rows[0].n;
  const publish = async (id) => {
    const response = await w.publish(id);
    assert.equal(response.status, 201, response.body);
  };
  const create = async (folder, kind, title, yaml) => {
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
  const placementsFor = async (who, id) => {
    const response = await w.get(who, `/api/v1/documents/${id}/placements`);
    assert.equal(response.status, 200, response.body);
    return response;
  };
  const manifest = async (who, id, view) => {
    const response = await w.get(
      who,
      `/api/v1/stories/${id}/manifest?view=${view}`,
    );
    assert.equal(response.status, 200, response.body);
    return response;
  };
  const hidesSecrets = (text, where) => {
    for (const secret of SECRETS)
      assert.ok(!text.includes(secret), `${where} names "${secret}"`);
  };

  // The design the story is made on: published, so the story saves and is approved.
  const design = await w.createTemplate(
    author,
    "Journey design",
    w.manifest("1.0.0"),
  );
  await publish(design.id);

  // The four sources, approved: three in the journey folder, one in the closed folder.
  const srcDiagram = await create(
    journey,
    "diagram",
    "Launch diagram",
    diagramText("Launch diagram", "Gateway"),
  );
  const srcDoc = await create(
    journey,
    "doc",
    "Launch brief",
    "# Launch brief\n\nWhat ships first.\n",
  );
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
      folderId: journey.id,
      title: "Launch picture",
      descriptor: `asset: sha256:${hash}\ntitle: Launch picture\nalt: The launch picture\n`,
      assetId,
      requestId: randomUUID(),
    })
  ).value.id;
  const srcRestricted = await create(
    closed,
    "diagram",
    SECRET_TITLE,
    diagramText(SECRET_TITLE, SECRET_V1),
  );
  for (const id of [srcDiagram, srcDoc, srcImage, srcRestricted])
    await publish(id);
  const sourceApproved = await head(srcRestricted);
  const roles = {
    [srcDiagram]: "diagram",
    [srcDoc]: "document",
    [srcImage]: "image",
    [srcRestricted]: "restricted",
  };

  /** One whiteboard write of `operations` on the board's head, as the Author. */
  let board = null;
  let at = null;
  const write = async (operations) => {
    const written = await ok(author, "whiteboard", {
      verb: "write",
      documentId: board,
      etag: at.etag,
      expectedRevisionId: at.revisionId,
      operations,
    });
    at = { etag: written.etag, revisionId: written.revision.id };
    return written;
  };
  let frameId = null;
  let noteId = null;
  let doc = null;
  let story = null;

  await t.test(
    "the Author's key builds the board: one revision per write, and the browser's journey shape",
    async () => {
      const created = await ok(author, "whiteboard", {
        verb: "create",
        folderId: journey.id,
        title: "Launch board",
        text: "title: Launch board\nwhiteboard: 1\nobjects: []\n",
      });
      assert.equal(created.valid, true, JSON.stringify(created));
      board = created.document.id;
      at = { etag: created.etag, revisionId: created.revisionId };

      const note = await write([
        {
          op: "insert",
          type: "sticky",
          box: { x: -400, y: 0, w: 160, h: 160 },
          text: "Launch notes",
          ref: "note",
        },
      ]);
      noteId = note.refs.note;
      const grid = await write([
        {
          op: "layout",
          preset: "grid",
          box: { x: 0, y: 0, w: 720, h: 480 },
          ref: "grid",
        },
        ...[srcDiagram, srcDoc, srcImage, srcRestricted].map((asset, n) => ({
          op: "place",
          assetId: asset,
          cell: { layoutId: "grid", cellId: n + 1 },
          ref: `p${n + 1}`,
        })),
      ]);
      const layoutId = grid.refs.grid;
      assert.ok(layoutId, JSON.stringify(grid.refs));
      const framed = await write([
        {
          op: "frame",
          title: JOURNEY_FRAME_TITLE,
          box: { x: -24, y: -56, w: 768, h: 560 },
          members: [layoutId],
          ref: "frame",
        },
      ]);
      frameId = framed.refs.frame;
      assert.ok(frameId, JSON.stringify(framed.refs));
      await write([
        {
          op: "add",
          list: "steps",
          item: { id: "st-1", title: "The frame", view: { frame: frameId } },
        },
        {
          op: "add",
          list: "steps",
          item: { id: "st-2", title: "The note", view: { objects: [noteId] } },
        },
        {
          op: "add",
          list: "steps",
          item: {
            id: "st-3",
            title: "The first row",
            view: { rect: { x: 0, y: 0, w: 720, h: 240 } },
          },
        },
      ]);
      // The create and four writes: five revisions.
      assert.equal(await revisionsOf(board), 5);
      assert.deepEqual(journeyShape(await headBoard(board), roles), {
        ...JOURNEY_SHAPE,
      });
    },
  );

  await t.test(
    "the Author's key embeds the frame in a document, plays the board in a story, comments on the frame and links it",
    async () => {
      const made = await ok(author, "document_create", {
        folderId: journey.id,
        title: "Launch notes",
        from: { kind: "text", text: "# Launch notes\n\nThe board below.\n" },
      });
      doc = made.document.id;
      const current = await ok(author, "document_read", { documentId: doc });
      const line = `::whiteboard{ref="ws/${board}" scope="frame:${frameId}"}`;
      await ok(author, "document_write", {
        documentId: doc,
        etag: current.etag,
        expectedRevisionId: current.document.headRevisionId,
        text: `${current.markdown}\n${line}\n`,
      });
      assert.equal(await revisionsOf(doc), 2);
      const read = await ok(author, "document_read", { documentId: doc });
      assert.equal(read.boards.length, 1, JSON.stringify(read.boards));
      assert.deepEqual(
        {
          reference: read.boards[0].reference,
          access: read.boards[0].access,
          scope: read.boards[0].scope,
          resolvedRevisionId: read.boards[0].resolvedRevisionId,
        },
        {
          reference: `ws/${board}`,
          access: "readable",
          scope: { value: `frame:${frameId}`, found: true },
          resolvedRevisionId: await head(board),
        },
      );

      const block = [
        "story:",
        "  scenes:",
        "    - type: whiteboard",
        "      id: sc-board",
        "      title: Launch tour",
        `      ref: ws/${board}`,
        "      fallback: The launch board",
        "  routes:",
        "    - title: Main",
        "      id: rt-main",
        "      default: true",
        "      stops: [s-a, sc-board]",
        "",
      ].join("\n");
      const deck = w.deck("Launch story");
      assert.ok(deck.includes("customer: Example\n---\n"));
      const created = await ok(author, "story", {
        verb: "create",
        folderId: journey.id,
        title: "Launch story",
        text: deck.replace(
          "customer: Example\n---\n",
          `customer: Example\n${block}---\n`,
        ),
      });
      assert.equal(created.valid, true, JSON.stringify(created));
      story = created.document.id;
      assert.equal(await revisionsOf(story), 1);
      const scene = (await manifest(author, story, "revision-live")).json.scenes
        .filter((s) => s.type === "whiteboard" || s.status === "restricted")
        .map(({ id, status, type, beats, documentId }) => ({
          id,
          status,
          type,
          beats,
          documentId,
        }));
      assert.deepEqual(scene, [
        {
          id: "sc-board",
          status: "ok",
          type: "whiteboard",
          beats: 3,
          documentId: board,
        },
      ]);

      const thread = await ok(author, "comment_create", {
        assetId: board,
        anchor: { kind: "whiteboard", frame: frameId },
        body: "Is the launch frame complete?",
      });
      assert.ok(thread.thread?.id, JSON.stringify(thread));
      const link = await tool(author, "whiteboard", {
        verb: "link",
        documentId: board,
        scope: { type: "frame", id: frameId },
      });
      assert.equal(link.ok, true, link.body);
      assert.ok(link.body.includes(board), link.body);
      assert.ok(link.body.includes(frameId), link.body);

      // Approved, in the order a story needs: the board, then what shows it.
      for (const id of [board, doc, story]) await publish(id);
      for (const id of [board, doc, story])
        assert.equal(await publishedRevision(id), await head(id));
    },
  );

  await t.test(
    "the Reader's key gets the closed source as a placeholder everywhere; the second reader gets its approved version",
    async () => {
      const forReader = await readBoard(reader, board);
      const placements = forReader.objects.filter(
        (o) => o.type === "placement" || o.access === "restricted",
      );
      assert.equal(placements.length, 4, forReader.body);
      const withheld = placements.filter((o) => o.access === "restricted");
      assert.equal(withheld.length, 1, forReader.body);
      assert.deepEqual(Object.keys(withheld[0]).sort(), [
        "access",
        "box",
        "id",
      ]);
      assert.deepEqual(
        placements
          .filter((o) => o.access !== "restricted")
          .map((o) => [roles[o.asset], o.access, o.resolvedRevisionId])
          .sort(),
        [
          ["diagram", "ok", await publishedRevision(srcDiagram)],
          ["document", "ok", await publishedRevision(srcDoc)],
          ["image", "ok", await publishedRevision(srcImage)],
        ],
      );
      hidesSecrets(forReader.body, "the Reader's whiteboard read");
      assert.ok(!forReader.body.includes(srcRestricted));

      const route = await placementsFor(reader, board);
      assert.deepEqual(
        route.json.placements.find((p) => p.id === withheld[0].id),
        { id: withheld[0].id, access: "restricted" },
      );
      assert.ok(!route.body.includes(srcRestricted));

      const forSource = await readBoard(sourceReader, board);
      const seen = forSource.objects.find((o) => o.id === withheld[0].id);
      assert.deepEqual(
        [seen?.asset, seen?.access, seen?.resolvedRevisionId],
        [srcRestricted, "ok", sourceApproved],
      );

      // The document and the story: the board, never a word of the closed source.
      for (const who of [reader, sourceReader]) {
        const read = await ok(who, "document_read", { documentId: doc });
        assert.deepEqual(
          [read.boards[0]?.access, read.boards[0]?.scope],
          ["readable", { value: `frame:${frameId}`, found: true }],
        );
        const flat = await ok(who, "document_read_flattened", {
          documentId: doc,
        });
        hidesSecrets(JSON.stringify(read), "document_read");
        hidesSecrets(flat.markdown, "document_read_flattened");
        for (const view of ["publication-live", "publication-approved"]) {
          const m = await manifest(who, story, view);
          const scene = m.json.scenes.find((s) => s.id === "sc-board");
          assert.deepEqual(
            [scene?.status, scene?.beats, scene?.revisionId],
            ["ok", 3, await publishedRevision(board)],
            view,
          );
          hidesSecrets(m.body, `the story manifest (${view})`);
        }
      }
    },
  );

  await t.test(
    "every write the Reader's key tries is refused, and nothing is stored",
    async () => {
      const before = {
        board: await revisionsOf(board),
        doc: await revisionsOf(doc),
        story: await revisionsOf(story),
        folder: await documentsIn(journey),
      };
      // The Reader reads publications, which carry no etag: each write presents the Author's
      // current etag and head, so a refusal is the Reader's missing right, not a stale read.
      const boardNow = await readBoard(author, board);
      await refused(reader, "whiteboard", {
        verb: "write",
        documentId: board,
        etag: boardNow.overview.etag,
        expectedRevisionId: boardNow.overview.headRevisionId,
        operations: [
          {
            op: "insert",
            type: "sticky",
            box: { x: -400, y: 300, w: 160, h: 160 },
            text: "Not mine to add",
          },
        ],
      });
      const docNow = await ok(author, "document_read", { documentId: doc });
      await refused(reader, "document_write", {
        documentId: doc,
        etag: docNow.etag,
        expectedRevisionId: docNow.document.headRevisionId,
        text: `${docNow.markdown}\nNot mine to add.\n`,
      });
      const storyNow = await ok(author, "story", {
        verb: "read",
        documentId: story,
      });
      await refused(reader, "story", {
        verb: "write",
        documentId: story,
        etag: storyNow.etag,
        expectedRevisionId: storyNow.revisionId,
        text: `${storyNow.text}\n--- {#s-mine layout=section}\n# Not mine\n`,
      });
      await refused(reader, "whiteboard", {
        verb: "create",
        folderId: journey.id,
        title: "Not mine",
        text: "title: Not mine\nwhiteboard: 1\nobjects: []\n",
      });
      assert.deepEqual(
        {
          board: await revisionsOf(board),
          doc: await revisionsOf(doc),
          story: await revisionsOf(story),
          folder: await documentsIn(journey),
        },
        before,
      );
    },
  );

  await t.test(
    "G7: the closed source's unapproved revision shows on the live route to its draft reader only; the approved route keeps the approved versions",
    async () => {
      const approvedBoard = await head(board);
      await w.save(author, srcRestricted, diagramText(SECRET_TITLE, SECRET_V2));
      const latest = await head(srcRestricted);
      assert.notEqual(latest, sourceApproved);
      assert.equal(await publishedRevision(srcRestricted), sourceApproved);

      // The route names no source: the closed source's placement is the one withheld from the Reader.
      const withheldId = (await readBoard(reader, board)).objects.find(
        (o) => o.access === "restricted",
      ).id;
      const stateOf = async (who) =>
        (await placementsFor(who, board)).json.placements.find(
          (p) => p.id === withheldId,
        );
      assert.deepEqual(await stateOf(author), {
        id: withheldId,
        access: "ok",
        resolvedRevisionId: latest,
      });
      assert.deepEqual(await stateOf(sourceReader), {
        id: withheldId,
        access: "ok",
        resolvedRevisionId: sourceApproved,
      });
      assert.deepEqual(await stateOf(reader), {
        id: withheldId,
        access: "restricted",
      });

      // What a tile on the approved route reads: the source's publication, the first version.
      for (const who of [author, sourceReader]) {
        const published = await w.get(
          who,
          `/api/v1/documents/${srcRestricted}/published`,
        );
        assert.equal(published.status, 200, published.body);
        assert.ok(published.body.includes(SECRET_V1), published.body);
        assert.ok(!published.body.includes(SECRET_V2), published.body);
      }
      const hidden = await w.get(
        reader,
        `/api/v1/documents/${srcRestricted}/published`,
      );
      assert.equal(hidden.status, 404, hidden.body);
      hidesSecrets(hidden.body, "the Reader's published read");

      // The story's approved route keeps the approved board for everyone who reads it.
      for (const who of [author, reader, sourceReader]) {
        const m = await manifest(who, story, "publication-approved");
        const scene = m.json.scenes.find((s) => s.id === "sc-board");
        assert.equal(scene?.revisionId, approvedBoard, m.body);
      }
      for (const body of [
        (await placementsFor(reader, board)).body,
        (await readBoard(reader, board)).body,
      ])
        hidesSecrets(body, "the Reader's board after the new revision");
    },
  );
});
