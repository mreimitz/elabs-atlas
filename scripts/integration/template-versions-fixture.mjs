import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import YAML from "yaml";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import {
  configInput,
  groupId,
  tenantId,
} from "../tests/helpers/identity-harness.mjs";
import { eligibilityVersion } from "../../server/managed/directory.mjs";
import { corporate } from "../tests/helpers/presentation-brand.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * DG-228 D3: the shared PostgreSQL world of the template version suites
 * (managed-template-versions, managed-template-migration-inbox and
 * managed-template-proposal-review), built like managed-template-publication's: a fresh
 * migrated database, the real composition and managed server, an Owner who owns the restricted
 * Brand folder, an Author contributing to it and a Stranger with a Hidden folder of their own.
 * Not a suite itself (no `.test.mjs`); each suite calls `templateWorld(t)` once.
 */
const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const ORIGIN = configInput.origin;
const cursorKeys = `it:${Buffer.alloc(32, 7).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
export const NAME = "house-brand";

async function serve(t, dependencies, logger = () => {}) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-template-versions-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies,
    logger,
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  return server.address().port;
}

export function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    let responded = false;
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        responded = true;
        const parts = [];
        res.on("data", (chunk) => parts.push(chunk));
        res.on("end", () => {
          const bytes = Buffer.concat(parts);
          const json = /^application\/json/.test(
            res.headers["content-type"] ?? "",
          );
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: bytes.toString(),
            bytes,
            json: json && bytes.length ? JSON.parse(bytes) : undefined,
          });
        });
      },
    );
    // The server may answer (413, a refusal) before it has read the whole body.
    req.on("error", (error) =>
      error.code === "EPIPE" || error.code === "ECONNRESET"
        ? undefined
        : reject(error),
    );
    // A connection closed without any response fails the call instead of leaving it pending.
    req.on("close", () => {
      if (!responded)
        reject(new Error(`${method} ${path}: closed without a response`));
    });
    req.end(body);
  });
}

export function assertError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code);
  assert.equal(response.headers["cache-control"], "no-store");
}

/**
 * The world; every resource it creates is dropped with the database after the test. `seams`
 * adds composition seams (a suite that needs small folder publication batches); `services`
 * adds composition service settings (the rows API suite: hosted MCP, its API key pepper and
 * the table limits).
 */
export async function templateWorld(
  t,
  { seams = {}, services = {}, logger } = {},
) {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_template_versions_${randomUUID().replaceAll("-", "")}`;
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
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });

  const now = Date.now();
  const actors = new Map();
  const evidence = new Map();
  /** DG-584: session tokens the composed (real) identity checks, not the token map. */
  const realTokens = new Set();
  /** Their directory answers are checked when asked, as a live directory's are. */
  const liveEvidence = new Set();
  const adminGroup = randomUUID();
  /**
   * A person with a session. `realSession` leaves the session to the real
   * identity (its directory evidence is this world's `directory`), so a
   * suite can prove the session check itself rather than the token map.
   */
  async function employee(displayName, groupIds = [], { realSession } = {}) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const token = opaque();
    const csrf = opaque();
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: sha(token),
        csrfHash: sha(csrf),
        absoluteExpiresAt: new Date(now + 3600000),
        idleExpiresAt: new Date(now + 3600000),
      }),
    );
    const actor = {
      ...subject,
      eligible: true,
      complete: true,
      groupIds,
      verifiedAt: now - 1,
      expiresAt: now + 600000,
      writableUntil: now + 600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
    if (realSession) {
      realTokens.add(token);
      liveEvidence.add(subject.objectId);
    } else actors.set(token, actor);
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return { actor, token, csrf };
  }
  const owner = await employee("Owner"),
    author = await employee("Author"),
    stranger = await employee("Stranger");
  const restricted = (folderName, folderOwner, members) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          audit: {
            actorId: folderOwner.actor.id,
            action: "template-publication.fixture",
            requestId: randomUUID(),
          },
          name: folderName,
          ownerIds: [folderOwner.actor.id],
          accessMode: "restricted",
        });
        for (const [who, role] of [[folderOwner, "folder-owner"], ...members])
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
  const brand = await restricted("Brand", owner, [[author, "contributor"]]);
  /** Grants `who` `role` on `folder` (a reader sees publications only). */
  const grant = (folder, who, role) =>
    store.transaction(
      (tx) =>
        tx.grants.add({
          folderId: folder.id,
          tenantId,
          principalType: "user",
          objectId: who.actor.objectId,
          role,
        }),
      { policyMutation: true },
    );
  const hidden = await restricted("Hidden", stranger, []);

  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      const found = evidence.get(objectId);
      if (!found) throw new IdentityError("authentication-required");
      if (!liveEvidence.has(objectId)) return found;
      const at = Date.now();
      return {
        ...found,
        groupIds: [groupId],
        identityVersion: eligibilityVersion(configInput, objectId, [groupId]),
        verifiedAt: at,
        expiresAt: at + configInput.evidenceMaxAgeMs,
        writableUntil: at + configInput.evidenceMaxAgeMs,
      };
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys, ...services },
    seams: {
      store,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory,
      administratorEvidence,
      createContentServices: (config) =>
        createContentServices({ ...config, ...compatibility }),
      createReviewServices: (config) =>
        createReviewServices({ ...config, ...compatibility }),
      ...seams,
    },
  });
  t.after(() => composed.close());
  // DG-228 D3: the composed adapter also carries the six template version reads and the
  // review story choice, in this order; DG-326 adds a design's impact report, DG-547 what
  // proposing a theme package draft would publish, DG-552 what designs look like before they are
  // published and the documents they are tried out on.
  assert.deepEqual(Object.keys(composed.dependencies.presentationContracts), [
    "contract",
    "publicationContract",
    "proposalContract",
    "proposalReview",
    "setReviewStories",
    "storyPanel",
    "migrationDetail",
    "draftPreview",
    "setDesignSamples",
    "packageBump",
    "draftPackage",
    "draftImpact",
    "designImpact",
    "designPreview",
  ]);
  const settings = {
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence,
    ...compatibility,
  };
  const content = createContentServices(settings);
  const review = createReviewServices(settings);
  const realIdentity = composed.dependencies.identity;
  const port = await serve(
    t,
    {
      ...composed.dependencies,
      identity: {
        ...realIdentity,
        authenticateUnsafe(input) {
          if (realTokens.has(input?.sessionToken))
            return realIdentity.authenticateUnsafe(input);
          return unsafeThenAuthenticate(this, input);
        },
        authenticate: async (input) => {
          const { sessionToken } = input ?? {};
          if (realTokens.has(sessionToken))
            return realIdentity.authenticate(input);
          const actor = actors.get(sessionToken);
          if (!actor) throw new IdentityError("authentication-required");
          return actor;
        },
      },
    },
    logger,
  );

  const headers = (who, extra = {}) => ({
    Cookie: `__Host-atlas_session=${who.token}`,
    Origin: ORIGIN,
    "X-CSRF-Token": who.csrf,
    ...extra,
  });
  const record = (id) =>
    store.read((tx) =>
      tx.readModels.documents.getProjectionRecord({ tenantId, id }),
    );
  const docEtag = (d) =>
    aggregateEtag({ tenantId, kind: "document", id: d.id, version: d.version });

  // The manifests: the corporate starter renamed, every value read from the starter file.
  const base = {
    ...(await corporate()),
    template: NAME,
    version: "1.0.0",
  };
  const manifest = (version, change = () => {}) => {
    const next = structuredClone(base);
    next.version = version;
    change(next);
    return YAML.stringify(next);
  };
  // The layout goes with every kind outline that starts a story on it: a template naming a
  // layout it does not define is invalid and its save is refused.
  const withoutSection = (m) => {
    delete m.layouts.section;
    delete m.parts.section;
    for (const kind of Object.values(m.kinds ?? {}))
      kind.outline = kind.outline?.filter((layout) => layout !== "section");
  };

  const createTemplate = async (who, title, yaml) =>
    (
      await content.createTemplate({
        actor: who.actor,
        folderId: brand.id,
        title,
        manifest: yaml,
        requestId: randomUUID(),
      })
    ).value;
  // A story through the story create (DG-227), as a person's create leaves it: its revision is
  // compiled and recorded at the content engine's renderer version, which an approval requires.
  // `stored` writes it through the repository instead, for a text the create refuses: an author
  // who cannot read the template (a story the inbox must still hide from its readers), or a
  // template that is not published.
  const presentation = async (
    who,
    folderId,
    title,
    text,
    { stored = false } = {},
  ) =>
    stored
      ? store.transaction((tx) =>
          tx.documents.createWithRevision({
            folderId,
            ownerId: who.actor.id,
            title,
            kind: "story",
            visibility: "shared",
            revision: {
              sourceBytes: Buffer.from(text),
              actorId: who.actor.id,
              valid: true,
              schemaVersion: "1",
              rendererVersion: CONTENT_RENDERER,
            },
            audit: {
              actorId: who.actor.id,
              action: "template-publication.fixture",
              requestId: randomUUID(),
            },
          }),
        )
      : (
          await content.createStory({
            actor: who.actor,
            input: { folderId, title, yaml: text },
            requestId: randomUUID(),
          })
        ).value;
  /** `extra` adds to the save's input, as `returnedFromRevisionIds` for a board's returned IDs. */
  const save = async (who, documentId, yaml, extra = {}) => {
    const d = await record(documentId);
    // A draft published as a copy is reviewed against that copy.
    const target = d.publishedAs ? await record(d.publishedAs) : d;
    return content.save({
      actor: who.actor,
      documentId,
      input: {
        expectedRevisionId: d.headRevisionId,
        yaml,
        schemaVersion: "1",
        summary: "Next version",
        reviewBasePublicationId: target.publicationId ?? null,
        ...extra,
      },
      ifMatch: docEtag(d),
      requestId: randomUUID(),
    });
  };
  const propose = async (who, documentId) => {
    const d = await record(documentId);
    return review.submit({
      actor: who.actor,
      input: {
        targetDocumentId: documentId,
        submittedDocumentId: documentId,
        submittedRevisionId: d.headRevisionId,
        expectedPublicationId: d.publicationId ?? null,
        summary: "Template version",
      },
      requestId: randomUUID(),
    });
  };
  const approve = async (who, proposal, key = randomUUID()) => {
    const current = await call(port, `/api/v1/proposals/${proposal.id}`, {
      headers: headers(who),
    });
    assert.equal(current.status, 200, current.body);
    return call(port, `/api/v1/proposals/${proposal.id}/approve`, {
      method: "POST",
      headers: headers(who, {
        "Content-Type": "application/json",
        "If-Match": current.headers.etag,
        "Idempotency-Key": key,
      }),
      body: JSON.stringify({
        expectedPublicationId: proposal.expectedPublicationId,
        submittedRevisionId: proposal.submittedRevisionId,
        comment: "Approved.",
      }),
    });
  };
  const publish = async (documentId, yaml) => {
    if (yaml) await save(author, documentId, yaml);
    return approve(owner, await propose(author, documentId));
  };

  const get = (who, path) => call(port, path, { headers: headers(who) });
  /** A cookie-session POST; without `json` it sends no body (a body-less command). */
  const post = (who, path, json) =>
    json === undefined
      ? call(port, path, { method: "POST", headers: headers(who) })
      : call(port, path, {
          method: "POST",
          headers: headers(who, { "Content-Type": "application/json" }),
          body: JSON.stringify(json),
        });
  /** A story following (or, with `pin`, pinning) the template, one slide per id, all `section`. */
  const deck = (title, { pin = null, slides = ["s-a"] } = {}) =>
    `---\nkind: customer-pitch\ntemplate: ${NAME}\n${pin ? `template-version: ${pin}\n` : ""}title: ${title}\ncustomer: Example\n---\n` +
    slides
      .map((id) => `\n--- {#${id} layout=section}\n# ${title} ${id}\n`)
      .join("");
  const inbox = async (who) => {
    const page = await get(who, "/api/v1/me/inbox");
    assert.equal(page.status, 200, page.body);
    return page.json.items;
  };
  return {
    db,
    store,
    port,
    // DG-420: the composed route adapters, for a suite that drives the MCP tools over them.
    dependencies: composed.dependencies,
    adminGroup,
    directory,
    administratorEvidence,
    content,
    review,
    employee,
    grant,
    restricted,
    owner,
    author,
    stranger,
    brand,
    hidden,
    manifest,
    withoutSection,
    createTemplate,
    presentation,
    save,
    propose,
    approve,
    publish,
    record,
    headers,
    get,
    post,
    deck,
    inbox,
  };
}
