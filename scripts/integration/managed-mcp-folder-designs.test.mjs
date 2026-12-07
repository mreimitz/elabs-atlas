import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createFolderPublicationServices } from "../../server/managed/folder-publication-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";
import { createMcpRetries } from "../../server/managed/mcp-retries.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { call, NAME, templateWorld } from "./template-versions-fixture.mjs";

/**
 * A story design reaches people only when a person publishes it (owner decision 2026-12-05),
 * also when it travels inside a folder: the folder publication tools of /mcp against the
 * composed adapters on PostgreSQL. Theo owns the Public folder "Team", so a folder Theo
 * publishes there goes at once; Nick signs in and owns nothing there, so Nick's folder is a
 * request Theo decides.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-mcp-folder-designs
 */
async function folderWorld(t, { batch } = {}) {
  const w = await templateWorld(t, {
    seams: batch
      ? {
          createFolderPublicationServices: (config) =>
            createFolderPublicationServices({
              ...config,
              folderPublicationBatch: batch,
            }),
        }
      : {},
  });
  const settings = {
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
  };
  const folders = createFolderServices({ ...settings, directory: w.directory });
  const erin = await w.employee("Erin", [w.adminGroup]),
    theo = await w.employee("Theo"),
    nick = await w.employee("Nick");
  /** A folder of `who`'s own; with `owner` an administrator makes it for that person. */
  const newFolder = async (who, parentId, name, owner = null) => {
    const principal = owner && {
      type: "user",
      tenantId,
      objectId: owner.actor.objectId,
    };
    return (
      await folders.create({
        actor: who.actor,
        input: {
          parentId,
          name,
          accessMode: "inherited",
          ...(principal ? { owners: [principal] } : {}),
          grants: principal ? [{ principal, role: "folder-owner" }] : [],
        },
        requestId: randomUUID(),
      })
    ).value.id;
  };
  const area = await folders.ensurePublicArea({
    actor: erin.actor,
    requestId: randomUUID(),
  });
  const team = await newFolder(
    erin,
    area.children["public-assets"].id,
    "Team",
    theo,
  );
  const personal = async (who) =>
    (
      await folders.ensurePersonalArea({
        actor: who.actor,
        requestId: randomUUID(),
      })
    ).value.id;
  const home = new Map([
    [theo, await personal(theo)],
    [nick, await personal(nick)],
  ]);
  const deps = w.dependencies;
  assert.equal(
    typeof deps.folderPublications?.createFolderPublication,
    "function",
  );
  const retries = createMcpRetries(settings);
  const protocol = createMcpProtocol({
    tools: createManagedTools({
      reads: deps.reads,
      writes: deps.writes,
      copies: deps.copies,
      proposals: deps.proposals,
      personal: deps.personal,
      folderPublications: deps.folderPublications,
    }),
    retries: {
      find: (args) => retries.find(args),
      record: (args) => retries.record(args),
      readDocument: (args) => deps.reads.getDocument(args),
      readFolder: (args) => deps.reads.getFolder(args),
    },
  });
  /** Any tool, called as /mcp calls it for `who`. */
  const tool = async (who, name, args) => {
    const response = await protocol.request(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      },
      {
        actor: who.actor,
        bodyBytes: Buffer.byteLength(JSON.stringify(args)) + 256,
        requestId: randomUUID(),
        logger: { info() {}, error() {} },
      },
    );
    assert.ok(response.result, JSON.stringify(response));
    return {
      ok: response.result.isError !== true,
      value: JSON.parse(response.result.content[0].text),
    };
  };
  /** A story design named `name`, a draft in `folderId`. */
  const design = async (who, folderId, name) =>
    (
      await w.content.createTemplate({
        actor: who.actor,
        folderId,
        title: `Design ${name}`,
        manifest: w.manifest("1.0.0", (m) => {
          m.template = name;
        }),
        requestId: randomUUID(),
      })
    ).value.id;
  const diagram = async (who, folderId, title) =>
    (
      await w.content.create({
        actor: who.actor,
        input: {
          folderId,
          title,
          kind: "diagram",
          yaml: `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a\n`,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value.id;
  /** Nick makes a story in their own area that names the design `name`. */
  const nameIt = (name) =>
    w.presentation(
      nick,
      home.get(nick),
      `Uses ${name}`,
      w
        .deck(`Uses ${name}`)
        .replace(`template: ${NAME}\n`, `template: ${name}\n`),
    );
  /** Nobody can name the design: it is not published. */
  const unusable = (name) =>
    assert.rejects(nameIt(name), {
      name: "StoreError",
      code: "invalid-content",
    });
  /** What is in Public and which folder publications exist: equal means nothing was written. */
  const published = async () => ({
    publications: (await w.db.query("SELECT count(*)::int n FROM publications"))
      .rows[0].n,
    documents: (await w.db.query("SELECT count(*)::int n FROM documents"))
      .rows[0].n,
    folders: (await w.db.query("SELECT count(*)::int n FROM folders")).rows[0]
      .n,
    requests: (
      await w.db.query(
        "SELECT id,status,version::int FROM folder_publications ORDER BY id",
      )
    ).rows,
  });
  /** The browser's way: the HTTP routes with a session. */
  const browserPublish = (who, folderId) =>
    w.post(who, "/api/v1/folder-publications", {
      sourceFolderId: folderId,
      destinationFolderId: team,
      summary: "",
    });
  const browserApprove = (who, id, etag) =>
    call(w.port, `/api/v1/folder-publications/${id}/approve`, {
      method: "POST",
      headers: w.headers(who, {
        "Content-Type": "application/json",
        "If-Match": etag,
        "Idempotency-Key": randomUUID(),
      }),
      body: JSON.stringify({ comment: "" }),
    });
  return {
    w,
    theo,
    nick,
    team,
    home,
    newFolder,
    tool,
    design,
    diagram,
    nameIt,
    unusable,
    published,
    browserPublish,
    browserApprove,
  };
}

const titles = (publication) =>
  publication.items.map((i) => [i.title, i.action]).sort();

test("folder_publish at once refuses a new story design with nothing published, and leaveOut publishes the rest", async (t) => {
  const f = await folderWorld(t);
  const kit = await f.newFolder(f.theo, f.home.get(f.theo), "Kit");
  const deck = await f.design(f.theo, kit, "harbour-deck");
  await f.diagram(f.theo, kit, "Quay");
  const args = { folderId: kit, destinationFolderId: f.team };

  const preview = await f.tool(f.theo, "folder_publish_preview", args);
  assert.equal(preview.ok, true, JSON.stringify(preview.value));
  assert.equal(preview.value.preview.mode, "direct");
  assert.deepEqual(preview.value.preview.blockers, []);
  assert.deepEqual(preview.value.needsPerson, [
    { documentId: deck, title: "Design harbour-deck" },
  ]);

  const before = await f.published();
  const refused = await f.tool(f.theo, "folder_publish", args);
  assert.equal(refused.ok, false, JSON.stringify(refused.value));
  assert.equal(refused.value.code, "invalid-request");
  assert.equal(refused.value.issues.length, 1);
  assert.match(
    refused.value.issues[0],
    /a person publishes it in Atlas.*leaveOut: true/,
  );
  assert.match(refused.value.hint, /^Nothing was published\./);
  assert.deepEqual(await f.published(), before);
  await f.unusable("harbour-deck");

  const rest = await f.tool(f.theo, "folder_publish", {
    ...args,
    leaveOut: true,
  });
  assert.equal(rest.ok, true, JSON.stringify(rest.value));
  assert.equal(rest.value.folderPublication.status, "approved");
  assert.deepEqual(titles(rest.value.folderPublication), [["Quay", "create"]]);
  await f.unusable("harbour-deck");

  // Only the design is left to publish: leaving it out leaves nothing.
  const nothing = await f.tool(f.theo, "folder_publish", {
    folderId: kit,
    leaveOut: true,
  });
  assert.equal(nothing.ok, false);
  assert.match(nothing.value.issues[0], /a person publishes it in Atlas/);
});

test("a folder a person published with its design updates over MCP while the design is unchanged, not once it changed, and keeps a removed one", async (t) => {
  const f = await folderWorld(t);
  const kit = await f.newFolder(f.theo, f.home.get(f.theo), "Kit");
  const deck = await f.design(f.theo, kit, "harbour-deck");
  await f.diagram(f.theo, kit, "Quay");
  const first = await f.browserPublish(f.theo, kit);
  assert.equal(first.status, 201, first.body);
  assert.equal(first.json.status, "approved");
  assert.equal((await f.nameIt("harbour-deck")).kind, "story");

  // Unchanged: the design goes along untouched and stops nothing.
  await f.diagram(f.theo, kit, "Crane");
  const unchanged = await f.tool(f.theo, "folder_publish_preview", {
    folderId: kit,
  });
  assert.deepEqual(unchanged.value.needsPerson, []);
  const update = await f.tool(f.theo, "folder_publish", { folderId: kit });
  assert.equal(update.ok, true, JSON.stringify(update.value));
  assert.deepEqual(titles(update.value.folderPublication), [
    ["Crane", "create"],
    ["Design harbour-deck", "unchanged"],
    ["Quay", "unchanged"],
  ]);

  // Changed: refused, and left out its Public copy stays as it was.
  await f.w.save(
    f.theo,
    deck,
    f.w.manifest("1.1.0", (m) => {
      m.template = "harbour-deck";
    }),
  );
  await f.diagram(f.theo, kit, "Pier");
  const before = await f.published();
  const changed = await f.tool(f.theo, "folder_publish", { folderId: kit });
  assert.equal(changed.ok, false, JSON.stringify(changed.value));
  assert.match(changed.value.issues[0], /a person publishes it in Atlas/);
  assert.deepEqual(await f.published(), before);
  const copy = (await f.w.record(deck)).publishedAs,
    publicationId = (await f.w.record(copy)).publicationId;
  const rest = await f.tool(f.theo, "folder_publish", {
    folderId: kit,
    leaveOut: true,
  });
  assert.equal(rest.ok, true, JSON.stringify(rest.value));
  assert.equal((await f.w.record(copy)).publicationId, publicationId);

  // Removed from the folder: a folder publication never withdraws a Public copy.
  const opened = await f.w.get(f.theo, `/api/v1/documents/${deck}`);
  const deleted = await call(f.w.port, `/api/v1/documents/${deck}`, {
    method: "DELETE",
    headers: f.w.headers(f.theo, { "If-Match": opened.headers.etag }),
  });
  assert.equal(deleted.status, 204, deleted.body);
  await f.diagram(f.theo, kit, "Lock");
  const gone = await f.tool(f.theo, "folder_publish_preview", {
    folderId: kit,
  });
  assert.deepEqual(gone.value.needsPerson, []);
  assert.deepEqual(gone.value.preview.removed, [
    { documentId: copy, title: "Design harbour-deck" },
  ]);
  const without = await f.tool(f.theo, "folder_publish", { folderId: kit });
  assert.equal(without.ok, true, JSON.stringify(without.value));
  assert.equal((await f.w.record(copy)).publicationId, publicationId);
  assert.equal((await f.nameIt("harbour-deck")).kind, "story");
});

test("a request with a story design is filed over MCP, approved only by a person, and then continued over MCP", async (t) => {
  const f = await folderWorld(t, { batch: { units: 3, callBatches: 1 } });
  const kit = await f.newFolder(f.nick, f.home.get(f.nick), "Kit");
  await f.design(f.nick, kit, "harbour-deck");
  await f.diagram(f.nick, kit, "Quay");
  const filed = await f.tool(f.nick, "folder_publish", {
    folderId: kit,
    destinationFolderId: f.team,
  });
  assert.equal(filed.ok, true, JSON.stringify(filed.value));
  assert.equal(filed.value.folderPublication.status, "submitted");
  const id = filed.value.folderPublication.id,
    { etag } = filed.value;
  assert.equal(
    filed.value.folderPublication.items.filter(
      (i) => i.kind === "story-template",
    ).length,
    1,
  );

  const before = await f.published(),
    idempotencyKey = randomUUID();
  const refused = await f.tool(f.theo, "folder_publication_approve", {
    folderPublicationId: id,
    etag,
    idempotencyKey,
  });
  assert.equal(refused.ok, false, JSON.stringify(refused.value));
  assert.equal(refused.value.code, "invalid-request");
  assert.deepEqual(refused.value.issues, [
    "This folder publication contains a story design: a person approves it in Atlas.",
  ]);
  assert.equal(refused.value.idempotencyKey, idempotencyKey);
  assert.deepEqual(await f.published(), before);
  // Continue starts nothing: the request is still only a request.
  await f.tool(f.theo, "folder_publication_continue", {
    folderPublicationId: id,
  });
  assert.deepEqual(await f.published(), before);
  await f.unusable("harbour-deck");

  const approved = await f.browserApprove(f.theo, id, etag);
  assert.equal(approved.status, 201, approved.body);
  assert.equal(approved.json.status, "publishing");
  // A design that joins the folder after the approval is not part of it.
  await f.design(f.nick, kit, "late-deck");
  let status = approved.json.status;
  for (let calls = 0; status === "publishing" && calls < 10; calls++) {
    const next = await f.tool(f.theo, "folder_publication_continue", {
      folderPublicationId: id,
    });
    assert.equal(next.ok, true, JSON.stringify(next.value));
    assert.equal(next.value.folderPublication.progress.failure, null);
    status = next.value.folderPublication.status;
  }
  assert.equal(status, "approved");
  assert.equal((await f.nameIt("harbour-deck")).kind, "story");
  await f.unusable("late-deck");
});

test("a folder without a story design is published and approved over MCP as before", async (t) => {
  const f = await folderWorld(t);
  const own = await f.newFolder(f.theo, f.home.get(f.theo), "Own");
  await f.diagram(f.theo, own, "Quay");
  const direct = await f.tool(f.theo, "folder_publish", {
    folderId: own,
    destinationFolderId: f.team,
  });
  assert.equal(direct.ok, true, JSON.stringify(direct.value));
  assert.equal(direct.value.folderPublication.status, "approved");

  const asked = await f.newFolder(f.nick, f.home.get(f.nick), "Asked");
  await f.diagram(f.nick, asked, "Crane");
  const filed = await f.tool(f.nick, "folder_publish", {
    folderId: asked,
    destinationFolderId: f.team,
  });
  assert.equal(filed.value.folderPublication?.status, "submitted");
  const approved = await f.tool(f.theo, "folder_publication_approve", {
    folderPublicationId: filed.value.folderPublication.id,
    etag: filed.value.etag,
  });
  assert.equal(approved.ok, true, JSON.stringify(approved.value));
  assert.equal(approved.value.folderPublication.status, "approved");
});
