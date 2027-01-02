/**
 * DG-593, DG-557: the world of the approval's chart tests (approval-chart-tables.test.mjs,
 * approval-chart-read.test.mjs): a main document that names parts, over brand-public-fixtures.mjs.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createFolderPublicationServices } from "../../server/managed/folder-publication-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { hashBytes } from "../../server/managed/repositories/common.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { FACTS_READ_BUDGET } from "../../server/managed/facts.mjs";
import { loadChartDefinition } from "../../src/spec/chart-source.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import { NOW } from "./managed-policy-fixtures.mjs";
import {
  TENANT,
  Unfaked,
  brandWorld,
  bytes,
  idOf,
  outcome,
} from "./brand-public-fixtures.mjs";

export const PUBLIC = idOf("public-team"),
  PERSONAL = idOf("alice-projects"),
  LIBRARY_TABLE = randomUUID();
/** A chart with its rows in its text, and the same chart reading them from a table. */
export const INLINE = CHART_STARTERS["chart-only"],
  LINKED = INLINE.replace(
    /^data:\n( {2}columns:\n(?: {4}- .*\n)+) {2}rows:\n(?: {4}- .*\n)+/m,
    (_, columns) =>
      `data:\n  table:\n    ref: ws/${LIBRARY_TABLE}\n${columns.replace(/^/gm, "  ").trimEnd()}\n`,
  );
export const SMALL_BOARD = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
/** A whiteboard that places `asset`. */
export const boardText = (asset) =>
  SMALL_BOARD.replace(
    "\nareas:\n",
    () =>
      `\n  - { id: p-chart, type: placement, asset: ${asset}, resolution: live, box: { x: 40, y: 600, w: 300, h: 200 } }\nareas:\n`,
  );
const INLINE_DATA = loadChartDefinition(INLINE).chart.data;
/** The columns and rows of `INLINE`, as a fixed copy keeps them. */
export const COPY_COLUMNS = INLINE_DATA.columns.map(({ key, label, type }) => ({
    key,
    label,
    type,
    origin: "none",
  })),
  COPY_ROWS = INLINE_DATA.rows.map((row) => ({
    cells: Object.fromEntries(
      row.map((value, i) => [INLINE_DATA.columns[i].key, value]),
    ),
  }));
/** The people by UUID, which the end of an approval asks for. */
const PEOPLE = new Map(["alice", "dana"].map((name) => [name, randomUUID()]));
/** Gives the people in `value`, its keys too, their UUID, in place. */
function byUuid(value) {
  for (const [key, inner] of Object.entries(value)) {
    if (PEOPLE.has(inner)) value[key] = PEOPLE.get(inner);
    else if (inner && typeof inner === "object" && !Buffer.isBuffer(inner))
      byUuid(inner);
    if (PEOPLE.has(key)) {
      value[PEOPLE.get(key)] = value[key];
      delete value[key];
    }
  }
}
/**
 * DG-593: the fixed copies requests took, over the world of `world`: `list` holds them, `add` takes
 * one, and `steps` keeps what an approval asked and did, in its order: `recheck`, `hold`, `look`
 * (`waitingCopyOf`), `rows`, `move`, `insert` (a publication of a chart) and `drop`. `hooks` run as
 * their step begins. `query` and `publishing` stand for the two SQL reads of review-services.mjs,
 * that of `waitingCopyOf` and the table service (table-publishing.mjs); what they do on PostgreSQL
 * is proven in scripts/integration/managed-published-chart-tables.test.mjs.
 */
function copyDouble(facts) {
  const list = [],
    steps = [],
    hooks = { recheck: () => {}, hold: () => {}, move: () => {} },
    of = (proposalId) => list.filter((copy) => copy.proposalId === proposalId);
  return {
    list,
    steps,
    hooks,
    add({
      proposalId,
      chartId,
      chartRevisionId,
      columns = COPY_COLUMNS,
      rows = COPY_ROWS,
      code = null,
    }) {
      const copy = {
        id: randomUUID(),
        proposalId,
        chartId,
        chartRevisionId,
        columns,
        rows,
        code,
      };
      list.push(copy);
      return copy;
    },
    query: async (sql, values) => {
      if (sql.includes('s.shown_in AS "chartId"'))
        return {
          rows: of(values[0]).map(({ id, chartId }) => ({
            id,
            chartId,
            parentId: facts().documents[chartId]?.parentDocumentId ?? null,
          })),
        };
      if (sql.startsWith("SELECT s.id, s.shown_columns, s.created_at")) {
        const [proposalId, chartId, sourceDocumentId, , view] = values;
        steps.push(["look", chartId]);
        return {
          rows: of(proposalId)
            .filter(
              (copy) =>
                copy.chartId === chartId &&
                sourceDocumentId === LIBRARY_TABLE &&
                view === null,
            )
            .map(({ id, columns, chartRevisionId, taken }) => ({
              id,
              created_at: new Date(NOW),
              shown_columns: {
                title: "Secret table",
                columns,
                taken:
                  taken === undefined
                    ? {
                        chartRevisionId,
                        seqs: { [randomUUID()]: "1" },
                        behind: {},
                        erased: {},
                        published: {},
                        notes: [],
                        used: columns.slice(0, 1).map(({ key }) => ({
                          documentId: LIBRARY_TABLE,
                          column: key,
                          meaning: "a".repeat(64),
                        })),
                        readBack: false,
                      }
                    : taken,
              },
            })),
        };
      }
      // No table of its own goes with a request here, so nobody answered about one.
      if (sql.startsWith("SELECT answers FROM table_publication_answers"))
        return { rows: [] };
      // What the database has, and who uses what was published: nobody is told.
      if (sql.startsWith("SELECT EXISTS(SELECT 1 FROM pg_attribute"))
        return { rows: [{}] };
      if (sql.startsWith("WITH used AS (")) return { rows: [] };
      if (sql.startsWith("SELECT cells FROM table_rows")) {
        steps.push(["rows"]);
        return { rows: list.find(({ id }) => id === values[0])?.rows ?? [] };
      }
      throw new Unfaked(sql);
    },
    publishing: {
      recheckCopies: async (_, { storeIds }) => {
        steps.push(["recheck", ...storeIds]);
        hooks.recheck();
        return new Map(
          storeIds.flatMap((id) => {
            const code = list.find((copy) => copy.id === id)?.code;
            return code === undefined ? [] : [[id, code]];
          }),
        );
      },
      holdCopies: async (_, { proposalId }) => {
        steps.push(["hold", proposalId]);
        hooks.hold();
      },
      moveFixedCopies: async (_, { proposalId, from, to, toProposalId }) => {
        steps.push(["move", from, to, toProposalId]);
        for (const copy of of(proposalId))
          if (copy.chartId === from)
            Object.assign(copy, { chartId: to, proposalId: toProposalId });
        hooks.move();
      },
      drop: async (_, proposalId) => {
        steps.push(["drop", proposalId]);
      },
    },
  };
}
/**
 * A main document that names one part, over facts that are the rows too. `way` is how the part
 * goes along: `first` (Alice's Personal part, never published), `again` (the same, published
 * before, with a newer head) or `head` (a draft in Public, the main document beside it).
 * `chart` gives the part a chart of its own: `{ text, later, table, published }`, where the part's
 * text shows revision `text`, `later` is a text saved afterwards, `table` a table the chart has
 * and `published` that the chart is public as it is.
 * `readable`: Alice shares the folder of her part with Dana. `ownTable`: the part has a table of its
 * own. `isChart`: the part itself is a library chart with this text. `received`: the Public document
 * already holds the part's head. `isBoard`: the part is a whiteboard that places its chart; the
 * world's `saveChart` is a later save of that chart.
 * `drafted`: the part is a draft of Dana's in Public, whatever `way` says of the main document.
 * `shows`: the main document's own charts, each `{ text, later, trashed, invalid }` as above, in
 * the order its text shows them. `board`: the main document is a whiteboard, whose text this
 * makes from its charts and the part. `sends`: the main document is a library chart with this text
 * and names no part. `copies`: requests may have taken fixed copies (`copyDouble`, the world's
 * `copies`), and a chart is approved to its end.
 */
export function world(
  way,
  {
    who = "dana",
    chart = null,
    ownTable = false,
    isChart = null,
    received = false,
    readable = false,
    isBoard = false,
    drafted = false,
    shows = [],
    board = null,
    sends = null,
    copies: withCopies = false,
  } = {},
) {
  const copies = withCopies ? copyDouble(() => facts) : null;
  // The order things were made in, for `atProposal`.
  const made = [],
    charts = [];
  // Renamed with the facts, where `copies` needs it (`byUuid`).
  let owner = way === "head" ? "dana" : "alice";
  const inPublic = way === "head",
    folderId = inPublic ? PUBLIC : PERSONAL,
    person = (name) => (copies ? PEOPLE.get(name) : name),
    tables = new Set(),
    hooks = {
      locked: () => {},
      proposed: () => {},
      create() {
        throw new Error("No document is created here.");
      },
      append() {
        throw new Error("No revision is added here.");
      },
    };
  let facts, like, part, own, copy, earlier, whole, proposal;
  const revision = (documentId, text, pins = [], over = {}) => {
    const id = randomUUID();
    made.push(id);
    facts.revisions[id] = {
      ...like.revision,
      id,
      documentId,
      actorId: owner,
      reviewTargetId: documentId,
      reviewBasePublicationId: null,
      yaml: text,
      sourceBytes: bytes(text),
      diagnostics: [],
      manifest: { version: 1 },
      schemaVersion: "1",
      rendererVersion: CONTENT_RENDERER,
      dependencies: pins.map(([d, revisionId = d.headRevisionId]) => ({
        documentId: d.id,
        revisionId,
        reference: `ws/${d.id}`,
        kind: d.kind,
        hashMeaning: "yaml-bytes",
        contentHash: facts.revisions[revisionId].contentHash,
        authority: { type: "direct" },
      })),
      ...over,
    };
    return id;
  };
  const document = (over) => {
    const id = randomUUID();
    facts.documents[id] = {
      ...like.document,
      id,
      kind: "doc",
      title: "A",
      ownerId: owner,
      authorId: owner,
      folderId,
      headRevisionId: null,
      publicationId: null,
      publishedAs: null,
      parentDocumentId: null,
      lineage: null,
      catalogSource: null,
      version: "1",
      ...over,
    };
    return facts.documents[id];
  };
  const propose = (over) => {
    const id = randomUUID();
    made.push(id);
    return (facts.proposals[id] = {
      id,
      tenantId: TENANT,
      targetDocumentId: null,
      targetFolderId: null,
      status: "submitted",
      expectedPublicationId: null,
      createdDocumentId: null,
      createdRevisionId: null,
      version: "1",
      displayMetadata: { status: "recorded", title: "A" },
      authorId: owner,
      ...over,
    });
  };
  /** Publishes the head of `d` as it is. */
  const publish = (d) => {
    const id = randomUUID(),
      approved = propose({
        targetDocumentId: d.id,
        submittedDocumentId: d.id,
        submittedRevisionId: d.headRevisionId,
        status: "approved",
      });
    facts.publications[id] = {
      ...Object.values(facts.publications)[0],
      id,
      proposalId: approved.id,
      documentId: d.id,
      revisionDocumentId: d.id,
      revisionId: d.headRevisionId,
      authorId: owner,
    };
    d.publicationId = id;
    return id;
  };
  const row = (name) => async (id) => facts[name][id] ?? null;
  const members = {
    documents: {
      lockIds: async (ids) => hooks.locked(ids),
      get: row("documents"),
      ownedChartIds: async (id) =>
        Object.values(facts.documents)
          .filter((d) => d.kind === "chart" && d.parentDocumentId === id)
          .map((d) => d.id),
      ownedTables: async () => [],
      createWithRevision: async (values) => hooks.create(values),
      append: async (values) => hooks.append(values),
    },
    revisions: {
      // As the store answers: the text is in its bytes alone.
      get: async (id) => {
        if (!facts.revisions[id]) return null;
        const { yaml: _, ...stored } = facts.revisions[id];
        return stored;
      },
      atProposal: async (documentId, proposalId) =>
        made
          .slice(0, made.indexOf(proposalId))
          .findLast((id) => facts.revisions[id]?.documentId === documentId) ??
        null,
      refuseRetiredWhiteboardIds: async () => {},
    },
    dependencies: {
      listMany: async (ids) =>
        new Map(ids.map((id) => [id, facts.revisions[id].dependencies])),
    },
    catalogs: {
      manifests: async (ids) =>
        new Map(ids.map((id) => [id, { catalogSnapshots: [] }])),
    },
    overrideBases: { list: async () => [] },
    tags: { copyDocumentTags: async () => {} },
    publications: { get: row("publications") },
    folderPublications: {
      area: async (id) => ({
        personalOwnerId: id === PERSONAL ? person("alice") : null,
      }),
      copiesOf: async () => [],
      holdingTables: async (ids) => new Set(ids.filter((id) => tables.has(id))),
      sourceBytes: async (ids) =>
        new Map(ids.map((id) => [id, facts.revisions[id]])),
    },
    ...(copies ? { query: copies.query } : {}),
    proposals: {
      insert: async (values) => {
        const row = propose({
          ...values,
          displayMetadata: {
            status: "recorded",
            title: values.submittedTitle,
          },
        });
        hooks.proposed(row);
        return row;
      },
      lastReceived: async () => (received ? part.headRevisionId : earlier),
    },
  };
  /** What an approval writes, kept in the facts: enough for it to run to its end. */
  function finish() {
    const next = (row) => String(Number(row.version) + 1);
    hooks.create = async ({ revision: r, ...values }) => {
      const d = document({ ...values, authorId: values.ownerId });
      delete facts.documents[d.id];
      d.id = values.id ?? d.id;
      facts.documents[d.id] = d;
      if (typeof r.dependencies === "function")
        r = { ...r, dependencies: await r.dependencies() };
      d.headRevisionId = revision(d.id, String(r.sourceBytes), [], {
        ...r,
        yaml: String(r.sourceBytes),
        reviewBasePublicationId: null,
      });
      return d;
    };
    hooks.append = ({ documentId, revision: r }) => {
      const d = facts.documents[documentId];
      d.headRevisionId = revision(documentId, String(r.sourceBytes), [], {
        ...r,
        yaml: String(r.sourceBytes),
      });
      d.version = next(d);
      return d;
    };
    Object.assign(members.publications, {
      nextNumber: async () => "1",
      insert: async (values) => {
        if (facts.documents[values.documentId].kind === "chart")
          copies.steps.push(["insert", values.documentId, values.proposalId]);
        const id = randomUUID();
        return (facts.publications[id] = {
          ...Object.values(facts.publications)[0],
          ...values,
          id,
          createdAt: new Date(NOW).toISOString(),
          rendererVersion: values.rendererVersion ?? "1",
          displayMetadata: {
            status: "recorded",
            title: "A",
            summary: "",
            kind: facts.documents[values.documentId].kind,
          },
          author: { id: values.authorId, displayName: "A" },
          approver: { id: person(who), displayName: "B" },
        });
      },
    });
    Object.assign(members.proposals, {
      decide: async ({ id, actorId, ...values }) => {
        const p = facts.proposals[id];
        return Object.assign(p, values, {
          status: "approved",
          decisionActorId: actorId,
          version: next(p),
        });
      },
    });
    Object.assign(members, {
      // The author is not found, so no other draft of theirs is rewritten.
      comments: {
        readerAnchorsBehind: async () => [],
        subjects: async () => [],
      },
      idempotency: { putBounded: async () => ({ metadataBytes: 0 }) },
      outbox: { enqueue() {} },
      catalogs: { ...members.catalogs, projection: async () => null },
    });
    Object.assign(members.documents, {
      advancePublication: async ({ documentId, publicationId }) => {
        const d = facts.documents[documentId];
        return Object.assign(d, { publicationId, version: next(d) });
      },
      carryDownloadSwitch: async () => null,
      linkPublishedAs: async ({ id, publishedAs }) => {
        const d = facts.documents[id];
        return Object.assign(d, { publishedAs, version: next(d) });
      },
    });
  }
  if (copies) finish();
  const w = brandWorld({
    who,
    edit(f) {
      facts = f;
      like = {
        document: Object.values(f.documents)[0],
        revision: f.revisions[idOf("k1")],
      };
      if (readable)
        facts.grants[PERSONAL].push({
          ...facts.grants[PUBLIC].find(({ role }) => role === "folder-owner"),
          role: "reader",
        });
      part = document({
        kind: isBoard ? "whiteboard" : isChart ? "chart" : "doc",
        ...(drafted
          ? { folderId: PUBLIC, ownerId: "dana", authorId: "dana" }
          : {}),
      });
      let base = null;
      if (way === "again") {
        copy = document({ folderId: PUBLIC });
        copy.headRevisionId = revision(copy.id, "# Part\n");
        base = publish(copy);
        earlier = revision(part.id, "# Part\n");
        part.publishedAs = copy.id;
      }
      const pins = [];
      if (chart) {
        const { ownerId, authorId } = part;
        own = document({
          kind: "chart",
          parentDocumentId: part.id,
          folderId: part.folderId,
          ownerId,
          authorId,
        });
        const shown = revision(own.id, chart.text);
        own.headRevisionId = chart.later
          ? revision(own.id, chart.later)
          : shown;
        if (chart.published) publish(own);
        if (chart.table) tables.add(own.id);
        if (!isBoard) pins.push([own, shown]);
      }
      part.headRevisionId = revision(
        part.id,
        isBoard
          ? boardText(own.id)
          : (isChart ?? `# Part\n${own ? `\n![Chart](ws/${own.id})\n` : ""}`),
        pins,
        copy ? { reviewTargetId: copy.id, reviewBasePublicationId: base } : {},
      );
      if (ownTable) tables.add(part.id);
      whole = document(
        sends ? { kind: "chart" } : board ? { kind: "whiteboard" } : {},
      );
      for (const { text, later, trashed, invalid } of shows) {
        const d = document({ kind: "chart", parentDocumentId: whole.id }),
          shown = revision(
            d.id,
            text,
            [],
            invalid ? { valid: false } : undefined,
          );
        d.headRevisionId = later ? revision(d.id, later) : shown;
        if (trashed) d.deletedAt = new Date(NOW).toISOString();
        charts.push({ d, shown });
      }
      whole.headRevisionId = revision(
        whole.id,
        sends ??
          (board
            ? board({ charts: charts.map(({ d }) => d), part })
            : `# Whole\n\n[Part](ws/${part.id})\n${charts.map(({ d }) => `\n![Chart](ws/${d.id})\n`).join("")}`),
        // A whiteboard pins nothing of what it shows.
        board || sends
          ? []
          : [[part], ...charts.map(({ d, shown }) => [d, shown])],
      );
      if (!inPublic)
        proposal = propose({
          targetFolderId: PUBLIC,
          submittedDocumentId: whole.id,
          submittedRevisionId: whole.headRevisionId,
        });
    },
    members,
  });
  if (copies) {
    byUuid(facts);
    byUuid(w.actor);
    owner = person(owner);
  }
  const review = createReviewServices({
    ...w.config,
    tablePublishing: () => copies?.publishing ?? null,
    loadEngine: () => import("../../src/spec/dialect/ws-refs.ts"),
  });
  return {
    ...w,
    members,
    review,
    whole,
    proposal,
    part,
    own,
    charts,
    tables,
    hooks,
    copies,
    // To add to this world: a document, a revision of one, a publication of its head.
    document,
    revision,
    publish,
    /** What the reader of this world is answered for the proposal's charts. */
    read: (over) =>
      outcome(() =>
        review.proposalCharts({
          actor: w.actor,
          proposalId: proposal.id,
          ...over,
        }),
      ),
    savePart(text) {
      part.headRevisionId = revision(part.id, text);
    },
    saveChart(text) {
      own.headRevisionId = revision(own.id, text);
    },
    /** `input`: more of ApproveRequest. */
    run: (input = {}) =>
      outcome(() =>
        inPublic
          ? review.publishPublicHead({
              actor: w.actor,
              documentId: whole.id,
              requestId: randomUUID(),
            })
          : review.approve({
              actor: w.actor,
              proposalId: proposal.id,
              input: {
                submittedRevisionId: whole.headRevisionId,
                expectedPublicationId: null,
                comment: "",
                ...input,
              },
              ifMatch: aggregateEtag({
                tenantId: TENANT,
                kind: "proposal",
                id: proposal.id,
                version: "1",
              }),
              idempotencyKey: randomUUID(),
              requestId: randomUUID(),
            }),
      ),
    /** The folder publication's question for this part. */
    twin: () =>
      outcome(() =>
        review.twinPublication(
          w.tx,
          w.actor,
          {
            now: NOW,
            readBudget: { ...FACTS_READ_BUDGET, metadataBytes: "16000000" },
          },
          {
            documentId: part.id,
            authorId: "alice",
            requestId: randomUUID(),
            changes: { catalog: false },
            profile: {
              content: { version: 1, readVersions: ["1"] },
              catalog: {
                version: 1,
                adapterVersion: "atlas-catalog-v1",
                iconIndexHash: `sha256:${"a".repeat(64)}`,
                iconNames: ["aws/example"],
              },
            },
          },
        ),
      ),
  };
}

/**
 * A later batch of a folder publication of Alice's, continued by Dana: one new document that names
 * the Public draft `w.part` of a `head` world. `failures` holds what the batch recorded.
 */
export function laterBatch(w) {
  const { facts } = w,
    id = randomUUID(),
    at = new Date(NOW).toISOString(),
    text = `See [Part](ws/${w.part.id}).\n`,
    source = {
      ...w.part,
      id: randomUUID(),
      ownerId: "alice",
      authorId: "alice",
      folderId: PERSONAL,
      publicationId: null,
    },
    draft = facts.revisions[w.part.headRevisionId],
    r = {
      ...draft,
      id: randomUUID(),
      documentId: source.id,
      reviewTargetId: source.id,
      actorId: "alice",
      yaml: text,
      sourceBytes: bytes(text),
      valid: true,
      assetIds: [],
      dependencies: [
        {
          documentId: w.part.id,
          revisionId: draft.id,
          reference: `ws/${w.part.id}`,
          kind: "doc",
          hashMeaning: "yaml-bytes",
          contentHash: draft.contentHash,
          authority: { type: "direct" },
        },
      ],
    },
    failures = [],
    pub = {
      id,
      tenantId: TENANT,
      mode: "request",
      status: "publishing",
      version: "4",
      requesterId: "alice",
      sourceFolderId: PERSONAL,
      destinationFolderId: PUBLIC,
      publicFolderId: PUBLIC,
      summary: "",
      createdAt: at,
      decisionActorId: "dana",
      decisionAt: at,
      decisionComment: "",
      folders: [
        {
          sourceFolderId: PERSONAL,
          publicFolderId: PUBLIC,
          publicParentId: idOf("public-diagrams"),
          name: "Set",
          action: "existing",
          depth: 0,
        },
      ],
      foldersDone: 1,
      items: [
        {
          position: 0,
          sourceDocumentId: source.id,
          sourceRevisionId: r.id,
          sourceFolderId: PERSONAL,
          publicDocumentId: randomUUID(),
          action: "create",
          kind: "doc",
          title: "New",
          contentHash: hashBytes(r.sourceBytes),
        },
      ],
      publishedCount: 0,
      batchCount: 1,
    };
  source.headRevisionId = r.id;
  facts.documents[source.id] = source;
  facts.revisions[r.id] = r;
  const services = createFolderPublicationServices({
    ...w.config,
    loadEngine: () => import("../../src/spec/dialect/ws-refs.ts"),
  });
  Object.assign(w.members.folderPublications, {
    get: async () => pub,
    chartCopies: async () => [],
    hiddenBoundary: async () => null,
    foldersPresent: async () => [
      { id: PUBLIC, parentId: idOf("public-diagrams") },
    ],
    pinStatus: async (pins) =>
      pins.map((pin) => ({
        deleted: false,
        visibility: "shared",
        published: false,
        kind: "doc",
        folderId: facts.documents[pin.documentId].folderId,
      })),
    recordFailure: async ({ code, position, at: failedAt }) => {
      failures.push(code);
      Object.assign(pub, {
        failureCode: code,
        failurePosition: position,
        failureAt: failedAt,
        // The answer names people by UUID, which the people of this world have not.
        requesterId: randomUUID(),
        decisionActorId: randomUUID(),
      });
    },
  });
  w.hooks.create = ({ revision, id: madeId, folderId, ownerId }) => {
    const headRevisionId = randomUUID();
    facts.documents[madeId] = {
      ...source,
      id: madeId,
      folderId,
      ownerId,
      headRevisionId,
    };
    facts.revisions[headRevisionId] = {
      ...r,
      sourceBytes: revision.sourceBytes,
      // The store adds what the hash of a pin means.
      dependencies: revision.dependencies.map((pin) => ({
        ...pin,
        hashMeaning: "yaml-bytes",
      })),
      id: headRevisionId,
      documentId: madeId,
      reviewTargetId: madeId,
    };
    return { headRevisionId };
  };
  return {
    failures,
    pub,
    source,
    /** What `actor` is answered for the charts of one of its documents. */
    ask: (actor, over) =>
      outcome(() =>
        services.itemCharts({ actor, folderPublicationId: id, ...over }),
      ),
    run: () =>
      outcome(() =>
        services.continue({
          actor: w.actor,
          folderPublicationId: id,
          input: {},
          requestId: randomUUID(),
        }),
      ),
  };
}

/**
 * A folder publication of Alice's that updates the Public whiteboard `w.whole` (a `head` world with
 * `board` and one chart in `shows`) with a new text, and leaves its chart, which is public as the
 * revision that is shown, as it is. A later save of that chart is a draft nobody asked to publish.
 */
export function boardBatch(w) {
  const { facts, whole } = w,
    batch = laterBatch(w),
    [{ d: chart, shown }] = w.charts,
    draft = chart.headRevisionId;
  chart.headRevisionId = shown;
  w.publish(chart);
  chart.headRevisionId = draft;
  w.publish(whole);
  const mine = {
      ownerId: "alice",
      authorId: "alice",
      folderId: PERSONAL,
    },
    board = w.document({ ...mine, kind: "whiteboard", publishedAs: whole.id }),
    drawn = w.document({
      ...mine,
      kind: "chart",
      parentDocumentId: board.id,
      publishedAs: chart.id,
    }),
    by = (d) => ({ actorId: "alice", reviewTargetId: d.id, assetIds: [] }),
    text = (id) => `${boardText(id).trimEnd()}\n# Changed\n`;
  drawn.headRevisionId = w.revision(
    drawn.id,
    facts.revisions[shown].yaml,
    [],
    by(drawn),
  );
  board.headRevisionId = w.revision(board.id, text(drawn.id), [], by(board));
  for (const d of [chart, drawn])
    for (const r of Object.values(facts.revisions))
      if (r.documentId === d.id) r.contentHash = hashBytes(r.sourceBytes);
  const item = (position, source, target, over) => ({
    position,
    sourceDocumentId: source.id,
    sourceRevisionId: source.headRevisionId,
    sourceFolderId: PERSONAL,
    publicDocumentId: target.id,
    kind: source.kind,
    title: source.title,
    ...over,
  });
  batch.pub.items = [
    item(0, board, whole, {
      action: "update",
      contentHash: hashBytes(bytes(text(chart.id))),
    }),
    item(1, drawn, chart, {
      action: "unchanged",
      sourceParentId: board.id,
      contentHash: facts.revisions[shown].contentHash,
    }),
  ];
  const copy = (source, target) => {
    const { publicationId } = target,
      { revisionId } = facts.publications[publicationId];
    return {
      ...target,
      sourceDocumentId: source.id,
      publicDocumentId: target.id,
      deleted: target.deletedAt !== null,
      publicationRevisionDocumentId: target.id,
      publicationRevisionId: revisionId,
      publicationContentHash: facts.revisions[revisionId].contentHash,
    };
  };
  Object.assign(w.members.folderPublications, {
    copiesOf: async (ids) =>
      ids.includes(board.id) ? [copy(board, whole)] : [],
    chartCopies: async (ids) =>
      ids.includes(drawn.id) ? [copy(drawn, chart)] : [],
  });
  w.hooks.append = ({ documentId, revision }) => {
    const headRevisionId = w.revision(documentId, "", [], {
      ...revision,
      yaml: Buffer.from(revision.sourceBytes).toString("utf8"),
    });
    facts.documents[documentId].headRevisionId = headRevisionId;
    return { headRevisionId };
  };
  return { ...batch, board, drawn, chart, shown, draft };
}
