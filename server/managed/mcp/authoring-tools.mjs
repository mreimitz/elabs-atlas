import { designBrief, searchDesign } from "../design-catalog.mjs";
import {
  catalogBrief,
  DESIGN_VENDOR,
  DIAGRAM_KINDS,
  KINDS,
  MAX_BATCH,
  MAX_DESCRIPTION,
  search,
} from "../../catalog-core.mjs";
import {
  FLOW_FIELDS,
  NODE_FIELDS,
  VALUE_DESCRIPTION,
} from "../../compose-edits.mjs";
import { ComposeError, ComposeInvalid } from "../authoring-services.mjs";
import { catalogError } from "../routes/catalog.mjs";
import { refuseDocumentKind } from "./documents.mjs";
import { ToolArgumentError } from "./errors.mjs";
import { contractField, etag, uuid } from "./schemas.mjs";
import { MCP_BODY_BYTES } from "./transport.mjs";
import { catalogEntryExample, vendorExamples } from "../organization.mjs";

/**
 * DG-112 — local MCP's authoring tools on the hosted endpoint, under the person's own
 * permissions: `spec_compile` and `compose_*` (local `server/mcp/tools/spec.mjs` and
 * `compose.mjs`) and `catalog_get`, `catalog_missing`, `catalog_update` (local
 * `server/mcp/tools/catalog.mjs`); local's `catalog_search` is the find facade's `catalog`
 * verb (DG-331, `catalogSearch` below). Inputs and results mirror local mode's; a file
 * `path` becomes a document ID with the hosted save preconditions.
 *
 * - `compose_*` read the head through `reads` (`getDocument`, `getRevision`), edit its text
 *   with the shared write-back (`validation.compose`) and save through `writes.saveRevision`
 *   with the caller's `etag` (If-Match) and `expectedRevisionId`: the document services
 *   authorize (`document.read`, `history.read`, `document.write`) and refuse a stale base.
 * - `spec_compile` runs the content engine's compile (`validation.compile`) over the tenant
 *   catalog the person may read.
 * - The catalog tools call the hosted catalog services, which authorize: reads for any
 *   signed-in person, `catalog_update` for catalog curators only (administrators and, DG-299,
 *   owners of the Catalog folder holding the vendor file), asked first
 *   (`catalog.gate`) like the browser's catalog writes, and again in the write transaction.
 *   DG-129: find's `catalog` verb and `catalog_get` read the person's own view (the catalog page's
 *   "Mine": Public, the catalog files shared with them, their own Personal catalog files on
 *   top), so nothing they may not read is ever found. `catalog_missing` is `catalog_update`'s
 *   worklist and `catalog_update` writes the Public catalog (a new published version of that
 *   file in Public/Catalog), so both stay on the Public catalog.
 */

/** Hosted bodies: the compose edits are small; a catalog fill is at most MAX_BATCH entries. */
export const COMPOSE_BODY_BYTES = 256 * 1024;
export const CATALOG_FILL_BODY_BYTES = 64 * 1024;
/** Diagnostics shown when a compose edit would add errors. */
export const COMPOSE_DIAGNOSTICS = 20;
/** find's `catalog` verb's largest result list, find's page maximum (local: unbounded, default 20). */
export const CATALOG_SEARCH_MAX = 50;

export const VENDOR = {
  type: "string",
  maxLength: 64,
  description: `A catalog vendor, e.g. ${vendorExamples}.`,
};
const TEXT = {
  type: "string",
  maxLength: 2000000,
  description: "The whole YAML document.",
};

/**
 * DG-137 D6a: the YAML a save stores once id-less story steps have ids. `flow` is the
 * adapter of routes/mcp.mjs (`addStepIds`); without it, or when the writer cannot add
 * ids, the text is stored as sent. Never blocks or alters an otherwise valid save.
 * `head` is the saved text this one replaces, or a function that reads it (only
 * when a step needs an id): a new id is never one of its step ids. A new
 * document has none.
 */
export async function stepIdsOnSave(flow, yaml, head) {
  if (typeof flow?.addStepIds !== "function" || typeof yaml !== "string")
    return { yaml, stepIds: 0 };
  try {
    const result = await flow.addStepIds(
      yaml,
      head === undefined ? undefined : { head },
    );
    return result?.added > 0 && typeof result.text === "string"
      ? { yaml: result.text, stepIds: result.added }
      : { yaml, stepIds: 0 };
  } catch {
    return { yaml, stepIds: 0 };
  }
}

/** ComposeError → an argument problem the model can correct; anything else unchanged. */
async function composing(run) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ComposeError)
      throw new ToolArgumentError([error.message]);
    throw error;
  }
}

/**
 * The tools that need `validation` (its `compile` and `compose`): spec_compile and compose_*.
 * `tool` is tools.mjs's definition helper; `envelope(bytes)` adds the JSON-RPC allowance.
 */
export function authoringTools({
  tool,
  envelope,
  reads,
  writes,
  history,
  proposals,
  validation,
  flow,
}) {
  /**
   * The pinned diagram snapshots of a document, for `spec_compile` with `documentId`: the head
   * revision's render snapshot (`getDocument`, then `getRevisionSnapshot`: document.read and
   * history.read) or, for a person who may read only the current publication, the published
   * snapshot (`getPublishedDocument`: publication.read). Each is authorized by its service;
   * a document the person may not read is not-found either way.
   */
  async function pinnedComponents(actor, documentId) {
    let snapshot;
    try {
      const { value: document } = await reads.getDocument({
        actor,
        documentId,
      });
      // DG-136: a Markdown document has nothing to compile against;
      // document_read_flattened reads it with its parts.
      refuseDocumentKind(document.kind, "document_read_flattened");
      snapshot = await history.revisionSnapshot({
        actor,
        documentId,
        revisionId: document.headRevisionId,
      });
    } catch (error) {
      if (error?.name !== "StoreError" || error.code !== "not-found")
        throw error;
      const published = await proposals.getPublishedDocument({
        actor,
        documentId,
      });
      refuseDocumentKind(published.document?.kind, "document_read_flattened");
      snapshot = published.snapshot;
    }
    return (snapshot?.components ?? []).map(({ reference, yaml }) => ({
      reference,
      yaml,
    }));
  }

  const target = {
    documentId: uuid(
      'Document ID of a diagram or component (a Markdown document of kind "doc" is refused: change it with document_write).',
    ),
    etag: etag(
      "The document's etag from your latest diagram_read (or compose result), exactly as returned.",
    ),
    expectedRevisionId: contractField("SaveRevision", "expectedRevisionId", {
      description:
        "The head revision id your change is based on (revision.id of diagram_read).",
    }),
    summary: contractField("SaveRevision", "summary", {
      description: "What changed, shown in history (default empty).",
    }),
  };
  const preconditions = ["documentId", "etag", "expectedRevisionId"];
  const RESULT =
    "Story steps without an id get one on save (stepIds counts them). Returns { revision (without YAML), etag, warnings, hints?, stepIds? }; pass etag and revision.id to the next edit. A stale etag or expectedRevisionId fails with precondition-failed: read again.";

  /** Read the head, apply the shared edit, save a revision under the caller's preconditions. */
  const composeRun =
    (name) =>
    async ({ actor, args, requestId, state }) => {
      const { value: document } = await reads.getDocument({
        actor,
        documentId: args.documentId,
      });
      // DG-136 / DG-144: a Markdown document is changed with document_write;
      // refused before its text is read or the content engine runs.
      refuseDocumentKind(document.kind, "document_write");
      if (document.kind === "catalog-entry")
        throw new ToolArgumentError([
          "documentId: compose edits diagrams and components; change a catalog source with diagram_write.",
        ]);
      const head = await reads.getRevision({
        actor,
        documentId: args.documentId,
        revisionId: document.headRevisionId,
      });
      let edited;
      try {
        edited = await composing(() =>
          validation.compose({ actor, text: head.yaml, name, args }),
        );
      } catch (error) {
        if (error instanceof ComposeInvalid)
          state.diagnosis = {
            diagnosticCount: error.issues.length,
            diagnostics: error.issues.slice(0, COMPOSE_DIAGNOSTICS),
            hint: "Nothing was written: the edit would add these errors. Correct the arguments, or change the diagram with diagram_write.",
          };
        throw error;
      }
      const ids = await stepIdsOnSave(flow, edited.text, head.yaml);
      const { value, etag: tag } = await writes.saveRevision({
        actor,
        documentId: args.documentId,
        input: {
          expectedRevisionId: args.expectedRevisionId,
          yaml: ids.yaml,
          schemaVersion: head.schemaVersion,
          summary: args.summary ?? "",
        },
        ifMatch: args.etag,
        requestId,
      });
      const { yaml: _yaml, ...revision } = value;
      return {
        revision,
        etag: tag,
        warnings: edited.warnings,
        ...(ids.stepIds > 0 ? { stepIds: ids.stepIds } : {}),
        ...(edited.hints.length > 0 ? { hints: edited.hints } : {}),
      };
    };
  const composeTool = (definition) =>
    tool({
      kind: "write",
      maxBodyBytes: envelope(COMPOSE_BODY_BYTES),
      errorExtra: (state) => state.diagnosis ?? {},
      run: composeRun(definition.name),
      ...definition,
      properties: { ...target, ...definition.properties },
      required: [...preconditions, ...definition.required],
    });

  return [
    // DG-112: local `spec_schema` and `diagram_kinds`. Read-only static dialect facts: no
    // document, folder or catalog is read, so any API-key holder (mcp.connect) may call them.
    tool({
      name: "spec_schema",
      whenNot: "a kind's rules and example; use guide.",
      errors: ["invalid-request"],
      result:
        "the dialect JSON Schema (v1; with `kind`, that kind's v2 schema)",
      operation: "local `spec_schema`; static, no service",
      example: {},
      title: "Diagram dialect schema",
      description:
        "The diagram dialect's JSON Schema (v1): every key a diagram may use. Read it once " +
        "when unsure of a key. With `kind`, the dialect v2 schema for that diagram kind " +
        '(diagram: "2" plus kind:), with the keys that kind rejects left out.',
      properties: {
        kind: {
          type: "string",
          enum: DIAGRAM_KINDS,
          description: "A diagram kind. Omit for the v1 schema, unchanged.",
        },
      },
      run: ({ args }) => {
        if (args.kind !== undefined && !DIAGRAM_KINDS.includes(args.kind))
          throw new ToolArgumentError([
            `kind ${JSON.stringify(args.kind)} is not a diagram kind; available: ${DIAGRAM_KINDS.join(", ")}.`,
          ]);
        return validation.schema({ kind: args.kind });
      },
    }),
    tool({
      name: "diagram_kinds",
      whenNot: "a kind's rules; use guide.",
      errors: ["invalid-request"],
      result: "`{kinds: [{kind, label, drawn, bestFor, starters}]}`",
      operation: "local `diagram_kinds`; static, no service",
      example: {},
      title: "Diagram kinds",
      description:
        "List the diagram kinds Atlas offers, before creating a diagram. Returns { kinds: [{ " +
        "kind, label, drawn, bestFor, starters: [{ id, label, summary? }] }] }. Use bestFor to " +
        "suggest one or two kinds that fit what the user wants to show; drawn: false means Atlas " +
        "saves and validates that kind but does not draw it yet, so say so before offering it. " +
        "starters are the starter diagrams this Atlas ships, the ones New diagram offers in the " +
        "app; diagram_create takes either your own YAML or one of these starter ids (with starterKind); " +
        "for YAML of your own start from guide verb write's example for the kind.",
      run: () => validation.kinds(),
    }),
    tool({
      name: "spec_compile",
      whenNot: "only validity; use spec_validate.",
      errors: [
        "invalid-request",
        "request-too-large",
        "not-found",
        "forbidden",
      ],
      result: "`{ok, issues, diagram}`",
      operation:
        "local `spec_compile`; the catalog through the service of `GET /api/catalog/all`",
      example: { text: 'diagram: "1"\n' },
      title: "Compile diagram YAML",
      description:
        "The resolved model of a diagram's YAML as JSON: { ok, issues, diagram: { title, " +
        "zones[], nodes[], flows[], notes[] } } with every zone flattened (parent = its zone id), " +
        "every flow as { from, to, label, kind, step }. Catalog references resolve against the " +
        "catalog you can read. Diagram references (ws/...) resolve only with documentId: through " +
        "that document's pinned components (its head, or its publication when you may only " +
        "read that); without it they are reported missing. A documentId naming a Markdown " +
        'document (kind "doc") is refused (read it with its parts using document_read_flattened), and so is an Image asset. ' +
        "Use it to answer 'what talks to " +
        "what?' and to find ids for compose_set. Saves nothing.",
      mapError: catalogError,
      maxBodyBytes: MCP_BODY_BYTES,
      properties: {
        text: TEXT,
        documentId: uuid(
          "Optional: resolve ws/ references through this document's pins (usually the document the text is from).",
        ),
      },
      required: ["text"],
      run: async ({ actor, args }) =>
        validation.compile({
          actor,
          text: args.text,
          ...(args.documentId
            ? { components: await pinnedComponents(actor, args.documentId) }
            : {}),
        }),
    }),
    composeTool({
      name: "compose_set",
      whenNot: "replacing the whole YAML; use diagram_write.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "precondition-failed",
        "conflict",
        "validation-failed",
        "session-read-only",
        "locked",
        "request-too-large",
      ],
      result: "`{revision, etag, warnings, hints?}` (revision without YAML)",
      operation: "`getDocument`, `getRevision`, `saveRevision`",
      example: {
        documentId: "00000000-0000-4000-8000-000000000002",
        etag: '"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
        expectedRevisionId: "00000000-0000-4000-8000-000000000003",
        target: "",
        patch: { title: "Renamed" },
      },
      title: "Set diagram keys",
      description:
        "Set or remove keys on one entry of a diagram's head revision, keeping every other line " +
        'as it is (comments included). target: a zone or node id, "flow:<from>-><to>" for a ' +
        'flow, or "" for the top level (title, direction, …). patch: { key: value }, null ' +
        'removes the key. Example: { target: "flow:erp->gateway", patch: { step: 1, label: ' +
        '"CDC" } }. Zone, node and flow targets are for architecture diagrams; target "" works ' +
        `on every kind. hints names a node whose icon names a catalog item; write ref: catalog/<name> if the node is that item. ${RESULT}`,
      properties: {
        target: {
          type: "string",
          maxLength: 1024,
          description:
            'A zone or node id, "flow:<from>-><to>" for a flow, or "" for the top level.',
        },
        patch: { type: "object", description: VALUE_DESCRIPTION },
      },
      required: ["target", "patch"],
    }),
    composeTool({
      name: "compose_add_nodes",
      whenNot: "flows; use compose_add_flows.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "precondition-failed",
        "conflict",
        "validation-failed",
        "session-read-only",
        "locked",
        "request-too-large",
      ],
      result: "`{revision, etag, warnings, hints?}`",
      operation: "`getDocument`, `getRevision`, `saveRevision`",
      example: {
        documentId: "00000000-0000-4000-8000-000000000002",
        etag: '"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
        expectedRevisionId: "00000000-0000-4000-8000-000000000003",
        nodes: [{ id: "worker" }],
      },
      title: "Add diagram nodes",
      description:
        "Add nodes at the end of a zone's children (into: the zone id) or of the top-level " +
        "nodes list (into omitted), keeping every other line as it is. Architecture diagrams " +
        "only; change another kind with diagram_write. hints names a node whose icon names a " +
        `catalog item; write ref: catalog/<name> if the node is that item. ${RESULT}`,
      properties: {
        into: {
          type: "string",
          maxLength: 1024,
          description: "The zone id; omit for the top level.",
        },
        nodes: {
          type: "array",
          description: "The nodes to add, in order; each needs a unique id.",
          items: {
            type: "object",
            properties: NODE_FIELDS,
            required: ["id"],
            additionalProperties: false,
          },
        },
      },
      required: ["nodes"],
    }),
    composeTool({
      name: "compose_add_flows",
      whenNot: "nodes; use compose_add_nodes.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "precondition-failed",
        "conflict",
        "validation-failed",
        "session-read-only",
        "locked",
        "request-too-large",
      ],
      result: "`{revision, etag, warnings}`",
      operation: "`getDocument`, `getRevision`, `saveRevision`",
      example: {
        documentId: "00000000-0000-4000-8000-000000000002",
        etag: '"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
        expectedRevisionId: "00000000-0000-4000-8000-000000000003",
        flows: [{ from: "a", to: "b" }],
      },
      title: "Add diagram flows",
      description:
        "Add flows at the end of the flows list, each written in its shortest form " +
        "(a -> b, a -> b: Label, or a -> b: { label, kind, … }; direction back writes a <- b, " +
        "both writes a <-> b), keeping every other line as it is. Architecture diagrams only; " +
        `change another kind with diagram_write. ${RESULT}`,
      properties: {
        flows: {
          type: "array",
          description:
            "The flows to add, in order; from and to name node or zone ids.",
          items: {
            type: "object",
            properties: FLOW_FIELDS,
            required: ["from", "to"],
            additionalProperties: false,
          },
        },
      },
      required: ["flows"],
    }),
  ];
}

/**
 * DG-331: the find facade's `catalog` verb (formerly the catalog_search
 * tool): icons and parts by product name, alias or tag (case-insensitive
 * substring) from the catalog as this person sees it (DG-129: Public, the
 * files shared with them, their own Personal catalog files on top), with
 * the Design family's pieces after the node entries unless `usableIn` or
 * `vendor` rules them out (DG-168).
 */
export async function catalogSearch({ catalog, actor, args }) {
  const { entries, design } = await catalog.readAll({ actor, scope: "mine" });
  const limit = args.limit ?? 20;
  // DG-343: one match past the limit tells whether more exist (`truncated`),
  // so a client knows to narrow the query or raise the limit.
  const want = limit + 1;
  // Without a query, every entry (as catalog_search's empty query did).
  const query = args.query ?? "";
  const results =
    args.vendor === DESIGN_VENDOR
      ? []
      : search(entries, query, {
          vendor: args.vendor,
          limit: want,
          usableIn: args.usableIn,
        }).map(catalogBrief);
  if (
    !args.usableIn &&
    (!args.vendor || args.vendor === DESIGN_VENDOR) &&
    results.length < want
  )
    results.push(
      ...searchDesign(design?.entries ?? [], query, {
        limit: want - results.length,
      }).map(designBrief),
    );
  return {
    results: results.slice(0, limit),
    truncated: results.length > limit,
  };
}

/** The tools over the hosted catalog services (`catalog`). */
export function catalogTools({ tool, envelope, catalog }) {
  return [
    tool({
      name: "catalog_get",
      whenNot: "searching by words; use find.",
      errors: ["invalid-request", "not-found", "forbidden"],
      result: "the entry with `yaml` and `product`",
      operation: "local `catalog_get`, over the same catalog service",
      example: { name: "aws/compute/lambda" },
      title: "Read a catalog entry",
      description:
        `One entry by full path ("aws/compute/lambda"${catalogEntryExample}): ` +
        "its metadata, optional authored Markdown documentation, and a ready-to-paste reference node (`yaml`: `id` + `ref:`; a glyph " +
        "gives an `icon:` node), from the catalog as this person sees it (as find with verb catalog). " +
        "`product` names the Public product bound to the entry ({ documentId, name }) or is null. " +
        'A "design/<piece>" name is a Design piece: its metadata and, as `yaml`, the ' +
        "`::decoration` directive that places it in a document. " +
        "An unknown name is not-found and names close entries.",
      mapError: catalogError,
      properties: {
        name: {
          type: "string",
          maxLength: 512,
          description:
            '"vendor/folders/entry", e.g. "aws/compute/lambda". Legacy vendor/slug aliases are accepted.',
        },
      },
      required: ["name"],
      run: ({ actor, args }) =>
        catalog.readEntry({ actor, name: args.name, scope: "mine" }),
    }),
    tool({
      name: "catalog_missing",
      whenNot: "filling an entry; use catalog_update.",
      errors: ["invalid-request", "not-found", "forbidden"],
      result: "`{vendor, total, missing}`",
      operation: "local `catalog_missing`, over the same catalog service",
      example: { vendor: "aws" },
      title: "Catalog fill worklist",
      description:
        "The fill loop's worklist: entries of one vendor that are not curated and lack a " +
        "description, docs or capability, in slug order, from the Public catalog that catalog_update writes. " +
        "Returns { vendor, total, missing: [{ slug, name, label, generic? }] } — " +
        "`label` is the icon file's name, often not the official product name.",
      mapError: catalogError,
      properties: {
        vendor: VENDOR,
        limit: {
          type: "integer",
          minimum: 1,
          maximum: MAX_BATCH,
          description: `Default and maximum ${MAX_BATCH}.`,
        },
        after: {
          type: "string",
          maxLength: 256,
          description:
            "Only slugs after this one (alphabetical): the last slug of your previous batch.",
        },
      },
      required: ["vendor"],
      run: ({ actor, args }) =>
        catalog.readMissing({
          actor,
          vendor: args.vendor,
          limit: Math.min(Math.max(args.limit ?? MAX_BATCH, 1), MAX_BATCH),
          after: args.after,
        }),
    }),
    tool({
      name: "catalog_update",
      whenNot: "making a product from an entry; use product.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "precondition-failed",
        "conflict",
        "validation-failed",
        "session-read-only",
        "request-too-large",
      ],
      result: "`{vendor, written, skippedCurated, docsUnverified, rejected}`",
      operation:
        "local `catalog_update`, under the browser's catalog write rule (`PUT /api/catalog/entry`)",
      example: {
        vendor: "aws",
        entries: [{ slug: "x", name: "X", description: "An X.", docs: "" }],
      },
      title: "Fill catalog metadata",
      description:
        `Catalog administrators, and owners of the Catalog folder holding the vendor file, only (anyone else gets forbidden). Write metadata for up to ${MAX_BATCH} entries of one vendor into the shared catalog's vendor source ` +
        "(curated: false), published at once as the next version of that catalog file in the Catalog area. Slugs without their own icon become generic entries: kind is required, icon is optional and must exist. " +
        "Long-form documentation is authored separately and is never changed by this fill tool. " +
        "A new vendor requires create_vendor: true. Curated entries are skipped, never overwritten. The hosted server never " +
        "fetches docs URLs: every non-empty docs is kept and marked docs_unverified. For a generic concept " +
        'without documentation, pass docs: ""; never invent a URL. Returns { vendor, ' +
        "written, skippedCurated, docsUnverified, rejected: [{ slug, reason }] } — fix and resend " +
        "the rejected ones. Confirm with the person before changing the shared catalog.",
      kind: "write",
      mapError: catalogError,
      gate: ({ actor }) => catalog.gate({ actor }),
      maxBodyBytes: envelope(CATALOG_FILL_BODY_BYTES),
      properties: {
        vendor: VENDOR,
        create_vendor: {
          type: "boolean",
          description: "Explicitly allow a new vendor source. Default false.",
        },
        entries: {
          type: "array",
          description: `Up to ${MAX_BATCH} entries of this vendor.`,
          items: {
            type: "object",
            properties: {
              slug: {
                type: "string",
                description: "Existing or new lowercase product slug.",
              },
              icon: {
                type: "string",
                description:
                  "Optional existing icon name; otherwise the kind glyph is used.",
              },
              name: {
                type: "string",
                description: 'The official product name, e.g. "AWS Lambda".',
              },
              description: {
                type: "string",
                description: `One plain sentence, at most ${MAX_DESCRIPTION} characters.`,
              },
              docs: {
                type: "string",
                description:
                  'The official documentation URL (https), or "" when none exists for a generic concept.',
              },
              layoutRole: {
                type: "string",
                enum: ["auto", "source", "process", "consumer", "support"],
                description:
                  "Default technical layout role; diagram instances may override it.",
              },
              capability: {
                type: "string",
                maxLength: 80,
                description:
                  "Concise English capability name for visual grouping.",
              },
              kind: {
                type: "string",
                enum: KINDS,
                description: "Required for a new slug without a shipped icon.",
              },
              tags: { type: "array", items: { type: "string" } },
              aliases: { type: "array", items: { type: "string" } },
            },
            required: ["slug", "name", "description", "docs"],
            additionalProperties: false,
          },
        },
      },
      required: ["vendor", "entries"],
      run: ({ actor, args }) =>
        catalog.fillEntries({
          actor,
          vendor: args.vendor,
          entries: args.entries,
          createVendor: args.create_vendor === true,
        }),
    }),
  ];
}
