/**
 * DG-205: an embedded asset counts as viewed when the page that embeds it is really shown. The
 * page's resolved references name each readable target; one visit with `source=embed:<page>` is
 * sent per target and page for this page load (the server counts it once per containing session
 * and never touches reader marks). A failed visit shows nothing. Never on a prefetch, a save or a
 * references answer for a view the person did not open.
 */
import { useEffect, useRef } from "react";
import type { ManagedClient } from "./client";
import { managedClient } from "./store";
import type { DocumentReferences, ResolvedEmbed } from "./document-embeds";
import type { ReferencesSource } from "./use-document-references";

const MAX_TARGETS = 100;
const TARGET_KINDS = new Set(["diagram", "component", "doc"]);
const SENT = new Set<string>();
/**
 * DG-310: the sources whose references this page load already answered. A tab shown again for
 * the same revision or publication sends no new visit (`SENT`), so it does not ask again. A
 * `not-found` answer is settled too: a diagram's references are never followed (always 404).
 */
const ANSWERED = new Set<string>();

type VisitClient = Pick<ManagedClient, "visitDocument">;

/** The distinct readable targets of the answer, nested embeds included (bounded). */
export function embedTargets(
  references: Pick<DocumentReferences, "embeds"> | null | undefined,
): { documentId: string; publicationId: string | null; revisionId: string }[] {
  const found = new Map<
    string,
    { documentId: string; publicationId: string | null; revisionId: string }
  >();
  const walk = (embeds: readonly ResolvedEmbed[] | undefined) => {
    for (const embed of embeds ?? []) {
      const target = embed.target;
      if (
        target &&
        TARGET_KINDS.has(target.kind) &&
        (embed.status === "published" ||
          embed.status === "draft" ||
          embed.status === "withdrawn") &&
        found.size < MAX_TARGETS
      )
        found.set(
          `${target.documentId} ${target.publicationId ?? target.revisionId}`,
          {
            documentId: target.documentId,
            publicationId: target.publicationId,
            revisionId: target.revisionId,
          },
        );
      walk(embed.embeds);
    }
  };
  walk(references?.embeds);
  return [...found.values()];
}

/** Sends the embed visits of one answer; returns how many were sent (each only once per page load). */
export function sendEmbedViews(
  references: DocumentReferences | null | undefined,
  client: VisitClient = managedClient(),
): number {
  if (!references) return 0;
  let sent = 0;
  for (const target of embedTargets(references)) {
    const key = `${references.documentId} ${target.documentId} ${target.publicationId ?? target.revisionId}`;
    if (SENT.has(key)) continue;
    SENT.add(key);
    sent += 1;
    void client
      .visitDocument(
        target.documentId,
        target.publicationId
          ? { publicationId: target.publicationId }
          : { revisionId: target.revisionId },
        `embed:${references.documentId}`,
      )
      .catch(() => undefined);
  }
  return sent;
}

/** Test seam: forget what this page load already sent. */
export function resetEmbedViews(): void {
  SENT.clear();
  ANSWERED.clear();
}

/** Reads the page's references (never through the prefetch cache) and sends its embed visits. */
export function sendEmbedViewsOf(
  source: ReferencesSource,
  client: VisitClient = managedClient(),
): () => void {
  const answered =
    "publicationId" in source
      ? `p:${source.publicationId}`
      : `d:${source.documentId}:${source.revisionId}`;
  if (ANSWERED.has(answered)) return () => undefined;
  const controller = new AbortController();
  const request =
    "publicationId" in source
      ? source.client.publicationReferences(
          source.publicationId,
          "live",
          controller.signal,
        )
      : source.client.documentReferences(
          source.documentId,
          source.revisionId,
          "live",
          controller.signal,
        );
  request.then(
    (references) => {
      if (controller.signal.aborted) return;
      ANSWERED.add(answered);
      sendEmbedViews(references, client);
    },
    (error: unknown) => {
      if ((error as { code?: unknown } | null)?.code === "not-found")
        ANSWERED.add(answered);
    },
  );
  return () => controller.abort();
}

/**
 * What the page is (its publication, or the document; never the head revision, which every
 * save moves on), as `referencesScope` of use-document-references.ts, kept here so this module
 * does not load the Markdown extensions.
 */
const scopeOf = (source: ReferencesSource | undefined): string | null =>
  !source
    ? null
    : "publicationId" in source
      ? `p:${source.publicationId}`
      : `d:${source.documentId}`;

/**
 * `enabled` is true only for a page really shown (not the canvas-only preview, not a page still
 * behind a transition). Keyed on the page's scope (its publication, or the document, never the
 * head revision every save moves on), so a save asks nothing again; an embed a save adds counts
 * on the page's next opening.
 */
export function useEmbedViews(
  source: ReferencesSource | undefined,
  enabled: boolean,
): void {
  const latest = useRef(source);
  latest.current = source;
  const scope = scopeOf(source);
  useEffect(() => {
    const current = latest.current;
    if (!enabled || scope === null || !current) return;
    return sendEmbedViewsOf(current);
  }, [scope, enabled]);
}
