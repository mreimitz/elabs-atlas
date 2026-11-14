/**
 * DG-218 — comments on one hosted catalog entry (plan §2.6: the `entry` anchor only, no marks,
 * the panel only). The entry's catalog file is the commented asset; the store lists only the
 * threads on this entry (`CommentsHost.entryKey`). The entry's actions carry the shared
 * Comments toggle; the shared panel body shows inline below them, with Add comment, since an
 * entry has no canvas to right-click.
 *
 * Bound only on a hosted catalog entry whose file is known, and only while no other asset's
 * comments are bound (a diagram page under the Explorer keeps its own).
 */
import { useEffect, useState } from "react";
import { Heading } from "@elabs-ai/components-ui";
import {
  catalogCommentsModerated,
  catalogEditable,
  catalogFileOf,
} from "../catalog/catalog-access";
import { useCatalog, type CatalogEntry } from "../catalog/catalog-service";
import { toHash } from "../routes/use-hash";
import { useGateSession } from "../shell/sign-in-screen";
import { CommentsPanelBody } from "./comments-panel";
import { commentFromHash, withoutComment } from "./deep-link";
import { comments } from "./store";
import { useComments } from "./use-comments";

export const CATALOG_COMMENT_LABELS = {
  region: "Comments",
  empty: "Choose Add comment to start one.",
} as const;

/** Binds the entry's comments; answers whether this entry is the bound one. */
export function useCatalogComments(entry: CatalogEntry): boolean {
  const session = useGateSession();
  const managed = session?.version === 2;
  const { files } = useCatalog();
  const file = managed ? catalogFileOf(files, entry) : undefined;
  const documentId = file?.documentId ?? null;
  const subjectId = managed ? session.subject.id : null;
  const moderate = catalogCommentsModerated({
    managed,
    administrator: catalogEditable(session),
    file,
  });
  const assetHash = toHash({
    kind: "catalog",
    vendor: entry.vendor,
    entry: entry.slug,
  });
  // Another asset's comments are bound (a diagram under the Explorer): this entry leaves them.
  const foreign = useComments(
    (s) =>
      s.host !== null &&
      (s.host.entryKey ?? null) === null &&
      s.host.documentId !== documentId,
  );
  const bound = useComments(
    (s) =>
      documentId !== null &&
      s.host?.documentId === documentId &&
      s.host.entryKey === entry.slug,
  );

  useEffect(() => {
    if (documentId === null || foreign) return;
    comments.bind({
      documentId,
      subjectId,
      moderate,
      shownPublication: null,
      assetHash,
      entryKey: entry.slug,
    });
  }, [documentId, subjectId, moderate, assetHash, entry.slug, foreign]);
  useEffect(
    () => () => {
      const host = comments.store.get().host;
      if (
        documentId !== null &&
        host?.documentId === documentId &&
        host.entryKey === entry.slug
      )
        comments.unbind(documentId);
    },
    [documentId, entry.slug],
  );

  // A comment link (`#catalog/<vendor>/<slug>&comment=<id>`): opened once, then dropped.
  const [link] = useState(() => ({
    hash: assetHash,
    threadId: commentFromHash(window.location.hash),
  }));
  useEffect(() => {
    if (!bound || !link.threadId || link.hash !== assetHash) return;
    comments.openThread(link.threadId);
    const { pathname, search, hash } = window.location;
    window.history.replaceState(
      window.history.state,
      "",
      `${pathname}${search}${withoutComment(hash)}`,
    );
  }, [bound, link, assetHash]);

  return bound;
}

/** The shared panel body, inline below the entry's actions while the toggle has it open. */
export function CatalogCommentsPanel({ entry }: { entry: CatalogEntry }) {
  const open = useComments(
    (s) =>
      s.panelOpen &&
      s.visible &&
      s.host?.entryKey === entry.slug &&
      s.host !== null,
  );
  if (!open) return null;
  return (
    <section
      role="region"
      aria-label={CATALOG_COMMENT_LABELS.region}
      data-slot="comments-panel"
      data-surface="catalog-entry"
      data-state="open"
      className="flex max-w-prose flex-col rounded-lg border border-border bg-card"
    >
      <Heading level={3} size="subtitle" className="px-3 pt-3">
        {CATALOG_COMMENT_LABELS.region}
      </Heading>
      <CommentsPanelBody
        start={{
          empty: CATALOG_COMMENT_LABELS.empty,
          run: () =>
            comments.startComposer(
              { kind: "entry", key: entry.slug },
              entry.label,
            ),
        }}
      />
    </section>
  );
}
