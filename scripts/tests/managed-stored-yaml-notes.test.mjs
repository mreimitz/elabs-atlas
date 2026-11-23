/**
 * DG-443 (deliverable E2): the browser's tenant-default design reader, the product edits and the
 * project release hold a stored text to the YAML write bounds (server/managed/safe-yaml.mjs
 * `yamlWriteProblem`, `YAML_WRITE_LIMITS`, the bounds the save of that text holds) before any
 * parser runs on it or anything is written. A revision stored before DG-64 may be past one:
 *
 * - src/managed/design-default.ts `designTextName` (and so `defaultDesignName`): a design past a
 *   bound names no design (null), as an unreadable one;
 * - project-services.mjs product edits (and the internal completion of a product made from a
 *   catalog entry): a head past a bound is `invalid-content` (HTTP 422) with the bound's
 *   diagnostics, not the edit's bare `invalid-input` (400); the product route names the bound;
 * - project-services.mjs `addProjectRelease`: a project text past a bound is refused before the
 *   releases document is created, so none is left behind. DG-445: the create and the project
 *   file's link are one transaction, so a link refused for a stale If-Match leaves none either.
 *
 * Each over-bound shape is one the parser on that path reads without complaint (a `%YAML 1.1`
 * directive, flow collections nested one past the bound, a `!!binary` tag). A text at the bound
 * reads exactly as before.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  YAML_WRITE_LIMITS,
  yamlProblemDiagnostics,
  yamlWriteProblem,
} from "../../server/managed/safe-yaml.mjs";
import { createProjectServices } from "../../server/managed/project-services.mjs";
import { productEditError } from "../../server/managed/routes/products.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { NOW, fixture } from "./managed-policy-fixtures.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const designDefault = (
  await runnerImport(`${root}src/managed/design-default.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

/** Flow collections nested `n` deep under the key `pad`. */
const nested = (n) => `pad: ${"[".repeat(n)}${"]".repeat(n)}\n`;
const AT_BOUND = nested(YAML_WRITE_LIMITS.flowDepth);

/** `text` past a YAML write bound in each shape the parser reads silently, by the bound. */
const overBound = (text) => ({
  schema: `%YAML 1.1\n---\n${text}`,
  flowDepth: text + nested(YAML_WRITE_LIMITS.flowDepth + 1),
  tags: `${text}blob: !!binary aGVsbG8=\n`,
});

/** The fixtures are what they claim: in bounds, at the bound, and past exactly that bound. */
function assertShapes(text) {
  assert.equal(yamlWriteProblem(text), null, "the control is in bounds");
  assert.equal(yamlWriteProblem(text + AT_BOUND), null, "at the bound reads");
  for (const [bound, over] of Object.entries(overBound(text)))
    assert.equal(yamlWriteProblem(over)?.bound, bound, bound);
}

/** The refusal of `text`: invalid-content carrying exactly the bound's diagnostics. */
function isLimitRefusal(text, bound, label) {
  return (error) => {
    assert.equal(error?.code, "invalid-content", label);
    assert.equal(error.yamlLimit, true, label);
    assert.deepEqual(
      error.diagnostics,
      yamlProblemDiagnostics(yamlWriteProblem(text)),
      label,
    );
    assert.equal(yamlWriteProblem(text).bound, bound, label);
    return true;
  };
}

// ---------------------------------------------------------------------------
// The browser's tenant-default design reader
// ---------------------------------------------------------------------------

const DESIGNS = {
  "story-template": "template: corporate\nversion: 1.0.0\n",
  "document-design": "design: plain\nversion: 1.0.0\n",
};
const NAMES = { "story-template": "corporate", "document-design": "plain" };

/** A client whose Design area's default of `kind` is published as `yaml`. */
const designClient = (kind, yaml) => ({
  getDesignArea: async () => ({ value: { defaults: { [kind]: "doc-1" } } }),
  getPublishedDocument: async () => ({ snapshot: { root: { yaml } } }),
});

test("DG-443: the default design reader reads a design in bounds, up to the bound, as before", async () => {
  for (const [kind, text] of Object.entries(DESIGNS)) {
    assertShapes(text);
    for (const yaml of [text, text + AT_BOUND]) {
      assert.equal(designDefault.designTextName(yaml, kind), NAMES[kind]);
      assert.equal(
        await designDefault.defaultDesignName(designClient(kind, yaml), kind),
        NAMES[kind],
        kind,
      );
    }
    // A front matter in bounds names the design too.
    assert.equal(
      designDefault.designTextName(`---\n${text}---\n# Body\n`, kind),
      NAMES[kind],
    );
  }
});

test("DG-443: the default design reader never parses a design past a YAML bound: it names no design", async () => {
  for (const [kind, text] of Object.entries(DESIGNS))
    for (const [bound, yaml] of Object.entries(overBound(text))) {
      const label = `${kind} on ${bound}`;
      assert.equal(designDefault.designTextName(yaml, kind), null, label);
      assert.equal(
        await designDefault.defaultDesignName(designClient(kind, yaml), kind),
        null,
        label,
      );
    }
});

// ---------------------------------------------------------------------------
// Product edits and the project release (project-services.mjs)
// ---------------------------------------------------------------------------

const PRODUCT = "# The product\nname: Alpha\nslug: alpha\nsummary: First\n";
const PROJECT = [
  "# The project",
  "name: Apollo",
  "slug: apollo",
  "type: product",
  "stage: planning",
  "",
].join("\n");

/** Stops a write the test only records. */
class Stop extends Error {}

/**
 * Project services over the policy fixture with one `kind` document whose head is `yaml`,
 * authored by Bob (a contributor of its folder): the services, the document id and what the
 * content services were asked to create and save (`create` returns a releases document; `save`
 * records and stops).
 *
 * DG-445: the store is transactional as PostgreSQL is: `documents` holds the ids of the
 * documents a committed transaction created; a transaction that throws keeps none of its own.
 * The content services write as the real ones do: `create` and `save` each in a transaction of
 * their own, a prepared command in the caller's (`preparedCommands.execute(tx, …)`).
 * `staleLink` makes the project file's save refuse its If-Match (412) as the real save does
 * when the file changed since it was read: at its preparation ("prepare") or, under its lock,
 * at its execution ("execute"); `prepared` records each prepared command's options.
 */
function harness(kind, yaml, { staleLink = null } = {}) {
  const f = fixture();
  const documentId = randomUUID();
  const revisionId = randomUUID();
  const bob = f.actors.bob;
  f.facts.documents[documentId] = {
    ...f.facts.documents.shared,
    id: documentId,
    kind,
    authorId: bob.id,
    ownerId: bob.id,
    headRevisionId: revisionId,
    publicationId: null,
    lineage: null,
    version: "1",
    title: "Apollo",
  };
  f.facts.revisions[revisionId] = {
    ...f.facts.revisions.draft,
    id: revisionId,
    documentId,
    actorId: bob.id,
    reviewBasePublicationId: null,
    dependencies: [],
    assetIds: [],
    yaml,
    schemaVersion: "1",
  };
  const calls = { create: [], save: [] };
  const prepared = { create: [], save: [] };
  const documents = [];
  const query = async () => ({ rows: [] });
  const store = {
    read: (step) => step({ query }),
    async transaction(step) {
      const created = [];
      const value = await step({ query, created });
      documents.push(...created);
      return value;
    },
  };
  const context = {
    // A tenant id in the etag's shape; the policy fixture's facts name theirs "T".
    settings: { tenantId: "00000000-0000-4000-8000-000000000001" },
    store,
    authenticate: async () => ({ now: NOW }),
    load: async () => f.facts,
  };
  // The project file's save: 412 when `staleLink` names this step, else the harness stops.
  const linkSave = (step) => {
    if (staleLink === step) throw new StoreError("precondition-failed");
  };
  const noop = async () => {};
  const services = createProjectServices({
    context,
    content: {
      prepareProjectFile: noop,
      placeProjectFile: noop,
      preparedCommands: {
        async prepareCreate(args, options) {
          calls.create.push(args);
          prepared.create.push(options);
          return { type: "create", id: options.documentId };
        },
        async prepareSave(args, options) {
          calls.save.push(args);
          prepared.save.push(options);
          linkSave("prepare");
          return { type: "save" };
        },
        async execute(tx, { prepared: handle }) {
          if (handle.type === "create") {
            tx.created.push(handle.id);
            return { value: { id: handle.id } };
          }
          linkSave("execute");
          throw new Stop();
        },
        requiresPolicyMutation: () => false,
      },
      create: (args) =>
        store.transaction(async (tx) => {
          calls.create.push(args);
          const id = randomUUID();
          tx.created.push(id);
          return { value: { id } };
        }),
      save: (args) =>
        store.transaction(async () => {
          calls.save.push(args);
          // The save's own transaction prepares and executes it: either refusal is its answer.
          if (args.documentId === documentId) {
            linkSave("prepare");
            linkSave("execute");
          }
          throw new Stop();
        }),
    },
    folders: { createProjectFolder: noop },
  });
  return { services, documentId, actor: bob, calls, prepared, documents };
}

const editAttributes = ({ services, documentId, actor }) =>
  services.setProductAttributes({
    actor,
    documentId,
    input: { attributes: { tier: "gold" }, merge: true },
    ifMatch: '"x"',
    requestId: "req-1",
  });

test("DG-443: a product head in bounds, up to the bound, is edited as before", async () => {
  assertShapes(PRODUCT);
  for (const text of [PRODUCT, PRODUCT + AT_BOUND]) {
    const h = harness("product", text);
    await assert.rejects(editAttributes(h), Stop);
    assert.equal(h.calls.save.length, 1);
    assert.match(h.calls.save[0].input.yaml, /^# The product\nname: Alpha\n/);
    assert.match(h.calls.save[0].input.yaml, /attributes:\n {2}tier: gold\n/);
  }
});

test("DG-443: a product head past a YAML bound is the 422 its save gives, with the bound named, never edited", async () => {
  for (const [bound, text] of Object.entries(overBound(PRODUCT))) {
    const h = harness("product", text);
    let refusal;
    await assert.rejects(editAttributes(h), (error) => {
      refusal = error;
      return isLimitRefusal(text, bound, bound)(error);
    });
    assert.equal(h.calls.save.length, 0, `${bound}: nothing saved`);
    // The product route: 422 naming the bound, the server's sentence only.
    const answered = productEditError(refusal);
    assert.equal(answered.status, 422, bound);
    assert.equal(answered.code, "validation-failed", bound);
    assert.equal(
      answered.message,
      `Content failed validation: ${yamlWriteProblem(text).message}`,
      bound,
    );
  }
  // The route's other refusals are as before: a pointer problem is named, a bare one is not.
  const pointer = Object.assign(new StoreError("invalid-content"), {
    diagnostics: [{ path: "/attributes/x", message: "Bad." }],
  });
  assert.equal(
    productEditError(pointer).message,
    "Content failed validation: /attributes/x: Bad.",
  );
  const bare = productEditError(new StoreError("invalid-input"));
  assert.equal(bare.status, 400);
});

const completeFromCatalog = ({ services, documentId, actor }) =>
  services.completeProductFromCatalog({
    actor,
    documentId,
    input: {
      catalog: "catalog/quark/quark-cloud",
      iconDocumentId: null,
      help: null,
    },
    requestId: "req-1",
  });

test("DG-443: the product made from a catalog entry is completed from a head in bounds, up to the bound, as before", async () => {
  for (const text of [PRODUCT, PRODUCT + AT_BOUND]) {
    const h = harness("product", text);
    await assert.rejects(completeFromCatalog(h), Stop);
    assert.equal(h.calls.save.length, 1);
    assert.match(h.calls.save[0].input.yaml, /^# The product\nname: Alpha\n/);
    assert.match(
      h.calls.save[0].input.yaml,
      /catalog: catalog\/quark\/quark-cloud\n/,
    );
  }
});

test("DG-443: completing a product from a catalog entry refuses a head past a YAML bound with the bound's diagnostics", async () => {
  for (const [bound, text] of Object.entries(overBound(PRODUCT))) {
    const h = harness("product", text);
    await assert.rejects(
      completeFromCatalog(h),
      isLimitRefusal(text, bound, bound),
    );
    assert.equal(h.calls.save.length, 0, `${bound}: nothing saved`);
  }
});

const addRelease = ({ services, documentId, actor }) =>
  services.addProjectRelease({
    actor,
    documentId,
    input: { version: "1.0.0" },
    requestId: "req-1",
  });

test("DG-443: a release on a project text in bounds, up to the bound, creates its releases document and links it as before", async () => {
  assertShapes(PROJECT);
  for (const text of [PROJECT, PROJECT + AT_BOUND]) {
    const h = harness("project", text);
    await assert.rejects(addRelease(h), Stop);
    assert.equal(h.calls.create.length, 1, "the releases document is made");
    assert.equal(h.calls.save.length, 1, "and the project file links it");
    assert.match(
      h.calls.save[0].input.yaml,
      /^# The project\nname: Apollo\n[^]*releases: ws\/[0-9a-f-]{36}\n/,
    );
  }
});

test("DG-443: a release on a project text past a YAML bound is refused before any releases document is created", async () => {
  for (const [bound, text] of Object.entries(overBound(PROJECT))) {
    const h = harness("project", text);
    await assert.rejects(addRelease(h), isLimitRefusal(text, bound, bound));
    assert.equal(h.calls.create.length, 0, `${bound}: no orphan document`);
    assert.equal(h.calls.save.length, 0, `${bound}: nothing saved`);
  }
  // An unreadable project text in bounds keeps its own refusal, also before the create.
  const h = harness("project", "name: [\n");
  await assert.rejects(
    addRelease(h),
    (error) => error?.code === "invalid-input" && !error.yamlLimit,
  );
  assert.equal(h.calls.create.length, 0);
});

test("DG-443: a release whose link would push a project text in bounds past the byte bound is refused before any releases document is created", async () => {
  // In bounds by a few bytes, in two values under the lexeme bound; the link's line crosses.
  const room = YAML_WRITE_LIMITS.bytes - Buffer.byteLength(PROJECT) - 40;
  const half = Math.floor(room / 2);
  const text = `${PROJECT}summary: ${"x".repeat(half)}\n# ${"y".repeat(room - half)}\n`;
  assert.equal(yamlWriteProblem(text), null, "the stored text is in bounds");
  const h = harness("project", text);
  await assert.rejects(addRelease(h), (error) => {
    assert.equal(error?.code, "invalid-content");
    assert.equal(error.yamlLimit, true);
    assert.match(error.diagnostics[0].message, /past a server limit/);
    return true;
  });
  assert.equal(h.calls.create.length, 0, "no orphan document");
  assert.equal(h.calls.save.length, 0, "nothing saved");
});

// ---------------------------------------------------------------------------
// DG-445: the releases document and its link are one transaction
// ---------------------------------------------------------------------------

test("DG-445: a stale If-Match on the link save leaves no releases document: the create rolls back with it", async () => {
  for (const step of ["prepare", "execute"]) {
    const h = harness("project", PROJECT, { staleLink: step });
    // The caller gets the error the project file's save gives today: 412 precondition-failed.
    await assert.rejects(
      addRelease(h),
      (error) =>
        error instanceof StoreError && error.code === "precondition-failed",
      step,
    );
    assert.deepEqual(h.documents, [], `${step}: no releases document is left`);
    assert.equal(h.calls.create.length, 1, `${step}: the create was asked`);
    assert.equal(h.calls.save.length, 1, `${step}: and the link`);
    // The link names the document the create makes, and is read and written in the
    // transaction that created it (which saw the create), both as MCP revisions.
    const [created] = h.prepared.create,
      [link] = h.prepared.save;
    assert.match(created.documentId, /^[0-9a-f-]{36}$/, step);
    assert.match(
      h.calls.save[0].input.yaml,
      new RegExp(`\\nreleases: ws/${created.documentId}\\n`),
      step,
    );
    assert.deepEqual(link.tx.created, [created.documentId], step);
    assert.equal(created.revisionKind, "mcp", step);
    assert.equal(link.revisionKind, "mcp", step);
  }
});
