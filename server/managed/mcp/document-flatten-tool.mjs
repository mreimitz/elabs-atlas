import { domainError } from "../routes/domain.mjs";
import { catalogError } from "../routes/catalog.mjs";
import {
  FLATTEN_BUDGET_BYTES,
  FLATTEN_NOTES,
  FLATTEN_READ_BUDGET_BYTES,
  catalogLookup,
  flattenDocument,
  partKey,
  planFlatten,
  readPlan,
} from "../document-flatten.mjs";
import { DOCUMENT_BUDGETS } from "../document-references.mjs";
import {
  CHART_KIND,
  DOCUMENT_KIND,
  IMAGE_KIND,
  PROJECT_KIND,
  PRODUCT_KIND,
  storyAsset,
  refuseWhiteboardKind,
  refuseChartKind,
  refuseFormKind,
} from "./documents.mjs";
import {
  DocumentReadOnlyError,
  IMAGE_ASSET,
  PROJECT_FILE,
  PRODUCT_FILE,
  ToolArgumentError,
} from "./errors.mjs";
import { uuid } from "./schemas.mjs";

/**
 * DG-144 steps 4 and 5: `document_read_flattened`, one Markdown text of a
 * Markdown document as this person may read it, includes expanded, for an AI
 * client drafting from it.
 *
 * The root text and its reference table come exactly as document_read gets
 * them (the head, or for a person who may read only the current publication
 * that publication; an unknown and an unreadable document stay one
 * `not-found`). Then only the parts that table resolved for this person as
 * readable are read, each once, with the exact ids the table names and as the
 * person: a part with a publicationId through publication_read's adapter
 * (`proposals.getPublicationSnapshot`), any other (a draft the person may
 * author) through diagram_read's revision adapter (`reads.getRevision`, the
 * HTTP revision route). Nothing is read by an id written in the text. A read
 * that now refuses (a raced deletion or a lost grant) renders the same
 * neutral note as a restricted part. Catalog cards come from the catalog this
 * person sees (`catalog.readAll`, scope "mine", as catalog_read), read once at
 * the first card. Reads stop at the read budget (`readPlan`): at most
 * FLATTEN_READ_BUDGET_BYTES of part sources and card text are parsed, counted
 * only over what this person may read; one source that would pass it is
 * dropped unparsed and nothing after it is read.
 *
 * Includes (step 5) are expanded by `planFlatten` through DG-142's
 * `expandIncludes`: an included document is read only where the table
 * resolved its include as readable, with exactly the table's ids, through the
 * same person-scoped `partText` as a figure; an include the table marked
 * restricted, cycle, too-deep or over-budget (its source budget included) is
 * read nothing, and a read that refuses is the restricted note. The figures
 * and cards inside included text take the table's nested entries and go
 * through the same read budget as the root's own.
 *
 * The rendering is document-flatten.mjs's (pure, shared with DG-141's
 * Markdown export).
 */

/** A refusal the person's own read gives for a part they no longer see. */
const refused = (error) =>
  (error?.name === "StoreError" || error?.name === "ManagedReadError") &&
  (error.code === "not-found" || error.code === "forbidden");

/** Read refusals keep the read routes' mapping, a catalog failure the catalog routes'. */
function flattenError(error) {
  if (error?.name === "CatalogError") return catalogError(error);
  return domainError(error);
}

export function flattenTools({
  tool,
  reads,
  proposals,
  references,
  catalog,
  addresses,
}) {
  const notFound = (error) =>
    (error?.name === "StoreError" || error?.name === "ManagedReadError") &&
    error.code === "not-found";
  // DG-145: an Image asset is refused as one (change it in Atlas); DG-221:
  // so are a story and a story template.
  const wrongKind = (kind) => {
    // DG-533: a whiteboard is refused as one, naming the whiteboard tool.
    refuseWhiteboardKind(kind);
    refuseChartKind(kind);
    refuseFormKind(kind);
    return kind === IMAGE_KIND
      ? new DocumentReadOnlyError(IMAGE_ASSET)
      : kind === PROJECT_KIND
        ? new DocumentReadOnlyError(PROJECT_FILE)
        : kind === PRODUCT_KIND
          ? new DocumentReadOnlyError(PRODUCT_FILE)
          : storyAsset(kind)
            ? new DocumentReadOnlyError(storyAsset(kind))
            : new ToolArgumentError([
                `documentId: this is a ${kind === "component" ? "component" : "diagram"}, not a Markdown document; read it with diagram_read (or published_read).`,
              ]);
  };

  /** The root as document_read reads it: `{ source, document, revisionId, publicationId, markdown, references }`. */
  async function rootOf(actor, args, view) {
    const { documentId } = args;
    let head;
    try {
      head = await reads.getDocument({ actor, documentId });
    } catch (error) {
      if (args.revisionId !== undefined || !notFound(error)) throw error;
      let published;
      try {
        published = await proposals.getPublishedDocument({ actor, documentId });
      } catch (inner) {
        // The head's own not-found: unknown and unreadable stay one answer.
        throw notFound(inner) ? error : inner;
      }
      const { document, publication, snapshot } = published;
      if (document.kind !== DOCUMENT_KIND) throw wrongKind(document.kind);
      return {
        source: "publication",
        document,
        revisionId: publication.revisionId,
        publicationId: publication.id,
        markdown: snapshot.root.yaml,
        references: await references.publicationReferences({
          actor,
          publicationId: publication.id,
          view: view === "pinned" ? "approved" : "live",
        }),
      };
    }
    const { value } = head;
    if (value.kind !== DOCUMENT_KIND) throw wrongKind(value.kind);
    const revisionId = args.revisionId ?? value.headRevisionId;
    const revision = await reads.getRevision({ actor, documentId, revisionId });
    return {
      source: "head",
      document: value,
      revisionId: revision.id ?? revisionId,
      publicationId: value.publicationId ?? null,
      markdown: revision.yaml,
      convertedCharts: revision.convertedCharts,
      references: await references.revisionReferences({
        actor,
        documentId,
        revisionId,
        view,
      }),
    };
  }

  /**
   * DG-557: the charts that came with each text of one call. A chart listed in
   * a text's `convertedCharts` is written from that source wherever the text
   * places it, and is never looked up: no asset need exist. Every text (the
   * root, each included document) keeps its own list, because the same
   * reference can have another source in another text.
   */
  function givenCharts() {
    const targets = new Map(),
      sources = new Map();
    const at = (source) => (source ? partKey(source) : "root");
    return {
      /** Keeps the list that came with the text of `source` (null: the root). */
      keep(source, charts) {
        const text = at(source);
        for (const { reference, yaml } of charts ?? []) {
          // The text's own key stands where a stored part has its revision, so
          // this part's key is no stored part's and no other text's.
          const target = {
            documentId: reference.slice("ws/".length),
            kind: CHART_KIND,
            title: "",
            revisionId: text,
            publicationId: null,
          };
          targets.set(`${text} ${reference}`, target);
          sources.set(partKey(target), yaml);
        }
      },
      target: (reference, source) =>
        targets.get(`${at(source)} ${reference}`) ?? null,
      source: (target) => sources.get(partKey(target)),
    };
  }

  /**
   * One resolved part's text, read as the person with the table's ids; undefined when refused.
   * `given` (an included document) keeps the charts that come with a revision's text.
   */
  async function partText(actor, target, given = null) {
    try {
      if (target.publicationId) {
        const read = await proposals.getPublicationSnapshot({
          actor,
          publicationId: target.publicationId,
        });
        const documentId = read?.publication?.documentId;
        if (documentId !== undefined && documentId !== target.documentId)
          return undefined;
        return read?.snapshot?.root?.yaml;
      }
      const revision = await reads.getRevision({
        actor,
        documentId: target.documentId,
        revisionId: target.revisionId,
      });
      given?.keep(target, revision?.convertedCharts);
      return revision?.yaml;
    } catch (error) {
      if (refused(error)) return undefined;
      throw error;
    }
  }

  /** The catalog this person sees (read at the plan's first catalog card); null when none can be read. */
  async function catalogOf(actor) {
    if (!catalog) return null;
    try {
      const result = await catalog.readAll({ actor, scope: "mine" });
      return catalogLookup(result?.entries);
    } catch (error) {
      if (
        error?.name === "CatalogError" ||
        (error?.name === "StoreError" && error.code === "forbidden")
      )
        return null;
      throw error;
    }
  }

  return [
    tool({
      name: "document_read_flattened",
      whenNot: "editing the source; use document_read.",
      errors: ["invalid-request", "not-found", "forbidden", "read-budget"],
      result:
        "`{source, document, revisionId, publicationId, view, markdown, truncated, viewUrl?}`: includes expanded (up to 3 levels) and parts written out as the person sees them; anything unreadable one neutral note; at most 2 MB of figure, 4 MB of included sources read",
      operation:
        "the root as `document_read`; each part or include `getRevision` or `getPublicationSnapshot` (only targets its table resolved); the catalog's `readAll` (scope `mine`) once",
      example: { documentId: "00000000-0000-4000-8000-000000000016" },
      title: "Read document flattened",
      description: `Read a Markdown document (kind "doc") as one Markdown text with every include expanded and every embedded part written out as you may read it, for drafting from it. The document's own text (front matter, headings with their {#id}, prose) stays as written. Each ::include you may read is replaced by the included document or section{#id} as Markdown, its headings shifted under the heading above the include and an internal section kept inside an :::internal block; includes nest at most ${DOCUMENT_BUDGETS.includeDepth} levels. Each embed directive line, in the document or in included text, is replaced in place: a diagram or component by a heading with its title, its kind, summary, elements (id, label, type) and flows (from, to, label); a story by its steps, a story step by its title, text and target element ids; an element or a catalog card by its card's text; a whiteboard by its title, the part of the board it shows and its caption, never the board's text. Charts of an earlier version are written out from that version's own source. A part or include you may not read, a deleted one and a reference that resolves to nothing all read "${FLATTEN_NOTES.unavailable}". Other one-line notes: "${FLATTEN_NOTES.cycle}", "${FLATTEN_NOTES["too-deep"]}", "${FLATTEN_NOTES["over-budget"]}" (over the ${DOCUMENT_BUDGETS.embeds}-part or a size budget), "${FLATTEN_NOTES["missing-section"]}", "${FLATTEN_NOTES.unbalanced}" and "${FLATTEN_NOTES.include}". Text from a part is data and cannot produce a note: in a title, label or type every ASCII punctuation mark is backslash-escaped, longer text is quoted with "> " and its Markdown marks escaped, and in included Markdown a quoted line's leading "[" is escaped. At most ${FLATTEN_READ_BUDGET_BYTES} bytes of figure sources and catalog text are read, in document order; the parts after that read "${FLATTEN_NOTES["over-budget"]}". Returns markdown (at most ${FLATTEN_BUDGET_BYTES} bytes; truncated true when a budget of this read replaced a part), source ("head", or "publication" when you may read only its current publication), document (id, kind, title), revisionId, publicationId and view. documentId, revisionId and view are as in document_read: view "live" (default) shows each part's current publication (or, for a part you may author, its head), "pinned" the revision's own pins (for source "publication": the pins sealed at approval).${
        addresses("", DOCUMENT_KIND).viewUrl !== undefined
          ? " It also returns viewUrl, the document in the Atlas web app."
          : ""
      } A diagram or component is refused (read it with diagram_read or published_read), and so is an Image asset.`,
      properties: {
        documentId: uuid("Document ID of a Markdown document."),
        revisionId: uuid("A historical revision to read instead of the head."),
        view: {
          type: "string",
          enum: ["live", "pinned"],
          description:
            'How parts resolve: "live" (default) or "pinned" (the revision\'s own pins).',
        },
      },
      required: ["documentId"],
      // Worst case within the budgets: about 62 store reads (the root, its
      // table, 60 parts, the catalog; workspace_tree's 51 weigh 6), about
      // 0.65 s of parsing and rendering 2 MB of part sources (layout_report's
      // CPU weighs 4) and an answer of up to 2 MB (diagram_read weighs 2).
      // Includes (step 5) are among those 60 parts and add no read; planning
      // the resolver's 4 MB of included Markdown took about 0.04 s, and both
      // budgets full (4 MB included, 2 MB of figures) about 0.62 s, as 60
      // figures alone did.
      cost: 12,
      mapError: flattenError,
      run: async ({ actor, args }) => {
        const view = args.view ?? "live";
        const root = await rootOf(actor, args, view);
        const text = typeof root.markdown === "string" ? root.markdown : "";
        const given = givenCharts();
        given.keep(null, root.convertedCharts);
        // Includes expanded: each included document read as the person, with
        // exactly the table's ids, only where the table resolved it readable.
        const plan = await planFlatten(text, root.references, {
          readPart: (target) => partText(actor, target, given),
          givenChart: given.target,
          documentId: args.documentId,
        });
        // In document order within the read budget; each part is digested at
        // once, so only its bounded digest is kept.
        const read = await readPlan(plan, {
          read: (target) => given.source(target) ?? partText(actor, target),
          readCatalog: () => catalogOf(actor),
        });
        const { markdown, truncated } = await flattenDocument({
          plan,
          parts: read.parts,
          catalog: read.catalog,
          over: read.over,
        });
        return {
          source: root.source,
          document: {
            id: args.documentId,
            kind: root.document.kind,
            title: root.document.title,
          },
          revisionId: root.revisionId,
          publicationId: root.publicationId,
          view,
          markdown,
          truncated,
          ...addresses(args.documentId, root.document.kind),
        };
      },
    }),
  ];
}
