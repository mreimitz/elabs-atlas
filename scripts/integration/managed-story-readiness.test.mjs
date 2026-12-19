import { personalFolders } from "./personal-folders.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { createStoryResolution } from "../../server/managed/story-resolution.mjs";
import {
  READINESS_CLASSES,
  createStoryReadiness,
} from "../../server/managed/story-readiness.mjs";
import {
  failure,
  initializeResponse,
  requestPath,
} from "../../server/managed/http.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  storyReadinessAdapter,
  storyReadinessRoutes,
} from "../../server/managed/routes/story-readiness.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { findStarterContent, noPackContent } from "./helpers/active-pack.mjs";

// The `corporate` story template the stories name: the active pack's starter
// template (null when the pack seeds none, and the case skips).
const CORPORATE_TEMPLATE = findStarterContent(
  "templates/corporate.story-template.yaml",
);

/**
 * DG-295 on PostgreSQL: the story readiness report through GET
 * /api/v1/stories/{documentId}/readiness over the real policy, store and resolver.
 *
 * - Criterion 1: the fixture story (tests/fixtures/stories/readiness/every-class.md) yields
 *   one row per problem class on the route that holds it, each with its scene position and a
 *   fix, and a clean route (and a clean story) reports ready on this device. Its classes come
 *   from real documents: a published diagram moved to the trash (unavailable), a diagram in a
 *   folder the second reader may not read (restricted), a demo whose site refuses framing (a
 *   stubbed link-info, the one network seam), a video without a poster (media missing), an
 *   empty owned section on a named route (unreachable), a shared section whose library was
 *   republished after the story pinned it (source changed) and an instance past the embed
 *   budget (over budget).
 * - Criterion 3: Bob, who reads the story but not the secret diagram, sees the restricted row
 *   and the response carries neither the diagram's title nor its id (nor the scene id).
 * - Criterion 4: three checks leave every table's row count unchanged.
 * - The uniform 404 for an outsider and an unknown id.
 * - DG-613: a linked scene and a whole linked route of another story whose source is
 *   republished are Source changed rows (informational); a linked scene its source removed is
 *   Unavailable (`missing`), never Unreachable.
 * - Criterion 9: the report for the RS-26 study 8 story
 *   (tests/fixtures/stories/synthetic-large-story.json) has a median of at most 250 ms over
 *   five runs (lead decision 2026-12-19).
 */
const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const opaque = () => randomBytes(32).toString("base64url");
/** Criterion 9: the study 8 story's report, median of five runs (lead decision 2026-12-19). */
const READINESS_BUDGET_MS = 250;
const sha = (value) => createHash("sha256").update(value).digest("hex");
const STORIES = new URL("../../tests/fixtures/stories/", import.meta.url);
const fixture = (file) => readFileSync(new URL(file, STORIES), "utf8");

test("the story readiness report on PostgreSQL", async (t) => {
  if (!CORPORATE_TEMPLATE)
    return t.skip(noPackContent("story template `corporate`"));
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_story_readiness_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    FRESH_MIGRATION,
  );
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const rows = new pg.Client({ connectionString: url.href });
  await rows.connect();
  t.after(async () => {
    await rows.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });

  const now = Date.now();
  const adminGroup = randomUUID();
  const evidence = new Map();
  async function employee(displayName) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: sha(opaque()),
        csrfHash: sha(opaque()),
        absoluteExpiresAt: new Date(now + 3600000),
        idleExpiresAt: new Date(now + 3600000),
      }),
    );
    const actor = {
      ...subject,
      eligible: true,
      complete: true,
      groupIds: [],
      verifiedAt: now - 1,
      expiresAt: now + 600000,
      writableUntil: now + 600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return actor;
  }
  const alice = await employee("Alice"),
    bob = await employee("Bob"),
    dave = await employee("Dave"),
    frank = await employee("Frank"),
    rita = await employee("Rita");
  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      const found = evidence.get(objectId);
      if (!found) throw new IdentityError("authentication-required");
      return found;
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const settings = { store, tenantId, clock: Date.now };
  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  const folders = createFolderServices({
    ...settings,
    directory,
    administratorEvidence,
  });
  await personalFolders(folders, { actor: alice, requestId: "p" });
  const content = createContentServices({
    ...settings,
    administratorEvidence,
    ...compatibility,
  });
  const review = createReviewServices({
    ...settings,
    administratorEvidence,
    ...compatibility,
  });
  const deletion = createDeletionServices(settings);

  /** A top-level restricted folder Alice and Dave own, with further grants. */
  const folder = (folderName, people) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          name: folderName,
          ownerIds: [alice.id, dave.id],
          accessMode: "restricted",
          audit: { actorId: alice.id, action: "fixture", requestId: "r" },
        });
        for (const [actor, role] of [
          [alice, "folder-owner"],
          [dave, "folder-owner"],
          ...people,
        ])
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: actor.objectId,
            role,
          });
        return f;
      },
      { policyMutation: true },
    );
  // Bob co-authors in Team and Library and has no grant on Secret. Frank reads nothing.
  // Rita only reads Team (and its stories' publications), nothing else.
  const team = await folder("Team", [
      [bob, "contributor"],
      [rita, "reader"],
    ]),
    library = await folder("Library", [[bob, "contributor"]]),
    secret = await folder("Secret", []),
    brand = await folder("Brand", []);

  const record = (id) =>
    store.read((tx) =>
      tx.readModels.documents.getProjectionRecord({ tenantId, id }),
    );
  const etagOf = (d) =>
    aggregateEtag({ tenantId, kind: "document", id: d.id, version: d.version });
  /** Appends `text` as `documentId`'s next revision through the save path (Alice). */
  const save = async (documentId, text) => {
    const d = await record(documentId);
    await content.save({
      actor: alice,
      documentId,
      input: {
        expectedRevisionId: d.headRevisionId,
        yaml: text,
        schemaVersion: "1",
        summary: "Next version",
        reviewBasePublicationId: d.publicationId ?? null,
      },
      ifMatch: etagOf(d),
      requestId: randomUUID(),
    });
    return (await record(documentId)).headRevisionId;
  };
  /** Publishes `documentId`'s head in place: Alice proposes, Dave approves. */
  const publish = async (documentId) => {
    const d = await record(documentId);
    const proposal = await review.submit({
      actor: alice,
      input: {
        targetDocumentId: documentId,
        submittedDocumentId: documentId,
        submittedRevisionId: d.headRevisionId,
        expectedPublicationId: d.publicationId ?? null,
        summary: "Share it.",
      },
      requestId: randomUUID(),
    });
    await review.approve({
      actor: dave,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: d.publicationId ?? null,
        submittedRevisionId: d.headRevisionId,
        comment: "Approved.",
      },
      ifMatch: (await review.proposal({ actor: dave, proposalId: proposal.id }))
        .etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
    const published = await record(documentId);
    assert.ok(published.publicationId, "published");
    return published;
  };

  const template = (
    await content.createTemplate({
      actor: alice,
      folderId: brand.id,
      title: "Corporate",
      manifest: readFileSync(CORPORATE_TEMPLATE, "utf8"),
      requestId: randomUUID(),
    })
  ).value;
  await publish(template.id);

  /** A study fixture made valid for `corporate`: the customer field and a body per slide. */
  const valid = (text, notes = {}) =>
    text
      .replace(
        "template: corporate\n",
        "template: corporate\ncustomer: Fixture\n",
      )
      .replace(
        /^(--- \{#([\w-]+)\}\n# .*)$/gm,
        (_, heading, id) =>
          `${heading}\n\nThe ${id} slide.${notes[id] ? `\n\n::notes\n${notes[id]}\n::` : ""}`,
      );
  /** The first revision of a story, stored as a save stores one. */
  const story = async (folderId, title, text) => {
    const created = await store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId,
        ownerId: alice.id,
        title,
        kind: "story",
        visibility: "shared",
        revision: {
          sourceBytes: Buffer.from(text),
          actorId: alice.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
        },
        audit: {
          actorId: alice.id,
          action: "story-readiness.fixture",
          requestId: randomUUID(),
        },
      }),
    );
    return created.document?.id ?? created.id;
  };
  const diagram = async (folderId, title) =>
    (
      await content.create({
        actor: alice,
        input: {
          folderId,
          title,
          kind: "diagram",
          yaml: `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a\n  - id: b\n`,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value.id;

  // The documents behind the fixture's classes.
  const SECRET_TITLE = "Secret acquisition plan";
  const gone = await diagram(team.id, "Retired architecture");
  await publish(gone);
  const hidden = await diagram(secret.id, SECRET_TITLE);
  await publish(hidden);
  const libraryText = valid(fixture("linked-section-library.md"));
  const lib = await story(library.id, "Library", libraryText);
  await publish(lib);
  const everyText = fixture("readiness/every-class.md")
    .replace("ws/DIAGRAM-GONE", `ws/${gone}`)
    .replace("ws/DIAGRAM-SECRET", `ws/${hidden}`)
    .replaceAll("ws/LIBRARY#", `ws/${lib}#`);
  // Created, then saved through the save path, so its revision pins the library as it is now.
  const every = await story(team.id, "Every class", everyText);
  await save(every, everyText.replace("The cover slide.", "The cover."));
  // Published as saved, so a reader has a publication-live view of the same revision.
  await publish(every);
  // DG-613: a scene and a whole route of the library, and a scene of Parts that Parts later
  // removes, linked live from another story. Saved now, so its revision pins both as they are.
  const partsText = valid(`---
kind: customer-pitch
template: corporate
title: Parts
story:
  routes:
    - title: All parts
      id: rt-parts
      default: true
      stops: [s-keep, s-drop]
---

--- {#s-keep}
# Kept

--- {#s-drop}
# Dropped
`);
  const parts = await story(library.id, "Parts", partsText);
  await publish(parts);
  const linkedText = `---
kind: customer-pitch
template: corporate
title: Linked parts
customer: Fixture
story:
  sections:
    - link: ws/${lib}#s-why
      id: in-why
      title: Why governance
      exits: {}
    - link: ws/${lib}#rt-lib
      id: in-route
      title: All of the library
      exits: {}
    - link: ws/${parts}#s-drop
      id: in-drop
      title: Dropped
      exits: {}
  routes:
    - id: rt-main
      title: Main
      default: true
      stops: [s-cover, in-why, in-route, in-drop, s-end]
---

--- {#s-cover}
# Linked parts

The cover slide.

--- {#s-end}
# Thank you

The closing slide.
`;
  const linked = await story(team.id, "Linked parts", linkedText);
  await save(linked, linkedText.replace("The cover slide.", "The cover."));
  // The library moves on after the pin (source changed); the diagram goes to the trash.
  await save(lib, libraryText.replace("The s-how slide.", "How it works now."));
  await publish(lib);
  // Parts removes the scene the linked story shows (DG-613 S3: not refused at approval).
  await save(
    parts,
    partsText
      .replace("stops: [s-keep, s-drop]", "stops: [s-keep]")
      .replace(/\n--- \{#s-drop\}[\s\S]*$/, "\n"),
  );
  await publish(parts);
  await deletion.deleteDocument({
    actor: alice,
    documentId: gone,
    ifMatch: etagOf(await record(gone)),
    requestId: randomUUID(),
  });
  const clean = await story(
    team.id,
    "Clean",
    fixture("readiness/unreachable-stops.md").replace(
      /rt-short[\s\S]*?stops: \[[^\]]*\]\n/,
      "rt-short\n      title: Short\n      stops: [s-cover, s-end]\n",
    ),
  );

  // An embed budget of three: sc-gone, sc-secret and in-lib fit, in-big is the fourth.
  const lookups = [];
  const linkInfo = {
    async lookup({ url: address }) {
      lookups.push(address);
      return { url: address, frameable: !address.includes("refuses") };
    },
  };
  const resolution = createStoryResolution({
    ...settings,
    administratorEvidence,
    budgets: { embeds: 3 },
  });
  const readiness = createStoryReadiness({ resolution, linkInfo });

  const SESSIONS = new Map([
    ["A".repeat(43), alice],
    ["B".repeat(43), bob],
    ["F".repeat(43), frank],
    ["R".repeat(43), rita],
  ]);
  const match = compileRoutes([storyReadinessRoutes]);
  const dependencies = {
    identity: {
      authenticate: async ({ sessionToken }) => {
        const actor = SESSIONS.get(sessionToken);
        if (!actor) throw new IdentityError("authentication-required");
        return actor;
      },
    },
    storyReadiness: storyReadinessAdapter({ readiness }),
  };
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const path = requestPath(req.url);
    const route = path === null ? null : match(path, req.method);
    if (!route)
      return failure(req, res, 418, "unmatched", "No route.", requestId);
    try {
      await route.handler({ req, res, requestId, dependencies });
    } catch (error) {
      if (res.headersSent) return res.destroy();
      const mapped = publicError(error);
      failure(req, res, mapped.status, mapped.code, mapped.message, requestId);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const get = (path, token) =>
    new Promise((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port: server.address().port,
          path,
          method: "GET",
          headers: { Cookie: `__Host-atlas_session=${token}` },
          agent: false,
        },
        (res) => {
          const chunks = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString();
            resolve({
              status: res.statusCode,
              text,
              body: JSON.parse(text || "null"),
            });
          });
        },
      );
      req.on("error", reject);
      req.end();
    });
  const readinessOf = (documentId, token) =>
    get(`/api/v1/stories/${documentId}/readiness?view=revision-live`, token);

  // Criterion 4 baseline: every table's row count before any check.
  const counts = async () => {
    const tables = (
      await rows.query(
        `SELECT table_schema, table_name FROM information_schema.tables
          WHERE table_type = 'BASE TABLE'
            AND table_schema NOT IN ('pg_catalog', 'information_schema')
          ORDER BY 1, 2`,
      )
    ).rows;
    const out = {};
    for (const { table_schema: schema, table_name: table } of tables)
      out[`${schema}.${table}`] = Number(
        (await rows.query(`SELECT count(*) AS n FROM "${schema}"."${table}"`))
          .rows[0].n,
      );
    return out;
  };
  const before = await counts();
  assert.ok(Object.keys(before).length > 20, "the schema's tables are counted");
  assert.deepEqual(
    Object.keys(before).filter((table) => /readiness/.test(table)),
    [],
    "there is no readiness table",
  );

  // Criterion 1, as Bob (he may read everything but the secret diagram).
  const first = await readinessOf(every, "B".repeat(43));
  assert.equal(first.status, 200, first.text);
  const report = first.body;
  assert.equal(report.story, every);
  assert.equal(report.scope, "this-device");
  assert.equal(report.ready, false);
  assert.equal(report.view, "revision-live");
  assert.deepEqual(
    report.routes.map((r) => [r.id, r.default, r.ready]),
    [
      ["rt-main", true, false],
      ["rt-side", false, false],
      ["rt-clean", false, true],
    ],
  );
  const [main, side, cleanRoute] = report.routes;
  const unavailable = main.problems.find((p) => p.class === "unavailable");
  assert.ok(
    ["withdrawn", "missing"].includes(unavailable?.cause),
    JSON.stringify(main.problems),
  );
  assert.deepEqual(
    main.problems.map((p) => [p.class, p.stop, p.position, p.blocking]),
    [
      ["unavailable", 1, 1, true],
      ["restricted", 2, 2, true],
      ["demo-unframeable", 3, 3, true],
      ["media-missing", 4, 4, true],
      ["source-changed", 5, null, false],
      // in-lib opens s-why (5) and s-how (6); the placeholder in-big is played as 7.
      ["over-budget", 6, 7, true],
    ],
  );
  assert.deepEqual(
    main.problems.map((p) => p.cause),
    [
      unavailable.cause,
      "restricted",
      "refused",
      "poster",
      "republished",
      "embeds",
    ],
  );
  assert.equal(
    main.problems.find((p) => p.class === "source-changed").source,
    lib,
  );
  assert.deepEqual(
    side.problems.map((p) => [p.class, p.cause, p.stop, p.stopId]),
    [["unreachable", "empty-section", 2, "se-empty"]],
  );
  assert.deepEqual(cleanRoute.problems, []);
  assert.deepEqual(
    [
      ...new Set(report.routes.flatMap((r) => r.problems.map((p) => p.class))),
    ].sort(),
    // `unfinished` needs a template's required region, which this story's layouts do not have:
    // managed-story-create proves that row, naming the slide (owner ruling 2026-11-09).
    READINESS_CLASSES.filter((name) => name !== "unfinished").sort(),
    "every class appears",
  );
  for (const route of report.routes)
    for (const row of route.problems)
      assert.ok(row.fix.length > 20, `${row.class} names a fix`);
  assert.deepEqual(lookups, ["https://refuses.example/app"]);

  // Criterion 3: nothing of the restricted diagram reaches Bob.
  for (const secretText of [SECRET_TITLE, hidden, "sc-secret"])
    assert.equal(first.text.includes(secretText), false, secretText);
  // Alice may read it: the same story has no restricted row for her.
  const own = await readinessOf(every, "A".repeat(43));
  assert.equal(own.status, 200, own.text);
  assert.deepEqual(
    own.body.routes[0].problems.map((p) => p.class),
    [
      "unavailable",
      "demo-unframeable",
      "media-missing",
      "source-changed",
      "over-budget",
    ],
  );

  // DG-613 (lead decisions 1 and 2, 2026-12-19): a republished source of a linked scene or
  // route is Source changed, informational, naming the source; a removed linked scene is
  // Unavailable (`missing`), never Unreachable.
  const linkedReport = await readinessOf(linked, "B".repeat(43));
  assert.equal(linkedReport.status, 200, linkedReport.text);
  assert.deepEqual(
    linkedReport.body.routes.map((r) => [r.id, r.ready]),
    [["rt-main", false]],
  );
  const linkedRows = linkedReport.body.routes[0].problems;
  assert.deepEqual(
    linkedRows.map((p) => [p.class, p.cause, p.stop, p.sceneId, p.blocking]),
    [
      ["source-changed", "republished", 2, "in-why", false],
      ["source-changed", "republished", 3, "in-route", false],
      ["unavailable", "missing", 4, "in-drop", true],
    ],
  );
  for (const row of linkedRows.filter((p) => p.class === "source-changed")) {
    assert.equal(row.source, lib);
    assert.equal(/shared section/i.test(row.fix), false, row.fix);
  }

  // A clean story is ready on this device.
  const ready = await readinessOf(clean, "B".repeat(43));
  assert.equal(ready.status, 200, ready.text);
  assert.equal(ready.body.ready, true);
  assert.ok(ready.body.routes.every((r) => r.ready && r.problems.length === 0));

  // The uniform 404: an outsider, and a story that does not exist, answer the same.
  const refusals = new Set();
  for (const [documentId, token] of [
    [every, "F".repeat(43)],
    [randomUUID(), "B".repeat(43)],
  ]) {
    const refused = await readinessOf(documentId, token);
    assert.equal(refused.status, 404, refused.text);
    assert.equal(refused.body.code, "not-found");
    assert.equal(refused.text.includes(SECRET_TITLE), false);
    refusals.add(JSON.stringify([refused.body.code, refused.body.error]));
  }
  assert.equal(refusals.size, 1);
  const outsider = await readinessOf(every, "F".repeat(43));

  // A reader may not see the author's head: revision-live is Frank's 404, body for body.
  const readerHead = await readinessOf(every, "R".repeat(43));
  assert.equal(readerHead.status, 404, readerHead.text);
  assert.deepEqual(
    { code: readerHead.body.code, error: readerHead.body.error },
    { code: outsider.body.code, error: outsider.body.error },
  );
  assert.equal(
    readerHead.text.replace(/"requestId":"[^"]*"/, ""),
    outsider.text.replace(/"requestId":"[^"]*"/, ""),
  );
  // The default view, the publication, is the reader's to check; the secret stays out.
  const readerView = await get(
    `/api/v1/stories/${every}/readiness`,
    "R".repeat(43),
  );
  assert.equal(readerView.status, 200, readerView.text);
  assert.equal(readerView.body.view, "publication-live");
  assert.equal(
    readerView.body.publicationId,
    (await record(every)).publicationId,
  );
  // Rita reads neither Secret nor Library: the secret diagram and the linked library
  // section are both restricted rows, and neither carries a key.
  const readerRestricted = readerView.body.routes[0].problems.filter(
    (p) => p.class === "restricted",
  );
  assert.equal(readerRestricted.length, 2);
  for (const row of readerRestricted)
    assert.deepEqual(Object.keys(row).sort(), [
      "blocking",
      "cause",
      "class",
      "fix",
      "position",
      "stop",
    ]);
  for (const secretText of [SECRET_TITLE, hidden, "sc-secret", lib])
    assert.equal(readerView.text.includes(secretText), false, secretText);

  // Criterion 4: three checks (and the ones above) wrote nothing.
  for (let n = 0; n < 3; n++)
    assert.equal((await readinessOf(every, "B".repeat(43))).status, 200);
  assert.deepEqual(await counts(), before);

  // Criterion 9: the study 8 story's report time. Its scenes, sections and routes as the
  // manifest suite builds them (scripts/integration/managed-story-manifest.test.mjs): diagram
  // scenes show one published diagram; image, document, illustration, demo and video scenes
  // are slides; L1, L2 and L3 come from stories of their own.
  const shown = await diagram(team.id, "Study 8 diagram");
  await publish(shown);
  const study8 = JSON.parse(fixture("synthetic-large-story.json"));
  const instanceId = (id) => `in-${id.toLowerCase().replace("@", "-")}`;
  const study8Text = ({ title, sections, links = {}, routes }) => {
    const ids = new Set(sections.flatMap((s) => s.scenes));
    const scenes = study8.scenes.filter((s) => ids.has(s.id));
    const diagrams = scenes.filter((s) => s.type === "diagram");
    const slides = scenes.filter((s) => s.type !== "diagram");
    const text = [
      "---",
      "kind: customer-pitch",
      "template: corporate",
      `title: ${title}`,
      "story:",
      ...(diagrams.length ? ["  scenes:"] : []),
      ...diagrams.flatMap((s) => [
        "    - type: diagram",
        `      id: ${s.id}`,
        `      title: ${s.title}`,
        `      ref: ws/${shown}`,
        `      fallback: The ${s.title}`,
      ]),
      "  sections:",
      ...sections.flatMap((s) => [
        `    - title: Section ${s.section}`,
        `      id: se-${s.section.toLowerCase()}`,
        `      scenes: [${s.scenes.join(", ")}]`,
        "      exits: []",
      ]),
      ...Object.entries(links).flatMap(([id, link]) => [
        `    - link: ${link}`,
        `      id: ${id}`,
        `      title: Linked ${id}`,
        "      exits: {}",
      ]),
      "  routes:",
      ...routes.flatMap((r) => [
        `    - title: ${r.title}`,
        `      id: ${r.id}`,
        ...(r.default ? ["      default: true"] : []),
        `      stops: [${r.stops.join(", ")}]`,
      ]),
      "---",
      "",
      ...slides.map((s) => `--- {#${s.id}}\n# ${s.title}\n`),
    ].join("\n");
    return valid(
      text,
      Object.fromEntries(slides.map((s) => [s.id, s.notes ?? ""])),
    );
  };
  const study8Libraries = {};
  for (const section of ["L1", "L2", "L3"]) {
    const linked = study8.sections.find((s) => s.section === section);
    study8Libraries[section] = await story(
      library.id,
      `Study 8 ${section}`,
      study8Text({
        title: `Study 8 ${section}`,
        sections: [linked],
        routes: [
          {
            title: "All",
            id: "rt-all",
            default: true,
            stops: [`se-${section.toLowerCase()}`],
          },
        ],
      }),
    );
  }
  const linkedSections = study8.sections.filter((s) => s.kind === "linked");
  const stopOf = (key) => {
    const id = key.split("/")[0];
    return linkedSections.some((s) => s.id === id)
      ? instanceId(id)
      : `se-${id.toLowerCase()}`;
  };
  const study8Story = await story(
    team.id,
    "Study 8",
    study8Text({
      title: "Study 8",
      sections: study8.sections
        .filter((s) => s.kind === "owned")
        .map((s) => ({
          ...s,
          scenes: [
            ...s.scenes,
            ...linkedSections
              .filter((l) => l.parent === s.id)
              .map((l) => instanceId(l.id)),
          ],
        })),
      links: Object.fromEntries(
        linkedSections.map((s) => [
          instanceId(s.id),
          `ws/${study8Libraries[s.section]}#se-${s.section.toLowerCase()}`,
        ]),
      ),
      routes: study8.routes.map((r) => ({
        title: r.name,
        id: `rt-${r.id}`,
        default: r.default,
        stops: [...new Set(r.stops.map(stopOf))].filter(
          (stop) =>
            !linkedSections.some((l) => l.parent && instanceId(l.id) === stop),
        ),
      })),
    }),
  );
  // The default budgets here: the study 8 story is within them.
  const timed = createStoryReadiness({
    resolution: createStoryResolution({ ...settings, administratorEvidence }),
    linkInfo,
  });
  const times = [];
  let study8Report;
  for (let n = 0; n < 5; n++) {
    const started = performance.now();
    study8Report = await timed.check({
      actor: alice,
      documentId: study8Story,
      view: "revision-live",
    });
    times.push(Math.round((performance.now() - started) * 10) / 10);
  }
  assert.equal(study8Report.routes.length, study8.routes.length);
  assert.equal(study8Report.routes[0].default, true);
  assert.equal(
    study8Report.ready,
    true,
    JSON.stringify(study8Report.routes.map((r) => r.problems)),
  );
  const sorted = [...times].sort((a, b) => a - b);
  console.log(
    `story-readiness timing: ${JSON.stringify({
      study8: { runsMs: times, medianMs: sorted[2], maxMs: sorted.at(-1) },
      budgetMs: READINESS_BUDGET_MS,
      reference: "managed-story-manifest study 8 resolve, 74 ms (one run)",
    })}`,
  );
  // Criterion 9 (lead decision 2026-12-19): RS-26 study 8 sets no server budget (its budgets
  // are browser frames), so the report's own is about twice the 2026-11-07 median measured
  // under a parallel DB suite (123.7 ms): 250 ms, the median of five runs.
  assert.ok(
    sorted[2] <= READINESS_BUDGET_MS,
    `the study 8 report's median ${sorted[2]} ms exceeds ${READINESS_BUDGET_MS} ms (${JSON.stringify(times)})`,
  );
});
