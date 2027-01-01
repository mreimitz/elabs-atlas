/**
 * DG-590 (slice 590-B3): the document kind `form` over HTTP and MCP, on its own database.
 *
 * Every rights case reads the raw answer, status and body. Four people look at a form without the
 * right to its table: `named`, who was named on the form to answer it, `plain`, a Reader of the
 * team folder a form lies in, `guest`, a Reader of a folder in the author's own area, who sees the
 * drafts in it, and `other`, who was given nothing. None of them may learn the
 * table's id or title, or a column's key. Above each case stands the line whose removal turns it
 * red.
 *
 * Nothing publishes a form yet (590-C), so `formOut` writes what publishing will: the stored form,
 * and for a form in a team folder a publication, both directly, with triggers off.
 *
 * What needs no database is in scripts/tests/managed-forms.test.mjs; the answers as rows are in
 * managed-form-answers.test.mjs.
 */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import pg from "pg";
import { call, templateWorld } from "./template-versions-fixture.mjs";
import { personalFolders } from "./personal-folders.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { lockAnswerStore } from "../../server/managed/form-answers.mjs";
import { createFormServices } from "../../server/managed/form-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { backfillSearchText } from "../../server/managed/search-text.mjs";
import { runTrashPurge } from "../../server/managed/trash-purge.mjs";
import { MCP_PATH } from "../../server/managed/routes/mcp.mjs";
import { parseFormSource, questionsOf } from "../../src/spec/form-source.mjs";
import { loadTable } from "../../src/spec/table-source.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

const TABLE_TEXT = `table: 1
title: Zzledger
one: entry
columns:
  - { key: zz_wish, label: Your wish, type: text }
  - { key: zz_size, label: Size, type: choice, options: [S, M] }
  - { key: zz_cost, label: Zzcost, type: number }
rows: {"change":"contributors"}
views:
  - { id: all, name: All, kind: grid }
`;
/** A word that stands in the text of every form here and in no title. */
const INSIDE = "quokkaberry";
const formText = (title, tableId, extra = "") => `form: 1
title: ${title}
intro: Tell us, ${INSIDE}.
table: ws/${tableId}
questions: [zz_wish, zz_size]
required: [zz_wish]
once: false
${extra}`;
const HIDDEN = "hideNames: true\n";
const sha = (text) =>
  `sha256:${createHash("sha256").update(text).digest("hex")}`;
const nap = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("DG-590 the document kind form", async (t) => {
  // Runs inside an answer's transaction, once it found its table without rows
  // and before it makes the store for them.
  let beforeStore = null;
  const w = await templateWorld(t, {
    seams: {
      createFormServices: (config) => {
        const transaction = (fn, options) =>
          config.store.transaction((tx) => {
            const { query } = tx;
            tx.query = async (...statement) => {
              const text = statement[0]?.text ?? statement[0];
              if (/^INSERT INTO table_stores\b/.test(text))
                await beforeStore?.();
              return query.apply(tx, statement);
            };
            return fn(tx);
          }, options);
        return createFormServices({
          ...config,
          store: { ...config.store, transaction },
        });
      },
    },
    services: {
      apiKeyPepper: Buffer.alloc(32, 7).toString("base64url"),
      mcpEnabled: true,
    },
  });
  const { author, owner, brand } = w;
  const named = await w.employee("Nora Named");
  const plain = await w.employee("Paul Plain");
  const guest = await w.employee("Gina Guest");
  const other = await w.employee("Otto Other");
  const mate = await w.employee("Mia Mate");
  await w.grant(brand, plain, "reader");
  await w.grant(brand, mate, "contributor");
  const folders = createFolderServices({
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
    directory: w.directory,
  });
  const areaOf = async (who, folder = "personal-documents") =>
    (
      await personalFolders(folders, {
        actor: who.actor,
        requestId: randomUUID(),
      })
    ).children[folder].id;
  const mine = await areaOf(author);
  /** Another folder of the author's own area: `guest` reads it, and no table lies in it. */
  const lent = await areaOf(author, "personal-diagrams");
  await w.grant({ id: lent }, guest, "reader");

  const send = (who, method, path, body, extra = {}) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return call(w.port, path, {
      method,
      headers: w.headers(who, {
        ...(text === undefined
          ? {}
          : {
              "Content-Type": "application/json",
              "Content-Length": String(Buffer.byteLength(text)),
            }),
        ...extra,
      }),
      body: text,
    });
  };
  const ok = (res, status = 200) => {
    assert.equal(res.status, status, res.body);
    return res.json;
  };
  const all = async (sql, values = []) => (await w.db.query(sql, values)).rows;
  /** Writes directly, with triggers off: what no service writes yet. */
  const fixture = async (...statements) => {
    await w.db.query("BEGIN");
    try {
      await w.db.query("SET LOCAL session_replication_role = replica");
      for (const [sql, values] of statements) await w.db.query(sql, values);
      await w.db.query("COMMIT");
    } catch (error) {
      await w.db.query("ROLLBACK");
      throw error;
    }
  };
  const create = (kind, title, yaml, folderId, who = author) =>
    send(who, "POST", "/api/v1/documents", {
      folderId,
      title,
      kind,
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
  const newTable = async () =>
    ok(await create("table", "Zzledger", TABLE_TEXT, mine), 201).id;
  const head = async (id, who = author) => {
    const res = await send(who, "GET", `/api/v1/documents/${id}`);
    return { ...ok(res), etag: res.headers.etag };
  };
  const save = async (id, yaml, who = author) => {
    const at = await head(id, who);
    return send(
      who,
      "POST",
      `/api/v1/documents/${id}/revisions`,
      {
        expectedRevisionId: at.headRevisionId,
        yaml,
        schemaVersion: "1",
        summary: "Changed",
      },
      { "If-Match": at.etag },
    );
  };
  const tagOf = async (id) => {
    const [{ version }] = await all(
      "SELECT version::text AS version FROM documents WHERE id=$1",
      [id],
    );
    return aggregateEtag({ tenantId, kind: "document", id, version });
  };
  const toTrash = async (id) =>
    ok(
      await send(author, "DELETE", `/api/v1/documents/${id}`, undefined, {
        "If-Match": await tagOf(id),
      }),
      204,
    );
  const fromTrash = async (id) =>
    assert.ok(
      (
        await send(
          author,
          "POST",
          `/api/v1/documents/${id}/restore-deleted`,
          {},
          { "If-Match": await tagOf(id) },
        )
      ).status < 300,
    );
  /** Names `who` on one document, as its Share window does. */
  const nameOn = (documentId, who) =>
    w.store.transaction(
      async (tx) => {
        await tx.query(
          "INSERT INTO asset_grants (id,document_id,tenant_id,principal_type,object_id,role) VALUES ($1,$2,$3,'user',$4,'reader')",
          [randomUUID(), documentId, tenantId, who.actor.objectId],
        );
        await tx.query(
          "INSERT INTO asset_access (document_id,tenant_id,version) VALUES ($1,$2,2) ON CONFLICT (document_id) DO UPDATE SET version=asset_access.version+1, updated_at=clock_timestamp()",
          [documentId, tenantId],
        );
      },
      { policyMutation: true },
    );
  /** What publishing a form will store. `text` stands for the form's own text. */
  const formOut = (id, tableId, { text, publicationId = null } = {}) => {
    const { form } = parseFormSource(text ?? formText("Lunch", tableId));
    assert.ok(form);
    return [
      "INSERT INTO published_forms(form_id,publication_id,table_id,form,questions,fixed_names,closed) VALUES($1,$2,$3,$4::jsonb,$5::jsonb,'{}'::jsonb,false)",
      [
        id,
        publicationId,
        tableId,
        JSON.stringify(form),
        JSON.stringify(questionsOf(form, loadTable(TABLE_TEXT).source)),
      ],
    ];
  };
  /** The publication a form in a folder will have: revision `revision` of `id`, whose text is `text`. */
  const publishedAs = async ({ id, tableId, title, revision, text }) => {
    const proposal = randomUUID();
    const publicationId = randomUUID();
    await fixture(
      [
        "INSERT INTO proposals(id,target_document_id,submitted_document_id,submitted_revision_id,author_id,status,comment) VALUES($1,$2,$2,$3,$4,'approved','fixture')",
        [proposal, id, revision, author.actor.id],
      ],
      [
        "INSERT INTO proposal_display_metadata(proposal_id,tenant_id,status,submitted_title,submitted_kind,submission_summary) VALUES($1,$2,'recorded',$3,'form','fixture')",
        [proposal, tenantId, title],
      ],
      [
        "INSERT INTO publications(id,document_id,number,revision_document_id,revision_id,proposal_id,author_id,approver_id,renderer_version) SELECT $1,$2,1,$2,$3,$4,$5,$6,renderer_version FROM revisions WHERE id=$3",
        [
          publicationId,
          id,
          revision,
          proposal,
          author.actor.id,
          owner.actor.id,
        ],
      ],
      [
        "INSERT INTO publication_display_metadata(publication_id,tenant_id,source_reviewed_proposal_id,status,title,kind) VALUES($1,$2,$3,'recorded',$4,'form')",
        [publicationId, tenantId, proposal, title],
      ],
      [
        "INSERT INTO publication_manifest_seals(publication_id) VALUES($1) ON CONFLICT DO NOTHING",
        [publicationId],
      ],
      [
        "UPDATE documents SET publication_id=$2 WHERE id=$1",
        [id, publicationId],
      ],
      [
        "INSERT INTO document_search_text(document_id,source,revision_id,publication_id,title_text,body_text,extracted) VALUES($1,'publication',$2,$3,lower($4),'',true)",
        [id, revision, publicationId, title],
      ],
      formOut(id, tableId, { text, publicationId }),
    );
    return publicationId;
  };
  /**
   * A revision of `id` whose text is `text`, whatever it says, written as the restore of a whole
   * history writes it: the one way in that checks no form.
   */
  const restoredRevision = async (id, text) => {
    const { headRevisionId } = await head(id);
    const revisionId = randomUUID();
    await w.store.transaction(async (tx) => {
      await tx.restoreHistory.open({
        audit: { actorId: author.actor.id, requestId: randomUUID() },
        resourceId: id,
        details: {},
      });
      await tx.restoreHistory.insertRevision({
        record: {
          revisionId,
          documentId: id,
          actorId: author.actor.id,
          reviewTargetId: id,
          contentHash: sha(text),
          kind: "form",
          schemaVersion: "1",
          rendererVersion: "fixture",
          summary: "From a backup",
          valid: true,
          diagnostics: [],
          reviewBasePublicationId: null,
          savedAs: "edit",
          createdAt: "2026-01-01T00:00:00.000Z",
        },
        bytes: Buffer.from(text),
        parentRevisionId: headRevisionId,
        chainRevisionId: null,
      });
      await tx.restoreHistory.close();
    });
    return revisionId;
  };
  /** How many documents and revisions there are: a refused way in changes neither. */
  const stored = async () =>
    (
      await all(
        "SELECT (SELECT count(*)::int FROM documents) AS documents, (SELECT count(*)::int FROM revisions) AS revisions",
      )
    )[0];
  /** `res` refuses the form's text for `code` alone, as a refused save's problem names it. */
  const refusedFor = (res, code) => {
    assert.equal(res.status, 422, res.body);
    assert.deepEqual(
      [res.json.code, res.json.problems.map((problem) => problem.code)],
      ["validation-failed", [code]],
      res.body,
    );
  };
  /** A form of the author's in the team folder, published with a text that hides who answered. */
  const hiddenInTeam = async (title) => {
    const tableId = await newTable();
    const { id } = ok(
      await create("form", title, formText(title, tableId), brand.id),
      201,
    );
    const text = formText(title, tableId, HIDDEN);
    const revision = await restoredRevision(id, text);
    const sourcePublicationId = await publishedAs({
      id,
      tableId,
      title,
      revision,
      text,
    });
    return { id, tableId, sourcePublicationId };
  };
  /** A table and a form on it in the author's own area, `named` named on the form. */
  const pair = async (title = "Lunch") => {
    const tableId = await newTable();
    const id = ok(
      await create("form", title, formText(title, tableId), mine),
      201,
    ).id;
    await nameOn(id, named);
    await fixture(formOut(id, tableId));
    return { id, tableId };
  };
  const fill = (who, id) => send(who, "GET", `/api/v1/forms/${id}/fill`);
  const answer = (who, id, answers, key = randomUUID()) =>
    send(
      who,
      "POST",
      `/api/v1/forms/${id}/answers`,
      { answers },
      { "Idempotency-Key": key },
    );
  const wishOf = async (id) => ok(await fill(named, id)).questions[0].id;
  const rowsOf = (tableId) =>
    all(
      "SELECT r.id, r.cells, r.via_form FROM table_rows r JOIN table_stores s ON s.id=r.store_id WHERE s.document_id=$1 ORDER BY r.position, r.id",
      [tableId],
    );
  /** The answer names nothing of the table, whatever its status. */
  const silent = (res, tableId, what = "") => {
    for (const word of [tableId, "zz_", "Zzledger", "Zzcost", INSIDE])
      assert.ok(
        !`${res.body} ${JSON.stringify(res.headers)}`.includes(word),
        `${what} names ${word}: ${res.body}`,
      );
    return res;
  };
  /** `res` is the refusal a document that is not there gets, but for its request. */
  const asUnknown = (res, unknown, what = "") => {
    assert.equal(res.status, 404, `${what}: ${res.body}`);
    const plainOf = ({ json }) => ({ ...json, requestId: null });
    assert.deepEqual(plainOf(res), plainOf(unknown), what);
  };

  // ---- two forms that stay as they are -----------------------------------------------------
  /** In the author's own area: a named person sees its card. */
  const own = await pair("Lunch");
  /** In a folder of the author's own area that is shared: its Reader sees the draft's title. */
  const shown = { tableId: await newTable() };
  shown.id = ok(
    await create("form", "Picnic", formText("Picnic", shown.tableId), lent),
    201,
  ).id;
  /** In a team folder with a publication: a Reader of the folder sees that. */
  const team = { tableId: await newTable() };
  team.id = ok(
    await create("form", "Outing", formText("Outing", team.tableId), brand.id),
    201,
  ).id;
  team.publicationId = await publishedAs({
    ...team,
    title: "Outing",
    revision: (await head(team.id)).headRevisionId,
    text: formText("Outing", team.tableId),
  });

  // ---- the callers that ask for a title alone (`identityOnly`) ------------------------------
  // Each of the next six: take `IDENTITY_ONLY` out of the named caller and the title is gone;
  // the text stays away in both, so what they give is the title and place, no more.

  // read-services.mjs `authoringDocument`.
  await t.test("the card of a form: its title and place, no text", async () => {
    const card = ok(silent(await fillCard(named, own.id), own.tableId, "card"));
    assert.equal(card.title, "Lunch");
    assert.equal(card.kind, "form");
    assert.equal(ok(await fillCard(author, own.id)).title, "Lunch");
  });
  function fillCard(who, id) {
    return send(who, "GET", `/api/v1/documents/${id}`);
  }

  // read-services.mjs, the list scan of documents and of the library. What is shared on its own is
  // in its own list, which reads no text and asks no `formText` (shared-arrangement-services.mjs).
  await t.test("a list of documents names the form", async () => {
    for (const [who, path, title, tableId] of [
      [
        guest,
        `/api/v1/documents?view=shared-drafts&folderId=${lent}&limit=100`,
        "Picnic",
        shown.tableId,
      ],
      [plain, "/api/v1/library?limit=100", "Outing", team.tableId],
      [named, "/api/v1/shared/documents?limit=100", "Lunch", own.tableId],
    ]) {
      const res = silent(await send(who, "GET", path), tableId, path);
      assert.ok(ok(res).items.length);
      assert.ok(res.body.includes(title), `${path}: ${res.body}`);
    }
  });

  // read-services.mjs `listByKind`: the publication (plain), the head (guest). Its callers are
  // MCP tools that name other kinds, so it is asked here as they ask it.
  await t.test("a list by kind names the form, and no text", async () => {
    const listed = async (who) => {
      const { items } = await w.dependencies.reads.listByKind({
        actor: who.actor,
        kinds: ["form"],
        position: null,
        limit: 100,
      });
      for (const { tableId } of [own, team, shown])
        silent({ body: JSON.stringify(items), headers: {} }, tableId, "list");
      for (const item of items)
        assert.deepEqual(Object.keys(item).sort(), [
          "access",
          "folderId",
          "headRevisionId",
          "id",
          "kind",
          "publicationId",
          "title",
        ]);
      return items.map(({ id, title }) => [id, title]);
    };
    assert.deepEqual(await listed(plain), [[team.id, "Outing"]]);
    assert.deepEqual(await listed(guest), [[shown.id, "Picnic"]]);
    assert.deepEqual(
      (await listed(author)).sort(),
      [
        [own.id, "Lunch"],
        [shown.id, "Picnic"],
        [team.id, "Outing"],
      ].sort(),
    );
    assert.deepEqual(await listed(other), []);
  });

  // read-services.mjs `searchCandidateLoad`: the head (guest), the publication (plain).
  // A search looks in folders, so a form shared on its own is in none (`named`), like any document.
  const foundByTitle = async () => {
    for (const [who, word, { id, tableId }] of [
      [guest, "Picnic", shown],
      [plain, "Outing", team],
    ]) {
      const res = await send(
        who,
        "GET",
        `/api/v1/search?query=${word}&limit=50`,
      );
      silent(res, tableId, word);
      assert.ok(res.body.includes(id), res.body);
    }
  };
  await t.test("search finds a form by its title", foundByTitle);

  // src/spec/search-fields.ts `formSearchFields`: the index holds one text for everybody, so a
  // form's text is in none of it, for its author neither.
  const notFoundByText = async () => {
    for (const word of [INSIDE, "zz_wish", own.tableId, shown.tableId])
      for (const who of [named, plain, guest, author]) {
        const res = ok(
          await send(who, "GET", `/api/v1/search?query=${word}&limit=50`),
        );
        const ids = res.items.map((item) => item.id);
        for (const { id } of [own, team, shown])
          assert.ok(!ids.includes(id), `${word}: ${JSON.stringify(res)}`);
      }
  };
  await t.test(
    "no search by a word of a form's text, nor by its columns",
    async () => {
      await notFoundByText();
      const stored = await all(
        "SELECT title_text, body_text FROM document_search_text WHERE document_id=ANY($1)",
        [[own.id, team.id, shown.id]],
      );
      assert.equal(stored.length, 4);
      for (const row of stored)
        assert.doesNotMatch(JSON.stringify(row), /quokkaberry|zz_|ws\//);
    },
  );

  // A server that has started searches through the finished index, the cases above without it.
  await t.test("the same once the search index is built", async () => {
    assert.equal((await backfillSearchText(w.store)).done, true);
    await foundByTitle();
    await notFoundByText();
  });

  // notification-services.mjs `usingDocument` (Lunch, the head) and `publication` (Outing).
  await t.test("a notice names the form by its title alone", async () => {
    await nameOn(team.id, named);
    for (const { id } of [own, team])
      await w.db.query(
        "INSERT INTO notification_entries(id,recipient_id,document_id,event,actor_id) VALUES($1,$2,$3,'owner-handover',$4)",
        [randomUUID(), named.actor.id, id, author.actor.id],
      );
    const res = await send(named, "GET", "/api/v1/me/inbox");
    for (const { tableId } of [own, team]) silent(res, tableId, "inbox");
    assert.deepEqual(
      ok(res)
        .items.map((item) => item.document.title)
        .sort(),
      ["Lunch", "Outing"],
    );
  });

  // ---- every read of a form's text ----------------------------------------------------------

  // policy.mjs `formText` (in `readScope`, `publicationRead` and the two history actions).
  await t.test(
    "every read of a form's text refuses those who only answer it",
    async () => {
      const nobody = randomUUID();
      const reads = (id, one, two) => [
        ["versions", `/api/v1/documents/${id}/revisions`],
        ["one version", `/api/v1/documents/${id}/revisions/${one}`],
        ["its text", `/api/v1/documents/${id}/revisions/${one}/snapshot`],
        [
          "its references",
          `/api/v1/documents/${id}/revisions/${one}/references`,
        ],
        ["history", `/api/v1/documents/${id}/history`],
        [
          "compare",
          `/api/v1/documents/${id}/compare?baseRevisionId=${two}&targetRevisionId=${one}`,
        ],
        [
          "history compare",
          `/api/v1/documents/${id}/history/compare?from=${two}&to=${one}`,
        ],
        ["used in", `/api/v1/documents/${id}/used-in`],
        ["views", `/api/v1/documents/${id}/views`],
        ["since my visit", `/api/v1/documents/${id}/changed-since-visit`],
      ];
      for (const [who, title, { id, tableId }] of [
        [named, "Lunch", own],
        [guest, "Picnic", shown],
      ]) {
        const before = (await head(id)).headRevisionId;
        ok(await save(id, formText(title, tableId, "after: own\n")), 201);
        const now = (await head(id)).headRevisionId;
        const ours = reads(id, now, before);
        const unknown = reads(nobody, now, before);
        for (const [at, [read, path]] of ours.entries()) {
          const what = `${title}, ${read}`;
          const res = silent(await send(who, "GET", path), tableId, what);
          const gone = await send(who, "GET", unknown[at][1]);
          assert.ok(res.status >= 400, `${what}: ${res.body}`);
          assert.ok(gone.status >= 400, `${what}, unknown: ${gone.body}`);
          // Nothing in the refusal says what the form holds.
          assert.deepEqual(Object.keys(res.json), Object.keys(gone.json), what);
        }
        // The same reads answer the author: the refusals are about the person.
        for (const what of ["its text", "compare", "history"])
          ok(
            await send(author, "GET", ours.find(([name]) => name === what)[1]),
          );
      }
    },
  );

  // policy.mjs `formText` in `publication.read`; the copy and the download stand on that read.
  await t.test(
    "a form's publication, its text, a copy and a download of it",
    async () => {
      const at = `/api/v1/publications/${team.publicationId}`;
      for (const who of [plain, named])
        for (const path of [
          at,
          `${at}/snapshot`,
          `${at}/references`,
          `/api/v1/documents/${team.id}/published`,
          `/api/v1/documents/${team.id}/publications`,
        ]) {
          const res = silent(await send(who, "GET", path), team.tableId, path);
          assert.ok(res.status >= 400, `${path}: ${res.body}`);
        }
      const copies = await all("SELECT count(*)::int AS n FROM documents");
      const copied = silent(
        await send(plain, "POST", "/api/v1/copies", {
          sourcePublicationId: team.publicationId,
        }),
        team.tableId,
        "copy",
      );
      assert.ok(copied.status >= 400, copied.body);
      assert.deepEqual(
        await all("SELECT count(*)::int AS n FROM documents"),
        copies,
      );
      for (const format of ["markdown", "pdf"]) {
        const res = silent(
          await send(
            plain,
            "POST",
            `/api/v1/documents/${team.id}/export-records`,
            {
              acknowledgeUngoverned: true,
              format,
              audience: "internal",
              publicationId: team.publicationId,
              parts: [],
            },
          ),
          team.tableId,
          format,
        );
        assert.ok(res.status >= 400, res.body);
      }
    },
  );

  // ---- over MCP -----------------------------------------------------------------------------
  const keys = new Map();
  for (const who of [author, named, plain])
    keys.set(
      who,
      ok(
        await w.post(who, "/api/v1/me/api-keys", {
          name: "form",
          validity: "7d",
        }),
        201,
      ).secret,
    );
  const tool = async (who, name, args, groups = "tables") => {
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    });
    const res = await call(w.port, MCP_PATH, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${keys.get(who)}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "Content-Length": String(Buffer.byteLength(body)),
        "Atlas-Tool-Groups": groups,
      },
      body,
    });
    assert.equal(res.status, 200, res.body);
    assert.ok(res.json.result, res.body);
    return {
      failed: res.json.result.isError === true,
      body: res.body,
      headers: {},
    };
  };

  // mcp/documents.mjs `refuseFormKind`; for `named` and `plain` policy.mjs `formText` too.
  await t.test(
    "no tool reads or writes a form, for its author neither",
    async () => {
      for (const who of [author, named, plain])
        for (const { id, tableId } of [own, team])
          for (const [name, args] of [
            ["document_read", { documentId: id }],
            ["document_read_flattened", { documentId: id }],
          ]) {
            const res = await tool(who, name, args);
            assert.ok(res.failed, `${name}: ${res.body}`);
            silent(res, tableId, name);
          }
      // A form's text given to the create of a document is no form.
      const before = await all(
        "SELECT count(*)::int AS n FROM documents WHERE kind='form'",
      );
      const asked = await tool(author, "diagram_create", {
        folderId: mine,
        title: "By a tool",
        kind: "form",
        yaml: formText("By a tool", own.tableId),
        schemaVersion: "1",
      });
      assert.ok(asked.failed, asked.body);
      silent(asked, own.tableId, "diagram_create");
      await tool(author, "document_create", {
        folderId: mine,
        title: "By a tool",
        from: { kind: "text", text: formText("By a tool", own.tableId) },
      });
      assert.deepEqual(
        await all("SELECT count(*)::int AS n FROM documents WHERE kind='form'"),
        before,
      );
    },
  );

  // ---- the table stays shut -----------------------------------------------------------------

  // policy.mjs `form.answer`: a right to the form and to nothing else. Any line that took a
  // form's grant for one of its table would answer one of these.
  await t.test("the right to answer opens no way to the table", async () => {
    const mark = `T${randomUUID().slice(0, 8)}`;
    const [{ id: rowId }] = ok(
      await send(author, "POST", `/api/v1/tables/${own.tableId}/rows`, {
        rows: [{ cells: { zz_wish: mark, zz_cost: 77 } }],
      }),
      201,
    ).rows;
    const nobody = randomUUID();
    const ways = (id) => [
      ["GET", `/api/v1/documents/${id}`],
      ["GET", `/api/v1/documents/${id}/revisions`],
      ["GET", `/api/v1/documents/${id}/history`],
      ["GET", `/api/v1/documents/${id}/published`],
      ["GET", `/api/v1/documents/${id}/used-in`],
      ["GET", `/api/v1/documents/${id}/people`],
      ["GET", `/api/v1/documents/${id}/comments`],
      ["GET", `/api/v1/tables/${id}/rows`],
      ["GET", `/api/v1/tables/${id}/rows/deleted`],
      ["GET", `/api/v1/tables/${id}/rows/${rowId}/changes`],
      ["GET", `/api/v1/tables/${id}/changes`],
      ["GET", `/api/v1/tables/${id}/linking-columns`],
      ["GET", `/api/v1/tables/${id}/offers`],
      ["GET", `/api/v1/tables/${id}/people`],
      ["GET", `/api/v1/tables/${id}/publish-plan`],
      ["POST", `/api/v1/tables/${id}/rows`, { rows: [{ cells: {} }] }],
      ["POST", `/api/v1/tables/${id}/rows/query`, {}],
      [
        "POST",
        `/api/v1/documents/${id}/export-records`,
        {
          acknowledgeUngoverned: true,
          format: "csv",
          audience: "internal",
          columns: ["zz_wish"],
        },
      ],
    ];
    const unknown = ways(nobody);
    for (const [at, [method, path, body]] of ways(own.tableId).entries()) {
      const what = `${method} ${path}`;
      const res = await send(named, method, path, body);
      const [, otherPath, otherBody] = unknown[at];
      const gone = await send(named, method, otherPath, otherBody);
      assert.ok(res.status >= 400, `${what}: ${res.body}`);
      assert.deepEqual(
        [res.status, { ...res.json, requestId: null }],
        [gone.status, { ...gone.json, requestId: null }],
        `${what} tells the table from one that is not there`,
      );
      assert.ok(!res.body.includes(mark), what);
    }
    // The same answer as for a table that is not there, but for the ids in it.
    const noIds = ({ failed, body }) => ({
      failed,
      body: body.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "ID"),
    });
    for (const verb of ["describe", "read", "query"]) {
      const res = await tool(named, "table", { verb, table: own.tableId });
      const gone = await tool(named, "table", { verb, table: nobody });
      assert.ok(res.failed, res.body);
      assert.ok(res.body.includes("not-found"), res.body);
      assert.deepEqual(noIds(res), noIds(gone), verb);
    }
    const found = await send(
      named,
      "GET",
      `/api/v1/search?query=${mark}&limit=50`,
    );
    assert.deepEqual(ok(found).items, []);
    await send(author, "DELETE", `/api/v1/tables/${own.tableId}/rows`, {
      rows: [{ rowId, version: 1 }],
    });
  });

  // ---- creating and storing -----------------------------------------------------------------

  // Revert: in form-source-check.mjs `provenFormTable`, its `try` with the loop over the two
  // rights; the form is then stored.
  await t.test(
    "nobody points a form at a table they may not change",
    async () => {
      const refusals = [];
      const area = await areaOf(mate);
      const before = await stored();
      for (const tableId of [own.tableId, randomUUID()]) {
        const made = await create(
          "form",
          "Mine",
          formText("Mine", tableId),
          area,
          mate,
        );
        refusedFor(made, "table-not-yours");
        refusals.push(JSON.stringify({ ...made.json, requestId: null }));
      }
      assert.equal(refusals[0], refusals[1], "which of the two is not told");
      // `mate` may change the form in the team folder, and not its table.
      refusedFor(
        await save(team.id, formText("Outing", own.tableId), mate),
        "table-not-yours",
      );
      assert.deepEqual(await stored(), before);

      // `guest` reads the tables of this folder, and may not change them. Revert: the
      // "document.write" of that loop.
      const readable = ok(
        await create("table", "Zzledger", TABLE_TEXT, lent),
        201,
      ).id;
      const guestArea = await areaOf(guest);
      await head(readable, guest);
      const kept = await stored();
      const made = await create(
        "form",
        "Mine",
        formText("Mine", readable),
        guestArea,
        guest,
      );
      refusedFor(made, "table-not-yours");
      assert.equal(
        JSON.stringify({ ...made.json, requestId: null }),
        refusals[0],
        "that it may be read is not told",
      );
      assert.deepEqual(await stored(), kept);
    },
  );

  // Revert: in form-source-check.mjs `checkFormSource`, the line that pushes `HIDDEN_NAMES`.
  await t.test("no way in stores a form that hides who answered", async () => {
    const { id, tableId } = await pair("Secret vote");
    const hiding = formText("Secret vote", tableId, HIDDEN);
    const before = await stored();
    for (const res of [
      await create("form", "Secret vote", hiding, mine),
      await save(id, hiding),
    ])
      refusedFor(res, "hidden-names-unavailable");
    assert.deepEqual(await stored(), before);

    // A whole history that came back from a backup stores what was there: the one exception.
    const { headRevisionId } = await head(id);
    const old = await restoredRevision(id, hiding);
    // Bringing that one version back is an ordinary way in.
    const back = await send(
      author,
      "POST",
      `/api/v1/documents/${id}/restore`,
      {
        revisionId: old,
        expectedRevisionId: headRevisionId,
        summary: "Back",
      },
      { "If-Match": (await head(id)).etag },
    );
    assert.equal(back.status, 422, back.body);
    assert.ok(back.body.includes("hidden-names-unavailable"), back.body);

    // As the head, and stored as published: nobody answers it or reads an answer.
    const wish = await wishOf(id);
    ok(await answer(named, id, { [wish]: "before" }), 201);
    await fixture(
      ["UPDATE documents SET head_revision_id=$2 WHERE id=$1", [id, old]],
      ["DELETE FROM published_forms WHERE form_id=$1", [id]],
      formOut(id, tableId, { text: hiding }),
    );
    const unknown = await fill(named, randomUUID());
    // published-forms.mjs `publishedForm`, its `hidesNames`.
    for (const who of [named, author]) {
      asUnknown(await fill(who, id), unknown, "fill");
      asUnknown(await answer(who, id, { [wish]: "no" }), unknown, "send");
      asUnknown(
        await send(who, "GET", `/api/v1/forms/${id}/totals`),
        unknown,
        "totals",
      );
    }
    assert.equal((await rowsOf(tableId)).length, 1);
    const again = await save(id, `${hiding}after: own\n`);
    assert.equal(again.status, 422, again.body);
    assert.ok(again.body.includes("hidden-names-unavailable"), again.body);
  });

  // content-services.mjs `prepareCopy` asks `provenFormTable`; form-source-check.mjs
  // `HIDDEN_NAMES` in `checkFormSource`. The author may read the publication and change its
  // table, so nothing but the hidden names refuses the copy.
  await t.test(
    "no copy is made of a form that hides who answered",
    async () => {
      const { sourcePublicationId } = await hiddenInTeam("Secret copy");
      const before = await stored();
      const res = await send(author, "POST", "/api/v1/copies", {
        sourcePublicationId,
      });
      assert.equal(res.status, 422, res.body);
      assert.ok(res.body.includes("hidden-names-unavailable"), res.body);
      assert.deepEqual(await stored(), before);
    },
  );

  // A template is never a form, whatever the form says: both ways refuse the kind.
  await t.test(
    "no template is made of a form, nor a document from one",
    async () => {
      const ada = await w.employee("Ada Admin", [w.adminGroup]);
      const { children } = await folders.ensurePublicArea({
        actor: ada.actor,
        requestId: randomUUID(),
      });
      const destination = await areaOf(ada);
      const { id } = await hiddenInTeam("Secret template");
      // Published in Public, Templates, where a template lies: only its kind is wrong.
      await fixture([
        "UPDATE documents SET folder_id=$2 WHERE id=$1",
        [id, children["public-templates"].id],
      ]);
      const before = await stored();
      // document-from-template.mjs `TEMPLATE_KINDS`, asked by content-services.mjs `readTemplate`.
      const from = await send(
        ada,
        "POST",
        `/api/v1/documents/${id}/new-document`,
        { folderId: destination, title: "From a form" },
      );
      assert.equal(from.status, 409, from.body);
      assert.ok(from.body.includes("This is not a template."), from.body);
      assert.deepEqual(await stored(), before);
      // workbook-services.mjs `saveTemplate`, its list of kinds.
      const source = await pair("Secret source");
      const hiding = await restoredRevision(
        source.id,
        formText("Secret source", source.tableId, HIDDEN),
      );
      await fixture([
        "UPDATE documents SET head_revision_id=$2 WHERE id=$1",
        [source.id, hiding],
      ]);
      const settled = await stored();
      const saved = await send(
        author,
        "POST",
        `/api/v1/documents/${source.id}/template`,
        { title: "A form as a template", rows: "none" },
      );
      assert.equal(saved.status, 400, saved.body);
      assert.deepEqual(await stored(), settled);
    },
  );

  // review-services.mjs `refuseFormPublishing` in `submitFacts`. Shared, its author's own text,
  // in a team folder, never published and hiding nothing: any other kind would be taken.
  await t.test("a form cannot be sent for approval yet", async () => {
    const tableId = await newTable();
    const { id } = ok(
      await create("form", "Poll", formText("Poll", tableId), brand.id),
      201,
    );
    const { headRevisionId } = await head(id);
    const res = await send(author, "POST", "/api/v1/proposals", {
      targetDocumentId: id,
      submittedDocumentId: id,
      submittedRevisionId: headRevisionId,
      expectedPublicationId: null,
      summary: "Publish",
    });
    assert.equal(res.status, 422, res.body);
    assert.ok(res.body.includes("A form cannot be published yet."), res.body);
    assert.deepEqual(
      await all("SELECT id FROM proposals WHERE submitted_document_id=$1", [
        id,
      ]),
      [],
    );
  });

  // ---- answering ----------------------------------------------------------------------------

  // form-services.mjs `decide` and `questionOut`.
  await t.test(
    "who was named fills in, sends, changes and reads their own",
    async () => {
      const { id, tableId } = await pair("Trip");
      const unknown = await fill(named, randomUUID());
      for (const who of [other, plain, mate])
        asUnknown(await fill(who, id), unknown, "not named");
      // The intro is the form's own word to the one who answers; the table stays unnamed.
      const res = await fill(named, id);
      const page = ok(res);
      for (const word of [tableId, "zz_", "Zzledger", "Zzcost"])
        assert.ok(!res.body.includes(word), res.body);
      assert.deepEqual(
        page.questions.map(({ label, type }) => [label, type]),
        [
          ["Your wish", "text"],
          ["Size", "choice"],
        ],
      );
      const [wish, size] = page.questions.map((q) => q.id);
      const sent = silent(
        await answer(named, id, { [wish]: "Lake", [size]: "S" }),
        tableId,
        "send",
      );
      assert.deepEqual(ok(sent, 201), { sent: true });
      const [row, ...more] = await rowsOf(tableId);
      assert.equal(more.length, 0);
      assert.deepEqual(row.cells, { zz_wish: "Lake", zz_size: "S" });
      assert.equal(row.via_form, id);
      const [mineNow] = ok(await fill(named, id)).answers;
      assert.deepEqual(mineNow.answers, { [wish]: "Lake", [size]: "S" });
      const change = (who, answerId) =>
        send(who, "PUT", `/api/v1/forms/${id}/answers/${answerId}`, {
          answers: { [wish]: "Hills", [size]: "M" },
        });
      // Somebody else's answer and one that is not there answer alike.
      await nameOn(id, other);
      asUnknown(
        await change(other, mineNow.id),
        await change(other, randomUUID()),
      );
      ok(await change(named, mineNow.id));
      assert.deepEqual((await rowsOf(tableId))[0].cells, {
        zz_wish: "Hills",
        zz_size: "M",
      });
      // No row's id stands beside the person in what is kept of a request or in the audit.
      for (const [name, rows] of [
        [
          "idempotency",
          await all(
            "SELECT to_jsonb(i) AS kept FROM idempotency_results i WHERE actor_id=$1",
            [named.actor.id],
          ),
        ],
        [
          "audit",
          await all(
            "SELECT to_jsonb(a) AS kept FROM audit a WHERE actor_id=$1",
            [named.actor.id],
          ),
        ],
      ])
        assert.ok(!JSON.stringify(rows).includes(row.id), name);
    },
  );

  /** Runs `first` in a transaction, waits until each of `runs()` waits for it, then `then`. */
  const held = async (first, runs, then = async () => {}) => {
    const [{ url }] = await all("SELECT current_database() AS url");
    const address = new URL(process.env.ATLAS_DB_TEST_URL);
    address.pathname = `/${url}`;
    const client = new pg.Client({ connectionString: address.href });
    await client.connect();
    let waiting;
    try {
      await client.query("BEGIN");
      await first(client);
      const [{ pid }] = (await client.query("SELECT pg_backend_pid() AS pid"))
        .rows;
      waiting = runs();
      for (const until = Date.now() + 10_000; ;) {
        const [{ n }] = await all(
          "SELECT count(*)::int AS n FROM pg_stat_activity a WHERE a.datname=current_database() AND a.wait_event_type='Lock' AND $1::int=ANY(pg_blocking_pids(a.pid))",
          [pid],
        );
        if (n >= 1) break;
        assert.ok(
          Date.now() < until,
          "nothing waited for the lock within 10 s",
        );
        await nap(20);
      }
      await then(client);
      await client.query("COMMIT");
      return await Promise.all(waiting);
    } finally {
      await client.end();
      await Promise.allSettled(waiting ?? []);
    }
  };
  const storeOf = async (tableId) =>
    (
      await all("SELECT id FROM table_stores WHERE document_id=$1", [tableId])
    )[0].id;

  // form-services.mjs `tx.idempotency.lock`, also with `once: false`.
  await t.test("the same request twice at once is one answer", async () => {
    const { id, tableId } = await pair("Twice");
    const wish = await wishOf(id);
    const key = randomUUID();
    const both = await Promise.all([
      answer(named, id, { [wish]: "One" }, key),
      answer(named, id, { [wish]: "One" }, key),
    ]);
    for (const res of both) assert.deepEqual(ok(res, 201), { sent: true });
    assert.equal((await rowsOf(tableId)).length, 1);
    const otherwise = await answer(named, id, { [wish]: "Two" }, key);
    assert.equal(otherwise.status, 409, otherwise.body);
    assert.equal((await rowsOf(tableId)).length, 1);
  });

  // form-answers.mjs `sendAnswer`: one's earlier answer is looked for under the store's lock.
  await t.test(
    "two sends at once of a form one answers once are one answer",
    async () => {
      const { id, tableId } = await pair("Once");
      await w.db.query(
        "UPDATE published_forms SET form=jsonb_set(form,'{once}','true') WHERE form_id=$1",
        [id],
      );
      const wish = await wishOf(id);
      const both = await Promise.all([
        answer(named, id, { [wish]: "One" }),
        answer(named, id, { [wish]: "Two" }),
      ]);
      assert.deepEqual(both.map((res) => res.status).sort(), [201, 409]);
      const refused = both.find((res) => res.status === 409);
      assert.equal(
        silent(refused, tableId, "once").json.code,
        "already-answered",
      );
      assert.equal((await rowsOf(tableId)).length, 1);
    },
  );

  // form-services.mjs `lockAnswerStore` before the form's own state is read.
  await t.test(
    "closing and sending at the same time, in both orders",
    async () => {
      const { id, tableId } = await pair("Race");
      const wish = await wishOf(id);
      ok(await answer(named, id, { [wish]: "first" }), 201);
      const storeId = await storeOf(tableId);
      const close = (client) =>
        client.query(
          "UPDATE published_forms SET closed=true WHERE form_id=$1",
          [id],
        );
      // Closing came first: the send that waited is refused, and nothing is left of it.
      const [late] = await held(
        (client) => lockAnswerStore(client, { storeId }),
        () => [answer(named, id, { [wish]: "late" })],
        close,
      );
      assert.equal(late.status, 409, late.body);
      assert.equal(silent(late, tableId, "closed").json.code, "form-closed");
      assert.equal((await rowsOf(tableId)).length, 1);
      await w.db.query(
        "UPDATE published_forms SET closed=false WHERE form_id=$1",
        [id],
      );
      // Sending came first, held up at its entry with the store's lock taken: closing waits.
      const [sent] = await held(
        (client) => client.query("LOCK TABLE form_answers IN SHARE MODE"),
        () => [answer(named, id, { [wish]: "in time" })],
        async () => {
          // The store's row is locked by the send, so the one who closes cannot take it now.
          await assert.rejects(
            w.db.query(
              "SELECT 1 FROM table_stores WHERE id=$1 FOR NO KEY UPDATE NOWAIT",
              [storeId],
            ),
            { code: "55P03" },
          );
        },
      );
      ok(sent, 201);
      assert.equal((await rowsOf(tableId)).length, 2);
    },
  );

  // The answer read the table as a draft without rows. Sending the table for approval makes the
  // store and the approval moves it to Public, both before the answer makes one. No lock holds
  // the answer up: it has none yet that either of them waits for.
  // Revert, each alone: in form-services.mjs `lockedTable` the line
  // `publishedAs: named.published_as,` (the answer then lies in a second store, of the draft); in
  // form-services.mjs `write` the repeat, `return repeatOnTypeChange(async () => {` and its
  // `});` (the person is then told to try again).
  await t.test(
    "a first answer beside its table's move to Public lands there, once",
    async () => {
      const { id, tableId } = await pair("First answer");
      const [wish, other] = ok(await fill(named, id)).questions.map(
        (question) => question.id,
      );
      const ada = await w.employee("Ada Approver", [w.adminGroup]);
      const { children } = await folders.ensurePublicArea({
        actor: ada.actor,
        requestId: randomUUID(),
      });
      const storesOf = (ids) =>
        all(
          "SELECT document_id, kind, row_count::int AS n FROM table_stores WHERE document_id=ANY($1::uuid[])",
          [ids],
        );
      const moveToPublic = async () => {
        const proposal = ok(
          await send(author, "POST", "/api/v1/proposals", {
            targetFolderId: Object.values(children)[0].id,
            submittedDocumentId: tableId,
            submittedRevisionId: (await head(tableId)).headRevisionId,
            expectedPublicationId: null,
            summary: "For everyone",
            rows: "move",
          }),
          201,
        );
        const approved = await w.approve(ada, proposal);
        assert.ok([200, 201].includes(approved.status), approved.body);
      };
      assert.deepEqual(await storesOf([tableId]), []);
      let moves = 0;
      let failed = null;
      beforeStore = async () => {
        moves += 1;
        if (moves > 1) return;
        try {
          await moveToPublic();
        } catch (error) {
          // Thrown in here it would only be the answer's own refusal.
          failed = error;
        }
      };
      const key = randomUUID();
      let res;
      try {
        res = await answer(named, id, { [wish]: "First" }, key);
      } finally {
        beforeStore = null;
      }
      if (failed) throw failed;
      assert.equal(moves, 1, "the table moved while the answer was under way");
      assert.deepEqual(ok(silent(res, tableId, "moved"), 201), { sent: true });

      const [{ published_as: shown }] = await all(
        "SELECT published_as FROM documents WHERE id=$1",
        [tableId],
      );
      assert.notEqual(shown, null);
      const once = async () => {
        // One store, of the table in Public, and none left under the draft.
        assert.deepEqual(await storesOf([tableId, shown]), [
          { document_id: shown, kind: "table", n: 1 },
        ]);
        const rows = await rowsOf(shown);
        assert.deepEqual(
          rows.map((row) => [row.cells, row.via_form]),
          [[{ zz_wish: "First" }, id]],
        );
        assert.deepEqual(
          await all(
            "SELECT store_id, row_id, respondent FROM form_answers WHERE form_id=$1",
            [id],
          ),
          [
            {
              store_id: await storeOf(shown),
              row_id: rows[0].id,
              respondent: named.actor.id,
            },
          ],
        );
        assert.deepEqual(
          ok(await fill(named, id)).answers.map(({ answers }) => answers),
          [{ [wish]: "First", [other]: null }],
        );
      };
      await once();
      // The same request again is the same answer.
      ok(await answer(named, id, { [wish]: "First" }, key), 201);
      await once();
    },
  );

  // ---- Trash, restore, purge ----------------------------------------------------------------

  // form-services.mjs `tableNow` and `lockedTable` (`named.gone`); policy.mjs `form.answer`
  // for the form itself.
  await t.test(
    "a form or its table in the Trash takes no answers, and again once back",
    async () => {
      const { id, tableId } = await pair("Bin");
      const wish = await wishOf(id);
      ok(await answer(named, id, { [wish]: "kept" }), 201);
      await toTrash(tableId);
      const closed = silent(
        await answer(named, id, { [wish]: "no" }),
        tableId,
        "table in the Trash",
      );
      assert.equal(closed.status, 409, closed.body);
      assert.equal(closed.json.code, "form-closed");
      assert.equal(ok(await fill(named, id)).open, false);
      await fromTrash(tableId);
      ok(await answer(named, id, { [wish]: "again" }), 201);

      await toTrash(id);
      const unknown = await fill(named, randomUUID());
      asUnknown(await fill(named, id), unknown, "form in the Trash");
      asUnknown(await answer(named, id, { [wish]: "no" }), unknown, "send");
      await fromTrash(id);
      assert.equal(ok(await fill(named, id)).answers.length, 2);
    },
  );

  // migration 184: `form_id` cascades, `table_id` is no foreign key.
  await t.test("the purge of a form, and of a form's table", async () => {
    const gone = await pair("Gone form");
    const left = await pair("Left form");
    const wish = await wishOf(left.id);
    const at = "2024-01-01 00:00:00+00";
    for (const id of [gone.id, left.tableId]) await toTrash(id);
    await fixture(
      [
        "UPDATE documents SET deleted_at=$2 WHERE id=ANY($1)",
        [[gone.id, left.tableId], at],
      ],
      [
        "UPDATE subjects SET atlas_administrator=true WHERE id=$1",
        [owner.actor.id],
      ],
    );
    const purge = (options) =>
      runTrashPurge({
        client: w.db,
        actorId: owner.actor.id,
        purgeAfterDays: 30,
        now: "2024-03-01 00:00:00+00",
        ...options,
      });
    const { planDigest } = await purge({});
    const { entries } = await purge({ apply: true, expectPlan: planDigest });
    assert.deepEqual(
      entries.map(({ id, result }) => [id, result]).sort(),
      [
        [gone.id, "purged"],
        [left.tableId, "purged"],
      ].sort(),
      JSON.stringify(entries),
    );
    assert.deepEqual(
      (
        await all("SELECT form_id FROM published_forms WHERE form_id=ANY($1)", [
          [gone.id, left.id],
        ])
      ).map((row) => row.form_id),
      [left.id],
    );
    const res = silent(
      await answer(named, left.id, { [wish]: "no" }),
      left.tableId,
      "table purged",
    );
    assert.equal(res.status, 409, res.body);
    assert.equal(res.json.code, "form-closed");
  });

  // ---- references ---------------------------------------------------------------------------

  // content-compatibility.mjs `inspectContent`: a form names no dependency, so no edge exists
  // on either side. Should 590-C write one, the two sides have to be closed here.
  await t.test("neither side's references name the other", async () => {
    assert.deepEqual(
      await all(
        "SELECT source_document_id FROM reference_edges WHERE source_document_id=ANY($1) OR target_document_id=ANY($1)",
        [[own.id, own.tableId, team.id, team.tableId]],
      ),
      [],
    );
    // The form's side, read by the one who may read its text.
    const { headRevisionId } = await head(own.id);
    silent(
      await send(
        author,
        "GET",
        `/api/v1/documents/${own.id}/revisions/${headRevisionId}/references`,
      ),
      own.tableId,
      "references",
    );
    // The table's side: its "Used in" names no form, to nobody.
    await nameOn(team.tableId, other);
    for (const who of [author, other]) {
      const res = await send(
        who,
        "GET",
        `/api/v1/documents/${team.tableId}/used-in`,
      );
      assert.ok(!res.body.includes(team.id), res.body);
      assert.ok(!res.body.includes("Outing"), res.body);
    }
  });

  await t.test(
    "moving and deleting a form say nothing of its table",
    async () => {
      const { id, tableId } = await pair("Moving");
      const path = `/api/v1/documents/${id}/move-preview`;
      const body = { destinationFolderId: brand.id };
      const refused = silent(
        await send(named, "POST", path, body),
        tableId,
        "named",
      );
      assert.ok(refused.status >= 400, refused.body);
      ok(
        silent(await send(author, "POST", path, body), tableId, "move preview"),
      );
      // What may be refused or warned of before a delete, for both.
      for (const target of [id, tableId]) {
        const res = await send(
          named,
          "DELETE",
          `/api/v1/documents/${target}`,
          undefined,
          {
            "If-Match": await tagOf(target),
          },
        );
        assert.ok(res.status >= 400, res.body);
        silent(res, tableId, "delete");
      }
      await toTrash(id);
      silent(
        await send(author, "GET", `/api/v1/deleted-documents/${id}`),
        tableId,
      );
    },
  );
});
