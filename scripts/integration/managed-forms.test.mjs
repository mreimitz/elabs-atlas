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
import { createServiceContext } from "../../server/managed/service-context.mjs";
import { createTableRowServices } from "../../server/managed/table-row-services.mjs";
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
  /** The tables' services as the server made them: `overview` is asked inside a transaction. */
  let tables = null;
  const w = await templateWorld(t, {
    seams: {
      createTableRowServices: (config) => {
        const context = config.context ?? createServiceContext(config);
        const services = createTableRowServices({ ...config, context });
        tables = { context, services };
        return services;
      },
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
  const toTrash = async (id, who = author) =>
    ok(
      await send(who, "DELETE", `/api/v1/documents/${id}`, undefined, {
        "If-Match": await tagOf(id),
      }),
      204,
    );
  const fromTrash = async (id, who = author) =>
    assert.ok(
      (
        await send(
          who,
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

  await t.test(
    "every way in stores a form that hides who answered",
    async () => {
      const { id, tableId } = await pair("Secret vote");
      const hiding = formText("Secret vote", tableId, HIDDEN);
      ok(await create("form", "Secret vote", hiding, mine), 201);
      ok(await save(id, hiding), 201);
      await fixture(
        ["DELETE FROM published_forms WHERE form_id=$1", [id]],
        formOut(id, tableId, { text: hiding }),
      );
      const wish = await wishOf(id);
      ok(await answer(named, id, { [wish]: "no" }), 201);
      // form-services.mjs `send`, its `hiddenNames`: the row names the form, not the person.
      const [row] = await all(
        "SELECT r.created_by, r.updated_by, r.via_form FROM table_rows r JOIN table_stores s ON s.id=r.store_id WHERE s.document_id=$1",
        [tableId],
      );
      assert.deepEqual(row, { created_by: id, updated_by: id, via_form: id });

      // published-forms.mjs `answerable`, its `hideNames`: neither yes nor no is no form.
      await fixture([
        `UPDATE published_forms SET form=jsonb_set(form, '{hideNames}', '"no"') WHERE form_id=$1`,
        [id],
      ]);
      const unknown = await fill(named, randomUUID());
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
    },
  );

  await t.test(
    "a form that hides who answered is copied like any other",
    async () => {
      const { sourcePublicationId } = await hiddenInTeam("Secret copy");
      ok(
        await send(author, "POST", "/api/v1/copies", { sourcePublicationId }),
        201,
      );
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

  // ---- the answers in the table (590-B2) ----------------------------------------------------

  /**
   * A table in the team folder, published in place before anybody answered, and two forms on it:
   * `open` shows who answered and lies in that folder, `hidden` does not and lies in the author's
   * own area, where only the author opens it. `named` was named on both. `mate` reads and changes
   * the draft, `plain` reads the publication, `guest` reads another table that looks into it.
   */
  const answered = async (title) => {
    const tableId = ok(
      await create("table", title, TABLE_TEXT, brand.id),
      201,
    ).id;
    const published = await w.publish(tableId);
    assert.ok([200, 201].includes(published.status), published.body);
    const form = async (name, folderId, extra) => {
      const text = formText(name, tableId, extra);
      const id = ok(await create("form", name, text, folderId), 201).id;
      await nameOn(id, named);
      await fixture(formOut(id, tableId, { text }));
      return id;
    };
    const open = await form(`${title} open`, brand.id, "");
    const hidden = await form(`${title} hidden`, mine, HIDDEN);
    for (const [id, text] of [
      [open, "By Nora"],
      [hidden, "By nobody"],
    ])
      ok(await answer(named, id, { [await wishOf(id)]: text }), 201);
    const [shownRow, hiddenRow] = (await rowsOf(tableId)).map(({ id }) => id);
    return { title, tableId, open, hidden, shownRow, hiddenRow };
  };
  const DOWNLOAD = { format: "xlsx", columns: "all", audience: "internal" };
  const rowsAt = (id, rest = "") => `/api/v1/tables/${id}/rows${rest}`;
  const pageOf = async (who, id) => ok(await send(who, "GET", rowsAt(id))).rows;
  const wishes = (rows) => rows.map(({ cells }) => cells.zz_wish);
  /** The change `set` of one row, at the version it has now. */
  const patchRow = async (who, id, rowId, set) => {
    const [{ version }] = await all(
      "SELECT version FROM table_rows WHERE id=$1",
      [rowId],
    );
    return send(who, "PATCH", rowsAt(id), {
      rows: [{ rowId, version: Number(version), cells: set }],
    });
  };
  /** `res` names neither the person who answered nor their sign-in, in body or headers. */
  const unnamed = (res, what) => {
    const raw = `${res.body} ${JSON.stringify(res.headers)}`;
    for (const word of [named.actor.id, named.actor.objectId, "Nora"])
      assert.ok(!raw.includes(word), `${what} names them: ${res.body}`);
    return res;
  };

  // table-row-services.mjs `readable`, its `draft: openedAsDraft(tx, d)`; then, for each read, the
  // `answers` it hands on (a history in table-history.mjs `readable`).
  await t.test(
    "whoever reads the draft sees the answers: rows, one row, ranges, groups, history",
    async () => {
      const at = await answered("Seen");
      for (const who of [author, mate]) {
        const rows = await pageOf(who, at.tableId);
        assert.deepEqual(wishes(rows), ["By Nora", "By nobody"]);
        const [one, two] = rows.map((row) => row.answer);
        assert.deepEqual(one.form, { id: at.open, name: "Seen open" });
        assert.deepEqual(one.by, {
          id: named.actor.id,
          displayName: "Nora Named",
        });
        assert.ok(!Number.isNaN(Date.parse(one.at)));
        // `mate` may not open the hidden form, so it has no name for them.
        assert.deepEqual(
          two.form,
          who === author ? { id: at.hidden, name: "Seen hidden" } : null,
        );
        assert.equal(two.by, null);
      }
      ok(await patchRow(mate, at.tableId, at.shownRow, { zz_cost: 12 }));
      const q = ok(
        await send(mate, "POST", rowsAt(at.tableId, "/query"), {
          ranges: true,
        }),
      );
      assert.deepEqual([q.count, q.ranges.zz_cost], [2, { min: 12, max: 12 }]);
      const ids = ok(
        await send(mate, "GET", rowsAt(at.tableId, `?ids=${at.hiddenRow}`)),
      ).rows;
      assert.deepEqual(wishes(ids), ["By nobody"]);
      const { changes } = ok(
        await send(mate, "GET", rowsAt(at.tableId, `/${at.shownRow}/changes`)),
      );
      assert.deepEqual(
        changes.map(({ kind, actor }) => [kind, actor]),
        [
          ["change", mate.actor.id],
          ["add", named.actor.id],
        ],
      );
    },
  );

  // How many rows a workbook's map says a table has, as `who` is told it.
  const countOn = (who, documentId) =>
    w.store.transaction(async (tx) => {
      const state = await tables.context.authenticate(tx, who.actor);
      const shown = await tables.services.overview(tx, {
        actor: who.actor,
        state,
        documentId,
      });
      return shown.rows;
    });

  // policy.mjs `form.answer` for `named` (no right to the table). For `plain`: table-row-services.mjs
  // `publishedTable` and table-history.mjs, which set no `draft`; add one there and these go red.
  // The count, for who reads a publication with rows: "no count on the way to Public" below.
  await t.test(
    "nobody else gets an answer: the respondent, a reader of the publication, a download",
    async () => {
      const at = await answered("Kept");
      const ways = (id) => [
        ["GET", rowsAt(id)],
        ["GET", rowsAt(id, `?ids=${at.shownRow}`)],
        ["GET", rowsAt(id, `/${at.shownRow}/changes`)],
        ["GET", rowsAt(id, "/deleted")],
        ["GET", `/api/v1/tables/${id}/changes?after=0`],
        ["POST", rowsAt(id, "/query"), { ranges: true }],
        ["POST", `/api/v1/tables/${id}/download-plan`, DOWNLOAD],
        ["POST", `/api/v1/tables/${id}/download-rows`, DOWNLOAD],
      ];
      for (const [method, path, body] of ways(at.tableId)) {
        const theirs = await send(named, method, path, body);
        assert.ok(theirs.status >= 400, `${path}: ${theirs.body}`);
        for (const who of [named, plain]) {
          const res = unnamed(await send(who, method, path, body), path);
          for (const word of ["By Nora", "By nobody", at.hiddenRow, at.open])
            assert.ok(!res.body.includes(word), `${path}: ${res.body}`);
        }
      }
      // A download leaves answers out for its keeper too.
      const mineToo = await send(
        author,
        "POST",
        `/api/v1/tables/${at.tableId}/download-rows`,
        DOWNLOAD,
      );
      assert.ok(!mineToo.body.includes("By N"), mineToo.body);
      // This publication shows its reader no rows at all, so there is no count either; where one
      // does, in Public, the count leaves answers out ("no count on the way to Public" below).
      const query = await send(plain, "POST", rowsAt(at.tableId, "/query"), {});
      assert.equal(query.status, 404, query.body);
      // What a workbook's map says of a table: how many rows it has.
      assert.equal(await countOn(mate, at.tableId), 2);
      await assert.rejects(countOn(plain, at.tableId), { code: "not-found" });
    },
  );

  // table-links.mjs `resolve`, its `withoutAnswers`, and `nodeAt`, its `asDraft`.
  await t.test(
    "another table that looks into this one shows an answer to who reads this draft, and to nobody else",
    async () => {
      const at = await answered("Looked");
      const viewer = ok(
        await create(
          "table",
          "Viewer",
          `table: 1
title: Viewer
one: line
columns:
  - { key: no, label: No, type: text }
  - { key: wish, label: Wish, type: link, table: ws/${at.tableId} }
  - { key: cost, label: Cost, type: lookup, via: wish, column: zz_cost }
  - { key: twice, label: Twice, type: formula, formula: "SUM({cost}) * 2" }
rows: {"change":"contributors"}
views:
  - { id: all, name: All, kind: grid }
`,
          lent,
        ),
        201,
      ).id;
      ok(await patchRow(author, at.tableId, at.hiddenRow, { zz_cost: 4321 }));
      const [{ id: line }] = ok(
        await send(author, "POST", rowsAt(viewer), {
          rows: [{ cells: { no: "1" } }],
        }),
        201,
      ).rows;
      // Nobody links to an answer: the other table would keep its words (table-links.mjs).
      const link = await patchRow(author, viewer, line, {
        wish: { id: at.hiddenRow },
      });
      assert.equal(link.status, 400, link.body);
      assert.ok(
        link.body.includes("An answer cannot be linked to."),
        link.body,
      );
      // One that is there all the same, as a link made before the row was an answer.
      const [{ id: target }] = await all(
        "SELECT id FROM table_stores WHERE document_id=$1",
        [at.tableId],
      );
      const [{ store_id: from }] = await all(
        "SELECT store_id FROM table_rows WHERE id=$1",
        [line],
      );
      await fixture(
        [
          "UPDATE table_rows SET cells=cells || jsonb_build_object('wish', jsonb_build_array(jsonb_build_object('id', $2::text, 't', 'Typed'))) WHERE id=$1",
          [line, at.hiddenRow],
        ],
        [
          "INSERT INTO table_links(store_id,row_id,column_key,target_store_id,target_row_id) VALUES($1,$2,'wish',$3,$4)",
          [from, line, target, at.hiddenRow],
        ],
      );
      const [seen] = await pageOf(author, viewer);
      assert.equal(seen.cells.twice, 8642, JSON.stringify(seen));
      const res = unnamed(await send(guest, "GET", rowsAt(viewer)), "viewer");
      ok(res);
      for (const word of ["4321", "8642", "By nobody", at.hidden])
        assert.ok(!res.body.includes(word), res.body);
    },
  );

  // `addRows` in table-rows.mjs writes the form's id in the person's place; table-answer-author.mjs
  // `authorsFor` and `actorPart` send the form and never that id for somebody who may not open it.
  // Revert: `by` of `answerSql` in table-rows.mjs, or `actorPart` answering `{ actor: id }` always.
  await t.test(
    "a form that hides names: no path names the person, whatever happens to the answer",
    async () => {
      const at = await answered("Veiled");
      const { tableId, hiddenRow: row } = at;
      const every = async (when) => {
        for (const who of [author, mate])
          for (const [method, path, body] of [
            ["GET", rowsAt(tableId, `?ids=${row}`)],
            ["GET", rowsAt(tableId, `/${row}/changes`)],
            ["GET", rowsAt(tableId, "/deleted")],
            ["POST", rowsAt(tableId, "/query"), { ranges: true }],
            [
              "POST",
              `/api/v1/tables/${tableId}/restore`,
              { scope: "row", rowId: row, seq: 2, dryRun: true },
            ],
          ]) {
            const res = unnamed(
              await send(who, method, path, body),
              `${when}, ${method} ${path}`,
            );
            // The form's id only for who may open the form.
            if (who === mate) assert.ok(!res.body.includes(at.hidden), path);
          }
        // The live changes hold the other answer's sender, rightly: only this row's are looked at.
        const live = ok(
          await send(
            author,
            "GET",
            `/api/v1/tables/${tableId}/changes?after=0`,
          ),
        ).changes.filter(({ rowId }) => rowId === row);
        assert.ok(live.length, when);
        unnamed({ body: JSON.stringify(live), headers: {} }, `${when}, live`);
      };
      const remove = () =>
        send(mate, "DELETE", rowsAt(tableId), { rows: [{ rowId: row }] });
      const back = () =>
        send(mate, "POST", rowsAt(tableId, "/undelete"), { ids: [row] });
      await every("sent");
      const { changes } = ok(
        await send(mate, "GET", rowsAt(tableId, `/${row}/changes`)),
      );
      assert.deepEqual(
        changes.map(({ actor, through }) => [actor, through]),
        [[null, { form: null }]],
      );
      // Changed by the one who sent it, through the form: a write on the version before is told
      // through which form, not by whom.
      const [own] = ok(await fill(named, at.hidden)).answers;
      const [question] = Object.keys(own.answers);
      ok(
        await send(
          named,
          "PUT",
          `/api/v1/forms/${at.hidden}/answers/${own.id}`,
          { answers: { [question]: "Once more" } },
        ),
      );
      const clash = await send(mate, "PATCH", rowsAt(tableId), {
        rows: [{ rowId: row, version: 1, cells: { zz_wish: "No" } }],
      });
      assert.equal(clash.status, 409, clash.body);
      assert.ok(clash.body.includes("through"), clash.body);
      unnamed(clash, "clash");
      ok(await patchRow(mate, tableId, row, { zz_wish: "Changed" }));
      await every("changed");
      ok(await remove());
      await every("deleted");
      ok(unnamed(await back(), "undelete"));
      await every("undeleted");
      const [kept] = await all(
        "SELECT r.private_answer, r.created_by, f.respondent FROM table_rows r LEFT JOIN form_answers f ON f.store_id=r.store_id AND f.row_id=r.id WHERE r.id=$1",
        [row],
      );
      assert.deepEqual(kept, {
        private_answer: true,
        created_by: at.hidden,
        respondent: named.actor.id,
      });
      const [first] = ok(
        await send(mate, "GET", rowsAt(tableId, `/${row}/changes`)),
      ).changes.slice(-1);
      ok(
        unnamed(
          await send(mate, "POST", `/api/v1/tables/${tableId}/restore`, {
            scope: "row",
            rowId: row,
            seq: first.seq,
          }),
          "restore",
        ),
      );
      await every("restored");
      assert.deepEqual(wishes(await pageOf(author, tableId)), [
        "By Nora",
        "By nobody",
      ]);
      // The author finds the form by its name, and nothing of the person.
      const [{ answer: told }] = ok(
        await send(author, "GET", rowsAt(tableId, `?ids=${row}`)),
      ).rows;
      assert.deepEqual(
        [told.form, told.by],
        [{ id: at.hidden, name: "Veiled hidden" }, null],
      );
      // Over MCP the same.
      const read = await tool(author, "table", {
        verb: "read",
        table: tableId,
      });
      assert.ok(read.body.includes("Veiled hidden"), read.body);
    },
  );

  // table-rows.mjs `own_hidden` in `setRows`, `deleteRows` and `restoreRows`; its `go` lets
  // nothing through beside it. Revert: the `ownHidden(...)` check after the statement.
  await t.test(
    "who sent a hidden answer changes it under My answers alone, and a third person notices nothing",
    async () => {
      const at = await answered("Mine too");
      // `named` may now change the table's rows, and answers both forms as before.
      await w.grant(brand, named, "contributor");
      const before = await all(
        "SELECT id, version, cells FROM table_rows ORDER BY id",
      );
      const log = () =>
        all("SELECT count(*)::int AS n FROM table_row_changes").then(
          ([{ n }]) => n,
        );
      const logged = await log();
      const both = [at.shownRow, at.hiddenRow];
      for (const res of [
        await patchRow(named, at.tableId, at.hiddenRow, { zz_wish: "Mine" }),
        await send(named, "PATCH", rowsAt(at.tableId), {
          rows: both.map((rowId) => ({
            rowId,
            version: Number(before.find(({ id }) => id === rowId).version),
            cells: { zz_wish: "Mine" },
          })),
        }),
        await send(named, "DELETE", rowsAt(at.tableId), {
          rows: both.map((rowId) => ({ rowId })),
        }),
      ]) {
        assert.equal(res.status, 403, res.body);
        assert.ok(res.body.includes("under My answers"), res.body);
      }
      assert.deepEqual(
        await all("SELECT id, version, cells FROM table_rows ORDER BY id"),
        before,
      );
      assert.equal(await log(), logged, "the refusal left a change behind");
      // To them it looks like to anybody: no flag says whose it is.
      const ofHidden = async (who) =>
        (await pageOf(who, at.tableId)).find(({ id }) => id === at.hiddenRow);
      assert.deepEqual(await ofHidden(named), await ofHidden(mate));
      // `mate` changes the same row; who sent it sees that it was changed, and not by whom.
      ok(await patchRow(mate, at.tableId, at.hiddenRow, { zz_wish: "Edited" }));
      const [edited] = ok(await fill(named, at.hidden)).answers;
      assert.ok(Object.values(edited.answers).includes("Edited"));
      const listed = await send(named, "GET", "/api/v1/me/answers");
      const item = ok(listed)
        .tables.flatMap(({ answers }) => answers)
        .find(({ rowId }) => rowId === at.hiddenRow);
      assert.equal(item?.changed, true, listed.body);
      assert.ok(!listed.body.includes(mate.actor.id), listed.body);
    },
  );

  // ---- their counts on the way to Public ------------------------------------------------------

  // table-publishing.mjs, each alone: `unseenSql` in `rowsIn` (the plan, 3 in place of 1), in
  // `factsOf` (the source in the plan of `viewer`) and in `requested` (the request's rows), and the
  // condition on `PRIVATE_KEY` in `requested` (`rowsChanged`).
  await t.test(
    "no count on the way to Public has a private answer in it, alone or in a workbook",
    async () => {
      const ada = await w.employee("Ada Counts", [w.adminGroup]);
      const { children } = await folders.ensurePublicArea({
        actor: ada.actor,
        requestId: randomUUID(),
      });
      const submit = async (id, rows) =>
        send(author, "POST", "/api/v1/proposals", {
          targetFolderId: Object.values(children)[0].id,
          submittedDocumentId: id,
          submittedRevisionId: (await head(id)).headRevisionId,
          expectedPublicationId: null,
          summary: "For everyone",
          rows,
        });
      const planned = async (id) =>
        ok(await send(author, "GET", `/api/v1/tables/${id}/publish-plan`));
      /** What the request says to its author and to the approver, who read the same. */
      const counts = async (proposal) => {
        const path = `/api/v1/proposals/${proposal.id}/table`;
        const [one, two] = [
          ok(await send(author, "GET", path)).table,
          ok(await send(ada, "GET", path)).table,
        ];
        assert.deepEqual(one, two);
        return [two.rowCount, two.rowsChanged];
      };
      const approve = async (proposal) => {
        const res = await w.approve(ada, proposal);
        assert.ok([200, 201].includes(res.status), res.body);
      };
      const shownAs = async (id) =>
        (await all("SELECT published_as FROM documents WHERE id=$1", [id]))[0]
          .published_as;
      /** One ordinary row in the table, and two forms on it: one shows who answered, one does not. */
      const asked = async (tableId, title) => {
        const [{ id: row }] = ok(
          await send(author, "POST", rowsAt(tableId), {
            rows: [{ cells: { zz_wish: "Ordinary" } }],
          }),
          201,
        ).rows;
        const forms = [];
        for (const [name, extra] of [
          [`${title} open`, ""],
          [`${title} hidden`, HIDDEN],
        ]) {
          const text = formText(name, tableId, extra);
          const { id } = ok(await create("form", name, text, mine), 201);
          await nameOn(id, named);
          await fixture(formOut(id, tableId, { text }));
          forms.push(id);
        }
        return { tableId, row, forms };
      };
      /** An answer through each form; the ids of their rows. */
      const answerBoth = async ({ tableId, forms }) => {
        const before = new Set((await rowsOf(tableId)).map(({ id }) => id));
        for (const id of forms)
          ok(await answer(named, id, { [await wishOf(id)]: "Private" }), 201);
        const added = (await rowsOf(tableId))
          .map(({ id }) => id)
          .filter((id) => !before.has(id));
        assert.equal(added.length, 2);
        return added;
      };
      const erased = async (tableId, rowIds) =>
        ok(
          await send(author, "DELETE", rowsAt(tableId), {
            rows: rowIds.map((rowId) => ({ rowId })),
          }),
        );
      const book = async (title) => {
        const made = ok(
          await send(author, "POST", "/api/v1/workbooks", {
            folderId: mine,
            yaml: `workbook: 1\ntitle: ${title}\n`,
            rows: "empty",
            tables: ["Asked", "Beside"].map((key) => ({
              key: key.toLowerCase(),
              yaml: TABLE_TEXT.replace("Zzledger", key),
            })),
          }),
          201,
        );
        const table = (key) => made.tables.find((one) => one.key === key).id;
        ok(
          await send(author, "POST", rowsAt(table("beside")), {
            rows: [{ cells: { zz_wish: "Beside" } }],
          }),
          201,
        );
        return { sent: made.document.id, tableId: table("asked") };
      };
      /** What is sent, the table in it that is asked, and how many ordinary rows there are in all. */
      const ways = [
        async (title) => {
          const tableId = await newTable();
          return { sent: tableId, tableId, n: 1, title };
        },
        async (title) => ({ ...(await book(title)), n: 2, title }),
      ];

      for (const [i, make] of ways.entries()) {
        // A fixed copy: the answers are there before it is sent.
        const copied = await make(`Copied ${i}`);
        const one = await asked(copied.tableId, copied.title);
        await answerBoth(one);
        const plan = await planned(copied.sent);
        assert.deepEqual([plan.rowCount, plan.privateAnswers], [copied.n, 2]);
        const refused = await submit(copied.sent, "move");
        assert.equal(refused.status, 422, refused.body);
        assert.ok(refused.body.includes("holds-private-answers"), refused.body);
        // Who sends it is shown the answers in the draft, so they read how many.
        assert.ok(refused.body.includes("2 private answers"), refused.body);
        const copy = ok(await submit(copied.sent, "copy"), 201);
        assert.deepEqual(await counts(copy), [copied.n, 0]);
        await approve(copy);
        assert.deepEqual(await counts(copy), [copied.n, 0]);
        const there = await shownAs(copied.tableId);
        assert.deepEqual(wishes(await pageOf(plain, there)), ["Ordinary"]);

        // The table itself: answers arrive, change and go while the request waits.
        const moved = await make(`Moved ${i}`);
        const two = await asked(moved.tableId, moved.title);
        const move = ok(await submit(moved.sent, "move"), 201);
        assert.deepEqual(await counts(move), [moved.n, 0]);
        const answers = await answerBoth(two);
        assert.deepEqual(await counts(move), [moved.n, 0], "added");
        for (const rowId of answers)
          ok(
            await patchRow(author, two.tableId, rowId, { zz_wish: "Changed" }),
          );
        assert.deepEqual(await counts(move), [moved.n, 0], "changed");
        // A row that is no answer counts as before.
        ok(await patchRow(author, two.tableId, two.row, { zz_cost: 7 }));
        assert.deepEqual(await counts(move), [moved.n, 1]);
        const held = await w.approve(ada, move);
        assert.equal(held.status, 422, held.body);
        assert.ok(held.body.includes("holds-private-answers"), held.body);
        // Who approves does not.
        assert.ok(
          held.body.includes(" holds private answers from forms."),
          held.body,
        );
        // The request's own title was handed on.
        assert.ok(!held.body.includes("This table holds"), held.body);
        await erased(two.tableId, answers);
        assert.deepEqual(await counts(move), [moved.n, 1], "deleted");
        await approve(move);
        const place = await shownAs(two.tableId);
        assert.deepEqual(wishes(await pageOf(plain, place)), ["Ordinary"]);
        // The rows are in Public now, and an answer sent there later is a row like any other.
        const [rows, changed] = await counts(move);
        assert.equal(rows, moved.n);
        await answerBoth({ ...two, tableId: place });
        assert.deepEqual(
          await counts(move),
          [moved.n + 2, changed + 2],
          "in Public",
        );
        assert.deepEqual(wishes(await pageOf(plain, place)).sort(), [
          "Ordinary",
          "Private",
          "Private",
        ]);
      }

      // A table that moved without ever having had a row. An answer that comes while the document
      // in Public is in the Trash goes to the draft's readers alone, and stays theirs once it is
      // back. Red with `movedSql` (table-answer-scope.mjs) as `history_from<>0`.
      const bare = await newTable();
      const text = formText("Bare", bare);
      const form = ok(await create("form", "Bare", text, mine), 201).id;
      await nameOn(form, named);
      await fixture(formOut(form, bare, { text }));
      await approve(ok(await submit(bare, "move"), 201));
      const there = await shownAs(bare);
      const [moved] = await all(
        "SELECT history_from::int AS at FROM table_stores WHERE document_id=$1",
        [there],
      );
      assert.equal(moved?.at, 0, "an empty store moved");
      await toTrash(there, ada);
      ok(await answer(named, form, { [await wishOf(form)]: "Private" }), 201);
      await fromTrash(there, ada);
      for (const who of [ada, plain, author]) {
        assert.deepEqual(wishes(await pageOf(who, there)), [], who.actor.id);
        const query = ok(await send(who, "POST", rowsAt(there, "/query"), {}));
        assert.equal(query.count, 0, who.actor.id);
        // Red for each with `st.row_count` alone in `overview` (table-row-services.mjs).
        assert.equal(await countOn(who, there), 0, who.actor.id);
      }
      assert.equal(await countOn(author, bare), 1);
      assert.deepEqual(wishes(await pageOf(author, bare)), ["Private"]);
      // Nor is who keeps it there told how many, and nothing stops a change of it.
      const keeper = ok(
        await send(ada, "GET", `/api/v1/tables/${there}/publish-plan`),
      );
      assert.equal(keeper.privateAnswers, 0);
      // A next version is sent and approved with that answer in it: the rows are in Public
      // already, so none moves, and the answer stays as private there as it was. Red, each alone
      // in table-publishing.mjs: the plan (1 for 0) with `target?.id === d.id` for `rowsStay(…)`
      // in `answersInPlan`, the send (422) with `target?.id !== d.id` for `!rowsStay(…)` in
      // `takeTable`. What each person reads after it: with `movedSql` as `history_from<>0`.
      await w.save(
        author,
        bare,
        TABLE_TEXT.replace("label: Size", "label: Fit"),
      );
      const next = await planned(bare);
      assert.deepEqual([next.ways, next.privateAnswers], [["move"], 0]);
      const publicationOf = async () =>
        (
          await all("SELECT publication_id FROM documents WHERE id=$1", [there])
        )[0].publication_id;
      const before = await publicationOf();
      await approve(
        ok(
          await send(author, "POST", "/api/v1/proposals", {
            targetDocumentId: there,
            submittedDocumentId: bare,
            submittedRevisionId: (await head(bare)).headRevisionId,
            expectedPublicationId: before,
            summary: "The next version",
            rows: "move",
          }),
          201,
        ),
      );
      assert.notEqual(await publicationOf(), before, "it is published");
      assert.deepEqual(
        await all(
          "SELECT r.private_answer FROM table_rows r JOIN table_stores s ON s.id=r.store_id WHERE s.document_id=$1",
          [there],
        ),
        [{ private_answer: true }],
      );
      for (const who of [ada, plain, author])
        assert.deepEqual(wishes(await pageOf(who, there)), [], who.actor.id);
      assert.deepEqual(wishes(await pageOf(author, bare)), ["Private"]);
      // A download names the number only to who is shown the answer: red for ada with `Number(n)`
      // alone at the end of `privateAnswers` in table-downloads.mjs.
      const leftOut = async (who, id) =>
        ok(
          await send(who, "POST", `/api/v1/tables/${id}/download-plan`, {
            format: "xlsx",
            columns: "all",
            audience: "internal",
          }),
        ).tables[0].privateAnswers;
      assert.equal(await leftOut(ada, there), 0);
      assert.equal(await leftOut(author, bare), 1);

      // A table that looks into one with answers: how many rows that one has.
      const source = await asked(await newTable(), "Source");
      await answerBoth(source);
      const viewer = ok(
        await create(
          "table",
          "Source viewer",
          `table: 1
title: Source viewer
one: line
columns:
  - { key: no, label: No, type: text }
  - { key: wish, label: Wish, type: link, table: ws/${source.tableId} }
rows: {"change":"contributors"}
views:
  - { id: all, name: All, kind: grid }
`,
          mine,
        ),
        201,
      ).id;
      ok(
        await send(author, "POST", rowsAt(viewer), {
          rows: [{ cells: { no: "1", wish: { id: source.row } } }],
        }),
        201,
      );
      const { sources } = await planned(viewer);
      assert.deepEqual(
        sources.map(({ documentId, rowCount }) => [documentId, rowCount]),
        [[source.tableId, 1]],
      );
    },
  );
});
