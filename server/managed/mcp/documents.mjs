import { randomUUID } from "node:crypto";
import {
  DocumentReadOnlyError,
  IMAGE_ASSET,
  PERSON_DECIDES,
  STORY_ASSET,
  STORY_TEMPLATE_ASSET,
  PROJECT_FILE,
  PRODUCT_FILE,
  WHITEBOARD_FILE,
  CHART_FILE,
  FORM_FILE,
  ToolArgumentError,
} from "./errors.mjs";

/**
 * DG-136 step 5 (owner decision 2026-10-14) and DG-144 (owner decision
 * 2026-10-16, extending D32): an AI client reads and writes a Markdown
 * document (kind `doc`) with the document tools (document-*.mjs), and the
 * tools that rename, move, trash, restore from the trash, restore from
 * history and submit for publication take it as they take a diagram, each
 * through its HTTP route's adapter and checks, with no guard. This guard
 * stays on every other tool that would change, compose, compile, render,
 * link or publish a document, and on every proposal decision: each raises
 * DocumentReadOnlyError, naming the tool to use instead (or, for a review,
 * approval, rejection, request for changes or withdrawal, that a person
 * decides in Atlas), before any write and before any content engine call.
 *
 * The services decide nothing here: this guard only reads a document's
 * stored kind (for a proposal decision, the kind the proposal records) as the
 * same person, through the adapters the read tools call.
 * A document's kind never changes, so the lookup cannot race the write.
 *
 * It fails closed. Only one answer lets a tool through without a kind: the
 * read says this person cannot see the item (code `not-found`, a StoreError
 * or ManagedReadError). The tool then calls its service as before, which
 * refuses the same person the same way: a document has no dependencies, so
 * whoever may change it may also read it. Every read service answers an
 * unknown or unreadable item with `not-found` (read-services `requireAllowed`
 * and service-context `requireDecision` map every visibility denial,
 * `forbidden` included, to it), so no other code is treated as unreadable.
 * Any other failure of the lookup (unavailable, capacity-exceeded,
 * authentication-required, invalid-input or anything unexpected) fails the
 * tool before any write, approval or content engine call.
 *
 * DG-145: an Image asset (kind `image`) is a small YAML descriptor of one
 * picture, changed only in Atlas. Every tool this guard covers, and every
 * tool that reads or writes a diagram's YAML or a Markdown text, refuses it
 * the same way (IMAGE_ASSET); the proposal decisions keep their own rule.
 *
 * DG-221 (renamed by DG-287): a story (kind `story`) and a story template
 * (kind `story-template`) are refused by every tool that refuses an Image
 * asset, a story naming story (verb write) (STORY_ASSET), a
 * template that it is changed in Atlas (STORY_TEMPLATE_ASSET); a
 * person decides their proposals, as a document's (PERSON_DECIDES).
 *
 * DG-260 (RS-23 contract §9, RS-22 §11): a project file (kind `project`) is
 * refused by every tool that refuses an Image asset, naming project_get and
 * the project_* tools (PROJECT_FILE), before any read of its text; its
 * proposals are decided as a diagram's.
 */

export const DOCUMENT_KIND = "doc";
export const IMAGE_KIND = "image";
export const STORY_KIND = "story";
export const STORY_TEMPLATE_KIND = "story-template";
export const PROJECT_KIND = "project";
export const PRODUCT_KIND = "product";
/** DG-554: a chart (docs/chart-format.md), placed in a document by ::chart-asset. */
export const CHART_KIND = "chart";

/**
 * The read's answer that this person cannot see the item: `not-found` from
 * the store or a read service (ManagedReadError is a StoreError). Nothing
 * else counts, so a transient store failure or a read-budget stop never
 * passes for "not visible".
 */
const unreadable = (error) =>
  (error?.name === "StoreError" || error?.name === "ManagedReadError") &&
  error.code === "not-found";

/**
 * `read()`'s result, or undefined when the person cannot see the item. Any
 * other failure is rethrown, so the tool fails and nothing is written.
 */
async function readable(read) {
  try {
    return await read();
  } catch (error) {
    if (unreadable(error)) return undefined;
    throw error;
  }
}

/** Raises the refusal for an Image asset (kind `image`): change it in Atlas. */
export function refuseImageKind(kind) {
  if (kind === IMAGE_KIND) throw new DocumentReadOnlyError(IMAGE_ASSET);
}

/** Raises the refusal for a project file (kind `project`): the project_* tools. */
export function refuseProjectKind(kind) {
  if (kind === PROJECT_KIND) throw new DocumentReadOnlyError(PROJECT_FILE);
}

/** DG-256: raises the refusal for a product file (kind `product`): the product_* tools. */
export function refuseProductKind(kind) {
  if (kind === PRODUCT_KIND) throw new DocumentReadOnlyError(PRODUCT_FILE);
}

/** DG-533: raises the refusal for a whiteboard until its tools arrive (the item's MCP slice). */
export function refuseWhiteboardKind(kind) {
  if (kind === "whiteboard") throw new DocumentReadOnlyError(WHITEBOARD_FILE);
}

/** DG-554: raises the refusal for a chart (kind `chart`): the chart tool. */
export function refuseChartKind(kind) {
  if (kind === "chart") throw new DocumentReadOnlyError(CHART_FILE);
}

/** DG-590: raises the refusal for a form (kind `form`): no tool works on it yet. */
export function refuseFormKind(kind) {
  if (kind === "form") throw new DocumentReadOnlyError(FORM_FILE);
}

/**
 * Raises the refusal for a story (kind `story`), naming
 * story (verb write), and for a story template (kind
 * `story-template`).
 */
export function refuseStoryKind(kind) {
  const asset = storyAsset(kind);
  if (asset) throw new DocumentReadOnlyError(asset);
}

/**
 * DG-611 (milestone 6): `value`, the head a read tool answers, with its `design` and where it
 * comes from, or null when it is not told. The adapter reads it on its own after the document and
 * never throws. Reads that use `getDocument` for something else do not call this.
 */
export async function withDesign(reads, actor, value) {
  const design =
    typeof reads.getDocumentDesign === "function"
      ? await reads.getDocumentDesign({ actor, document: value })
      : null;
  return { ...value, design };
}

/**
 * The refusal's `instead` for a story or a story template
 * (STORY_ASSET, STORY_TEMPLATE_ASSET), else undefined.
 */
export function storyAsset(kind) {
  if (kind === STORY_KIND) return STORY_ASSET;
  if (kind === STORY_TEMPLATE_KIND) return STORY_TEMPLATE_ASSET;
  return undefined;
}

/**
 * Raises the refusal for a document of kind `doc`, naming `instead`, the
 * tool to use for it (errors.mjs documentRefusal), for a story or a
 * story template (a proposal decision on one: a person decides), and, except
 * for a proposal decision (PERSON_DECIDES), for an Image asset and a project
 * file.
 */
export function refuseDocumentKind(kind, instead) {
  if (kind === DOCUMENT_KIND) throw new DocumentReadOnlyError(instead);
  if (instead === PERSON_DECIDES) {
    if (kind === STORY_KIND || kind === STORY_TEMPLATE_KIND)
      throw new DocumentReadOnlyError(PERSON_DECIDES);
    return;
  }
  refuseImageKind(kind);
  refuseStoryKind(kind);
  refuseProjectKind(kind);
  refuseProductKind(kind);
  refuseWhiteboardKind(kind);
  refuseChartKind(kind);
  refuseFormKind(kind);
}

/**
 * DG-546 (owner decision 2026-12-05): an AI session stops at proposing a
 * design. Approving a proposal of a theme, story design, document design or
 * (DG-547) theme package stays with a person in Atlas, as the tenant default does;
 * review and decide (reject, request changes, withdraw) stay open for the
 * themes and document designs they served before.
 */
const PERSON_APPROVES = new Set([
  "theme",
  "story-template",
  "document-design",
  "design-package",
]);

/** Raises the approval refusal for a design kind (PERSON_APPROVES), and when no kind is known. */
export function refuseApproval(kind) {
  if (typeof kind !== "string" || PERSON_APPROVES.has(kind))
    throw new DocumentReadOnlyError(PERSON_DECIDES);
}

/**
 * The guard over the route adapters the tools already hold (`reads`,
 * `proposals`; each optional, a missing one finds nothing).
 */
export function documentGuard({ reads, proposals } = {}) {
  /** The kind of a live document, or undefined when this person cannot see it. */
  async function documentKind(actor, documentId) {
    if (typeof documentId !== "string" || !reads?.getDocument) return undefined;
    return (await readable(() => reads.getDocument({ actor, documentId })))
      ?.value?.kind;
  }

  /**
   * Refuses a tool on the live document `documentId` when it is a `doc`,
   * naming `instead`, or an Image asset; otherwise returns the kind it read
   * (undefined when not visible).
   */
  async function document(actor, documentId, instead) {
    const kind = await documentKind(actor, documentId);
    refuseDocumentKind(kind, instead);
    return kind;
  }

  /**
   * Refuses a tool on the live document `documentId` when it is an Image
   * asset, a story, a story template, a project file, (DG-256) a
   * product file, (DG-533) a whiteboard, (DG-554) a chart or (DG-590) a form.
   */
  async function image(actor, documentId) {
    const kind = await documentKind(actor, documentId);
    refuseImageKind(kind);
    refuseStoryKind(kind);
    refuseProjectKind(kind);
    refuseProductKind(kind);
    refuseWhiteboardKind(kind);
    refuseChartKind(kind);
    refuseFormKind(kind);
  }

  /**
   * Refuses a decision tool (review, decide, approve) on proposal
   * `proposalId` when a person decides it: a `doc`, a story or a story
   * template, and with `approve` (proposal_approve) every design kind
   * (refuseApproval, DG-546). The kind is the one the proposal records at
   * submission (ReviewProposal.kind: never missing, and the database holds it
   * equal to its documents' kind). No document is read for it: a new asset
   * proposed into a folder names none, and its draft is often one only the
   * author reads. An approval without a kind is refused. Only a proposal this
   * person cannot read (`not-found`) passes, to the service's own refusal.
   */
  async function proposal(actor, proposalId, { approve = false } = {}) {
    if (!proposals?.getProposal) return;
    const found = (
      await readable(() => proposals.getProposal({ actor, proposalId }))
    )?.value;
    if (!found) return;
    refuseDocumentKind(found.kind, PERSON_DECIDES);
    if (approve) refuseApproval(found.kind);
  }

  return Object.freeze({ documentKind, document, image, proposal });
}

/**
 * DG-343: the idempotency key a create or write tool passes on: the caller's
 * `idempotencyKey`, or a new one, kept in `state` for the answer and the
 * error (`keyExtra`). A dry run writes nothing to repeat: it takes no key, and
 * one given with it is refused before anything runs.
 */
export function retryKey(args, state) {
  if (args.dryRun === true) {
    if (args.idempotencyKey !== undefined)
      throw new ToolArgumentError([
        "idempotencyKey: not with dryRun: true (a dry run writes nothing to repeat).",
      ]);
    return undefined;
  }
  state.idempotencyKey = args.idempotencyKey ?? randomUUID();
  return state.idempotencyKey;
}

/**
 * The content service's keyed-command options for `tool`: the key and the
 * tool's own arguments (without the key) as the request its fingerprint
 * covers, so a retry whose derived text would differ (new heading or step
 * ids, a republished template) still replays, and another argument set is
 * conflict. None without a key (a dry run).
 */
export function keyedOptions(tool, args, key) {
  if (key === undefined) return {};
  const { idempotencyKey: _key, ...rest } = args;
  return {
    idempotencyKey: key,
    idempotencyRequest: { version: 1, tool, arguments: rest },
  };
}

/** The key `retryKey` passed on, for a tool's answer or `errorExtra`. */
export const keyExtra = (state) =>
  state?.idempotencyKey ? { idempotencyKey: state.idempotencyKey } : {};

/**
 * DG-343: the pins a create returns, so the first save needs no read: the
 * document's `etag` (the service's, when it answered one) and `revisionId`,
 * its head revision (the next save's expectedRevisionId).
 */
export function createdPins({ value, etag: tag }) {
  return {
    ...(typeof tag === "string" ? { etag: tag } : {}),
    ...(typeof value?.headRevisionId === "string"
      ? { revisionId: value.headRevisionId }
      : {}),
  };
}

/**
 * DG-343: diagram_read's `hint` for a kind it reads but that other tools
 * change: the tool that reads or writes it instead. A diagram, component or
 * catalog entry (diagram_write's kinds) has none.
 */
export const OTHER_TOOL_HINTS = Object.freeze({
  // DG-584: a table's text is its definition; its rows are the table tool's.
  table:
    'A table (kind "table"): this text is its definition (columns, views); diagram_write saves it. Read and change its rows with the table tool (verbs describe, read, write); it is in the tables group: add it with tools_enable if your tool list does not show it.',
  workbook:
    'A workbook (kind "workbook"): this text is its purpose and shared choices, not its tables. See and change it with the workbook tool (verbs describe, add-table, set, set-list), in the tables group: add it with tools_enable if your tool list does not show it.',
  [DOCUMENT_KIND]:
    'A Markdown document (kind "doc"): read it by section with document_read and change it with document_write, never diagram_write.',
  theme:
    'A theme (kind "theme") is a design in the Design area: change it in your own draft (design, verb draft) and propose it with proposal_submit; administrators also read and write its whole text with theme_read and theme_write.',
  "document-design":
    'A document design (kind "document-design") is a design in the Design area: change it in your own draft (design, verb draft) and propose it with proposal_submit; a Markdown document names it in its front matter (design:).',
  "design-package":
    'A theme package (kind "design-package") releases a theme and its designs as one version: open your own draft of it (design, verb draft, packageId), change its designs, then propose the package draft with proposal_submit.',
});
