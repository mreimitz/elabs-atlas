/**
 * DG-110 step 3: Publish component and the replacement review on a hosted component document.
 * The badge, button, dialog and review are the shared ones (`PublicationControl` in
 * `src/components/component-workflow.tsx`); this module is only their hosted data source.
 *
 * The server has no publish route: publishing is `submitProposal`, then, when the person may
 * approve (owner self-approval, the Internal V1 rule), `approveProposal` with an Idempotency-Key.
 * A proposal's revision must carry the target's current publication as its review base and be
 * the person's own, so a republish first saves the head again with that base (same YAML).
 */
import { useMemo } from "react";
import { toast } from "@elabs-ai/components-ui";
import {
  PUBLISH_LABELS,
  PublicationControl,
  type PublicationLabels,
  type PublicationSource,
  type PublicationStatus,
  type ReviewModel,
} from "../components/component-workflow";
import {
  ManagedApiError,
  isInvalidCursor,
  isManagedApiError,
  managedErrorMessage,
  type ManagedClient,
} from "./client";
import { useShownManagedDocument } from "./document-store";
import { EDITING_LABELS } from "./editing/managed-editing";
import { managedEditing } from "./editing/use-managed-editing";
import type { ComponentReplacementReview, ComponentStatus } from "./guards";
import { PROPOSAL_LABELS, proposalInput } from "./proposals";
import { useManagedSession } from "./session";
import { managedClient, useKnownFolders } from "./store";
import { newUuid } from "./uuid";
import { mayApprove } from "./self-approval";
import { PUBLISH_COPY } from "../shell/copy";
import { OVER_THE_DIALOG, reviewsActions } from "../reviews/reviews-store";

export { mayApprove } from "./self-approval";

/** Submit-only publish: the Suggest changes… words (copy table). */
export const SUBMIT_ONLY_LABELS: PublicationLabels = {
  button: PUBLISH_COPY.propose,
  buttonLabel: PUBLISH_COPY.proposeTitle,
  title: PUBLISH_COPY.proposeTitle,
  description: PROPOSAL_LABELS.submitDescription,
  action: PROPOSAL_LABELS.send,
  busy: PROPOSAL_LABELS.sending,
};

/** The sentence when the component cannot be saved first. */
export const SAVE_FIRST =
  "Save this component and resolve any file conflict before publishing.";

/**
 * The server's own sentence for a refused request (400, 409, 422: for example the unpublished
 * dependency a publication names), else the hosted sentence for the error code.
 */
export function hostedErrorText(error: unknown): string {
  if (
    isManagedApiError(error) &&
    [400, 409, 422].includes(error.status) &&
    error.message
  )
    return error.message;
  return managedErrorMessage(error) || managedErrorMessage(null);
}

const asError = (error: unknown) => new Error(hostedErrorText(error));

export const hostedStatus = (status: ComponentStatus): PublicationStatus => ({
  componentState: status.componentState,
  hasPublished: status.hasPublished,
  catalogRef: status.catalogRef,
});

export type HostedPublishResult =
  | { kind: "published"; status: ComponentStatus; proposalId: string }
  | { kind: "submitted"; proposalId: string };

/**
 * Save, link, submit and (when `approve`) approve, in that order. `settle` saves the editor's
 * pending text and answers whether everything is saved. `me` is the signed-in subject's ID.
 */
export async function publishHostedComponent({
  client,
  documentId,
  catalogRef,
  me,
  approve,
  settle,
  idempotencyKey = newUuid,
}: {
  client: ManagedClient;
  documentId: string;
  catalogRef: string;
  me: string;
  approve: boolean;
  settle: () => Promise<boolean>;
  idempotencyKey?: () => string;
}): Promise<HostedPublishResult> {
  if (!(await settle())) throw new Error(SAVE_FIRST);
  // The catalog link (as locally) writes a new head revision when the reference changes.
  const status = await client.getComponentStatus(documentId);
  if (catalogRef && catalogRef !== status.value.catalogRef) {
    if (!status.etag || !status.value.headRevisionId)
      throw new Error(SAVE_FIRST);
    await client.linkComponentCatalog(documentId, status.etag, {
      expectedRevisionId: status.value.headRevisionId,
      catalogRef,
    });
  }
  const { value: document, etag } = await client.getDocument(documentId);
  let head = await client.getRevision(documentId, document.headRevisionId);
  // The head is based on the current publication of the document its proposal targets (as
  // `proposalInput` names it): a private copy proposes to its source; an original published
  // into a Public folder (DG-128) to that Public document, which any reader of it may read
  // with `getPublishedDocument` (its own publication stays null); a shared document to itself.
  const base = document.lineage
    ? (await client.getDocument(document.lineage.sourceDocumentId)).value
        .publicationId
    : document.publishedAs
      ? (await client.getPublishedDocument(document.publishedAs)).document
          .publicationId
      : document.publicationId;
  if (head.reviewBasePublicationId !== base || head.actorId !== me) {
    // Reconciled with the current publication, and the person's own: the same text again.
    const saved = await client.saveRevision(
      documentId,
      {
        expectedRevisionId: head.id,
        yaml: head.yaml,
        schemaVersion: head.schemaVersion,
        summary: EDITING_LABELS.summary,
        ...(head.reviewBasePublicationId !== base
          ? { reviewBasePublicationId: base }
          : {}),
      },
      etag,
    );
    head = saved.value;
  }
  const proposal = await client.submitProposal(
    proposalInput(document, head, ""),
  );
  // DG-610: a redrawn text is approved in the review, by someone who was shown it.
  if (!approve || proposal.redrawDesign)
    return { kind: "submitted", proposalId: proposal.id };
  const review = await client.getReview(proposal.id);
  if (
    review.value.access.capabilities["publication.approve"]?.allowed === false
  )
    return { kind: "submitted", proposalId: proposal.id };
  const input = {
    expectedPublicationId: proposal.expectedPublicationId,
    submittedRevisionId: proposal.submittedRevisionId,
    comment: "",
  };
  // One key for this approval; a dropped connection retries exactly once with the same key.
  const key = idempotencyKey();
  try {
    await client.approveProposal(proposal.id, input, review.etag, key);
  } catch (error) {
    if (!isManagedApiError(error) || error.code !== "network") throw error;
    await client.approveProposal(proposal.id, input, review.etag, key);
  }
  const after = await client.getComponentStatus(documentId);
  return { kind: "published", status: after.value, proposalId: proposal.id };
}

/** Pages one review loads at most (the server reads up to 100 documents per page). */
export const REVIEW_MAX_PAGES = 100;
/** How often one review starts again when the server refuses its cursor. */
const REVIEW_RESTARTS = 2;

/**
 * The whole replacement review of a published component, page by page: every request is
 * bounded by the server, and `nextCursor` continues where the last page stopped until the
 * server says the review is complete. Pages never repeat a document; the review is their
 * union, with the last page's `complete` and `nextCursor`. A refused cursor (the component was
 * published again, a policy change, an expired cursor) starts the review again from its first
 * page, at most twice. After `maxPages` pages the documents found so far are returned with
 * `complete: false`, so the list says some files could not be searched; it is never presented
 * as complete. `signal` stops loading when the review closes.
 */
export async function loadHostedReview(
  client: ManagedClient,
  documentId: string,
  signal?: AbortSignal,
  maxPages = REVIEW_MAX_PAGES,
): Promise<ComponentReplacementReview> {
  for (let restarts = 0; ; restarts += 1) {
    let page: ComponentReplacementReview;
    try {
      page = await client.previewComponentReplacements(documentId, { signal });
      const documents = new Map(page.documents.map((d) => [d.documentId, d]));
      const problems = new Map(page.problems.map((p) => [p.documentId, p]));
      for (let pages = 1; page.nextCursor && pages < maxPages; pages += 1) {
        signal?.throwIfAborted();
        const next = await client.previewComponentReplacements(documentId, {
          cursor: page.nextCursor,
          signal,
        });
        // The cursor binds the publication, so pages of two are never merged.
        if (next.publicationId !== page.publicationId)
          throw new ManagedApiError(400, "invalid-cursor", "");
        for (const d of next.documents) documents.set(d.documentId, d);
        for (const p of next.problems) problems.set(p.documentId, p);
        page = next;
      }
      return {
        ...page,
        documents: [...documents.values()],
        problems: [...problems.values()],
      };
    } catch (error) {
      if (restarts < REVIEW_RESTARTS && isInvalidCursor(error)) continue;
      throw error;
    }
  }
}

/** The server's review as the shared list shows it; `replace` writes the selected keys. */
export function hostedReview(
  client: ManagedClient,
  documentId: string,
  review: ComponentReplacementReview,
): ReviewModel {
  const byId = new Map(review.documents.map((d) => [d.documentId, d]));
  const title = (id: string) => byId.get(id)?.title ?? id;
  return {
    source: review.source,
    target: review.reference,
    files: review.documents.map((d) => ({
      id: d.documentId,
      title: d.title,
      detail: null,
      kind: d.kind,
      occurrences: d.occurrences,
    })),
    problems: review.problems.map((p) => ({ label: p.title, error: p.error })),
    complete: review.complete,
    async replace(selection) {
      const outcome = await client
        .replaceComponentOccurrences(documentId, {
          publicationId: review.publicationId,
          documents: selection.map((s) => ({
            documentId: s.file,
            revisionId: byId.get(s.file)?.revisionId ?? "",
            keys: s.keys,
          })),
        })
        .catch((error: unknown) => {
          throw asError(error);
        });
      return {
        written: outcome.written.map((w) => ({
          label: title(w.documentId),
          count: w.count,
        })),
        failed: outcome.failed.map((f) => ({
          label: title(f.documentId),
          error: f.error,
        })),
      };
    },
  };
}

/** Hosted mode's source for the shared control: the managed server, by document ID. */
export function hostedPublicationSource({
  client,
  documentId,
  me,
  approve,
  settle,
}: {
  client: () => ManagedClient;
  documentId: string;
  me: string;
  approve: boolean;
  settle: () => Promise<boolean>;
}): PublicationSource {
  return {
    status: () =>
      client()
        .getComponentStatus(documentId)
        .then(
          (s) => hostedStatus(s.value),
          (e: unknown) => {
            throw asError(e);
          },
        ),
    // The page re-reads the document when it changes (DG-338); its head and publication drive `version`.
    subscribe: () => () => {},
    async publish(catalogRef) {
      try {
        const result = await publishHostedComponent({
          client: client(),
          documentId,
          catalogRef,
          me,
          approve,
          settle,
        });
        if (result.kind === "published") return hostedStatus(result.status);
        // As Suggest changes… in the File menu: Reviews opens on it, showing its status.
        toast.success(PROPOSAL_LABELS.submitted, OVER_THE_DIALOG);
        // DG-215: the review opens in the Reviews modal, over the page.
        reviewsActions.open({
          selection: { kind: "proposal", id: result.proposalId },
        });
        return "submitted";
      } catch (error) {
        throw error instanceof Error && !isManagedApiError(error)
          ? error
          : asError(error);
      }
    },
    review: (signal) =>
      loadHostedReview(client(), documentId, signal).then(
        (review) => hostedReview(client(), documentId, review),
        (e: unknown) => {
          throw asError(e);
        },
      ),
  };
}

/** Saves the open editor's pending text; true when nothing is left unsaved. */
async function settleEditor(): Promise<boolean> {
  const editing = managedEditing();
  if (await editing.settle()) return false;
  return !editing.dirty() && editing.store.get().status.kind === "saved";
}

/**
 * The top bar's component controls on a hosted document page: the shared badge and Publish
 * button for a component document. Publish component… appears when the person may submit; it
 * reads Suggest changes… when they cannot approve their own proposal.
 */
export function HostedComponentPublication({ path }: { path: string }) {
  const shown = useShownManagedDocument(path);
  const session = useManagedSession();
  const folders = useKnownFolders();
  const document = shown?.document ?? null;
  const documentId = document?.kind === "component" ? document.id : null;
  const me = session?.subject.id ?? "";
  const approve = document ? mayApprove(session, document, folders) : false;
  const source = useMemo(
    () =>
      documentId
        ? hostedPublicationSource({
            client: managedClient,
            documentId,
            me,
            approve,
            settle: settleEditor,
          })
        : null,
    [documentId, me, approve],
  );
  if (!shown || !source) return null;
  return (
    <PublicationControl
      key={shown.document.id}
      source={source}
      dirty={!shown.settled}
      version={`${shown.head.id}:${shown.document.publicationId ?? ""}`}
      labels={approve ? PUBLISH_LABELS : SUBMIT_ONLY_LABELS}
      canPublish={shown.permissions.submit && shown.permissions.edit}
    />
  );
}
