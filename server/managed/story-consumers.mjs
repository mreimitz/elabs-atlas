import { StoreError } from "./store-errors.mjs";
import { createServiceContext } from "./service-context.mjs";
import { requireUuid } from "./facts.mjs";
import { readChecks } from "./used-in-services.mjs";
import { parsePresentation } from "./story-source.mjs";
import { compileStory, STORY_ID } from "./story-envelope.mjs";

/**
 * DG-294 (RS-26 study 3, owner decision S22): the consumers of a story's reusable sections,
 * read from the reverse index `reference_edges` (migration 027; a story's shared section is a
 * `story` edge, recorded at save by source-selection.mjs `storyReferences`). No new table: the
 * edges name the consuming stories and their head and current publication revisions; the
 * instances (which section, which exits it maps, which inputs it sets) are read from those
 * revisions' own envelopes.
 *
 * Two users:
 *
 * - The approval of a story (review-services.mjs `publishDocumentProposal`, which the folder
 *   publication approval also runs) calls `checkSectionCompatibility`: the interface of each
 *   owned section in the text being published is compared with the story's current
 *   publication (`interfaceChanges`: a section removed, an exit removed with no alias, an input
 *   made required, removed or retyped). A change no live consumer's instance relies on passes;
 *   one that breaks at least one instance refuses the approval with `section-interface-refused`
 *   (422 `validation-failed`): the changes that break someone, the titles of the affected
 *   stories the approver may read and the count of the others. The transaction rolls back, so
 *   the draft and the proposal are kept. A rename passes when the section keeps the old name
 *   under `exitAliases`; a new identity (another story) has no consumers yet.
 * - "Used by" (`createStoryConsumers().consumers`, GET /api/v1/stories/{id}/consumers): for a
 *   person who may author the source story, the consuming stories they may read, each with the
 *   instances per section and the exits they map; the others are counted, never named.
 *
 * DG-613: a link may also name a scene or a route of the source. Such an instance is a consumer
 * like any other (one inbox entry per consuming story, Used by lists it under that id), but
 * approval never refuses removing that scene or route: `interfaceChanges` compares owned
 * sections only, because a scene or a route was never offered for reuse (owner decision C), and
 * the consumer's next session resolves the instance as `missing` with the recovery choices.
 *
 * A consumer is a live story other than the source with a `story` edge to it from its head or
 * current publication. A consumer is readable to a person exactly as getDocumentUsedIn decides
 * a source (used-in-services.mjs `readChecks`): its head when they may author it, else its
 * current publication; the instances shown are those of the revision they read.
 */

/** The most consuming stories one approval check or one Used by read examines. */
export const STORY_CONSUMER_SCAN = 500;
/** The most affected stories an approval refusal checks for the approver and names. */
export const STORY_CONSUMER_NAMED = 10;
const BATCH = 100;

const WS =
  /^ws\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})#(.+)$/;

function storyOf(text) {
  if (typeof text !== "string") return null;
  try {
    return compileStory(text, parsePresentation(text).slides).story ?? null;
  } catch {
    return null;
  }
}

/**
 * The interface of each owned section of `text`: `Map(sectionId -> { exits, offered, inputs })`,
 * `exits` the declared exit names, `offered` those plus the old names kept under
 * `exitAliases`, `inputs` `Map(name -> { type, required })`. Null when the envelope cannot be
 * read.
 */
export function sectionInterfaces(text) {
  const story = storyOf(text);
  if (!story) return null;
  const out = new Map();
  for (const section of story.sections) {
    if (section.kind !== "owned" || typeof section.id !== "string") continue;
    const exits = new Set(section.exits.map((exit) => exit.name));
    const offered = new Set(exits);
    for (const [old, to] of Object.entries(section.exitAliases ?? {}))
      if (exits.has(to)) offered.add(old);
    out.set(section.id, {
      exits,
      offered,
      inputs: new Map(
        (section.inputSchema ?? []).map((input) => [
          input.name,
          { type: input.type, required: input.required === true },
        ]),
      ),
    });
  }
  return out;
}

/**
 * What publishing `next` after `previous` changes in the sections' interfaces that a host
 * could rely on, in section order: `{ code, section, name? }` with code `section-removed`,
 * `exit-removed` (an exit name, alias names included, no longer offered), `input-required` (a
 * required input that was absent or optional), `input-removed` or `input-retyped`. Reads only
 * the two texts. Empty when `previous` cannot be read (nothing to compare against); every
 * previous section is `section-removed` when `next` cannot be read.
 */
export function interfaceChanges(previous, next) {
  const before = sectionInterfaces(previous);
  if (!before) return [];
  const after = sectionInterfaces(next) ?? new Map();
  const changes = [];
  for (const [section, was] of before) {
    const now = after.get(section);
    if (!now) {
      changes.push({ code: "section-removed", section });
      continue;
    }
    for (const name of was.offered)
      if (!now.offered.has(name))
        changes.push({ code: "exit-removed", section, name });
    for (const [name, input] of now.inputs) {
      const old = was.inputs.get(name);
      if (input.required && !old?.required)
        changes.push({ code: "input-required", section, name });
    }
    for (const [name, input] of was.inputs) {
      const current = now.inputs.get(name);
      if (!current) changes.push({ code: "input-removed", section, name });
      else if (current.type !== input.type)
        changes.push({ code: "input-retyped", section, name });
    }
  }
  return changes;
}

const filled = (value) => value !== undefined && value !== null && value !== "";

/**
 * The linked-section instances of `text` whose link names a section of story `sourceId`, in
 * envelope order: `{ id, section, exits, inputs }`, `exits` the exit names the instance maps,
 * `inputs` the names of the inputs it sets (a non-empty value). Empty when the envelope cannot
 * be read.
 */
export function linkedInstances(text, sourceId) {
  const story = storyOf(text);
  if (!story) return [];
  const out = [];
  for (const section of story.sections) {
    if (section.kind !== "linked") continue;
    const match =
      typeof section.link === "string" ? WS.exec(section.link) : null;
    if (!match || match[1] !== sourceId) continue;
    out.push({
      id: section.id,
      section: match[2],
      exits: section.exits.map((exit) => exit.name),
      inputs: Object.entries(section.inputs ?? {})
        .filter(([, value]) => filled(value))
        .map(([name]) => name),
    });
  }
  return out;
}

/** Whether interface change `change` breaks linked instance `instance`. */
export function breaks(change, instance) {
  if (instance.section !== change.section) return false;
  switch (change.code) {
    case "section-removed":
      return true;
    case "exit-removed":
      return instance.exits.includes(change.name);
    case "input-required":
      return !instance.inputs.includes(change.name);
    case "input-removed":
    case "input-retyped":
      return instance.inputs.includes(change.name);
    default:
      return false;
  }
}

/**
 * The `section-interface-refused` refusal of a story approval: `problems` the interface changes
 * that break at least one consumer (`{ code, section, name? }`, ids only), `consumers` the
 * titles of affected stories the approver may read (at most STORY_CONSUMER_NAMED), `others`
 * how many further affected stories exist.
 */
export function sectionRefusal({ problems, consumers, others }) {
  return Object.assign(new StoreError("section-interface-refused"), {
    problems,
    consumers,
    others,
  });
}

const decoded = (bytes) => {
  if (bytes == null) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    return null;
  }
};

/** The source text of publication `publicationId` of `documentId`, or null. */
async function publicationText(tx, documentId, publicationId) {
  const { rows } = await tx.query(
    `SELECT r.source_bytes
       FROM public.publications p
       JOIN public.revisions r
         ON r.id=p.revision_id AND r.document_id=p.revision_document_id
      WHERE p.id=$1 AND p.document_id=$2`,
    [publicationId, documentId],
  );
  return rows.length ? decoded(rows[0].source_bytes) : null;
}

/**
 * One page of the consuming stories of `sourceId` after `offset`, in title order, with what the
 * read checks need (used-in-services.mjs candidates) and the texts of the head and current
 * publication revisions their edges name.
 */
async function consumerPage(tx, sourceId, offset, limit) {
  const { rows } = await tx.query(
    `SELECT d.id, d.title, d.head_revision_id, d.publication_id, d.folder_id, d.visibility,
            (SELECT r.actor_id FROM public.revisions r
              WHERE r.document_id=d.id AND r.parent_revision_id IS NULL
              ORDER BY r.id LIMIT 1) AS author_id,
            bool_or(e.role='head' AND e.revision_id=d.head_revision_id) AS head,
            bool_or(e.role='publication' AND e.publication_id=d.publication_id) AS publication
       FROM public.reference_edges e
       JOIN public.documents d ON d.id=e.source_document_id
      WHERE e.target_document_id=$1
        AND e.kind='story'
        AND d.id<>$1
        AND d.deleted_at IS NULL
        AND d.kind='story'
      GROUP BY d.id
     HAVING bool_or(e.role='head' AND e.revision_id=d.head_revision_id)
         OR bool_or(e.role='publication' AND e.publication_id=d.publication_id)
      ORDER BY lower(d.title), d.id
     OFFSET $2 LIMIT $3`,
    [sourceId, offset, limit],
  );
  if (!rows.length) return [];
  const { rows: texts } = await tx.query(
    `SELECT d.id AS document_id, 'head' AS role, r.source_bytes
       FROM public.documents d
       JOIN public.revisions r ON r.id=d.head_revision_id AND r.document_id=d.id
      WHERE d.id=ANY($1::uuid[])
     UNION ALL
     SELECT d.id, 'publication', r.source_bytes
       FROM public.documents d
       JOIN public.publications p ON p.id=d.publication_id AND p.document_id=d.id
       JOIN public.revisions r
         ON r.id=p.revision_id AND r.document_id=p.revision_document_id
      WHERE d.id=ANY($1::uuid[])`,
    [rows.map((row) => row.id)],
  );
  const byId = new Map(rows.map((row) => [row.id, { ...row, texts: {} }]));
  for (const t of texts) {
    const row = byId.get(t.document_id);
    if (row && row[t.role]) row.texts[t.role] = decoded(t.source_bytes);
  }
  return [...byId.values()];
}

/** Every consuming story of `sourceId`, at most STORY_CONSUMER_SCAN (`capped` past it). */
async function scanConsumers(tx, sourceId, visit) {
  for (let offset = 0; offset < STORY_CONSUMER_SCAN; offset += BATCH) {
    const page = await consumerPage(
      tx,
      sourceId,
      offset,
      Math.min(BATCH, STORY_CONSUMER_SCAN - offset),
    );
    for (const row of page) await visit(row);
    if (page.length < BATCH) return false;
  }
  return (await consumerPage(tx, sourceId, STORY_CONSUMER_SCAN, 1)).length > 0;
}

const SKIPPED_BUDGET = (e) =>
  e?.name === "StoreError" &&
  ["read-budget-exceeded", "capacity-exceeded"].includes(e.code);

function displayTitle(p) {
  const metadata = p.displayMetadata;
  return metadata?.status === "recorded" && typeof metadata.title === "string"
    ? metadata.title
    : "Published story";
}

/**
 * How `actor` reads consumer `row`: `{ title, role }` with `role` `head` (they may author it)
 * or `publication`, or null when they may read neither (used-in-services.mjs `entry`).
 */
async function readableAs(checks, tx, actor, state, row) {
  const author = await checks.reach(tx, actor, state, row);
  if (author === null) return null;
  if (row.head && author) {
    const resource = {
        kind: "document",
        id: row.id,
        revisionId: row.head_revision_id,
      },
      facts = await checks.factsOrNull(
        tx,
        actor,
        state,
        "history.read",
        resource,
      ),
      d = facts?.documents?.[row.id];
    if (
      d &&
      checks.decide(facts, actor, state, "history.read", resource) &&
      checks.authors(facts, actor, state, d)
    )
      return { title: row.title, role: "head" };
  }
  if (row.publication && row.publication_id) {
    const p = await checks.publicationReadable(
      tx,
      actor,
      state,
      row.id,
      row.publication_id,
    );
    if (p) return { title: displayTitle(p), role: "publication" };
  }
  return null;
}

/**
 * The approval check (see the module header) inside the approval transaction `tx`, for the
 * approver `actor` with service context `c`: story `documentId` is about to publish revision
 * `revisionId` over its current publication `previousPublicationId` (null for a first
 * publication, which no story can link yet). Resolves when nothing breaks; throws
 * `section-interface-refused`, or `capacity-exceeded` when a breaking change meets more
 * consuming stories than one check examines.
 */
export async function checkSectionCompatibility(
  tx,
  c,
  actor,
  state,
  { documentId, previousPublicationId, revisionId },
) {
  if (!previousPublicationId) return;
  requireUuid(documentId);
  const previous = await publicationText(tx, documentId, previousPublicationId);
  const { rows } = await tx.query(
    "SELECT source_bytes FROM public.revisions WHERE id=$1",
    [requireUuid(revisionId)],
  );
  const changes = interfaceChanges(previous, decoded(rows[0]?.source_bytes));
  if (!changes.length) return;
  const affected = [];
  const breaking = new Set();
  const capped = await scanConsumers(tx, documentId, async (row) => {
    let hit = false;
    for (const role of ["head", "publication"])
      for (const instance of linkedInstances(row.texts[role], documentId))
        changes.forEach((change, index) => {
          if (breaks(change, instance)) {
            breaking.add(index);
            hit = true;
          }
        });
    if (hit) affected.push(row);
  });
  if (capped) throw new StoreError("capacity-exceeded");
  if (!affected.length) return;
  const checks = readChecks(c);
  const consumers = [];
  for (const row of affected.slice(0, STORY_CONSUMER_NAMED)) {
    let readable = null;
    try {
      readable = await readableAs(checks, tx, actor, state, row);
    } catch (e) {
      if (SKIPPED_BUDGET(e)) break;
      throw e;
    }
    if (readable) consumers.push(readable.title);
  }
  throw sectionRefusal({
    problems: changes.filter((_, index) => breaking.has(index)),
    consumers,
    others: affected.length - consumers.length,
  });
}

/** One consumer's instances grouped by section, in first-use order. */
function bySection(instances) {
  const sections = new Map();
  for (const instance of instances) {
    if (!sections.has(instance.section))
      sections.set(instance.section, {
        sectionId: instance.section,
        instanceCount: 0,
        exits: new Set(),
      });
    const s = sections.get(instance.section);
    s.instanceCount++;
    for (const exit of instance.exits)
      if (STORY_ID.test(exit)) s.exits.add(exit);
  }
  return [...sections.values()].map((s) => ({
    ...s,
    exits: [...s.exits].sort(),
  }));
}

/**
 * DG-294 "Used by": `consumers({ actor, documentId })` answers `StoryConsumers` (schema
 * `getStoryConsumers`): `items`, the consuming stories the caller may read, in title order,
 * each `{ documentId, title, instanceCount, exits, sections: [{ sectionId, instanceCount,
 * exits }] }` (exits the names the instances map, sorted); `unreadable`, how many other
 * consuming stories exist; `capped`, true when more consuming stories exist than one read
 * examines (STORY_CONSUMER_SCAN). The source must be a live story the caller may read (else
 * `not-found`, as an unknown id) and author (else `forbidden`: only those who may change the
 * source see its impact). Reads only: no audit, no events.
 */
export function createStoryConsumers(config) {
  const c = config.context ?? createServiceContext(config);
  const checks = readChecks(c);

  /**
   * The source must be a live story: one the caller may author passes, one they may only
   * read through its publication is `forbidden`, anything else `not-found` (as unknown).
   */
  async function sourceAccess(tx, actor, state, documentId) {
    const resource = { kind: "document", id: documentId };
    const facts = await checks.factsOrNull(
      tx,
      actor,
      state,
      "document.read",
      resource,
    );
    const d = facts?.documents?.[documentId];
    if (!d || d.deletedAt != null || d.kind !== "story")
      throw new StoreError("not-found");
    if (
      checks.decide(facts, actor, state, "document.read", {
        ...resource,
        revisionId: d.headRevisionId,
      }) &&
      checks.authors(facts, actor, state, d)
    )
      return;
    if (
      d.publicationId &&
      (await checks.publicationReadable(
        tx,
        actor,
        state,
        documentId,
        d.publicationId,
      ))
    )
      throw new StoreError("forbidden");
    throw new StoreError("not-found");
  }

  async function consumers({ actor, documentId }) {
    requireUuid(documentId);
    try {
      return await c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        await sourceAccess(tx, actor, state, documentId);
        const items = [];
        let unreadable = 0;
        const capped = await scanConsumers(tx, documentId, async (row) => {
          const readable = await readableAs(checks, tx, actor, state, row);
          if (!readable) {
            unreadable++;
            return;
          }
          const instances = linkedInstances(
            row.texts[readable.role],
            documentId,
          ).filter((instance) => STORY_ID.test(instance.section));
          const sections = bySection(instances);
          items.push({
            documentId: row.id,
            title: [...readable.title].slice(0, 512).join(""),
            instanceCount: instances.length,
            exits: [...new Set(sections.flatMap((s) => s.exits))].sort(),
            sections,
          });
        });
        return { items, unreadable, capped };
      });
    } catch (e) {
      if (e?.code === "read-budget-exceeded")
        throw new StoreError("capacity-exceeded");
      throw e;
    }
  }

  return Object.freeze({ consumers });
}
