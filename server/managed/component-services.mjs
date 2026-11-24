/**
 * Hosted component lifecycle (DG-110 step 1b): the server side of local mode's
 * `/api/workspace/components/*` (docs/component-lifecycle.md) over document IDs
 * and revisions instead of paths and mtimes.
 *
 * - status: what local `components/status` reports, for one component document.
 * - matches: ranked catalog suggestions for one component, as local `matches`.
 * - link: the full catalog reference written as a new revision (component.write).
 * - replacements / replace: catalog occurrences in the caller's writable
 *   documents, replaced by the component's `ws/` reference pinned to its current
 *   publication; validated before any write, then saved per document. The
 *   review is paged under a per-request time and size budget.
 *
 * Publication is not here: a component is published by the ordinary proposal
 * and approval (owner self-approval), never by a parallel path.
 *
 * Every call authenticates the session and decides policy in its own
 * transaction; every save goes through the content service's prepared save,
 * which rechecks If-Match, the head revision, component.write and every pin.
 */
import { createHash } from "node:crypto";
import { parseDocument } from "yaml";
import { catalogEntryNames } from "../catalog-hierarchy.mjs";
import { StoreError } from "./store-errors.mjs";
import { requireYamlBounds, yamlWriteProblem } from "./safe-yaml.mjs";
import { CursorError } from "./cursors.mjs";
import { closedInput, requireUuid } from "./facts.mjs";
import { createServiceContext, validateRequest } from "./service-context.mjs";
import { boundedMetadata } from "./source-selection.mjs";
import { validateManagedModel } from "./projections.mjs";
import * as tags from "./preconditions.mjs";

/**
 * The budget of one review page (one request; the server's request timeout is
 * 15 s): no further candidate document is read once this many were read, or
 * once this many milliseconds have passed since the page began. The first
 * candidate is always read, so every page makes progress.
 */
export const REVIEW_PAGE_DOCUMENTS = 100;
export const REVIEW_PAGE_MS = 5000;
const SCAN_PAGE = 100;
/** Component reads `readEach` runs at once (each holds one pooled connection). */
export const READ_CONCURRENCY = 4;
const REVIEW_VIEWS = ["mine", "shared"];
const UUID_TEXT =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Where a review continues: the reviewed publication (`p`), the authoring view
 * (`v`) and the last examined document of that view (`a`, null at its start).
 * The position only ever travels sealed inside a public cursor; a position for
 * another publication (the component was published again) is the cursor error.
 */
function resumeAt(position, publicationId) {
  if (position === null || position === undefined)
    return { view: REVIEW_VIEWS[0], after: null };
  if (
    !position ||
    typeof position !== "object" ||
    Array.isArray(position) ||
    Object.keys(position).sort().join() !== "a,p,v" ||
    position.p !== publicationId ||
    !REVIEW_VIEWS.includes(position.v) ||
    !(position.a === null || UUID_TEXT.test(position.a))
  )
    throw new CursorError();
  return { view: position.v, after: position.a };
}

const iso = (value) => new Date(value).toISOString();
const normalized = (s) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * `component.catalog`, `component.icon` and `title` of a YAML text, as local mode reads them;
 * for component_list the root `kind` and the description (`component.description`, else the
 * root `description`, as the resolver reads it; an empty one counts as none). DG-441: a text
 * past the YAML write bounds (`yamlWriteProblem`, a revision stored before DG-64) is not
 * parsed and reads `{ valid: false }`, as unreadable YAML does.
 */
export function componentFields(yaml) {
  if (yamlWriteProblem(yaml) !== null) return { valid: false };
  const doc = parseDocument(yaml, { uniqueKeys: true });
  if (doc.errors.length) return { valid: false };
  const catalog = doc.getIn(["component", "catalog"]),
    icon = doc.getIn(["component", "icon"]),
    title = doc.get("title"),
    kind = doc.get("kind"),
    description = [
      doc.getIn(["component", "description"]),
      doc.get("description"),
    ]
      .find((d) => typeof d === "string" && d.trim())
      ?.trim();
  return {
    valid: true,
    catalogRef: typeof catalog === "string" ? catalog : null,
    icon: typeof icon === "string" ? icon : null,
    title: typeof title === "string" ? title : null,
    kind: typeof kind === "string" ? kind : null,
    description: description ?? null,
  };
}

/** A listing's description: at most this many characters, cut at a word with "…". */
export const SUMMARY_DESCRIPTION_CHARS = 280;
const shortened = (text) => {
  if (text === null || text.length <= SUMMARY_DESCRIPTION_CHARS) return text;
  const cut = text.slice(0, SUMMARY_DESCRIPTION_CHARS - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > SUMMARY_DESCRIPTION_CHARS / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
};

/**
 * DG-441: component `yaml` (its stored head) linked to catalog entry `entry` (`name`, `icon`):
 * `component.catalog` set, `component.icon` too when it has none. A text past the YAML write
 * bounds is refused unparsed (`requireYamlBounds`: `invalid-content`, 422, with its
 * diagnostics), as the save of the result would refuse it; unreadable YAML is `invalid-input`.
 */
export function linkedComponentYaml(yaml, entry) {
  requireYamlBounds("component", yaml);
  const doc = parseDocument(yaml);
  if (doc.errors.length) throw new StoreError("invalid-input");
  doc.setIn(["component", "catalog"], `catalog/${entry.name}`);
  if (!doc.getIn(["component", "icon"]))
    doc.setIn(["component", "icon"], entry.icon);
  return doc.toString({ lineWidth: 0 });
}

/**
 * DG-441: the occurrences `index` (the content engine's `componentOccurrences` with its catalog
 * check) finds in a candidate document's stored `yaml`. A text past the YAML write bounds is
 * not indexed: it throws an `OccurrenceError` naming the bound, which a review reports as that
 * document's problem, as it reports text the engine cannot index.
 */
export function storedOccurrences(yaml, index) {
  const problem = yamlWriteProblem(yaml);
  if (problem !== null)
    throw Object.assign(new Error(problem.message), {
      name: "OccurrenceError",
      yamlLimit: true,
    });
  return index(yaml);
}

/** The `ws/` reference a replacement writes: the component's one stable hosted name. */
export const componentReference = (documentId) => `ws/${documentId}`;

export function createComponentServices(config) {
  const {
    contentServices,
    catalog,
    loadEngine,
    readServices,
    publicError,
    reviewPageDocuments = REVIEW_PAGE_DOCUMENTS,
    reviewPageMs = REVIEW_PAGE_MS,
    // Test seam (scripts/tests/managed-component-reads.test.mjs): how `readEach` authenticates
    // its transaction and reads one component's status; the real context and `readStatus`
    // otherwise. Their policy checks are covered on PostgreSQL (managed-components).
    componentReadSeam,
    ...serviceConfig
  } = config;
  if (
    typeof contentServices?.preparedCommands?.prepareSave !== "function" ||
    typeof catalog?.readAll !== "function" ||
    typeof loadEngine !== "function" ||
    typeof readServices?.scan !== "function" ||
    typeof publicError !== "function"
  )
    throw new Error("Component services need content, catalog and reads.");
  // A smaller budget is a test seam; a larger one could outlive the request.
  if (
    !Number.isSafeInteger(reviewPageDocuments) ||
    reviewPageDocuments < 1 ||
    reviewPageDocuments > REVIEW_PAGE_DOCUMENTS ||
    !Number.isSafeInteger(reviewPageMs) ||
    reviewPageMs < 1 ||
    reviewPageMs > REVIEW_PAGE_MS
  )
    throw new Error("Invalid component review budget.");
  const c = createServiceContext(serviceConfig),
    commands = contentServices.preparedCommands;
  const authenticateRead =
    componentReadSeam?.authenticate ??
    ((tx, actor) => c.authenticate(tx, actor));
  const statusRead =
    componentReadSeam?.readStatus ??
    ((tx, actor, state, documentId) =>
      readStatus(tx, actor, state, documentId));
  let enginePromise;
  const engine = () =>
    (enginePromise ??= Promise.resolve()
      .then(loadEngine)
      .catch((error) => {
        enginePromise = undefined;
        throw new StoreError("unavailable", { cause: error });
      }));

  /**
   * One prepared save in its own write transaction. The session gate comes
   * first; the content service's execute then rechecks the session, If-Match,
   * head revision, component.write and every pin under its locks.
   */
  async function saveOne(actor, handle) {
    return c.store.transaction(async (tx) => {
      await c.authenticate(tx, actor);
      return commands.execute(tx, { actor, prepared: handle });
    });
  }
  /** Facts plus an ordinary decision; a denial is the decision's error. */
  async function decided(tx, actor, state, action, resource, operation = {}) {
    // No call here needs factual operation input; the decision gets the full operation.
    const f = await c.load(tx, actor, state, action, resource);
    c.decide(
      f,
      actor,
      state.now,
      action,
      resource.kind === "document" && !resource.revisionId
        ? { ...resource, revisionId: f.documents[resource.id].headRevisionId }
        : resource,
      operation,
    );
    return f;
  }
  const notFound = (error) =>
    error?.name === "StoreError" && error.code === "not-found";

  /** The document's current publication record, read only after the head read was refused. */
  async function currentPublication(tx, actor, state, documentId) {
    let record;
    try {
      record = await boundedMetadata(tx, c, state, (r) =>
        r.documents.getProjectionRecord({
          tenantId: c.settings.tenantId,
          id: documentId,
        }),
      );
    } catch (error) {
      if (notFound(error)) throw new StoreError("not-found");
      throw error;
    }
    if (!record?.publicationId || record.deletedAt)
      throw new StoreError("not-found");
    const f = await decided(tx, actor, state, "publication.read", {
      kind: "publication",
      id: record.publicationId,
    });
    return { f, p: f.publications[record.publicationId] };
  }

  /**
   * Status in one read transaction: the head under `document.read`, else the
   * current publication under `publication.read`; anything else is not-found.
   */
  async function readStatus(tx, actor, state, documentId) {
    requireUuid(documentId);
    let f, d, head;
    try {
      f = await decided(tx, actor, state, "document.read", {
        kind: "document",
        id: documentId,
      });
      d = f.documents[documentId];
      head = f.revisions[d.headRevisionId];
    } catch (error) {
      if (!notFound(error)) throw error;
      const published = await currentPublication(tx, actor, state, documentId);
      f = published.f;
      d = f.documents[published.p.documentId];
      if (d?.id !== documentId) throw new StoreError("not-found");
    }
    if (d.kind !== "component" || d.deletedAt)
      throw new StoreError("invalid-input");
    let p = null,
      published = null;
    if (d.publicationId) {
      if (!f.publications[d.publicationId])
        f = {
          ...f,
          ...(await decided(tx, actor, state, "publication.read", {
            kind: "publication",
            id: d.publicationId,
          })),
        };
      p = f.publications[d.publicationId];
      published = f.revisions[p.revisionId];
    }
    const shown = head ?? published;
    if (!shown) throw new StoreError("not-found");
    const fields = componentFields(shown.yaml);
    const status = validateManagedModel("ComponentStatus", {
      documentId,
      title: d.title,
      componentState:
        p && (!head || head.contentHash === published?.contentHash)
          ? "published"
          : "draft",
      hasPublished: p !== null,
      catalogRef: fields.valid ? fields.catalogRef : null,
      headRevisionId: head ? head.id : null,
      publicationId: p ? p.id : null,
      publishedRevisionId: p ? p.revisionId : null,
      publishedAt: p ? iso(p.createdAt) : null,
    });
    return {
      status,
      fields,
      yaml: shown.yaml,
      etag: head
        ? tags.aggregateEtag({
            tenantId: c.settings.tenantId,
            kind: "document",
            id: documentId,
            version: String(d.version),
          })
        : undefined,
    };
  }

  /** Catalog entries the person may read (the hosted catalog; every signed-in person). */
  async function entries(actor) {
    return (await catalog.readAll({ actor })).entries.filter(
      (e) => e.vendor !== "lucide",
    );
  }
  function entryOf(list, ref) {
    if (typeof ref !== "string" || !ref.startsWith("catalog/"))
      throw new StoreError("invalid-input");
    const name = ref.slice(8),
      entry = list.find((e) => catalogEntryNames(e).includes(name));
    if (!entry) throw new StoreError("invalid-input");
    return entry;
  }
  function suggestions(list, fields, title) {
    const wanted = normalized(fields.title ?? title);
    return list
      .map((e) => ({
        name: `catalog/${e.name}`,
        label: e.label,
        score:
          (normalized(e.label) === wanted ? 100 : 0) +
          (fields.icon && e.icon === fields.icon ? 30 : 0),
      }))
      .filter((e) => e.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);
  }

  async function status({ actor, documentId }) {
    return c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor),
        { status: value, etag } = await readStatus(
          tx,
          actor,
          state,
          documentId,
        );
      return { value, etag };
    });
  }

  /**
   * `readStatus` of each component among `documentIds`, in input order, reauthorized; documents
   * that are gone, unreadable or not components are skipped. At most READ_CONCURRENCY workers run
   * at once, and none starts a read once `c.clock()` reaches `deadline`: `complete` is then false
   * (owner report 2026-10-21: fifty reads one after another outran the MCP call's socket timeout
   * on every call). DG-332: each worker reads all its documents in one read transaction,
   * authenticated once, so the folder chains and people they share are read (and charged to the
   * folder-member budget) once, not once per component. A worker that reaches the read budget
   * after its first document stops there (`complete` false) instead of failing the call.
   */
  async function readEach(
    actor,
    documentIds,
    deadline = Infinity,
    concurrency = READ_CONCURRENCY,
  ) {
    if (!Array.isArray(documentIds) || documentIds.length > 100)
      throw new StoreError("invalid-input");
    const reads = new Array(documentIds.length);
    let next = 0,
      complete = true,
      timedOut = false;
    const skipped = (error) =>
      error?.name === "StoreError" &&
      ["not-found", "invalid-input"].includes(error.code);
    const budget = (error) =>
      ["read-budget-exceeded", "capacity-exceeded"].includes(error?.code);
    const worker = () =>
      c.store.read(async (tx) => {
        let state = null,
          read = 0;
        while (next < documentIds.length) {
          state ??= await authenticateRead(tx, actor);
          if (c.clock() >= deadline) {
            complete = false;
            timedOut = true;
            return;
          }
          if (next >= documentIds.length) return;
          const index = next++;
          try {
            reads[index] = await statusRead(
              tx,
              actor,
              state,
              documentIds[index],
            );
            read++;
          } catch (error) {
            if (skipped(error)) continue;
            if (read > 0 && budget(error)) {
              complete = false;
              return;
            }
            throw error;
          }
        }
      });
    // A worker that stopped at the read budget ends its transaction; the documents left go on in
    // new ones (each round reads at least one document or fails, so the rounds end): at most about
    // 50 for the 100-document cap, and the deadline is checked at every document.
    do
      await Promise.all(
        Array.from(
          { length: Math.min(concurrency, documentIds.length - next) },
          worker,
        ),
      );
    while (next < documentIds.length && !timedOut);
    return { reads: reads.filter(Boolean), complete };
  }

  /** Matches for the components among `documentIds`, each reauthorized; others are skipped. */
  async function matches({ actor, documentIds }) {
    if (!Array.isArray(documentIds) || documentIds.length > 100)
      throw new StoreError("invalid-input");
    const list = await entries(actor);
    return (await readEach(actor, documentIds)).reads.map((read) =>
      validateManagedModel("ComponentMatch", {
        status: read.status,
        suggestions: read.fields.valid
          ? suggestions(list, read.fields, read.status.title)
          : [],
      }),
    );
  }

  /**
   * component_list: for each component among `documentIds`, reauthorized as `status` is, its
   * status, kind, short description and the hosts that may reference it (`componentUses`).
   * Documents that are gone, unreadable or not components are skipped, as in `matches`. No read
   * starts at or after `deadline` (a `c.clock()` time; none by default): `complete` is false
   * when one was left out. DG-343: one worker reads every summary in one read transaction (the
   * person and key are read once); a call's reads share one connection, so workers in parallel
   * saved no time and cost a transaction each.
   */
  async function summaries({ actor, documentIds, deadline }) {
    const { reads, complete } = await readEach(actor, documentIds, deadline, 1),
      e = reads.length ? await engine() : null;
    const items = reads.map((read) => {
      const kind = e.diagramKind({
        kind: read.fields.valid ? read.fields.kind : null,
      });
      return {
        status: read.status,
        kind,
        description: read.fields.valid
          ? shortened(read.fields.description)
          : null,
        uses: e.componentUses(kind),
      };
    });
    return { items, complete };
  }

  async function link({
    actor,
    documentId,
    input: request,
    ifMatch,
    requestId,
  }) {
    closedInput({ actor, documentId, input: request, ifMatch, requestId }, [
      "actor",
      "documentId",
      "input",
      "ifMatch",
      "requestId",
    ]);
    requireUuid(documentId);
    const input = structuredClone(
      validateRequest("LinkComponentCatalog", request),
    );
    tags.validateIfMatch(ifMatch);
    const head = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor),
        f = await decided(
          tx,
          actor,
          state,
          "component.write",
          {
            kind: "document",
            id: documentId,
          },
          { targets: [], references: [] },
        ),
        d = f.documents[documentId];
      if (d.kind !== "component") throw new StoreError("invalid-input");
      if (d.headRevisionId !== input.expectedRevisionId)
        throw new StoreError("precondition-failed");
      return f.revisions[d.headRevisionId];
    });
    const entry = entryOf(await entries(actor), input.catalogRef);
    const yaml = linkedComponentYaml(head.yaml, entry);
    const handle = await commands.prepareSave(
      {
        actor,
        documentId,
        input: {
          expectedRevisionId: input.expectedRevisionId,
          yaml,
          schemaVersion: head.schemaVersion,
          summary: `Linked to catalog/${entry.name}`,
        },
        ifMatch,
        requestId,
      },
      // DG-408: a component is YAML, so no heading gets an id; Markdown would.
      { action: "component.write", component: true, headingIds: true },
    );
    const saved = await saveOne(actor, handle);
    const after = await status({ actor, documentId });
    return { value: after.value, etag: saved.etag };
  }

  /**
   * The component's current publication, its catalog names and the documents a
   * replacement must never touch (the component, its dependency closure and
   * private copies of them: no cycles).
   */
  async function reviewBasis(actor, documentId) {
    requireUuid(documentId);
    const basis = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor),
        { f, p } = await currentPublication(tx, actor, state, documentId);
      const target = f.documents[p.documentId];
      if (target.kind !== "component") throw new StoreError("invalid-input");
      const excluded = new Set([documentId, p.revisionDocumentId]),
        seen = new Set();
      const visit = (revisionId) => {
        if (seen.has(revisionId)) return;
        seen.add(revisionId);
        const r = f.revisions[revisionId];
        if (!r) throw new StoreError("unavailable");
        for (const pin of r.dependencies) {
          excluded.add(pin.documentId);
          if (pin.authority?.targetDocumentId)
            excluded.add(pin.authority.targetDocumentId);
          visit(pin.revisionId);
        }
      };
      visit(p.revisionId);
      return {
        publicationId: p.id,
        publishedAt: iso(p.createdAt),
        yaml: f.revisions[p.revisionId].yaml,
        excluded,
      };
    });
    const fields = componentFields(basis.yaml);
    if (!fields.valid || !fields.catalogRef)
      throw new StoreError("invalid-input");
    const list = await entries(actor),
      entry = entryOf(list, fields.catalogRef),
      e = await engine(),
      lookup = e.catalogLookupOf(list);
    return {
      ...basis,
      source: `catalog/${entry.name}`,
      names: new Set([
        `catalog/${entry.name}`,
        `catalog/${entry.legacyName ?? entry.name}`,
      ]),
      reference: componentReference(documentId),
      occurrences: (yaml) =>
        storedOccurrences(yaml, (text) =>
          e.componentOccurrences(
            text,
            new Set([
              `catalog/${entry.name}`,
              `catalog/${entry.legacyName ?? entry.name}`,
            ]),
            componentReference(documentId),
            (checked) =>
              e.checkText(checked, e.ICON_NAMES, { catalog: lookup }),
          ),
        ),
    };
  }

  /**
   * One document's replacement candidate under `document.write` on its head, or
   * null when the caller may not write it (never reported: no existence leak).
   * A document already pinning the reference to anything but the current
   * publication is a problem: its existing instances would change silently.
   */
  async function candidate(actor, basis, documentId) {
    const read = await c.store
      .read(async (tx) => {
        const state = await c.authenticate(tx, actor),
          f = await decided(tx, actor, state, "document.write", {
            kind: "document",
            id: documentId,
          }),
          d = f.documents[documentId];
        return { d, r: f.revisions[d.headRevisionId] };
      })
      .catch((error) => {
        if (notFound(error)) return null;
        throw error;
      });
    if (!read || !["diagram", "component"].includes(read.d.kind)) return null;
    const { d, r } = read;
    if (
      basis.excluded.has(d.id) ||
      (d.lineage && basis.excluded.has(d.lineage.sourceDocumentId))
    )
      return null;
    const base = {
      documentId: d.id,
      title: d.title,
      kind: d.kind,
      revisionId: r.id,
      version: d.version,
      yaml: r.yaml,
      schemaVersion: r.schemaVersion,
    };
    let found;
    try {
      found = basis.occurrences(r.yaml);
    } catch (error) {
      if (error?.name !== "OccurrenceError") throw error;
      return { ...base, problem: error.message };
    }
    if (!found.length) return null;
    const pin = r.dependencies.find((x) => x.reference === basis.reference);
    if (
      pin &&
      !(
        pin.authority?.type === "publication" &&
        pin.authority.publicationId === basis.publicationId
      )
    )
      return {
        ...base,
        problem:
          "This document pins another version of this component. Update that reference first, then review again.",
      };
    return {
      ...base,
      pinned: Boolean(pin),
      occurrences: found.map((o) => ({ ...o, key: `${o.id}:${o.start}` })),
    };
  }

  /**
   * The scanned documents whose candidate read would answer null anyway: of a
   * kind without occurrences, or whose head text indexes cleanly and holds no
   * occurrence. One read of the page's head texts, so `document.write` (a full
   * policy load, some 27 queries) is decided only where the review may list
   * something (2026-10-20: a walk page spent about 5 s on 100 such loads). The
   * scan already authorized `document.read` of every item; nothing of a skipped
   * document is returned, and a text that is not the stored UTF-8 of its hash
   * is left to the candidate read.
   */
  async function withoutOccurrences(actor, basis, items) {
    if (!items.length) return new Set();
    const rows = await c.store.read(async (tx) => {
      await c.authenticate(tx, actor);
      return (
        await tx.query(
          `SELECT d.id, d.kind, r.source_bytes, r.content_hash
             FROM public.documents d
             JOIN public.revisions r ON r.document_id=d.id AND r.id=d.head_revision_id
            WHERE d.id=ANY($1::uuid[]) AND d.deleted_at IS NULL`,
          [items.map((item) => item.id)],
        )
      ).rows;
    });
    const quiet = new Set();
    for (const row of rows) {
      if (!["diagram", "component"].includes(row.kind)) {
        quiet.add(row.id);
        continue;
      }
      try {
        if (
          row.content_hash !==
          `sha256:${createHash("sha256").update(row.source_bytes).digest("hex")}`
        )
          continue;
        const yaml = new TextDecoder("utf-8", {
          fatal: true,
          ignoreBOM: true,
        }).decode(row.source_bytes);
        if (!basis.occurrences(yaml).length) quiet.add(row.id);
      } catch {
        // An invalid text is a problem the candidate read reports.
      }
    }
    return quiet;
  }

  /**
   * One bounded page of the review (DG-110 follow-up): the caller's private
   * documents, then the shared ones, each in id order through the read
   * service's policy-filtered scan, every candidate that may hold an
   * occurrence (`withoutOccurrences`) reauthorized as `document.write` in its
   * own transaction (`candidate`). A page stops before
   * the next candidate once `reviewPageDocuments` were read or `reviewPageMs`
   * have passed (the first is always read), and when a later scan of the same
   * page evaluated another policy version than its first, so one page never
   * mixes two. `position` is the internal continuation (`resumeAt`), opened
   * from a sealed cursor by the route; it is checked only after the component
   * and its current publication were authorized.
   *
   * Returns the page's review fields without `nextCursor`, the next internal
   * position (null exactly when every candidate of both views was examined,
   * `exhausted`) and the policy version of the page's scans, which the route
   * binds into the next cursor.
   */
  async function replacements({ actor, documentId, position = null }) {
    // The page's time runs from the request's start: the basis (publication,
    // closure and catalog) counts against it too.
    const ends = c.clock() + reviewPageMs;
    const basis = await reviewBasis(actor, documentId),
      documents = [],
      problems = [];
    let { view, after } = resumeAt(position, basis.publicationId);
    let examined = 0,
      scans = 0,
      policyVersion = null;
    const more = () => examined < reviewPageDocuments && c.clock() < ends;
    const result = (exhausted) => ({
      value: {
        componentDocumentId: documentId,
        publicationId: basis.publicationId,
        publishedAt: basis.publishedAt,
        source: basis.source,
        reference: basis.reference,
        documents,
        problems,
        complete: exhausted,
      },
      exhausted,
      nextPosition: exhausted
        ? null
        : { p: basis.publicationId, v: view, a: after },
      policyVersion,
    });
    for (;;) {
      if (scans > 0 && !more()) return result(false);
      const page = await readServices.scan({
        actor,
        collection: "documents",
        filters:
          view === "mine"
            ? { visibility: "private", authorId: actor.id }
            : { visibility: "shared" },
        position: after,
        limit: Math.min(SCAN_PAGE, Math.max(1, reviewPageDocuments - examined)),
      });
      scans += 1;
      policyVersion ??= page.policyVersion;
      if (page.policyVersion !== policyVersion) return result(false);
      const quiet = await withoutOccurrences(actor, basis, page.items);
      for (const item of page.items) {
        if (examined > 0 && !more()) return result(false);
        examined += 1;
        if (quiet.has(item.id)) {
          after = item.id;
          continue;
        }
        const found = await candidate(actor, basis, item.id);
        after = item.id;
        if (!found) continue;
        if (found.problem)
          problems.push({
            documentId: found.documentId,
            title: found.title,
            error: found.problem,
          });
        else
          documents.push({
            documentId: found.documentId,
            title: found.title,
            kind: found.kind,
            revisionId: found.revisionId,
            occurrences: found.occurrences.map(
              ({ key, id, title, ref, blocked }) => ({
                key,
                id: String(id),
                title: String(title),
                ref,
                blocked,
              }),
            ),
          });
      }
      if (!page.exhausted) {
        // A truncated scan always continues; it never ends the review.
        if (!page.nextPosition) throw new StoreError("unavailable");
        after = page.nextPosition;
        continue;
      }
      const next = REVIEW_VIEWS.indexOf(view) + 1;
      if (next === REVIEW_VIEWS.length) return result(true);
      [view, after] = [REVIEW_VIEWS[next], null];
    }
  }

  async function replace({ actor, documentId, input: request, requestId }) {
    closedInput({ actor, documentId, input: request, requestId }, [
      "actor",
      "documentId",
      "input",
      "requestId",
    ]);
    const input = structuredClone(
      validateRequest("ReplaceComponentOccurrences", request),
    );
    if (
      new Set(input.documents.map((x) => x.documentId)).size !==
      input.documents.length
    )
      throw new StoreError("invalid-input");
    const basis = await reviewBasis(actor, documentId);
    if (basis.publicationId !== input.publicationId)
      throw new StoreError("conflict");
    // Validation completes for every document before any write.
    const prepared = [];
    for (const selected of input.documents) {
      const found = await candidate(actor, basis, selected.documentId);
      if (!found || found.problem || found.revisionId !== selected.revisionId)
        throw new StoreError("conflict");
      const keys = new Set(selected.keys),
        chosen = found.occurrences.filter((o) => keys.has(o.key));
      if (chosen.length !== keys.size || chosen.some((o) => o.blocked))
        throw new StoreError("conflict");
      if (!chosen.length) continue;
      let yaml = found.yaml;
      for (const o of [...chosen].sort((a, b) => b.start - a.start))
        yaml =
          yaml.slice(0, o.start) +
          JSON.stringify(basis.reference) +
          yaml.slice(o.end);
      const handle = await commands.prepareSave(
        {
          actor,
          documentId: found.documentId,
          input: {
            expectedRevisionId: found.revisionId,
            yaml,
            schemaVersion: found.schemaVersion,
            summary: `Replaced ${chosen.length} catalog occurrence${chosen.length === 1 ? "" : "s"} with a component`,
            ...(found.pinned
              ? {}
              : {
                  addedDependencySelections: [
                    {
                      kind: "diagram",
                      reference: basis.reference,
                      source: {
                        type: "publication",
                        publicationId: basis.publicationId,
                      },
                    },
                  ],
                }),
          },
          ifMatch: tags.aggregateEtag({
            tenantId: c.settings.tenantId,
            kind: "document",
            id: found.documentId,
            version: String(found.version),
          }),
          requestId,
        },
        // DG-408: a diagram or component is YAML, so no heading gets an id; Markdown would.
        { action: "component.write", component: true, headingIds: true },
      );
      prepared.push({
        documentId: found.documentId,
        handle,
        count: chosen.length,
      });
    }
    // Each document is its own transaction; a failure keeps the others.
    const written = [],
      failed = [];
    for (const item of prepared) {
      try {
        const saved = await saveOne(actor, item.handle);
        written.push({
          documentId: item.documentId,
          revisionId: saved.value.id,
          count: item.count,
        });
      } catch (error) {
        failed.push({ documentId: item.documentId, ...publicError(error) });
      }
    }
    return validateManagedModel("ComponentReplaceResult", { written, failed });
  }

  return Object.freeze({
    status,
    matches,
    summaries,
    link,
    replacements,
    replace,
  });
}
