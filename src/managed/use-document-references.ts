/**
 * DG-137 D7b: the document page's references. `loadReferences` fetches one answer and reports
 * it (`null` after a failure, nothing after an abort); `useDocumentReferences` runs it for the
 * page's source and view; `createBodyExtensions` builds the preview's extensions once per
 * text and references. A failed fetch never reaches the person: placeholders stay unresolved.
 */
import { useEffect, useRef, useState } from "react";
import { useDesignOverrides } from "../catalog/design-overrides";
import type { MarkdownExtension } from "../documentation/documentation-markdown";
import type { ManagedClient } from "./client";
import type {
  DocumentReferences,
  PublicationView,
  ResolvedImage,
} from "./document-embeds";
import type { AssetSource } from "./document-assets";
import { documentBodyExtension } from "./document-embeds-extension";
import {
  assetImagesExtension,
  assetSourceKey,
  assetSourceOf,
} from "./document-asset-images-extension";
import { documentBodyExtensions } from "./document-guidance-extension";
import { publicationDay } from "./publication-today";
import { footnotesExtension } from "./document-footnotes-extension";

type ReferencesClient = Pick<
  ManagedClient,
  "documentReferences" | "publicationReferences"
>;

/** Where the page's references come from: a saved revision of the head, or a publication. */
export type ReferencesSource =
  | { client: ReferencesClient; documentId: string; revisionId: string }
  | {
      client: ReferencesClient;
      publicationId: string;
      /** DG-596: when it was published; `TODAY()` in its body is that day. */
      publishedAt?: string;
    };

/** The answer of a head's references, keyed like `useDocumentReferences`. */
export function documentReferencesKey(
  documentId: string,
  revisionId: string,
): string {
  return `d:${documentId}:${revisionId}`;
}

/** At most this many prefetched answers wait for their page; the oldest is dropped first. */
export const REFERENCES_PREFETCH_LIMIT = 4;

interface Prefetched {
  client: ReferencesClient;
  request: Promise<DocumentReferences>;
  controller: AbortController;
}

const prefetched = new Map<string, Prefetched>();

/**
 * Starts the head revision's references read while the page still reads the revision itself,
 * so the page's own `loadReferences` takes this request (once) instead of asking again after
 * it renders. Returns the function that drops it: an answer nobody took yet is aborted and
 * forgotten; one the page took is left to the page.
 */
export function prefetchDocumentReferences(
  client: ReferencesClient,
  documentId: string,
  revisionId: string,
): () => void {
  const key = documentReferencesKey(documentId, revisionId);
  const previous = prefetched.get(key);
  if (previous) {
    prefetched.delete(key);
    previous.controller.abort();
  }
  const controller = new AbortController();
  const request = client.documentReferences(
    documentId,
    revisionId,
    "live",
    controller.signal,
  );
  // Never an unhandled rejection: a failure reaches whoever takes it, or nobody.
  request.catch(() => undefined);
  const entry: Prefetched = { client, request, controller };
  prefetched.set(key, entry);
  for (const [oldest, waiting] of prefetched) {
    if (prefetched.size <= REFERENCES_PREFETCH_LIMIT) break;
    prefetched.delete(oldest);
    waiting.controller.abort();
  }
  return () => {
    if (prefetched.get(key) !== entry) return;
    prefetched.delete(key);
    controller.abort();
  };
}

/** The prefetched request for `key` from the same client, handed over once. */
function takePrefetched(
  key: string,
  client: ReferencesClient,
): Prefetched | undefined {
  const entry = prefetched.get(key);
  if (!entry || entry.client !== client || entry.controller.signal.aborted)
    return undefined;
  prefetched.delete(key);
  return entry;
}

/** Starts one fetch (or takes the prefetched one); returns the function that aborts it. */
export function loadReferences(
  source: ReferencesSource,
  view: PublicationView,
  onDone: (references: DocumentReferences | null) => void,
): () => void {
  const controller = new AbortController();
  const { signal } = controller;
  const taken =
    "publicationId" in source
      ? undefined
      : takePrefetched(
          documentReferencesKey(source.documentId, source.revisionId),
          source.client,
        );
  if (taken)
    signal.addEventListener("abort", () => taken.controller.abort(), {
      once: true,
    });
  const request =
    "publicationId" in source
      ? source.client.publicationReferences(source.publicationId, view, signal)
      : (taken?.request ??
        source.client.documentReferences(
          source.documentId,
          source.revisionId,
          "live",
          signal,
        ));
  request.then(
    (references) => {
      if (signal.aborted) return;
      // DG-596: a publication's references carry its day, so every body drawn from them reads
      // `TODAY()` as the publication day without any state outside the answer.
      const today =
        "publicationId" in source
          ? publicationDay(source.publishedAt)
          : undefined;
      onDone(
        references && today !== undefined
          ? { ...references, today }
          : references,
      );
    },
    () => {
      if (!signal.aborted) onDone(null);
    },
  );
  return () => controller.abort();
}

/**
 * The references of `source` in `view`, `null` while loading, after a failure and without a
 * source. The answer belongs to the source and view it was fetched for.
 */
export function useDocumentReferences(
  source: ReferencesSource | undefined,
  view: PublicationView,
): DocumentReferences | null {
  return useDocumentReferencesState(source, view).references;
}

/**
 * `useDocumentReferences` and whether its answer is settled: true once the source's read has
 * answered (references, or `null` after a failure) and without a source; false while it loads.
 * DG-378 review: a part that waits for the references (the Web end matter's assets) must stop
 * waiting when the read failed.
 */
export function useDocumentReferencesState(
  source: ReferencesSource | undefined,
  view: PublicationView,
): { references: DocumentReferences | null; settled: boolean } {
  const key = !source
    ? null
    : "publicationId" in source
      ? `p:${source.publicationId}:${view}`
      : documentReferencesKey(source.documentId, source.revisionId);
  const [answer, setAnswer] = useState<{
    key: string;
    references: DocumentReferences | null;
  } | null>(null);
  const latest = useRef(source);
  latest.current = source;
  useEffect(() => {
    const current = latest.current;
    if (key === null || !current) return;
    return loadReferences(current, view, (references) =>
      setAnswer({ key, references }),
    );
  }, [key, view]);
  const current = answer !== null && answer.key === key;
  return {
    references: current ? answer.references : null,
    settled: key === null || current,
  };
}

/**
 * What the page's references are about: the publication, or the document (not its revision,
 * which every autosave moves on); null without a source.
 */
export function referencesScope(
  source: ReferencesSource | undefined,
): string | null {
  if (!source) return null;
  return "publicationId" in source
    ? `p:${source.publicationId}`
    : `d:${source.documentId}`;
}

/**
 * DG-142: the extensions a document body is drawn with: the guidance extensions, the embeds and
 * `:::internal` blocks (standing under `under` before the text's first heading), the attached
 * images from `images` and, last, the footnotes (DG-169). The preview's own body and every text
 * it includes use exactly this list: the embeds extension hands this builder to each include it
 * draws.
 */
export function bodyExtensionsOf(
  text: string,
  references: DocumentReferences | null,
  {
    images,
    under = 0,
    workspaceImages,
  }: {
    images: AssetSource | null;
    under?: number;
    /** The `ws/` images to draw when not the references' own (the page keeps the last ones). */
    workspaceImages?: readonly ResolvedImage[] | null;
  },
): readonly MarkdownExtension[] {
  return [
    // DG-596: a publication's `TODAY()` is the day it was published.
    ...documentBodyExtensions(references?.today),
    documentBodyExtension(text, references, {
      under,
      include: bodyExtensionsOf,
    }),
    // DG-145: `ws/` images draw from this text's own resolver entries.
    assetImagesExtension(images, workspaceImages ?? references?.images),
    // DG-169: last, once the containers hold their own nodes again.
    footnotesExtension,
  ];
}

const EMPTY_IMAGES: readonly ResolvedImage[] = [];

/** The `ws/` images the page last had answered, and the scope they belong to. */
export interface KeptImages {
  scope: string | null;
  images: readonly ResolvedImage[];
}

/**
 * The images to keep after this render: an answer replaces them (for its scope); while the next
 * answer is in flight, or after a failed one, the last ones stay for the same scope and are
 * dropped when the document or publication changes, so a reload (every autosave) does not flash
 * the images back to alt text.
 */
export function keepImages(
  kept: KeptImages | null,
  references: DocumentReferences | null,
  scope: string | null,
): KeptImages | null {
  if (references) {
    const images = references.images ?? EMPTY_IMAGES;
    // The same object while nothing changed, so the extensions keep their identity.
    return kept && kept.scope === scope && kept.images === images
      ? kept
      : { scope, images };
  }
  return kept !== null && kept.scope === scope ? kept : null;
}

/**
 * Builds the preview's extensions: the guidance extensions and the embed placeholders. The
 * result keeps its identity while the text and the references are the same objects and the
 * design pieces are the same (`designVersion`, DG-178: an administrator's add or retire changes
 * which decorations draw a marker).
 */
export function createBodyExtensions(): (
  text: string,
  references: DocumentReferences | null,
  scope: string | null,
  designVersion?: number,
  images?: AssetSource,
) => readonly MarkdownExtension[] {
  let last: {
    text: string;
    references: DocumentReferences | null;
    designVersion: number;
    assetKey: string;
    images: KeptImages | null;
    extensions: readonly MarkdownExtension[];
  } | null = null;
  // Images keep their route across a reload of the references (an autosave) or a failed one,
  // within the scope it was answered for (`referencesScope`): after the page moves to another
  // document or publication, images draw nothing until that one's answer gives its route.
  let kept: {
    scope: string | null;
    source: NonNullable<ReturnType<typeof assetSourceOf>>;
  } | null = null;
  let keptImages: KeptImages | null = null;
  return (text, references, scope, designVersion = 0, images) => {
    keptImages = keepImages(keptImages, references, scope);
    const answered = assetSourceOf(references);
    if (answered) kept = { scope, source: answered };
    const source =
      images ??
      answered ??
      (kept !== null && kept.scope === scope ? kept.source : null);
    if (
      last &&
      last.text === text &&
      last.references === references &&
      last.designVersion === designVersion &&
      last.images === keptImages &&
      last.assetKey === assetSourceKey(source)
    )
      return last.extensions;
    const extensions = bodyExtensionsOf(text, references, {
      images: source,
      workspaceImages: keptImages?.images,
    });
    last = {
      text,
      references,
      designVersion,
      assetKey: assetSourceKey(source),
      images: keptImages,
      extensions,
    };
    return extensions;
  };
}

export function useBodyExtensions(
  text: string,
  references: DocumentReferences | null,
  scope: string | null,
  /** Where attached images come from when the caller knows; else the references' answer. */
  images?: AssetSource,
): readonly MarkdownExtension[] {
  const build = useRef<ReturnType<typeof createBodyExtensions> | null>(null);
  build.current ??= createBodyExtensions();
  const designVersion = useDesignOverrides().version;
  return build.current(text, references, scope, designVersion, images);
}
