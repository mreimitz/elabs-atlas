import { assetKind } from "../asset-kinds.mjs";
import {
  DocumentReadOnlyError,
  IMAGE_ASSET,
  PERSON_DECIDES,
  STORY_ASSET,
  STORY_TEMPLATE_ASSET,
  PROJECT_FILE,
  PRODUCT_FILE,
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
 * stored kind as the same person, through the adapters the read tools call.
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

/**
 * The exact-diff header of a Markdown comparison: its file labels carry the
 * kind's extension (`--- before.md`), a YAML kind's `--- before.yaml`
 * (managed-platform-contract.md, Documents: Compare).
 */
const MARKDOWN_DIFF = `--- before${assetKind(DOCUMENT_KIND).exportExtension}\n`;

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
}

/**
 * Whether a proposal review compares Markdown, from its comparison alone:
 * the text diff of a document (DG-136) names `before.md`, and a comparison
 * of two equal texts is `unavailable` only in text mode or for unreadable
 * YAML, which no proposable diagram has. Only for a proposal whose documents
 * the person cannot read (a reviewer of a proposal into a Public folder).
 */
export function comparesMarkdown(comparison) {
  const diff = comparison?.exactYamlDiff;
  if (typeof diff !== "string") return false;
  return (
    diff.startsWith(MARKDOWN_DIFF) ||
    (diff === "" && comparison.semanticStatus === "unavailable")
  );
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
   * asset, a story, a story template, a project file or (DG-256) a
   * product file.
   */
  async function image(actor, documentId) {
    const kind = await documentKind(actor, documentId);
    refuseImageKind(kind);
    refuseStoryKind(kind);
    refuseProjectKind(kind);
    refuseProductKind(kind);
  }

  /**
   * Refuses a decision tool (review, decide, approve) on proposal
   * `proposalId` when it publishes a `doc`: a person decides. The
   * proposal names its documents; the first one this person can read gives
   * the kind (a proposal's submitted and target documents share it). For a
   * proposal into a Public folder whose submitted document only its author
   * reads, `review()` (the tool's own review read, or one made here) decides
   * from its comparison. Each read here lets the tool through only when it
   * answers `not-found`; a review that fails otherwise (for example a
   * capacity-exceeded comparison) fails the tool, so nothing is approved.
   */
  async function proposal(actor, proposalId, review) {
    if (!proposals?.getProposal) return;
    const found = (
      await readable(() => proposals.getProposal({ actor, proposalId }))
    )?.value;
    if (!found) return;
    const ids = [
      ...new Set(
        [
          found.submittedDocumentId,
          found.targetDocumentId,
          found.createdDocumentId,
        ].filter((id) => typeof id === "string"),
      ),
    ];
    for (const id of ids) {
      const kind = await documentKind(actor, id);
      if (kind !== undefined) return refuseDocumentKind(kind, PERSON_DECIDES);
    }
    if (
      typeof found.targetDocumentId === "string" &&
      proposals.getPublishedDocument
    ) {
      const kind = (
        await readable(() =>
          proposals.getPublishedDocument({
            actor,
            documentId: found.targetDocumentId,
          }),
        )
      )?.document?.kind;
      if (kind !== undefined) return refuseDocumentKind(kind, PERSON_DECIDES);
    }
    const load =
      review ??
      (proposals.getReview
        ? () => proposals.getReview({ actor, proposalId })
        : undefined);
    if (!load) return;
    const comparison = (await readable(load))?.value?.comparison;
    if (comparesMarkdown(comparison))
      throw new DocumentReadOnlyError(PERSON_DECIDES);
  }

  return Object.freeze({ documentKind, document, image, proposal });
}
