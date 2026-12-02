/**
 * DG-296 on PostgreSQL: the follow-up from a session, end to end over the real composition.
 * A presenter (Alice) presents a host story through its default route with the player's own
 * navigation and coverage code (src/story-player/), the draft is composed, checked and saved
 * with the front end's own functions (src/managed/story-follow-up*.ts) through the content
 * create service into her Personal root, then read over the hosted MCP tools.
 *
 * The host story has slides, a diagram scene, a shared section of a Library story everyone in
 * the Library may read and a shared section of a story in a folder only its owners may read.
 *
 * - Criterion 5: across the session and the save, every managed table gains only rows that
 *   name the new document or its revisions.
 * - Criterion 6: Bob reads the host story but not the secret source. His own Explore follow-up
 *   lists that entry as "A part you could not show", with no title, directive or words of it;
 *   Alice's follow-up text placed where Bob may read it resolves that part as restricted (no
 *   target) for him, in document_read and in document_read_flattened.
 * - Criterion 8: Alice's Markdown export (document_read_flattened) writes out each covered
 *   scene's live words and no "Part not available".
 * - Criterion 10: document_validate accepts the saved document as a save of it, and
 *   document_read opens it with its exact text.
 */
import { personalFolders } from "./personal-folders.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { readFileSync } from "node:fs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import pg from "pg";
import { runnerImport } from "vite";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import { initializeResponse } from "../../server/managed/http.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { FLATTEN_NOTES } from "../../server/managed/document-flatten.mjs";
import {
  MCP_PATH,
  flowAdapter,
  mcpAdapter,
  mcpMethodNotAllowed,
  mcpRoutes,
} from "../../server/managed/routes/mcp.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { findStarterContent, noPackContent } from "./helpers/active-pack.mjs";
import { assertStoredWithIds } from "../tests/helpers/stored-heading-ids.mjs";

// The `corporate` story template the stories name: the active pack's starter
// template (null when the pack seeds none, and the case skips).
const CORPORATE_TEMPLATE = findStarterContent(
  "templates/corporate.story-template.yaml",
);

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const ORIGIN = configInput.origin;
const cursorKeys = `it:${Buffer.alloc(32, 13).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const apiKeySecret = () => `atlas_${randomBytes(48).toString("base64url")}`;
const sha = (value) => createHash("sha256").update(value).digest("hex");

// The front end's own session and follow-up code, as the player and the review dialog run it.
const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { createNavigator } = await load("src/story-player/navigation.ts");
const { createCoverage, describeCovered, routeOf } = await load(
  "src/story-player/coverage.ts",
);
const { composeFollowUp, coveredFrom, RESTRICTED_ENTRY_LABEL } = await load(
  "src/managed/story-follow-up.ts",
);
const { checkFollowUp, followUpSavable, saveFollowUp } = await load(
  "src/managed/story-follow-up-save.ts",
);

function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString();
          resolve({
            status: res.statusCode,
            body: text,
            json: text ? JSON.parse(text) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

/** `/mcp` as managed-mcp.test.mjs serves it. */
async function serveMcp(t, dependencies) {
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    if ((req.url ?? "").split("?")[0] !== MCP_PATH) {
      res.writeHead(404);
      return res.end();
    }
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
  return server.address().port;
}

/**
 * Presents (or explores) `manifest` along its default route to its end, as the player does:
 * every step recorded in the coverage list. Answers the visits.
 */
function walk(manifest) {
  const nav = createNavigator(manifest);
  const coverage = createCoverage();
  let state = nav.start();
  coverage.record(state);
  for (let n = 0; n < 50 && nav.successor(state).kind !== "end"; n++) {
    state = nav.next(state);
    coverage.record(state);
  }
  assert.equal(nav.successor(state).kind, "end", "the route ends");
  return coverage.list();
}

const compose = (manifest, visits) =>
  composeFollowUp({
    storyId: manifest.story,
    storyTitle: manifest.title,
    date: "2026-11-06",
    covered: coveredFrom(visits, describeCovered(manifest), routeOf(manifest)),
  });

test("the follow-up from a session on PostgreSQL: one document, live scenes for each reader, MCP reads it", async (t) => {
  if (!CORPORATE_TEMPLATE)
    return t.skip(noPackContent("story template `corporate`"));
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_story_follow_up_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    FRESH_MIGRATION,
  );
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-follow-up-engine-"));
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(engineDir, { recursive: true, force: true });
  });
  await buildManagedEngine({ outDir: engineDir });
  const engine = await import(
    pathToFileURL(join(engineDir, "content-engine.mjs")).href
  );

  // People: Alice presents and owns every folder with Dave, who approves. Bob co-authors in
  // the Library (he reads the host story) and has no grant on Secret.
  const adminGroup = randomUUID();
  const now = Date.now();
  const bySecret = new Map();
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
      expiresAt: now + 3600000,
      writableUntil: now + 3600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
    const secret = apiKeySecret();
    bySecret.set(secret, actor);
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return { actor, secret };
  }
  const alice = await employee("Alice"),
    bob = await employee("Bob"),
    dave = await employee("Dave");

  const compatibility = {
    contentCompatibility: createContentCompatibility({
      loadEngine: () => engine,
    }),
    catalogCompatibility: createCatalogCompatibility({
      loadEngine: () => engine,
    }),
  };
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
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    seams: {
      store,
      loadEngine: () => engine,
      administratorEvidence,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory,
      createContentServices: (config) =>
        createContentServices({ ...config, ...compatibility }),
      createReviewServices: (config) =>
        createReviewServices({ ...config, ...compatibility }),
    },
  });
  t.after(() => composed.close());
  const mcp = mcpAdapter({
    ...composed.dependencies,
    flow: flowAdapter({ loadEngine: () => engine }),
    allowedOrigins: [ORIGIN],
    appOrigin: ORIGIN,
    rateLimit: {
      capacity: 10000,
      refillPerMinute: 100000,
      personCapacity: 10000,
      personRefillPerMinute: 100000,
    },
    authenticateBearer: async (key) => {
      const actor = bySecret.get(key);
      if (!actor) throw new IdentityError("authentication-required");
      return actor;
    },
  });
  const mcpPort = await serveMcp(t, { mcp });
  let rpcId = 1;
  /** One MCP tool call as `who`, over HTTP with that person's API key; answers its value. */
  const ok = async (who, toolName, args) => {
    const text = JSON.stringify({
      jsonrpc: "2.0",
      id: rpcId++,
      method: "tools/call",
      params: { name: toolName, arguments: args },
    });
    const response = await call(mcpPort, MCP_PATH, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${who.secret}`,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
      },
      body: text,
    });
    assert.equal(response.status, 200, response.body);
    const result = response.json.result;
    assert.ok(result, response.body);
    assert.notEqual(
      result.isError,
      true,
      `${toolName}: ${result.content[0].text.slice(0, 2000)}`,
    );
    return JSON.parse(result.content[0].text);
  };

  const settings = {
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence,
  };
  const folders = createFolderServices({ ...settings, directory });
  const content = createContentServices({ ...settings, ...compatibility });
  const review = createReviewServices({ ...settings, ...compatibility });
  // Each Personal area exists before the session: its creation is not the session's.
  const personalRoot = new Map();
  for (const who of [alice, bob])
    personalRoot.set(
      who,
      (await personalFolders(folders, { actor: who.actor, requestId: "p" }))
        .value.id,
    );

  /** A top-level restricted folder Alice and Dave own, with further grants. */
  const folder = (folderName, people) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          name: folderName,
          ownerIds: [alice.actor.id, dave.actor.id],
          accessMode: "restricted",
          audit: {
            actorId: alice.actor.id,
            action: "fixture",
            requestId: "r",
          },
        });
        for (const [who, role] of [
          [alice, "folder-owner"],
          [dave, "folder-owner"],
          ...people,
        ])
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: who.actor.objectId,
            role,
          });
        return f;
      },
      { policyMutation: true },
    );
  const library = await folder("Library", [[bob, "contributor"]]),
    secret = await folder("Secret", []),
    brand = await folder("Brand", [[bob, "reader"]]);

  const record = (id) =>
    store.read((tx) =>
      tx.readModels.documents.getProjectionRecord({ tenantId, id }),
    );
  /** Publishes `documentId`'s head in place: Alice proposes, Dave approves. */
  const publish = async (documentId) => {
    const d = await record(documentId);
    const proposal = await review.submit({
      actor: alice.actor,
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
      actor: dave.actor,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: d.publicationId ?? null,
        submittedRevisionId: d.headRevisionId,
        comment: "Approved.",
      },
      ifMatch: (
        await review.proposal({ actor: dave.actor, proposalId: proposal.id })
      ).etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
    assert.ok((await record(documentId)).publicationId, "published");
  };
  const create = async (who, folderId, title, kind, yaml) =>
    (
      await content.create({
        actor: who.actor,
        input: {
          folderId,
          title,
          kind,
          yaml,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value.id;

  // The `corporate` template the stories name, published.
  const template = (
    await content.createTemplate({
      actor: alice.actor,
      folderId: brand.id,
      title: "Corporate",
      manifest: readFileSync(CORPORATE_TEMPLATE, "utf8"),
      requestId: randomUUID(),
    })
  ).value;
  await publish(template.id);

  /** A story made valid for `corporate`: the customer field and a body line per slide. */
  const valid = (text) =>
    text
      .replace(
        "template: corporate\n",
        "template: corporate\ncustomer: Fixture\n",
      )
      .replace(
        /^(--- \{#([\w-]+)\}\n# .*)$/gm,
        (_, heading, id) => `${heading}\n\nThe ${id} slide.`,
      );
  /** The first revision of a story (no create service for the kind). */
  const story = async (folderId, title, text) => {
    const created = await store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId,
        ownerId: alice.actor.id,
        title,
        kind: "story",
        visibility: "shared",
        revision: {
          sourceBytes: Buffer.from(text),
          actorId: alice.actor.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
        },
        audit: {
          actorId: alice.actor.id,
          action: "story-follow-up.fixture",
          requestId: randomUUID(),
        },
      }),
    );
    return created.document?.id ?? created.id;
  };

  // Sources: the Library story (RS-26 study 1 fixture), a diagram, and the secret story.
  const lib = await story(
    library.id,
    "Governance library",
    valid(
      readFileSync(
        new URL(
          "../../tests/fixtures/stories/linked-section-library.md",
          import.meta.url,
        ),
        "utf8",
      ),
    ),
  );
  await publish(lib);
  const diagram = await create(
    alice,
    library.id,
    "Platform diagram",
    "diagram",
    'diagram: "1"\ntitle: Platform diagram\nnodes:\n  - id: a\n  - id: b\n',
  );
  await publish(diagram);
  const vault = await story(
    secret.id,
    "Vault plan",
    valid(`---
kind: customer-pitch
template: corporate
title: Vault plan
story:
  sections:
    - title: Vault
      id: se-vault
      scenes: [s-keys]
      exits: [done]
  routes:
    - title: All
      id: rt-vault
      default: true
      stops: [se-vault]
---

--- {#s-keys}
# Key custody
`),
  );
  await publish(vault);
  const host = await story(
    library.id,
    "Platform tour",
    valid(`---
kind: customer-pitch
template: corporate
title: Platform tour
story:
  scenes:
    - type: slide
      id: s-open
    - type: diagram
      id: sc-arch
      title: "The architecture"
      ref: ws/${diagram}
      explanation: "How the platform parts fit."
      fallback: "The architecture as a picture"
    - type: slide
      id: s-mid
    - type: slide
      id: s-close
  sections:
    - link: ws/${vault}#se-vault
      id: in-vault
      title: "Vault"
      exits:
        done: s-mid
    - link: ws/${lib}#se-gov
      id: in-gov
      title: "Governance"
      exits:
        done: s-close
        deep: s-close
  routes:
    - title: Main
      id: rt-main
      default: true
      stops: [s-open, sc-arch, in-vault, s-mid, in-gov, s-close]
---

--- {#s-open}
# Opening

--- {#s-mid}
# Middle

--- {#s-close}
# Close
`),
  );

  // What each covered scene says (valid() writes "The <id> slide." under each slide heading).
  const OWN_WORDS = [
    "The s-open slide.",
    "How the platform parts fit.",
    "The architecture as a picture",
    "The s-mid slide.",
    "The s-why slide.",
    "The s-how slide.",
    "The s-close slide.",
  ];
  const SECRET_WORDS = "The s-keys slide.";

  // Criterion 5: every managed table, counted before and after the session and the save.
  const tables = (
    await db.query(
      `SELECT table_name FROM information_schema.tables
        WHERE table_schema='public' AND table_type='BASE TABLE'
          AND table_name<>'schema_migrations' ORDER BY table_name`,
    )
  ).rows.map((row) => row.table_name);
  assert.ok(tables.includes("documents") && tables.includes("revisions"));
  const counts = async () => {
    const out = {};
    for (const table of tables)
      out[table] = Number(
        (await db.query(`SELECT count(*)::bigint AS n FROM public."${table}"`))
          .rows[0].n,
      );
    return out;
  };
  /** Rows of `table` that name any of `ids` anywhere in them. */
  const naming = async (table, ids) =>
    Number(
      (
        await db.query(
          `SELECT count(*)::bigint AS n FROM public."${table}" x
            WHERE to_jsonb(x)::text LIKE ANY($1)`,
          [ids.map((id) => `%${id}%`)],
        )
      ).rows[0].n,
    );

  // DG-479: the spelling lexicon holds corpus words and no document id, and a save adds the
  // words its text brings. A new word counts as the document's when the document's own search
  // rows hold it; any other new word is residue.
  const lexicon = async () =>
    new Set(
      (await db.query("SELECT word FROM public.search_lexicon")).rows.map(
        (row) => row.word,
      ),
    );
  const wordsOf = async (documentId, words) => {
    let found = 0;
    for (const word of words)
      if (
        Number(
          (
            await db.query(
              `SELECT count(*)::bigint AS n FROM (
                 SELECT to_jsonb(t)::text AS row FROM public.document_search_text t WHERE t.document_id=$1
                 UNION ALL
                 SELECT to_jsonb(p)::text FROM public.document_search_parts p WHERE p.document_id=$1
               ) x WHERE x.row LIKE $2`,
              [documentId, `%${word}%`],
            )
          ).rows[0].n,
        ) > 0
      )
        found++;
    return found;
  };

  const before = await counts();
  const wordsBefore = await lexicon();
  // Criterion 5's "session", as this suite runs it: one manifest read (what the Present page
  // asks the server for when it opens) plus the player's pure functions in this process
  // (navigation, coverage, composition, check), then the save. The hosted page's own reads in a
  // browser are not repeated here; the walk step storyFollowUpWalk
  // (scripts/tests/managed-e2e-browser.mjs) is the browser proof. It starts in the reader: the
  // story's scenes read with Next, then More, then "Create follow-up draft" (DG-412, owner
  // ruling 2026-11-22: the presenter has no follow-up).
  // The session: Alice presents her draft (present mode), as the Present page reads it.
  const presented = await composed.dependencies.storyManifests.manifest({
    actor: alice.actor,
    documentId: host,
    view: "revision-live",
    mode: "present",
  });
  const visits = walk(presented);
  const nodes = visits.map((visit) => visit.node);
  for (const key of [
    "s-open",
    "sc-arch",
    "in-vault/s-keys",
    "s-mid",
    "in-gov/s-why",
    "in-gov/s-how",
    "s-close",
  ])
    assert.ok(nodes.includes(key), `${key} covered: ${nodes.join(", ")}`);
  const draft = compose(presented, visits);
  assert.equal(draft.kind, "draft");
  const checked = checkFollowUp(draft.markdown);
  assert.deepEqual(checked.diagnostics, []);
  assert.ok(followUpSavable(checked.markdown));
  const saved = await saveFollowUp(
    { title: draft.title, markdown: checked.markdown },
    {
      personalRootId: async () => personalRoot.get(alice),
      createDocument: async (body) =>
        (
          await content.create({
            actor: alice.actor,
            input: body,
            requestId: randomUUID(),
          })
        ).value,
    },
  );
  const after = await counts();
  const wordsAfter = await lexicon();
  const followUp = saved.id;
  assert.equal(saved.folderId, personalRoot.get(alice));

  await t.test(
    "criterion 5: the session leaves the document and its history, nothing else",
    async () => {
      const revisionIds = (
        await db.query("SELECT id FROM public.revisions WHERE document_id=$1", [
          followUp,
        ])
      ).rows.map((row) => row.id);
      assert.equal(revisionIds.length, 1, "one revision: the created text");
      const ids = [followUp, ...revisionIds];
      const residue = [];
      for (const table of tables) {
        const added = after[table] - before[table];
        if (added === 0) continue;
        const ofDocument =
          table === "search_lexicon"
            ? await wordsOf(
                followUp,
                [...wordsAfter].filter((word) => !wordsBefore.has(word)),
              )
            : await naming(table, ids);
        if (added !== ofDocument)
          residue.push(`${table}: +${added}, ${ofDocument} name the document`);
      }
      assert.deepEqual(residue, []);
      assert.equal(after.documents - before.documents, 1);
      assert.equal(after.revisions - before.revisions, 1);
    },
  );

  await t.test(
    "criterion 10: document_validate accepts the saved document; document_read opens it",
    async () => {
      const read = await ok(alice, "document_read", { documentId: followUp });
      assert.equal(read.source, "head");
      // DG-317: the create stored every id-less heading with an id.
      assertStoredWithIds(read.markdown, checked.markdown);
      assert.equal(read.document.kind, "doc");
      const validated = await ok(alice, "document_validate", {
        text: read.markdown,
        documentId: followUp,
      });
      assert.equal(validated.checked, "save");
      assert.equal(validated.valid, true, JSON.stringify(validated));
      assert.equal(validated.referencesResolved, true);
      // Every scene part Alice saved resolves readable for her.
      const scenes = read.references.embeds.filter((e) => e.name === "scene");
      assert.equal(scenes.length, 7);
      for (const entry of scenes)
        assert.ok(
          ["published", "draft"].includes(entry.status),
          JSON.stringify(entry),
        );
    },
  );

  await t.test(
    "criterion 8: the Markdown export writes out each covered scene's live words",
    async () => {
      const { markdown } = await ok(alice, "document_read_flattened", {
        documentId: followUp,
      });
      for (const words of [...OWN_WORDS, SECRET_WORDS])
        assert.ok(markdown.includes(words), `${words} in:\n${markdown}`);
      // The draft types no title; Alice, who may read the secret scene, sees it in the export.
      assert.ok(markdown.includes("Key custody"), markdown);
      assert.ok(!markdown.includes(FLATTEN_NOTES.unavailable), markdown);
      assert.ok(!markdown.includes("Part not available"), markdown);
    },
  );

  await t.test(
    "criterion 6: Bob's own follow-up shows the secret section as a placeholder with no title",
    async () => {
      const explored = await composed.dependencies.storyManifests.manifest({
        actor: bob.actor,
        documentId: host,
        view: "revision-live",
        mode: "explore",
      });
      const bobsVisits = walk(explored);
      assert.ok(bobsVisits.some((visit) => visit.node === "s-close"));
      const bobsDraft = compose(explored, bobsVisits);
      assert.equal(bobsDraft.kind, "draft");
      assert.ok(
        bobsDraft.markdown.includes(`#### ${RESTRICTED_ENTRY_LABEL}\n`),
        bobsDraft.markdown,
      );
      for (const leak of ["Key custody", "s-keys", vault, "Vault plan"])
        assert.ok(!bobsDraft.markdown.includes(leak), `${leak} leaked`);
      const bobsCheck = checkFollowUp(bobsDraft.markdown);
      assert.deepEqual(bobsCheck.diagnostics, []);
      const bobs = await saveFollowUp(
        { title: bobsDraft.title, markdown: bobsCheck.markdown },
        {
          personalRootId: async () => personalRoot.get(bob),
          createDocument: async (body) =>
            (
              await content.create({
                actor: bob.actor,
                input: body,
                requestId: randomUUID(),
              })
            ).value,
        },
      );
      const read = await ok(bob, "document_read", { documentId: bobs.id });
      assertStoredWithIds(read.markdown, bobsCheck.markdown);
      assert.ok(
        !read.references.embeds.some((e) => e.reference === `ws/${vault}`),
      );
      const { markdown } = await ok(bob, "document_read_flattened", {
        documentId: bobs.id,
      });
      assert.ok(markdown.includes(RESTRICTED_ENTRY_LABEL));
      for (const words of OWN_WORDS)
        assert.ok(markdown.includes(words), `${words} in:\n${markdown}`);
      for (const leak of ["Key custody", SECRET_WORDS])
        assert.ok(!markdown.includes(leak), `${leak} leaked:\n${markdown}`);
      assert.ok(!markdown.includes(FLATTEN_NOTES.unavailable), markdown);
    },
  );

  await t.test(
    "criterion 6: Alice's follow-up text read by Bob resolves the secret part as restricted",
    async () => {
      // The same text, where Bob may read it (a follow-up shared with him). It types no title
      // of the secret scene: the reader learns nothing of it from the text either.
      assert.ok(!checked.markdown.includes("Key custody"), checked.markdown);
      const shared = await create(
        alice,
        library.id,
        "Shared follow-up",
        "doc",
        checked.markdown,
      );
      const read = await ok(bob, "document_read", { documentId: shared });
      const secretParts = read.references.embeds.filter(
        (e) => e.reference === `ws/${vault}`,
      );
      assert.equal(secretParts.length, 1);
      for (const entry of secretParts) {
        assert.equal(entry.status, "restricted");
        assert.equal(entry.target, undefined, "no title or id of it");
        assert.equal(entry.scenes, undefined);
      }
      const { markdown } = await ok(bob, "document_read_flattened", {
        documentId: shared,
      });
      assert.equal(markdown.split(FLATTEN_NOTES.unavailable).length - 1, 1);
      assert.ok(!markdown.includes(SECRET_WORDS), markdown);
      assert.ok(!markdown.includes("Key custody"), markdown);
      for (const words of OWN_WORDS)
        assert.ok(markdown.includes(words), `${words} in:\n${markdown}`);
    },
  );
});
