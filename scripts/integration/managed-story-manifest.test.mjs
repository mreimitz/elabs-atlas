import { personalFolders } from "./personal-folders.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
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
import { createHistoryServices } from "../../server/managed/history-services.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { createServiceContext } from "../../server/managed/service-context.mjs";
import { resolveEmbeds } from "../../server/managed/document-resolution.mjs";
import {
  failure,
  initializeResponse,
  requestPath,
} from "../../server/managed/http.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  storyManifestAdapter,
  storyManifestRoutes,
} from "../../server/managed/routes/story-manifest.mjs";
import { assetRoutes } from "../../server/managed/routes/assets.mjs";
import { createAssetServices } from "../../server/managed/asset-services.mjs";
import { createDatabaseByteStore } from "../../server/managed/byte-store.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import {
  findStarterContent,
  noPackContent,
  packFile,
} from "./helpers/active-pack.mjs";

// The `corporate` story template the stories name: the active pack's starter
// template (null when the pack seeds none, and the case skips).
const CORPORATE_TEMPLATE = findStarterContent(
  "templates/corporate.story-template.yaml",
);

/**
 * DG-288 on PostgreSQL: the story session manifest resolved for each reader through the real
 * policy and store (criteria 1 to 6 and 10), the root's authorization in both view families,
 * `revisionKind`, a withdrawn and a wrong-kind shared section, and the `publication-approved`
 * view holding exactly the approved pins. The stories are the RS-26 study 1 fixtures (tests/fixtures/stories/linked-section-*.md)
 * made valid against the published `corporate` template (a `customer` field and a body line per
 * slide, presenter notes on two slides) with their study keys rewritten to `ws/<id>`
 * references. Every revision after the first is appended through the content save path and
 * every publication through the review service; no stored revision is ever edited. Criterion
 * 1 records every document row and every policy load a resolution reads (a recording service
 * context) and compares the refused status with the document resolver's over the same shapes.
 * Criteria 7 and 8 need references recorded at save (DG-288 part b) and are not here.
 * DG-290 criterion 5 (database half), at the end: an image scene's asset read by its
 * authorized route, then the image's folder share narrowed through the folder service; the
 * next manifest gives the scene the placeholder and the route answers the unknown id's 404.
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
const sha = (value) => createHash("sha256").update(value).digest("hex");
const STORIES = new URL("../../tests/fixtures/stories/", import.meta.url);
const fixture = (file) => readFileSync(new URL(file, STORIES), "utf8");
// Criterion 10's deck: the active pack's pilot deck (DG-351 moved it into the pack), else the
// base two-slide deck, so the case runs under a pack that ships no pilot deck.
const PACK_PILOT = packFile(
  "checks/fixtures/presentations/pilot-ai-analysis.md",
);
const PILOT = existsSync(PACK_PILOT)
  ? PACK_PILOT
  : new URL("slides-only.md", STORIES);

test("a story's session manifest resolves for each reader on PostgreSQL", async (t) => {
  if (!CORPORATE_TEMPLATE)
    return t.skip(noPackContent("story template `corporate`"));
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_story_manifest_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    FRESH_MIGRATION,
  );
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  t.after(async () => {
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
    carol = await employee("Carol"),
    dave = await employee("Dave"),
    frank = await employee("Frank");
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
  const measures = [];
  const resolution = createStoryResolution({
    ...settings,
    administratorEvidence,
    onMeasure: (m) => measures.push(m),
  });
  // The reads a story player's scene fetch makes (criterion 5): a revision through History
  // (GET /documents/{id}/revisions/{revisionId}) and a publication (GET /publications/{id}).
  const history = createHistoryServices({
    ...settings,
    administratorEvidence,
    contentServices: content,
  });
  const reads = createManagedReadServices({
    ...settings,
    administratorEvidence,
  });

  // Criterion 1: a service context that records every document row (`tx.documents.get`) and
  // every policy load (its resource id) the resolution reads, reset per manifest.
  const touched = { rows: [], loads: [] };
  const context = createServiceContext({ ...settings, administratorEvidence });
  const recording = {
    ...context,
    store: {
      read: (fn, options) =>
        store.read(
          (tx) =>
            fn(
              new Proxy(tx, {
                get: (target, key) =>
                  key === "documents"
                    ? {
                        ...target.documents,
                        get: (id, ...rest) => {
                          touched.rows.push(id);
                          return target.documents.get(id, ...rest);
                        },
                      }
                    : target[key],
              }),
            ),
          options,
        ),
    },
    // A publication load names a publication id; the documents its facts carry are recorded too,
    // so "nothing of d4 is loaded" holds whichever way the resolver reached d4.
    load: async (tx, actor, state, action, resource, ...rest) => {
      touched.loads.push(resource.id);
      const facts = await context.load(
        tx,
        actor,
        state,
        action,
        resource,
        ...rest,
      );
      for (const id of Object.keys(facts?.documents ?? {}))
        touched.loads.push(id);
      return facts;
    },
  };
  const countedMeasures = [];
  const counted = (budgets) =>
    createStoryResolution({
      ...settings,
      administratorEvidence,
      context: recording,
      ...(budgets ? { budgets } : {}),
      onMeasure: (m) => countedMeasures.push(m),
    });
  /** Alice's revision view of `documentId` through `service`, with what it read. */
  const readsOf = async (service, documentId) => {
    touched.rows.length = 0;
    touched.loads.length = 0;
    const m = await service.manifest({
      actor: alice,
      documentId,
      view: "revision-live",
    });
    return {
      m,
      rows: new Set(touched.rows),
      loads: new Set(touched.loads),
      lookups: countedMeasures.at(-1).lookups,
    };
  };
  // The document resolver over the same shapes, in memory: the status of the last embed of a
  // root text whose parts are `parts` (id to { kind, text }).
  const documentStatus = async (text, parts) => {
    const statuses = (embeds) =>
      embeds.flatMap((e) => [e.status, ...statuses(e.embeds ?? [])]);
    const out = await resolveEmbeds({
      text,
      pins: [],
      path: [randomUUID()],
      lookup: async ({ documentId }) => {
        const part = parts.get(documentId);
        return part
          ? {
              status: "draft",
              target: {
                documentId,
                kind: part.kind,
                title: "Part",
                revisionId: documentId,
                publicationId: null,
              },
              follows: part.kind === "doc",
              text: part.text,
              pins: [],
              path: [documentId],
            }
          : null;
      },
    });
    return statuses(out.embeds).at(-1);
  };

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
  // Dave co-owns every folder and approves. Team: Bob co-authors, Carol reads publications only.
  // Library: the same until Bob's revocation. Secret: the owners only. Archive: Carol reads.
  // Brand: the template. Frank reads nothing.
  const team = await folder("Team", [
      [bob, "contributor"],
      [carol, "reader"],
    ]),
    library = await folder("Library", [
      [bob, "contributor"],
      [carol, "reader"],
    ]),
    secret = await folder("Secret", []),
    archive = await folder("Archive", [[carol, "reader"]]),
    brand = await folder("Brand", []);

  const record = (id) =>
    store.read((tx) =>
      tx.readModels.documents.getProjectionRecord({ tenantId, id }),
    );
  const etagOf = (d) =>
    aggregateEtag({ tenantId, kind: "document", id: d.id, version: d.version });
  /**
   * Appends `text` as `documentId`'s next revision through the save path (Alice), based on its
   * current publication as the editor sends it, so the revision may be proposed in place.
   */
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
  const trash = async (documentId) =>
    deletion.deleteDocument({
      actor: alice,
      documentId,
      ifMatch: etagOf(await record(documentId)),
      requestId: randomUUID(),
    });

  // The `corporate` template the fixtures name, published, so a story save compiles clean.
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

  /** A study fixture made valid for `corporate`: the customer field, a body, `notes` per slide. */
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
  const NOTES = {
    "s-why": "Ask who owns the data.",
    "s-open": "Open with the customer's question.",
  };
  /** The first revision of a story (no create service for the kind until DG-227). */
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
          // The renderer a save writes: approval refuses any other (review-preparation).
          rendererVersion: CONTENT_RENDERER,
        },
        audit: {
          actorId: alice.id,
          action: "story-manifest.fixture",
          requestId: randomUUID(),
        },
      }),
    );
    return created.document?.id ?? created.id;
  };
  const libraryText = valid(fixture("linked-section-library.md"), NOTES);
  const lib = await story(library.id, "Library", libraryText);
  await publish(lib);
  const hidden = await story(secret.id, "Secret library", libraryText);
  const archived = await story(archive.id, "Archived library", libraryText);
  await publish(archived);

  // Loops, built only through saves: each story first links an id that does not exist, the
  // next one links it, and the first one's next revision closes the loop.
  const loopText = (target) =>
    valid(fixture("linked-section-cycle.md")).replace(
      /link: loop#/g,
      `link: ws/${target}#`,
    );
  // Criterion 2, direct: A links B links A.
  const a = await story(team.id, "Loop A", loopText(randomUUID()));
  const b = await story(team.id, "Loop B", loopText(a));
  await save(a, loopText(b));
  // Criterion 2, indirect: X links Y links Z links X.
  const z = await story(team.id, "Loop Z", loopText(randomUUID()));
  const y = await story(team.id, "Loop Y", loopText(z));
  const x = await story(team.id, "Loop X", loopText(y));
  await save(z, loopText(x));

  const hostText = (libraryId) =>
    valid(fixture("linked-section-host.md"), NOTES)
      .replace(/link: lib#/g, `link: ws/${libraryId}#`)
      .replace(/link: loop#/g, `link: ws/${a}#`);
  const host = await story(team.id, "Host", hostText(lib));
  const secretHost = await story(team.id, "Secret host", hostText(hidden));
  const archiveHost = await story(team.id, "Archive host", hostText(archived));
  // A readable, published diagram linked as if it were a story's section (wrong kind).
  const diagram = (
    await content.create({
      actor: alice,
      input: {
        folderId: team.id,
        title: "Fixture diagram",
        kind: "diagram",
        yaml: 'diagram: "1"\ntitle: Fixture diagram\nnodes:\n  - id: a\n  - id: b\n',
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: randomUUID(),
    })
  ).value.id;
  await publish(diagram);
  const diagramHost = await story(team.id, "Diagram host", hostText(diagram));

  const manifest = (actor, documentId, view = "revision-live", mode) =>
    resolution.manifest({
      actor,
      documentId,
      view,
      ...(mode === undefined ? {} : { mode }),
    });
  const section = (m, id) => m.sections.find((s) => s.id === id);
  const scene = (m, id) => m.scenes.find((s) => s.id === id);
  const PLACEHOLDER_KEYS = ["fallback", "id", "status"];
  const L312 = (m) =>
    m.diagnostics.filter((d) => d.code === "L-312").map((d) => d.key);
  const OK_HOST_SCENES = [
    "s-open",
    "in-first/s-why",
    "in-first/s-how",
    "s-close",
    "in-recap/s-why",
    "in-recap/s-how",
    "in-loop/s-l",
    "in-loop/in-again/s-l",
  ];
  const okScenes = (m) =>
    m.scenes.filter((s) => s.status === "ok").map((s) => s.id);
  /** A story whose sections link `links` in order (`in-1`, `in-2`, ...), after one slide. */
  const many = (links) =>
    valid(`---
kind: customer-pitch
template: corporate
title: Many
story:
  sections:
${links.map((link, i) => `    - link: ${link}\n      id: in-${i + 1}\n      title: "Part ${i + 1}"\n      exits: {}`).join("\n")}
  routes:
    - title: Main
      id: rt-main
      default: true
      stops: [s-open, ${links.map((_, i) => `in-${i + 1}`).join(", ")}]
---

--- {#s-open}
# Opening
`);

  // DG-294 criterion 15: a story whose sections nest exactly to the depth budget (top links n1
  // links n2 links n3, the last instance at depth 3) resolves in full and reads each of the four
  // stories once; seven more resolves of it give the times the RS-26 study 8 note records.
  let depth3Measure;
  {
    const leafText = valid(fixture("linked-section-cycle.md"))
      .replace("scenes: [s-l, in-again]", "scenes: [s-l]")
      .replace(/^ {4}- link: loop#se-loop\n(?: {6}.*\n)+/m, "");
    assert.ok(!leafText.includes("link:"), "the innermost story links nothing");
    const n3 = await story(team.id, "Nest 3", leafText);
    const n2 = await story(team.id, "Nest 2", loopText(n3));
    const n1 = await story(team.id, "Nest 1", loopText(n2));
    const top = await story(team.id, "Nest 0", loopText(n1));
    const { m, rows, loads, lookups } = await readsOf(counted(), top);
    const keys = [
      "in-again",
      "in-again/in-again",
      "in-again/in-again/in-again",
    ];
    assert.deepEqual(
      keys.map((key) => section(m, key)?.status),
      ["ok", "ok", "ok"],
    );
    assert.ok(
      m.scenes.length > 0 && m.scenes.every((s) => s.status === "ok"),
      JSON.stringify(m.scenes),
    );
    assert.deepEqual(
      m.diagnostics.filter((d) => d.code.startsWith("L-31")),
      [],
    );
    assert.deepEqual(rows, new Set([top, n1, n2, n3]));
    for (const id of [top, n1, n2, n3]) assert.ok(loads.has(id));
    assert.equal(lookups, 3);
    const durations = [];
    for (let run = 0; run < 7; run += 1) {
      await manifest(alice, top);
      durations.push(measures.at(-1).durationMs);
    }
    depth3Measure = { ...measures.at(-1), durations };
  }

  // Criterion 1 on PostgreSQL: each budget refuses with the document resolver's status for the
  // same budget, and nothing below the refused node is read (no row, no policy load).
  {
    // Depth: top links d1 links d2 links d3 links d4; the instance of d4 sits at depth 4.
    const d4 = await story(team.id, "Depth 4", loopText(hidden));
    const d3 = await story(team.id, "Depth 3", loopText(d4));
    const d2 = await story(team.id, "Depth 2", loopText(d3));
    const d1 = await story(team.id, "Depth 1", loopText(d2));
    const top = await story(team.id, "Depth 0", loopText(d1));
    const { m, rows, loads, lookups } = await readsOf(counted(), top);
    const key = "in-again/in-again/in-again/in-again";
    assert.deepEqual(section(m, key), {
      id: key,
      status: "too-deep",
      fallback: "",
    });
    const chain = Array.from({ length: 5 }, () => randomUUID());
    assert.equal(
      section(m, key).status,
      await documentStatus(
        `# Root\n\n::include{ref=ws/${chain[0]}}\n`,
        new Map(
          chain.map((id, i) => [
            id,
            {
              kind: "doc",
              text: `# Part\n\n::include{ref=ws/${chain[i + 1] ?? randomUUID()}}\n`,
            },
          ]),
        ),
      ),
    );
    assert.deepEqual(
      m.diagnostics.map((d) => [d.code, d.key]),
      [["L-314", key]],
    );
    assert.deepEqual(rows, new Set([top, d1, d2, d3]));
    assert.ok(!loads.has(d4) && !loads.has(hidden), "nothing of d4 is read");
    assert.equal(lookups, 3);
  }
  {
    // Embeds: sixty instances of the library's section, then a 61st of the Secret library.
    const wide = await story(
      team.id,
      "Sixty-one",
      many([...Array(60).fill(`ws/${lib}#se-gov`), `ws/${hidden}#se-gov`]),
    );
    const { m, rows, loads, lookups } = await readsOf(counted(), wide);
    assert.deepEqual(section(m, "in-61"), {
      id: "in-61",
      status: "over-budget",
      fallback: "",
    });
    assert.equal(section(m, "in-60").status, "ok");
    const diagramPart = randomUUID();
    assert.equal(
      section(m, "in-61").status,
      await documentStatus(
        `# Root\n\n${Array(61).fill(`::diagram{ref=ws/${diagramPart}}`).join("\n\n")}\n`,
        new Map([[diagramPart, { kind: "diagram", text: 'diagram: "1"\n' }]]),
      ),
    );
    assert.deepEqual([...new Set(m.diagnostics.map((d) => d.code))], ["L-315"]);
    // The library is read once however often it is linked; the Secret library never.
    assert.deepEqual(rows, new Set([wide, lib]));
    assert.ok(!loads.has(hidden), "the 61st instance's source is not read");
    assert.equal(lookups, 60);
  }
  {
    // Resolved bytes: two sections of about a million bytes of notes each; the second is over
    // 2,000,000 and its own link (to the Secret library) is never followed.
    const big = "x".repeat(1_000_000);
    const big1 = await story(
      team.id,
      "Big 1",
      valid(fixture("linked-section-library.md"), { "s-why": big }),
    );
    const big2 = await story(
      team.id,
      "Big 2",
      valid(fixture("linked-section-cycle.md"), { "s-l": big }).replace(
        /link: loop#/g,
        `link: ws/${hidden}#`,
      ),
    );
    const heavy = await story(
      team.id,
      "Heavy",
      many([`ws/${big1}#se-gov`, `ws/${big2}#se-loop`]),
    );
    const { m, rows, loads, lookups } = await readsOf(counted(), heavy);
    assert.equal(section(m, "in-1").status, "ok");
    assert.deepEqual(section(m, "in-2"), {
      id: "in-2",
      status: "over-budget",
      fallback: "",
    });
    const [p1, p2] = [randomUUID(), randomUUID()];
    assert.equal(
      section(m, "in-2").status,
      await documentStatus(
        `# Root\n\n::include{ref=ws/${p1}}\n\n::include{ref=ws/${p2}}\n`,
        new Map([
          [p1, { kind: "doc", text: `# One\n\n${big}\n` }],
          [p2, { kind: "doc", text: `# Two\n\n${big}\n` }],
        ]),
      ),
    );
    assert.deepEqual(rows, new Set([heavy, big1, big2]));
    assert.ok(!loads.has(hidden), "nothing below the refused section is read");
    assert.equal(lookups, 2);
  }
  {
    // Pins: one hundred distinct stories (the embeds budget raised so it is not reached
    // first); the hundredth is over the 99 and never read. The document resolver has no pin
    // status of its own: past a budget it answers `over-budget`, as here.
    const sources = [];
    for (let i = 0; i < 100; i++)
      sources.push(await story(secret.id, `Pin ${i + 1}`, libraryText));
    const pinned = await story(
      secret.id,
      "Hundred",
      many(sources.map((id) => `ws/${id}#se-gov`)),
    );
    const { m, rows, loads, lookups } = await readsOf(
      counted({ embeds: 1000 }),
      pinned,
    );
    assert.equal(section(m, "in-99").status, "ok");
    assert.deepEqual(section(m, "in-100"), {
      id: "in-100",
      status: "over-budget",
      fallback: "",
    });
    assert.deepEqual(
      m.diagnostics.map((d) => [d.code, d.key]),
      [["L-315", "in-100"]],
    );
    assert.deepEqual(rows, new Set([pinned, ...sources.slice(0, 99)]));
    assert.ok(!loads.has(sources[99]), "the hundredth source is not read");
    assert.equal(lookups, 99);
  }

  // Readable: the shared sections resolve as `ok` with their scenes, for Alice and Bob alike.
  for (const actor of [alice, bob]) {
    const m = await manifest(actor, host);
    assert.equal(section(m, "in-first").status, "ok");
    assert.equal(section(m, "in-recap").status, "ok");
    assert.deepEqual(okScenes(m).sort(), [...OK_HOST_SCENES].sort());
    for (const entry of m.scenes.filter((s) => s.status === "ok"))
      assert.ok(Array.isArray(entry.capabilities) && entry.capabilities.length);
  }

  // Criterion 2, direct: the cycle through A and B is one `cycle` entry and one L-312; the rest
  // of the story still resolves. Reached from the host, and from A itself.
  {
    const m = await manifest(alice, host);
    assert.deepEqual(L312(m), ["in-loop/in-again/in-again"]);
    assert.deepEqual(
      m.sections.filter((s) => s.status === "cycle").map((s) => s.id),
      ["in-loop/in-again/in-again"],
    );
    assert.deepEqual(section(m, "in-loop/in-again/in-again"), {
      id: "in-loop/in-again/in-again",
      status: "cycle",
      fallback: "",
    });
    assert.equal(section(m, "in-loop").status, "ok");
    assert.equal(section(m, "in-loop/in-again").status, "ok");
    assert.equal(section(m, "in-first").status, "ok");
    const direct = await manifest(alice, a);
    assert.deepEqual(L312(direct), ["in-again/in-again"]);
    assert.deepEqual(section(direct, "in-again/in-again"), {
      id: "in-again/in-again",
      status: "cycle",
      fallback: "",
    });
    assert.equal(scene(direct, "in-again/s-l").status, "ok");
  }
  // Criterion 2, indirect: X -> Y -> Z -> X is one `cycle` entry and one L-312 at Z's link.
  {
    const m = await manifest(alice, x);
    assert.deepEqual(L312(m), ["in-again/in-again/in-again"]);
    assert.deepEqual(
      m.sections.filter((s) => s.status === "cycle").map((s) => s.id),
      ["in-again/in-again/in-again"],
    );
    assert.deepEqual(
      m.scenes.map((s) => [s.id, s.status]),
      [
        ["s-l", "ok"],
        ["in-again/s-l", "ok"],
        ["in-again/in-again/s-l", "ok"],
      ],
    );
  }

  // Criterion 3: Bob may not read the Secret library: exactly three keys, nothing leaks.
  {
    const m = await manifest(bob, secretHost);
    for (const key of ["in-first", "in-recap"]) {
      const entry = section(m, key);
      assert.deepEqual(Object.keys(entry).sort(), PLACEHOLDER_KEYS);
      assert.equal(entry.status, "restricted");
    }
    const text = JSON.stringify(m);
    assert.ok(!text.includes(hidden), "no id of the restricted library");
    assert.ok(!text.includes("Secret library"));
    assert.ok(!text.includes("Why governance"));
    assert.ok(
      !text.includes(NOTES["s-why"]),
      "no notes of a restricted section",
    );
    // The same story for Alice, who may read it, resolves the section.
    assert.equal(
      section(await manifest(alice, secretHost), "in-first").status,
      "ok",
    );
  }

  // DG-613 milestone 1: one scene or a whole route of another story, linked live. Each session
  // checks the reader may read the source: Bob reads the Library and not the Secret library, so
  // the Library's scene and route resolve for him and the Secret ones are the three-key
  // placeholder that names nothing of it; Alice reads both.
  {
    const picks = await story(
      team.id,
      "Picks",
      many([
        `ws/${lib}#s-why`,
        `ws/${lib}#rt-lib`,
        `ws/${hidden}#s-why`,
        `ws/${hidden}#rt-lib`,
      ]),
    );
    const OK = {
      "in-1": ["in-1/s-why"],
      "in-2": ["in-2/s-why", "in-2/s-how"],
      "in-3": ["in-3/s-why"],
      "in-4": ["in-4/s-why", "in-4/s-how"],
    };
    const forAlice = await manifest(alice, picks);
    for (const [key, scenes] of Object.entries(OK)) {
      assert.equal(section(forAlice, key).status, "ok", key);
      assert.deepEqual(section(forAlice, key).scenes, scenes, key);
      for (const id of scenes) assert.equal(scene(forAlice, id).status, "ok");
    }
    const forBob = await manifest(bob, picks);
    for (const key of ["in-1", "in-2"]) {
      assert.equal(section(forBob, key).status, "ok", key);
      assert.deepEqual(section(forBob, key).scenes, OK[key], key);
    }
    for (const key of ["in-3", "in-4"])
      assert.deepEqual(section(forBob, key), {
        id: key,
        status: "restricted",
        fallback: "",
      });
    const text = JSON.stringify(forBob);
    assert.ok(!text.includes(hidden), "no id of the restricted library");
    assert.ok(!text.includes("Secret library"));
    for (const id of ["in-3/s-why", "in-4/s-why", "in-4/s-how"])
      assert.ok(!text.includes(id), id);
    assert.deepEqual(
      forBob.diagnostics.map((d) => [d.code, d.key]),
      [
        ["L-311", "in-3"],
        ["L-311", "in-4"],
      ],
    );
  }

  // A trashed library the reader could otherwise read: `withdrawn`, three keys, one L-313 per
  // instance, nothing of the source.
  await trash(archived);
  {
    const m = await manifest(alice, archiveHost);
    for (const key of ["in-first", "in-recap"])
      assert.deepEqual(section(m, key), {
        id: key,
        status: "withdrawn",
        fallback: "",
      });
    assert.deepEqual(
      m.diagnostics.filter((d) => d.code === "L-313").map((d) => d.key),
      ["in-first", "in-recap"],
    );
    const text = JSON.stringify(m);
    assert.ok(!text.includes(archived) && !text.includes("Why governance"));
    assert.equal(scene(m, "s-open").status, "ok");
  }

  // A published diagram the reader may read, linked as a section: the wrong kind is the same
  // `restricted` placeholder as an unreadable story, and nothing of the diagram is sent.
  {
    const m = await manifest(alice, diagramHost);
    for (const key of ["in-first", "in-recap"])
      assert.deepEqual(section(m, key), {
        id: key,
        status: "restricted",
        fallback: "",
      });
    const text = JSON.stringify(m);
    assert.ok(!text.includes(diagram) && !text.includes("Fixture diagram"));
  }

  // The publication view and criterion 6: Carol may read the published host and library, and
  // nothing else; she is no author.
  const published = await publish(host);
  {
    const m = await manifest(carol, host, "publication-live");
    assert.equal(m.story, host);
    assert.equal(m.publicationId, published.publicationId);
    assert.equal(m.revisionId, published.headRevisionId);
    assert.equal(section(m, "in-first").status, "ok");
    assert.equal(section(m, "in-first").documentId, lib);
    // Notes travel to a reader with read access only (S15): the host's own slide and the
    // shared section's slide, in both instances.
    assert.equal(scene(m, "s-open").notes, NOTES["s-open"]);
    assert.equal(scene(m, "in-first/s-why").notes, NOTES["s-why"]);
    assert.equal(scene(m, "in-recap/s-why").notes, NOTES["s-why"]);
    // Every scene but the loop's, which Carol cannot read.
    assert.deepEqual(
      okScenes(m).sort(),
      OK_HOST_SCENES.filter((id) => !id.startsWith("in-loop/")).sort(),
    );
    for (const entry of m.scenes.filter((s) => s.status === "ok"))
      assert.equal(entry.revisionKind, "publication");
    // A and B are unpublished drafts Carol cannot read: the loop is restricted for her.
    assert.deepEqual(
      Object.keys(section(m, "in-loop")).sort(),
      PLACEHOLDER_KEYS,
    );
    assert.equal(section(m, "in-loop").status, "restricted");
    // A reader has no revision view of the story: the same 404 as an unknown id.
    await assert.rejects(manifest(carol, host), (e) => e.code === "not-found");
  }

  // DG-292 mode. `explore` leaves the notes key out of every scene (absent, not empty);
  // `present` carries them for anyone who can read the scene (S15); no mode keeps the DG-288
  // payload (notes, as `present`). A scene the reader may not read is the same three-key
  // placeholder in every mode, and nothing of its notes travels.
  {
    const noNotesKey = (m) =>
      m.scenes.every((entry) => !Object.hasOwn(entry, "notes"));
    // Carol, a publication reader, on the published host: notes on the host's slide and on
    // the shared section's slides in present, none in explore; the loop stays restricted.
    const plain = await manifest(carol, host, "publication-live");
    const present = await manifest(carol, host, "publication-live", "present");
    const explore = await manifest(carol, host, "publication-live", "explore");
    for (const m of [plain, present]) {
      assert.equal(scene(m, "s-open").notes, NOTES["s-open"]);
      assert.equal(scene(m, "in-first/s-why").notes, NOTES["s-why"]);
    }
    assert.ok(noNotesKey(explore));
    const exploreText = JSON.stringify(explore);
    assert.ok(!exploreText.includes('"notes"'));
    for (const text of Object.values(NOTES))
      assert.ok(!exploreText.includes(text), "no note text in explore");
    for (const m of [plain, present, explore]) {
      assert.deepEqual(
        Object.keys(section(m, "in-loop")).sort(),
        PLACEHOLDER_KEYS,
      );
      assert.equal(section(m, "in-loop").status, "restricted");
      assert.deepEqual(okScenes(m).sort(), okScenes(present).sort());
    }
    // Explore is the same resolution without notes: same entries, statuses and diagnostics.
    const strip = ({ notes: _notes, ...rest }) => rest;
    assert.deepEqual(explore.scenes, present.scenes.map(strip));
    assert.deepEqual(explore.sections, present.sections);
    assert.deepEqual(explore.routes, present.routes);
    assert.deepEqual(explore.diagnostics, present.diagnostics);

    // An asset scene the reader may not read: Bob co-authors Team but has no grant on Secret,
    // so the diagram scene there is `restricted` for him in both modes and its notes never
    // reach him; Alice, who may read it, gets its notes in present only.
    const secretDiagram = (
      await content.create({
        actor: alice,
        input: {
          folderId: secret.id,
          title: "Secret diagram",
          kind: "diagram",
          yaml: 'diagram: "1"\ntitle: Secret diagram\nnodes:\n  - id: a\n  - id: b\n',
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value.id;
    await publish(secretDiagram);
    const SCENE_NOTES = {
      open: "Point at the open diagram.",
      secret: "Only for the owners of Secret.",
    };
    const modeHost = await story(
      team.id,
      "Mode host",
      valid(
        [
          "---",
          "kind: customer-pitch",
          "template: corporate",
          "title: Mode host",
          "story:",
          "  scenes:",
          "    - type: diagram",
          "      id: sc-open",
          "      title: Open diagram",
          `      ref: ws/${diagram}`,
          "      fallback: The open diagram",
          `      notes: ${SCENE_NOTES.open}`,
          "    - type: diagram",
          "      id: sc-secret",
          "      title: Secret diagram scene",
          `      ref: ws/${secretDiagram}`,
          "      fallback: The secret diagram",
          `      notes: ${SCENE_NOTES.secret}`,
          "  routes:",
          "    - title: Main",
          "      id: rt-main",
          "      default: true",
          "      stops: [s-open, sc-open, sc-secret]",
          "---",
          "",
          "--- {#s-open}",
          "# Opening",
          "",
        ].join("\n"),
        NOTES,
      ),
    );
    const RESTRICTED = {
      id: "sc-secret",
      status: "restricted",
      fallback: "The secret diagram",
    };
    for (const mode of [undefined, "present", "explore"]) {
      const m = await manifest(bob, modeHost, "revision-live", mode);
      assert.deepEqual(scene(m, "sc-secret"), RESTRICTED, String(mode));
      assert.equal(scene(m, "sc-open").status, "ok");
      assert.equal(scene(m, "s-open").status, "ok");
      const text = JSON.stringify(m);
      assert.ok(!text.includes(SCENE_NOTES.secret), String(mode));
      assert.ok(!text.includes(secretDiagram), String(mode));
      if (mode === "explore") assert.ok(noNotesKey(m));
      else {
        assert.equal(scene(m, "sc-open").notes, SCENE_NOTES.open);
        assert.equal(scene(m, "s-open").notes, NOTES["s-open"]);
      }
    }
    const owner = await manifest(alice, modeHost, "revision-live", "present");
    assert.equal(scene(owner, "sc-secret").status, "ok");
    assert.equal(scene(owner, "sc-secret").notes, SCENE_NOTES.secret);
    assert.ok(
      noNotesKey(await manifest(alice, modeHost, "revision-live", "explore")),
    );
    // Any other mode is refused before anything is resolved.
    const resolvedBefore = measures.length;
    for (const mode of ["", "check", "Explore", "presenter"])
      await assert.rejects(
        manifest(bob, modeHost, "revision-live", mode),
        (e) => e.code === "invalid-input",
        mode,
      );
    assert.equal(measures.length, resolvedBefore);
  }

  // revisionKind (P37): the author's revision view of the published head is a publication;
  // after a further save it is a draft, while the publication view keeps the publication.
  {
    const before = await manifest(alice, host);
    assert.equal(scene(before, "s-open").revisionKind, "publication");
    const draft = await save(host, `${hostText(lib)}\n`);
    const after = await manifest(alice, host);
    assert.equal(after.revisionId, draft);
    assert.equal(scene(after, "s-open").revisionKind, "draft");
    assert.equal(scene(after, "in-first/s-why").revisionKind, "publication");
    const reader = await manifest(carol, host, "publication-live");
    assert.equal(reader.revisionId, published.headRevisionId);
    assert.equal(scene(reader, "s-open").revisionKind, "publication");
  }

  // Scope 4: `publication-approved` is the approval's recorded dependency set. A host saved
  // through the save path records a pin of the library's current publication (DG-288b1) and
  // resolves it through that pin; a reference the approved set does not hold (every link of
  // `host`, whose published first revision was written without pins) is `restricted` there,
  // never followed live.
  const sealedLibrary = await record(lib);
  const pinnedHost = await story(team.id, "Pinned host", "# Pinned host\n");
  // Every section links the library (no draft loop: approval refuses a draft part).
  await save(
    pinnedHost,
    hostText(lib).replaceAll(`link: ws/${a}#se-loop`, `link: ws/${lib}#se-gov`),
  );
  await publish(pinnedHost);
  {
    const m = await manifest(carol, pinnedHost, "publication-approved");
    for (const key of ["in-first", "in-loop"]) {
      assert.equal(section(m, key).status, "ok", key);
      assert.equal(section(m, key).revisionId, sealedLibrary.headRevisionId);
    }
    const unpinned = await manifest(alice, host, "publication-approved");
    for (const key of ["in-first", "in-recap", "in-loop"])
      assert.deepEqual(section(unpinned, key), {
        id: key,
        status: "restricted",
        fallback: "",
      });
    assert.equal(
      section(await manifest(alice, host, "publication-live"), "in-first")
        .status,
      "ok",
      "the live view of the same publication follows the library",
    );
  }

  // Criterion 4: two sessions opened before and after a republish of the linked library get
  // different `resolvedAt` and section revisions; the route takes no session parameter, so the
  // first session's manifest cannot be asked for again.
  {
    const first = await manifest(carol, host, "publication-live");
    await save(
      lib,
      libraryText.replace("The s-how slide.", "The s-how slide, revised."),
    );
    const republished = await publish(lib);
    const second = await manifest(carol, host, "publication-live");
    assert.ok(!("session" in first) && !("sessionId" in first));
    assert.ok(Date.parse(second.resolvedAt) > Date.parse(first.resolvedAt));
    assert.equal(
      section(first, "in-first").revisionId,
      sealedLibrary.headRevisionId,
    );
    assert.equal(
      section(second, "in-first").revisionId,
      republished.headRevisionId,
    );
    assert.notEqual(
      section(second, "in-first").revisionId,
      section(first, "in-first").revisionId,
    );
    assert.equal(
      scene(second, "in-first/s-how").revisionId,
      republished.headRevisionId,
    );
    // The approved view keeps the sealed pin; the live view of the same publication moves on.
    assert.equal(
      section(
        await manifest(carol, pinnedHost, "publication-approved"),
        "in-first",
      ).revisionId,
      sealedLibrary.headRevisionId,
    );
    assert.equal(
      section(await manifest(carol, pinnedHost, "publication-live"), "in-first")
        .revisionId,
      republished.headRevisionId,
    );

    // Over HTTP, as Carol: `view` and `mode` (DG-292) are the only query keys. The first
    // session's revision and time, a session id or an unknown mode are refused (400) before
    // any resolution; a plain GET resolves afresh.
    const SESSION = "S".repeat(43);
    const match = compileRoutes([storyManifestRoutes]);
    const dependencies = {
      identity: {
        authenticate: async ({ sessionToken }) => {
          if (sessionToken !== SESSION)
            throw new IdentityError("authentication-required");
          return carol;
        },
      },
      storyManifests: storyManifestAdapter({ resolution }),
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
        failure(
          req,
          res,
          mapped.status,
          mapped.code,
          mapped.message,
          requestId,
        );
      }
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const get = (path) =>
      new Promise((resolve, reject) => {
        const req = request(
          {
            host: "127.0.0.1",
            port: server.address().port,
            path,
            method: "GET",
            headers: { Cookie: `__Host-atlas_session=${SESSION}` },
            agent: false,
          },
          (res) => {
            const chunks = [];
            res.on("data", (chunk) => chunks.push(chunk));
            res.on("end", () =>
              resolve({
                status: res.statusCode,
                body: JSON.parse(Buffer.concat(chunks).toString() || "null"),
              }),
            );
          },
        );
        req.on("error", reject);
        req.end();
      });
    const url = `/api/v1/stories/${host}/manifest`;
    const before = measures.length;
    for (const query of [
      `?view=publication-live&revisionId=${first.revisionId}&resolvedAt=${encodeURIComponent(first.resolvedAt)}`,
      `?revisionId=${first.revisionId}`,
      `?resolvedAt=${encodeURIComponent(first.resolvedAt)}`,
      `?session=${randomUUID()}`,
      `?sessionId=${randomUUID()}`,
      "?mode=check",
      "?mode=Explore",
      "?view=publication-live&mode=",
      "?mode=explore&mode=present",
    ]) {
      const refused = await get(`${url}${query}`);
      assert.equal(refused.status, 400, query);
      if (query.includes("mode="))
        assert.equal(
          refused.body.code ?? refused.body.error?.code,
          "invalid-request",
        );
    }
    assert.equal(measures.length, before, "a refused query resolves nothing");
    const fresh = await get(`${url}?view=publication-live`);
    assert.equal(fresh.status, 200);
    assert.ok(
      Date.parse(fresh.body.resolvedAt) > Date.parse(second.resolvedAt),
    );
    assert.equal(
      fresh.body.sections.find((x) => x.id === "in-first").revisionId,
      republished.headRevisionId,
    );
    // DG-292 over HTTP: explore has no notes key in any scene, present has the notes.
    const explored = await get(`${url}?view=publication-live&mode=explore`);
    assert.equal(explored.status, 200);
    assert.ok(explored.body.scenes.every((e) => !Object.hasOwn(e, "notes")));
    assert.ok(!JSON.stringify(explored.body).includes(NOTES["s-open"]));
    const presented = await get(`${url}?mode=present`);
    assert.equal(presented.status, 200);
    assert.equal(
      presented.body.scenes.find((e) => e.id === "s-open").notes,
      NOTES["s-open"],
    );
  }

  // Criterion 5: revoke Bob's Library grant; the next scene fetch, by the scene's own revision
  // and publication, answers the same 404 as an unknown id (the player's placeholder), and the
  // next manifest shows `restricted`.
  const before = await manifest(bob, host);
  const fetched = scene(before, "in-first/s-why");
  assert.equal(fetched.status, "ok");
  assert.equal(fetched.documentId, lib);
  assert.ok(
    fetched.publicationId,
    "Bob's view follows the library's publication",
  );
  // Each read starts only when it is awaited: two reads started together and awaited one by one
  // leave the second's rejection unhandled while the first settles (a run fails on load).
  const fetchScene = () => [
    () =>
      history.revision({
        actor: bob,
        documentId: fetched.documentId,
        revisionId: fetched.revisionId,
      }),
    () =>
      reads.publication({ actor: bob, publicationId: fetched.publicationId }),
  ];
  {
    const [revision, publication] = await Promise.all(
      fetchScene().map((fetch) => fetch()),
    );
    assert.equal(revision.id, fetched.revisionId);
    assert.ok(revision.yaml.includes("The s-why slide."));
    assert.equal(publication.id, fetched.publicationId);
  }
  await store.transaction(
    (tx) =>
      tx.query(
        "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
        [library.id, bob.objectId],
      ),
    { policyMutation: true },
  );
  for (const fetch of fetchScene())
    await assert.rejects(fetch, (e) => e.code === "not-found");
  {
    const m = await manifest(bob, host);
    assert.equal(section(m, "in-first").status, "restricted");
    assert.deepEqual(
      Object.keys(section(m, "in-first")).sort(),
      PLACEHOLDER_KEYS,
    );
  }

  // Frank reads nothing: the story itself is the same 404 as an unknown id, in either view.
  for (const id of [host, randomUUID()])
    for (const view of ["revision-live", "publication-live"])
      await assert.rejects(
        manifest(frank, id, view),
        (e) => e.code === "not-found",
      );
  await assert.rejects(
    manifest(alice, secretHost, "publication-live"),
    (e) => e.code === "not-found",
    "an unpublished story has no publication view",
  );

  // Criterion 10: policy decisions and store reads per manifest for the pilot story and the
  // study 8 story, printed for the RS-26 study 8 note. Both are Alice's revision view.
  const hostMeasure = measures.at(-1);
  const pilotSlides = [
    ...readFileSync(PILOT, "utf8").matchAll(/^--- \{#([a-z][a-z0-9-]*)/gm),
  ].map((match) => match[1]);
  /** The pilot deck as a story whose route ends in the library's governance section. */
  const pilotText = (libraryId) =>
    readFileSync(PILOT, "utf8").replace(
      /^title: .*$/m,
      (line) =>
        `${line}\nstory:\n  sections:\n    - link: ws/${libraryId}#se-gov\n      id: in-governance\n      title: "Governance"\n      exits: {}\n  routes:\n    - title: Pitch\n      id: rt-pitch\n      default: true\n      stops: [${[...pilotSlides, "in-governance"].join(", ")}]`,
    );
  const pilot = await story(team.id, "Pilot", pilotText(lib));
  const pilotManifest = await manifest(alice, pilot);
  const pilotMeasure = measures.at(-1);
  assert.equal(pilotManifest.scenes.length, pilotSlides.length + 2);
  assert.ok(pilotManifest.scenes.every((s) => s.status === "ok"));
  assert.equal(section(pilotManifest, "in-governance").status, "ok");

  // The study 8 story's shape (tests/fixtures/stories/synthetic-large-story.json): owned
  // sections A, B and C; L1 linked twice, L2 and L3 once, each from a story of its own; three
  // routes. Its diagram scenes show the published fixture diagram; its image, document,
  // illustration, demo and video scenes are slides here (no such asset is seeded).
  const study8 = JSON.parse(
    readFileSync(new URL("synthetic-large-story.json", STORIES), "utf8"),
  );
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
        `      ref: ws/${diagram}`,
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
  for (const name of ["L1", "L2", "L3"]) {
    const linked = study8.sections.find((s) => s.section === name);
    const own = `se-${name.toLowerCase()}`;
    study8Libraries[name] = await story(
      library.id,
      `Study 8 ${name}`,
      study8Text({
        title: `Study 8 ${name}`,
        sections: [linked],
        routes: [{ title: "All", id: "rt-all", default: true, stops: [own] }],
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
            // A nested instance is reached through its owned section.
            !linkedSections.some((l) => l.parent && instanceId(l.id) === stop),
        ),
      })),
    }),
  );
  const study8Manifest = await manifest(alice, study8Story);
  const study8Measure = measures.at(-1);
  assert.equal(study8Manifest.scenes.length, study8.counts.sceneInstances);
  assert.ok(
    study8Manifest.scenes.every((s) => s.status === "ok"),
    JSON.stringify(study8Manifest.scenes.filter((s) => s.status !== "ok")),
  );
  assert.equal(
    study8Manifest.sections.filter((s) => s.status === "ok").length,
    linkedSections.length,
  );

  assert.ok(measures.length > 0);
  for (const m of measures) assert.ok(m.decisions > 0 && m.loads > 0);
  console.log(
    `story-manifest measure: ${JSON.stringify({
      pilot: pilotMeasure,
      study8: study8Measure,
      depth3: depth3Measure,
      host: hostMeasure,
      count: measures.length,
    })}`,
  );
  // DG-290 criterion 5, database half. Bob reads the Gallery's publications; a Team story
  // shows the Gallery's published Image asset as an image scene. Positive control first: the
  // manifest's scene is readable and the picture's bytes come through the publication's
  // content route, as the image adapter reads them (snapshot, then its `contentUrl`). Then the
  // Gallery's owners take Bob off its share (the share dialog's setGrants): the next manifest
  // gives the scene exactly the placeholder with the author's fallback, and the same route
  // answers the 404 an unknown asset id gets, body for body.
  {
    const gallery = await folder("Gallery", [[bob, "reader"]]);
    const bytes = randomBytes(64);
    const object = { id: randomUUID(), key: `image/${randomUUID()}` };
    const hash = `sha256:${sha(bytes)}`;
    await store.transaction(async (tx) => {
      await tx.query(
        "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status) VALUES($1,$2,$3,$4,$5,'validated')",
        [object.id, object.key, hash, bytes.length, "image/png"],
      );
      await tx.query(
        "INSERT INTO asset_bytes(object_key,bytes) VALUES($1,$2)",
        [object.key, bytes],
      );
    });
    const image = (
      await content.createImage({
        actor: alice,
        folderId: gallery.id,
        title: "Network overview",
        descriptor: `asset: ${hash}\ntitle: Network overview\nalt: Boxes and arrows\ncaption: "The network"\n`,
        assetId: object.id,
        requestId: randomUUID(),
      })
    ).value;
    const imagePublication = (await publish(image.id)).publicationId;
    const FALLBACK = "The network overview: boxes and arrows";
    const imageHost = await story(
      team.id,
      "Image host",
      valid(
        [
          "---",
          "kind: customer-pitch",
          "template: corporate",
          "title: Image host",
          "story:",
          "  scenes:",
          "    - type: image",
          "      id: sc-pic",
          "      title: Network overview",
          `      ref: ws/${image.id}`,
          "      alt: Boxes and arrows",
          `      fallback: "${FALLBACK}"`,
          "  routes:",
          "    - title: Pitch",
          "      id: rt-pitch",
          "      default: true",
          "      stops: [s-open, sc-pic]",
          "---",
          "",
          "--- {#s-open}",
          "# Opening",
          "",
        ].join("\n"),
      ),
    );

    const SESSION = "B".repeat(43);
    const match = compileRoutes([assetRoutes]);
    const dependencies = {
      identity: {
        authenticate: async ({ sessionToken }) => {
          if (sessionToken !== SESSION)
            throw new IdentityError("authentication-required");
          return bob;
        },
      },
      assets: createAssetServices({
        ...settings,
        administratorEvidence,
        byteStore: createDatabaseByteStore({ store }),
      }),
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
        failure(
          req,
          res,
          mapped.status,
          mapped.code,
          mapped.message,
          requestId,
        );
      }
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise((resolve) => server.close(resolve)));
    /** Bob's GET of `path`: the status, the bytes, and a JSON body without its request id. */
    const fetchAs = (path) =>
      new Promise((resolve, reject) => {
        const req = request(
          {
            host: "127.0.0.1",
            port: server.address().port,
            path,
            method: "GET",
            headers: { Cookie: `__Host-atlas_session=${SESSION}` },
            agent: false,
          },
          (res) => {
            const chunks = [];
            res.on("data", (chunk) => chunks.push(chunk));
            res.on("end", () => {
              const body = Buffer.concat(chunks);
              const json = /json/.test(res.headers["content-type"] ?? "")
                ? JSON.parse(body.toString())
                : null;
              if (json) delete json.requestId;
              resolve({ status: res.statusCode, bytes: body, json });
            });
          },
        );
        req.on("error", reject);
        req.end();
      });

    const readable = scene(await manifest(bob, imageHost), "sc-pic");
    assert.equal(readable.status, "ok");
    assert.equal(readable.type, "image");
    assert.ok(readable.capabilities.includes("show"));
    assert.equal(readable.documentId, image.id);
    assert.equal(readable.publicationId, imagePublication);
    const shot = await reads.publicationSnapshot({
      actor: bob,
      publicationId: readable.publicationId,
    });
    const route = `/api/v1/publications/${readable.publicationId}/assets/${object.id}/content`;
    assert.deepEqual(
      shot.snapshot.assets.map((a) => [a.id, a.contentUrl]),
      [[object.id, route]],
    );
    const shown = await fetchAs(route);
    assert.equal(shown.status, 200, JSON.stringify(shown.json));
    assert.ok(shown.bytes.equals(bytes), "the picture's own bytes");

    const version = (
      await store.transaction((tx) =>
        tx.query("SELECT version FROM folders WHERE id=$1", [gallery.id]),
      )
    ).rows[0].version;
    const user = (actor) => ({
      type: "user",
      objectId: actor.objectId,
      tenantId,
    });
    await folders.setGrants({
      actor: alice,
      folderId: gallery.id,
      input: {
        accessMode: "restricted",
        grants: [alice, dave].map((owner) => ({
          principal: user(owner),
          role: "folder-owner",
        })),
        owners: [user(alice), user(dave)],
      },
      ifMatch: aggregateEtag({
        tenantId,
        kind: "folder",
        id: gallery.id,
        version,
      }),
      requestId: randomUUID(),
    });

    const revoked = scene(await manifest(bob, imageHost), "sc-pic");
    assert.deepEqual(revoked, {
      id: "sc-pic",
      status: "restricted",
      fallback: FALLBACK,
    });
    const unknown = await fetchAs(
      `/api/v1/publications/${readable.publicationId}/assets/${randomUUID()}/content`,
    );
    assert.equal(unknown.status, 404);
    assert.deepEqual(unknown.json, {
      error: unknown.json.error,
      code: "not-found",
    });
    const refused = await fetchAs(route);
    assert.equal(refused.status, 404);
    assert.deepEqual(refused.json, unknown.json);
    await assert.rejects(
      reads.publicationSnapshot({
        actor: bob,
        publicationId: imagePublication,
      }),
      (e) => e.code === "not-found",
    );
  }
});
