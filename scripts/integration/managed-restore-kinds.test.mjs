import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { stringify } from "yaml";
import { BACKUP_MANIFEST_NAME } from "../../server/managed/backup-export-services.mjs";
import { KIND_COVERAGE } from "../../server/managed/content-coverage.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import { CORPORATE_THEME } from "../../src/themes/corporate/corporate-theme.mjs";
import { PLAIN_DOCUMENT_DESIGN } from "../../src/themes/corporate/document-designs.mjs";
import { runTableRowsDump } from "../backup-table-rows.mjs";
import { withRestoreWorld } from "./helpers/restore-world.mjs";

const sha = (b) => `sha256:${createHash("sha256").update(b).digest("hex")}`;
const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

// DG-572: every kind of content comes back from the nightly backup with its own text, place, owner
// and visibility, and what one person alone could read before is still read by that person alone.
test("a restore brings back every kind of content, readable by the same people", () =>
  withRestoreWorld(async (world) => {
    const {
      client,
      settings,
      members,
      administrators,
      person,
      userGrant,
      folder,
      personalRoot,
      yaml,
      create,
      edit,
      lose,
      exportBackup,
      cli,
      temp,
      tenantId,
      runtimeUrl,
    } = world;
    const operator = await person("Operator", [members, administrators]),
      carol = await person("Carol"),
      bob = await person("Bob"),
      erin = await person("Erin"),
      people = { operator, carol, bob, erin };
    const reads = createManagedReadServices(settings);
    const readers = async (documentId) => {
      const out = [];
      for (const [name, actor] of Object.entries(people))
        try {
          await reads.authoringDocument({ actor, documentId });
          out.push(name);
        } catch (error) {
          if (!["not-found", "forbidden"].includes(error?.code)) throw error;
        }
      return out;
    };
    const TEAM = ["operator", "carol", "bob"];
    const platform = await folder("Platform", carol, {
      grants: [
        userGrant(operator, "contributor"),
        userGrant(bob, "contributor"),
      ],
    });
    const carolPersonal = await personalRoot(carol);
    const notes = await folder("Notes", carol, { parentId: carolPersonal.id });

    // An image object as the upload path stores it. The object itself is not lost here.
    const picture = randomBytes(64),
      imageId = randomUUID(),
      objectKey = `image/${randomUUID()}`;
    await client.query(
      "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status) VALUES($1,$2,$3,$4,'image/png','validated')",
      [imageId, objectKey, sha(picture), picture.length],
    );
    await client.query(
      "INSERT INTO asset_bytes(object_key,bytes) VALUES($1,$2)",
      [objectKey, picture],
    );
    // The story template the stories name: published, and not lost. Publications come back with
    // the review history, so a story whose template is gone as well is its owner's draft.
    const dora = await person("Dora"),
      brand = await folder("Brand", dora, {
        grants: [
          userGrant(operator, "reader"),
          userGrant(bob, "contributor"),
          userGrant(carol, "reader"),
        ],
      }),
      { value: template } = await createContentServices(
        settings,
      ).createTemplate({
        actor: bob,
        folderId: brand.id,
        title: "Corporate",
        manifest: await read(
          "../../tests/fixtures/design/corporate.story-template.yaml",
        ),
        requestId: randomUUID(),
      }),
      reviews = createReviewServices(settings),
      { id: proposalId } = await reviews.submit({
        actor: bob,
        input: {
          targetDocumentId: template.id,
          submittedDocumentId: template.id,
          submittedRevisionId: template.headRevisionId,
          expectedPublicationId: null,
          summary: "Share it.",
        },
        requestId: randomUUID(),
      });
    await reviews.approve({
      actor: dora,
      proposalId,
      input: {
        expectedPublicationId: null,
        submittedRevisionId: template.headRevisionId,
        comment: "Approved.",
      },
      ifMatch: (await reviews.proposal({ actor: dora, proposalId })).etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
    const chart = `${CHART_STARTERS["chart-only"].trimEnd()}\n`;
    const board = await read("../tests/fixtures/whiteboards/wb-small.yaml");
    const story = (body, scenes = "") =>
      `---\nkind: customer-pitch\ntemplate: corporate\ntitle: "A story"\ncustomer: ""\n${scenes}---\n\n--- {#s-a}\n# A\n\n${body}\n`;
    const profile = (name, related = []) =>
      stringify({
        name,
        slug: name.toLowerCase(),
        ...(related.length ? { related: related.map((id) => `ws/${id}`) } : {}),
      });
    const project = (name, related) =>
      `${profile(name, related)}type: software\nstage: planning\nowner:\n  subject: ${carol.id}\n`;
    /** key: { d, kind, who reads it } */
    const docs = {};
    const KINDS = {
      diagram: { text: (t) => yaml(t) },
      component: { text: (t) => yaml(t) },
      doc: { text: (t) => `# ${t}\n` },
      "catalog-entry": {
        text: () => "{}\n",
        extra: {
          catalogSource: {
            format: "atlas-catalog-v1",
            role: "vendor",
            vendor: "aws",
          },
        },
      },
      image: {
        text: (t) =>
          `asset: ${sha(picture)}\ntitle: ${t}\nalt: Boxes and arrows\n`,
        extra: { assetIds: [imageId] },
      },
      story: { text: (t) => story(t) },
      "story-template": {
        text: () =>
          read("../../tests/fixtures/design/corporate.story-template.yaml"),
      },
      theme: { text: () => stringify(CORPORATE_THEME) },
      "document-design": { text: () => stringify(PLAIN_DOCUMENT_DESIGN) },
      // DG-547: the generic create refuses a package (the server makes it), so it is stored as
      // its backfill would; its versions and proposals: managed-restore-history.
      "design-package": {
        text: () =>
          stringify({
            package: "sample",
            label: "Sample",
            version: "1.0.0",
            theme: "corporate",
            "theme-version": "1.0.0",
          }),
      },
      whiteboard: { text: () => board },
      chart: { text: () => chart },
      // DG-594: its rows come from the nightly row dump, below.
      table: {
        text: (t) =>
          `table: 1\ntitle: ${t}\none: order\ncolumns:\n  - { key: no, label: Order, type: text }\n  - { key: days, label: Days, type: number }\nrows: { change: contributors }\nviews:\n  - { id: all, name: All orders, kind: grid }\n`,
      },
      // DG-587: its own text; one with tables is below.
      workbook: {
        text: (t) =>
          `workbook: 1\ntitle: ${t}\nabout: Who delivers what\nlists:\n  status: { options: [Open, Paid] }\n`,
      },
      // DG-590: it names the team's table, which bob and carol may both change and which is lost
      // and restored with it.
      form: {
        text: (t) =>
          `form: 1\ntitle: ${t}\ntable: ws/${docs["table: team"].id}\nquestions: [no, days]\n`,
      },
      project: { text: (t) => project(t), personalOnly: true },
      product: { text: (t) => profile(t), personalOnly: true },
    };
    assert.deepEqual(
      Object.keys(KINDS).sort(),
      Object.keys(KIND_COVERAGE)
        .filter((kind) => KIND_COVERAGE[kind].restore === "restored")
        .sort(),
      "a new kind needs its sample here",
    );

    const put = async (key, expected, ...args) => {
      const d = await create(...args);
      docs[key] = { id: d.id, expected };
      return d;
    };
    let n = 0;
    for (const [kind, { text, extra = {}, personalOnly }] of Object.entries(
      KINDS,
    )) {
      const title = `Sample${(n += 1)}`;
      const body = await text(title);
      // A folder holds one project or product file.
      const own = async (name) =>
        personalOnly
          ? folder(`${title} ${name}`, carol, { parentId: carolPersonal.id })
          : notes;
      if (!personalOnly) {
        await put(`${kind}: team`, TEAM, bob, platform, title, body, {
          ...extra,
          kind,
        });
        await put(`${kind}: team draft`, ["bob"], bob, platform, title, body, {
          ...extra,
          kind,
          visibility: "private",
        });
      }
      await put(
        `${kind}: personal`,
        ["carol"],
        carol,
        await own("shared"),
        title,
        body,
        { ...extra, kind },
      );
      await put(
        `${kind}: personal draft`,
        ["carol"],
        carol,
        await own("draft"),
        title,
        body,
        { ...extra, kind, visibility: "private" },
      );
    }

    // --- Files that name each other, put into the backup after what names them. ---
    const withChart = async (
      kind,
      key,
      who,
      f,
      expected,
      textOf,
      extra = {},
    ) => {
      const parent = await put(key, expected, who, f, key, textOf(null), {
        ...extra,
        kind,
      });
      const c = await put(`${key}: chart`, expected, who, f, "Own", chart, {
        ...extra,
        kind: "chart",
        parentDocumentId: parent.id,
      });
      await edit(parent, who, textOf(c.id));
      docs[key].refers = true;
      docs[`${key}: chart`].parent = key;
    };
    const placed = (id) => (id ? `::chart-asset{ref=ws/${id}}` : "Nothing yet");
    const docText = (id) => `# Report\n\n${placed(id)}\n`;
    const boardText = (id) =>
      id === null
        ? board
        : board.replace(
            "\nareas:\n",
            () =>
              `\n  - { id: p-chart, type: placement, asset: ${id}, resolution: live, box: { x: 0, y: 600, w: 300, h: 200 } }\nareas:\n`,
          );
    await withChart("doc", "report", bob, platform, TEAM, docText);
    await withChart("doc", "report draft", bob, platform, ["bob"], docText, {
      visibility: "private",
    });
    await withChart("doc", "own report", carol, notes, ["carol"], docText);
    await withChart("story", "deck", bob, platform, TEAM, (id) =>
      story(placed(id)),
    );
    await withChart("whiteboard", "board", bob, platform, TEAM, boardText);

    // DG-587: a workbook's tables come back in it, in their order.
    const book = await put(
      "book",
      TEAM,
      bob,
      platform,
      "Orders and suppliers",
      KINDS.workbook.text("Orders and suppliers"),
      { kind: "workbook" },
    );
    for (const title of ["Zulu", "Alpha", "Mike"])
      await put(
        `table: ${title} in the book`,
        TEAM,
        bob,
        platform,
        title,
        KINDS.table.text(title),
        { kind: "table", parentDocumentId: book.id },
      );

    // Two projects that name each other, and the pages one of them names.
    const alpha = randomUUID(),
      beta = randomUUID();
    await put(
      "alpha",
      ["carol"],
      carol,
      await folder("Alpha", carol, { parentId: carolPersonal.id }),
      "Alpha",
      project("Alpha", [beta, docs["report"].id]),
      { id: alpha, kind: "project" },
    );
    await put(
      "beta",
      ["carol"],
      carol,
      await folder("Beta", carol, { parentId: carolPersonal.id }),
      "Beta",
      project("Beta", [alpha]),
      { id: beta, kind: "project" },
    );
    // A diagram with a catalog part and another diagram, and a page and a story that show it.
    const base = await put(
      "base",
      TEAM,
      bob,
      platform,
      "Base",
      yaml("Base"),
      {},
    );
    const system = await put(
      "system",
      TEAM,
      bob,
      platform,
      "A system",
      `diagram: "1"\ntitle: A system\nnodes:\n  - id: store\n    ref: catalog/aws/storage/simple-storage-service\n  - id: base\n    ref: ws/${base.id}\nedges: []\n`,
      {},
    );
    const page = await put(
      "page",
      TEAM,
      bob,
      platform,
      "A page",
      `# Page\n\n::diagram{ref=ws/${system.id}}\n`,
      { kind: "doc" },
    );
    await put(
      "host",
      TEAM,
      bob,
      platform,
      "A host",
      `# Host\n\n::include{ref=ws/${page.id}}\n`,
      { kind: "doc" },
    );

    for (const [key, d] of Object.entries(docs))
      assert.deepEqual(await readers(d.id), d.expected, `${key} before`);
    const state = async () =>
      Object.fromEntries(
        (
          await client.query(
            `SELECT d.id, d.kind, d.title, d.folder_id, d.owner_id, d.visibility, d.parent_document_id, d.position,
               r.content_hash, r.valid, r.whiteboard_placements, f.actor_id AS author_id,
               (SELECT json_agg(json_build_array(e.role, e.target_document_id, e.kind, e.source_object_id) ORDER BY e.target_document_id, e.source_object_id)
                  FROM reference_edges e WHERE e.source_document_id=d.id) AS used_in,
               (SELECT row_to_json(s) FROM (SELECT format, role, vendor FROM catalog_source_descriptors c WHERE c.document_id=d.id) s) AS catalog_source,
               (SELECT count(*)::int FROM revision_dependencies p WHERE p.revision_id=r.id) AS pins
             FROM documents d JOIN revisions r ON r.id=d.head_revision_id
             JOIN revisions f ON f.document_id=d.id AND f.parent_revision_id IS NULL
            WHERE d.id=ANY($1::uuid[])`,
            [Object.values(docs).map((d) => d.id)],
          )
        ).rows.map(({ id, ...row }) => [id, row]),
      );
    const before = await state();
    assert.deepEqual(
      ["Zulu", "Alpha", "Mike"].map(
        (t) => before[docs[`table: ${t} in the book`].id].position,
      ),
      [0, 1, 2],
    );
    const backup = await exportBackup("backup");

    // DG-594: the team table has rows, a link and a change log in the row
    // store, which the nightly row dump carries outside the git backup.
    const teamTable = docs["table: team"].id,
      storeId = randomUUID(),
      rowIds = [randomUUID(), randomUUID(), randomUUID()],
      formId = randomUUID();
    await client.query(
      "INSERT INTO table_stores(id, tenant_id, document_id) VALUES ($1,$2,$3)",
      [storeId, tenantId, teamTable],
    );
    // DG-590: the last two are answers of a form that hides names, and no entry says whose.
    for (const [i, rowId] of rowIds.entries()) {
      await client.query(
        "INSERT INTO table_rows(store_id, id, position, cells, created_by, updated_by, via_form, private_answer) VALUES ($1,$2,$3,$4,$5,$5,$6,$7)",
        [
          storeId,
          rowId,
          i + 1,
          { no: `A-${i + 1}`, days: i },
          i ? formId : bob.id,
          i ? formId : null,
          i > 0,
        ],
      );
      await client.query(
        "INSERT INTO table_row_changes(store_id, seq, row_id, actor, via, after) VALUES ($1,$2,$3,$4,'browser',$5)",
        [
          storeId,
          i + 1,
          rowId,
          bob.id,
          // DG-593: only the last change says which of its cells were people.
          { no: `A-${i + 1}`, days: i, ...(i === 2 ? { "@person": {} } : {}) },
        ],
      );
    }
    await client.query(
      "INSERT INTO table_links(store_id, row_id, column_key, target_store_id, target_row_id) VALUES ($1,$2,'next',$1,$3)",
      [storeId, rowIds[0], rowIds[1]],
    );
    await client.query(
      "UPDATE table_stores s SET row_count=3, change_seq=3, tail=3, bytes=(SELECT sum(octet_length(r.cells::text)) FROM table_rows r WHERE r.store_id=s.id) WHERE id=$1",
      [storeId],
    );
    // DG-593: the copy a publication shows has no document of its own. It still holds a row the
    // table has lost before the dump, which must not come back.
    const copyId = randomUUID(),
      lostRow = randomUUID();
    await client.query(
      "INSERT INTO table_stores(id, tenant_id, kind, shown_in, source_store_id, proposal_id, history_from) VALUES ($1,$2,'copy',$3,$4,$5,3)",
      [copyId, tenantId, teamTable, storeId, randomUUID()],
    );
    for (const [i, rowId] of [...rowIds, lostRow].entries())
      await client.query(
        "INSERT INTO table_rows(store_id, id, position, cells, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$5)",
        [copyId, rowId, i + 1, { no: `A-${i + 1}`, days: i }, bob.id],
      );
    await client.query(
      "UPDATE table_stores s SET row_count=4, tail=4, bytes=(SELECT sum(octet_length(r.cells::text)) FROM table_rows r WHERE r.store_id=s.id) WHERE id=$1",
      [copyId],
    );
    const copyRows = async () =>
      (
        await client.query(
          "SELECT id FROM table_rows WHERE store_id=$1 ORDER BY position",
          [copyId],
        )
      ).rows.map((r) => r.id);
    const rowStore = async () => ({
      store: (
        await client.query(
          "SELECT id, row_count::int, change_seq::int, bytes::int, tail::int FROM table_stores WHERE document_id=$1",
          [teamTable],
        )
      ).rows,
      rows: (
        await client.query(
          "SELECT r.id, r.position::int, r.cells, r.created_by FROM table_rows r JOIN table_stores s ON s.id=r.store_id WHERE s.document_id=$1 ORDER BY r.position",
          [teamTable],
        )
      ).rows,
      changes: (
        await client.query(
          "SELECT c.seq::int, c.row_id, c.after FROM table_row_changes c JOIN table_stores s ON s.id=c.store_id WHERE s.document_id=$1 ORDER BY c.seq",
          [teamTable],
        )
      ).rows,
      links: (
        await client.query(
          "SELECT l.row_id, l.target_row_id FROM table_links l JOIN table_stores s ON s.id=l.store_id WHERE s.document_id=$1",
          [teamTable],
        )
      ).rows,
    });
    const rowsBefore = await rowStore();
    assert.equal(rowsBefore.rows.length, 3);
    const rowsDir = join(temp, "rows");
    await mkdir(rowsDir, { mode: 0o700 });
    const dumped = await runTableRowsDump({
      argv: ["--out-dir", rowsDir],
      env: {
        ATLAS_BACKUP_DATABASE_URL: runtimeUrl,
        ATLAS_BACKUP_DATABASE_TLS: "disable",
        ATLAS_BACKUP_TENANT_ID: tenantId,
      },
    });
    assert.deepEqual(
      [dumped.stores, dumped.rows, dumped.links, dumped.changes],
      [2, 7, 1, 3],
    );
    const dump = join(rowsDir, dumped.file);
    const manifest = JSON.parse(
      await readFile(join(backup, BACKUP_MANIFEST_NAME), "utf8"),
    );
    // The published template is the one document that was not lost.
    assert.equal(manifest.items.length, Object.keys(docs).length + 1);
    await lose(Object.values(docs));
    assert.deepEqual(await state(), {});
    assert.deepEqual((await rowStore()).store, []);

    // A selection with tables names the row dump, or says it wants them empty.
    await assert.rejects(cli(operator, ["--all"], backup), {
      code: "table-rows-required",
    });
    const rowsFrom = ["--table-rows", dump];
    const preview = await cli(operator, ["--all", ...rowsFrom], backup);
    const nameOf = (id) =>
      id === template.id
        ? "the kept template"
        : (Object.entries(docs).find(([, d]) => d.id === id)?.[0] ?? id);
    const rows = (report) =>
      report.items.map((i) => ({
        name: nameOf(i.sourceDocumentId),
        action: i.action,
        reason: i.reason,
        disposition: i.disposition,
        result: i.result,
        code: i.code,
      }));
    assert.deepEqual(
      rows(preview)
        .filter(
          (r) =>
            r.action !== "create" || r.disposition !== "original-visibility",
        )
        .map(({ name, action }) => ({ name, action })),
      [{ name: "the kept template", action: "skip-identical" }],
      "everything is planned to come back as it was",
    );
    const tableKeys = Object.keys(docs).filter((k) => k.startsWith("table: "));
    const tableRows = (report) =>
      Object.fromEntries(
        report.tableRows.tables.map((t) => [
          nameOf(t.sourceDocumentId),
          [t.result ?? null, t.rows],
        ]),
      );
    assert.deepEqual(
      tableRows(preview),
      Object.fromEntries(
        tableKeys.map((k) => [k, [null, k === "table: team" ? 3 : 0]]),
      ),
      "the preview names each table's rows in the dump",
    );
    // The published copy in the dump: red with `table-rows-dump-invalid` when readTableRowsDump
    // asks every store for a documentId. The number: red without the call of
    // countWithoutAuthorAhead in previewTableRows, or of countWithoutAuthor in applyTableRowsDump.
    assert.equal(preview.tableRows.answersWithoutAuthor, 2);
    assert.deepEqual((await rowStore()).store, [], "a preview writes no row");
    assert.deepEqual(await copyRows(), []);
    const applied = await cli(
      operator,
      ["--all", ...rowsFrom, "--apply", "--expect-plan", preview.planDigest],
      backup,
    );
    // The team table came back with its rows, its link and its change log.
    assert.equal(applied.tableRows.result, "applied");
    assert.deepEqual(
      tableRows(applied),
      Object.fromEntries(
        tableKeys.map((k) =>
          k === "table: team" ? [k, ["restored", 3]] : [k, ["no-rows", 0]],
        ),
      ),
    );
    assert.deepEqual(applied.tableRows.restored, {
      stores: 2,
      rows: 6,
      links: 1,
      changes: 3,
      answers: 0,
    });
    assert.equal(
      applied.tableRows.answersWithoutAuthor,
      preview.tableRows.answersWithoutAuthor,
      "the restore finds the number the preview said",
    );
    // Red without the call of dropLeftRows in applyTableRowsDump.
    assert.deepEqual(applied.tableRows.copies, [
      { storeId: copyId, leftOut: 1, undecided: 0 },
    ]);
    assert.deepEqual(await copyRows(), rowIds);
    // DG-593: a change without the mark of Person columns comes back as not known, a marked one
    // as it was. Red without the CASE in the INSERT of public.table_row_changes.
    assert.deepEqual(
      rowsBefore.changes.map(({ after }) => after["@person"]),
      [undefined, undefined, {}],
    );
    assert.deepEqual(
      await rowStore(),
      {
        ...rowsBefore,
        changes: rowsBefore.changes.map((change) => ({
          ...change,
          after: { "@person": null, ...change.after },
        })),
      },
      "the rows as they were",
    );
    assert.deepEqual(
      rows(applied)
        .filter((r) => r.result !== "created")
        .map(({ name, action }) => ({ name, action })),
      [{ name: "the kept template", action: "skip-identical" }],
      "everything came back",
    );
    const after = await state();
    for (const [key, d] of Object.entries(docs)) {
      const { pins: _, valid, used_in: uses, ...now } = after[d.id] ?? {},
        { pins: _p, valid: _v, used_in: used, ...was } = before[d.id];
      assert.deepEqual(now, was, `${key} as it was`);
      assert.equal(valid, true, `${key} checks`);
      // The samples are written without pins, so only a board is in the index before the loss.
      for (const row of used ?? [])
        assert.ok(
          uses?.some((u) => JSON.stringify(u) === JSON.stringify(row)),
          `${key} keeps ${JSON.stringify(row)}`,
        );
      if (d.refers)
        assert.ok(
          uses?.some(([, to]) => to === docs[`${key}: chart`].id),
          `${key} keeps its references`,
        );
      assert.deepEqual(await readers(d.id), d.expected, `${key} after`);
    }
    for (const key of ["alpha", "beta", "system", "page", "host"])
      assert.ok(after[docs[key].id].pins > 0, `${key} keeps its references`);
    // Nothing is left to do: a second run writes nothing.
    const again = await cli(operator, ["--all", ...rowsFrom], backup);
    assert.deepEqual(
      rows(again).filter((r) => r.action !== "skip-identical"),
      [],
    );
  }));
