import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  assertError,
  call,
  templateWorld,
} from "./template-versions-fixture.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import {
  PIN_AREA_MESSAGE,
  PIN_LIMIT_MESSAGE,
} from "../../server/managed/home-pins-services.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * DG-493 on PostgreSQL through the real managed server: GET and PUT
 * /api/v1/me/pins (home-pins-services.mjs, routes/home-pins.mjs).
 *
 * Eight is the limit and a ninth is refused with a clear error; the order
 * the person chose is kept; a pin whose target they can no longer read, or
 * that is in the Trash, is absent from the answer and gone from the stored
 * list after their next write, and a restored target does not come back by
 * itself once a write dropped it, while the read never writes, so one
 * restored before any write shows again (lead ruling 2026-12-01); a
 * document read only as a publication shows with its publication's title;
 * another person's pins are never returned; the routes need the browser
 * session and, for PUT, the trusted Origin.
 */
const DIAGRAM =
  'diagram: "1"\ntitle: Shop\nkind: architecture\nnodes:\n  - id: a\n  - id: b\nflows:\n  - a -> b\n';

test("Home pins: stored per person, at most eight, read with access", async (t) => {
  const w = await templateWorld(t);
  const { owner, author, stranger, brand } = w;

  const pinsOf = async (who) => {
    const r = await w.get(who, "/api/v1/me/pins");
    assert.equal(r.status, 200, r.body);
    assert.equal(r.headers["cache-control"], "no-store");
    assert.deepEqual(Object.keys(r.json), ["items"]);
    return r.json.items;
  };
  const put = (who, body, extra = {}) => {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return call(w.port, "/api/v1/me/pins", {
      method: "PUT",
      headers: {
        ...w.headers(who, { "Content-Type": "application/json", ...extra }),
        "Content-Length": Buffer.byteLength(text),
      },
      body: text,
    });
  };
  const setPins = async (who, items) => {
    const r = await put(who, { items });
    assert.equal(r.status, 200, r.body);
    assert.equal(r.headers["cache-control"], "no-store");
    return r.json.items;
  };
  const stored = async (who) =>
    (
      await w.db.query("SELECT pins FROM home_pins WHERE subject_id = $1", [
        who.actor.id,
      ])
    ).rows[0]?.pins ?? null;
  const ref = (item) => ({ type: item.type, id: item.id });
  const doc = (id) => ({ type: "document", id });
  const folder = (id) => ({ type: "folder", id });
  const diagram = async (who, title, folderId = brand.id) =>
    (
      await w.content.create({
        actor: who.actor,
        input: {
          folderId,
          title,
          kind: "diagram",
          yaml: DIAGRAM.replace("title: Shop", `title: ${title}`),
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  // Every owner of a folder holds its folder-owner grant (policy.mjs fails
  // closed without it), as the fixture's own `restricted` adds.
  const childFolder = (parent, name, folderOwner) =>
    w.store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          audit: {
            actorId: folderOwner.actor.id,
            action: "home-pins.fixture",
            requestId: randomUUID(),
          },
          parentId: parent.id,
          name,
          ownerIds: [folderOwner.actor.id],
          accessMode: "inherited",
        });
        await tx.grants.add({
          folderId: f.id,
          tenantId,
          principalType: "user",
          objectId: folderOwner.actor.objectId,
          role: "folder-owner",
        });
        return f;
      },
      { policyMutation: true },
    );

  /** Ends `who`'s grant on `folder`, advancing the policy epoch as a sharing change does. */
  const revoke = (target, who) =>
    w.store.transaction(
      async (tx) => {
        tx.policyWrite();
        await tx.query(
          "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
          [target.id, who.actor.objectId],
        );
      },
      { policyMutation: true },
    );

  // Nine documents of the Author's in Brand, and a folder below Brand the
  // Owner owns.
  const docs = [];
  for (let i = 1; i <= 9; i += 1) docs.push(await diagram(author, `Plan ${i}`));
  const plans = await childFolder(brand, "Plans", owner);

  await t.test("the routes need the browser session", async () => {
    assertError(
      await call(w.port, "/api/v1/me/pins"),
      401,
      "authentication-required",
    );
    assertError(
      await call(w.port, "/api/v1/me/pins", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: [] }),
      }),
      401,
      "authentication-required",
    );
    // PUT: the session's CSRF token, no Idempotency-Key, no If-Match.
    assertError(
      await put(author, { items: [] }, { "X-CSRF-Token": "x".repeat(43) }),
      403,
      "csrf-invalid",
    );
    // PUT: exactly the trusted Origin, as every cookie write.
    assertError(
      await put(author, { items: [] }, { Origin: "https://elsewhere.example" }),
      403,
      "csrf-invalid",
    );
    assertError(
      await put(author, { items: [] }, { "Idempotency-Key": randomUUID() }),
      400,
      "invalid-request",
    );
    assertError(
      await put(author, { items: [] }, { "If-Match": '"x"' }),
      400,
      "invalid-request",
    );
    assertError(
      await w.get(author, "/api/v1/me/pins?limit=3"),
      400,
      "invalid-request",
    );
    assert.equal(await stored(author), null, "nothing was written");
    // No pins yet: an empty list.
    assert.deepEqual(await pinsOf(author), []);
  });

  await t.test("the order the person chose is kept", async () => {
    const chosen = [folder(plans.id), doc(docs[2].id), doc(docs[0].id)];
    const answered = await setPins(author, chosen);
    assert.deepEqual(answered.map(ref), chosen);
    assert.deepEqual(await pinsOf(author), answered);
    assert.deepEqual(await stored(author), chosen);
    const [plansPin, third, first] = answered;
    // A folder: its name, `folder`, the place it sits in, its owner (the
    // Author does not own it).
    assert.deepEqual(plansPin, {
      type: "folder",
      id: plans.id,
      title: "Plans",
      kind: "folder",
      place: "Brand",
      owner: { id: owner.actor.id, displayName: "Owner" },
    });
    // The Author's own documents: no owner.
    assert.deepEqual(third, {
      type: "document",
      id: docs[2].id,
      title: "Plan 3",
      kind: "diagram",
      place: "Brand",
    });
    assert.equal(first.title, "Plan 1");
    // Reordered: the stored list follows exactly.
    const reordered = [doc(docs[0].id), folder(plans.id), doc(docs[2].id)];
    assert.deepEqual((await setPins(author, reordered)).map(ref), reordered);
    assert.deepEqual((await pinsOf(author)).map(ref), reordered);
  });

  await t.test(
    "eight is the limit; a ninth is refused with a clear error",
    async () => {
      const before = await stored(author);
      const nine = docs.map((d) => doc(d.id));
      const refused = await put(author, { items: nine });
      assertError(refused, 400, "invalid-request");
      assert.equal(refused.json.error, PIN_LIMIT_MESSAGE);
      assert.deepEqual(await stored(author), before, "nothing was written");
      const eight = nine.slice(0, 8);
      assert.deepEqual((await setPins(author, eight)).map(ref), eight);
      assert.deepEqual((await pinsOf(author)).map(ref), eight);
    },
  );

  await t.test(
    "a malformed list, a duplicate or an area is refused",
    async () => {
      const before = await stored(author);
      for (const body of [
        {},
        { items: null },
        { items: [doc(docs[0].id)], extra: true },
        { items: [{ type: "area", id: brand.id }] },
        { items: [{ type: "document", id: docs[0].id.toUpperCase() }] },
        { items: [{ ...doc(docs[0].id), title: "Plan 1" }] },
        { items: [doc(docs[0].id), doc(docs[0].id)] },
      ])
        assertError(await put(author, body), 400, "invalid-request");
      // Brand is an area root: refused with its own sentence.
      const area = await put(author, { items: [folder(brand.id)] });
      assertError(area, 400, "invalid-request");
      assert.equal(area.json.error, PIN_AREA_MESSAGE);
      // A body past the limit is refused before the service.
      assert.equal(
        (await put(author, `{"items":[${" ".repeat(4096)}]}`)).status,
        413,
      );
      assert.deepEqual(await stored(author), before, "nothing was written");
    },
  );

  await t.test("another person's pins are never returned", async () => {
    const authors = await stored(author);
    assert.equal(authors.length, 8);
    // The Owner has none of their own; the Author's never show.
    assert.deepEqual(await pinsOf(owner), []);
    assert.deepEqual(await pinsOf(stranger), []);
    // The Owner pins the Author's document: theirs alone, with its owner.
    const ownerPins = await setPins(owner, [doc(docs[8].id)]);
    assert.deepEqual(ownerPins, [
      {
        type: "document",
        id: docs[8].id,
        title: "Plan 9",
        kind: "diagram",
        place: "Brand",
        owner: { id: author.actor.id, displayName: "Author" },
      },
    ]);
    assert.deepEqual(await stored(author), authors, "the Author's unchanged");
    assert.equal((await pinsOf(author)).length, 8);
    // The Stranger may read nothing in Brand: their pins of it are dropped
    // silently, from the answer and from the stored list.
    assert.deepEqual(
      await setPins(stranger, [doc(docs[0].id), folder(plans.id)]),
      [],
    );
    assert.deepEqual(await stored(stranger), []);
    // An unknown id is the same silent drop.
    assert.deepEqual(await setPins(stranger, [doc(randomUUID())]), []);
  });

  await t.test(
    "a pin the person can no longer read is absent, then gone after the next write",
    async () => {
      const desk = await w.restricted("Desk", owner, [[author, "contributor"]]);
      const room = await childFolder(desk, "Room", owner);
      const memo = await diagram(owner, "Memo", desk.id);
      const kept = doc(docs[0].id);
      const chosen = [folder(room.id), doc(memo.id), kept];
      assert.deepEqual((await setPins(author, chosen)).map(ref), chosen);
      // Access ends: both Desk pins leave the answer, the list still holds them.
      await revoke(desk, author);
      assert.deepEqual((await pinsOf(author)).map(ref), [kept]);
      assert.deepEqual(await stored(author), chosen, "not yet written");
      // The next write (the list as Home shows it) drops them.
      assert.deepEqual(
        (await setPins(author, (await pinsOf(author)).map(ref))).map(ref),
        [kept],
      );
      assert.deepEqual(await stored(author), [kept]);
      // Access given back: they do not come back by themselves.
      await w.grant(desk, author, "contributor");
      assert.deepEqual((await pinsOf(author)).map(ref), [kept]);
      // A write naming one the person may not read drops it the same way.
      await revoke(desk, author);
      assert.deepEqual((await setPins(author, [doc(memo.id), kept])).map(ref), [
        kept,
      ]);
      assert.deepEqual(await stored(author), [kept]);
    },
  );

  await t.test(
    "a pin in the Trash is absent, gone after the next write, and does not return on restore",
    async () => {
      const trashed = docs[1];
      const kept = doc(docs[0].id);
      const chosen = [doc(trashed.id), kept];
      assert.deepEqual((await setPins(author, chosen)).map(ref), chosen);
      const { version } = await w.record(trashed.id);
      const removed = await call(w.port, `/api/v1/documents/${trashed.id}`, {
        method: "DELETE",
        headers: w.headers(author, {
          "If-Match": aggregateEtag({
            tenantId,
            kind: "document",
            id: trashed.id,
            version,
          }),
        }),
      });
      assert.equal(removed.status, 204, removed.body);
      assert.deepEqual((await pinsOf(author)).map(ref), [kept]);
      assert.deepEqual(await stored(author), chosen, "not yet written");
      assert.deepEqual(
        (await setPins(author, (await pinsOf(author)).map(ref))).map(ref),
        [kept],
      );
      assert.deepEqual(await stored(author), [kept]);
      const body = "{}";
      const restored = await call(
        w.port,
        `/api/v1/documents/${trashed.id}/restore-deleted`,
        {
          method: "POST",
          headers: {
            ...w.headers(author, {
              "Content-Type": "application/json",
              "If-Match": removed.headers.etag,
            }),
            "Content-Length": Buffer.byteLength(body),
          },
          body,
        },
      );
      assert.equal(restored.status, 200, restored.body);
      assert.deepEqual((await pinsOf(author)).map(ref), [kept]);
      // Pinned again on purpose, it is back.
      assert.deepEqual(
        (await setPins(author, [kept, doc(trashed.id)])).map(ref),
        [kept, doc(trashed.id)],
      );
    },
  );

  await t.test(
    "a pinned folder in the Trash and a document below it are absent, and back when restored before any write",
    async () => {
      // The read never writes (lead ruling 2026-12-01): a target trashed and
      // restored before the person's next write shows again.
      const shelf = await childFolder(brand, "Shelf", owner);
      const note = await diagram(owner, "Note", shelf.id);
      const kept = doc(docs[0].id);
      const chosen = [folder(shelf.id), doc(note.id), kept];
      assert.deepEqual((await setPins(author, chosen)).map(ref), chosen);
      const tag = (await w.get(owner, `/api/v1/folders/${shelf.id}`)).headers
        .etag;
      const removed = await call(w.port, `/api/v1/folders/${shelf.id}`, {
        method: "DELETE",
        headers: w.headers(owner, { "If-Match": tag }),
      });
      assert.equal(removed.status, 204, removed.body);
      assert.deepEqual((await pinsOf(author)).map(ref), [kept]);
      assert.deepEqual(await stored(author), chosen, "the read never writes");
      const entry = await w.get(owner, `/api/v1/deleted-folders/${shelf.id}`);
      assert.equal(entry.status, 200, entry.body);
      const body = "{}";
      const restored = await call(
        w.port,
        `/api/v1/folders/${shelf.id}/restore-deleted`,
        {
          method: "POST",
          headers: {
            ...w.headers(owner, {
              "Content-Type": "application/json",
              "If-Match": entry.headers.etag,
            }),
            "Content-Length": Buffer.byteLength(body),
          },
          body,
        },
      );
      assert.equal(restored.status, 200, restored.body);
      assert.deepEqual((await pinsOf(author)).map(ref), chosen);
      assert.deepEqual(await stored(author), chosen);
    },
  );

  await t.test(
    "a document the person may read only as a publication is pinned with its publication's title",
    async () => {
      const reader = await w.employee("Reader");
      await w.grant(brand, reader, "reader");
      const shown = docs[3];
      const approved = await w.publish(shown.id);
      assert.equal(approved.status, 201, approved.body);
      // The draft moves on after publishing: the reader may not see the
      // draft's title, only the one the publication recorded.
      const { version } = await w.record(shown.id);
      await w.content.rename({
        actor: author.actor,
        documentId: shown.id,
        input: { title: "Private draft title" },
        ifMatch: aggregateEtag({
          tenantId,
          kind: "document",
          id: shown.id,
          version,
        }),
        requestId: randomUUID(),
      });
      const recorded = await w.db.query(
        "SELECT m.status, m.title FROM publications p JOIN publication_display_metadata m ON m.publication_id=p.id WHERE p.document_id=$1",
        [shown.id],
      );
      assert.equal(recorded.rows.length, 1);
      const published =
        recorded.rows[0].status === "recorded"
          ? recorded.rows[0].title
          : "Published document";
      assert.notEqual(published, "Private draft title");
      // docs[4] has no publication: a reader may read neither its draft nor
      // a publication, so it is dropped.
      const answered = await setPins(reader, [doc(shown.id), doc(docs[4].id)]);
      assert.deepEqual(answered.map(ref), [doc(shown.id)]);
      assert.equal(answered[0].kind, "diagram");
      assert.equal(answered[0].title, published);
      // The author still sees the draft's own title.
      const authored = await setPins(author, [doc(shown.id)]);
      assert.equal(authored[0].title, "Private draft title");
      assert.deepEqual(answered[0].owner, {
        id: author.actor.id,
        displayName: "Author",
      });
      assert.deepEqual(await stored(reader), [doc(shown.id)]);
      assert.deepEqual(await pinsOf(reader), answered);
    },
  );

  await t.test(
    "the composed MCP inbox adapter reads and replaces the same pins as the routes",
    async () => {
      const inbox = w.dependencies.mcpInbox;
      assert.equal(typeof inbox.pins, "function");
      assert.equal(typeof inbox.setPins, "function");
      const chosen = [doc(docs[5].id), doc(docs[6].id)];
      const replaced = await inbox.setPins({
        actor: author.actor,
        items: chosen,
      });
      assert.deepEqual(replaced.items.map(ref), chosen);
      assert.deepEqual(await stored(author), chosen);
      assert.deepEqual(await inbox.pins({ actor: author.actor }), {
        items: await pinsOf(author),
      });
    },
  );
});
