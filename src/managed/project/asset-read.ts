/**
 * DG-338 (pages in one hop): what a product or project page section reads of one asset the
 * server resolved. The page's own read (`GET /api/v1/products/{id}`, `…/projects/{id}`) names,
 * for each asset, the version the reader sees: a `published` asset's `publicationId`, a
 * `draft`'s `headRevisionId` (contract 1.3.0). A section reads that version directly, in one
 * request, and the sections read in parallel; none first asks the document which revision is
 * its head.
 *
 * An asset the page has not resolved (`status` null: just added, or the resolve unavailable)
 * names neither, so `assetVersion` is null and the caller decides: the page waits for its
 * resolve, a surface without one keeps the older two-step read.
 */
import { createContext, useContext, useEffect, useState } from "react";
import {
  documentPicture,
  forgetDocumentPicture,
} from "../profile/profile-picture";
import {
  assetPicture,
  forgetAssetPicture,
  pictureKey,
  type AssetVersion,
} from "../profile/version-picture";
import type { AssetSource } from "../document-assets";
import type { ConvertedChart } from "../guards";
import { managedClient } from "../store";

export {
  assetPicture,
  clearAssetPictures,
  forgetAssetPicture,
  pictureSourceAt,
  type AssetVersion,
} from "../profile/version-picture";

/**
 * True while the page's resolve is on its way (the project page). A section whose asset the
 * resolve has not named yet waits for it instead of reading it the older way first; outside
 * such a page (false) it reads at once.
 */
export const ResolvePending = createContext(false);

/** The asset fields a section needs: what the page's resolve says of it. */
export interface ResolvedAssetRef {
  documentId: string;
  status: "published" | "draft" | "restricted" | null;
  publicationId: string | null;
  headRevisionId: string | null;
}

/** The version of `asset` the reader sees, or null when the resolve did not name one. */
export function assetVersion(asset: ResolvedAssetRef): AssetVersion | null {
  if (asset.status === "restricted" || asset.status === null) return null;
  if (asset.publicationId !== null)
    return { publicationId: asset.publicationId };
  if (asset.headRevisionId !== null)
    return { documentId: asset.documentId, revisionId: asset.headRevisionId };
  return null;
}

/** A Markdown asset's text at one version, with where its pictures and references come from. */
export interface AssetText {
  text: string;
  source: AssetSource;
  at: AssetVersion;
  /** DG-557: the converted charts of `text`. */
  convertedCharts?: ConvertedChart[];
}

/** One request: the publication's snapshot, or the head revision. */
export async function readAssetText(
  at: AssetVersion,
  signal?: AbortSignal,
): Promise<AssetText> {
  const client = managedClient();
  if ("publicationId" in at) {
    const read = await client.getPublicationSnapshot(at.publicationId, signal);
    return {
      text: read.snapshot.root.yaml,
      source: { kind: "publication", publicationId: at.publicationId },
      at,
      convertedCharts: read.snapshot.root.convertedCharts,
    };
  }
  const revision = await client.getRevision(
    at.documentId,
    at.revisionId,
    signal,
  );
  return {
    text: revision.yaml,
    source: { kind: "document", revisionId: revision.id },
    at,
    convertedCharts: revision.convertedCharts,
  };
}

export type AssetPictureState =
  | { status: "loading" }
  | { status: "ready"; src: string }
  | { status: "failed" };

/**
 * An Image asset's picture for a page section, telling loading from failure (Retry asks
 * again): one request at the version the resolve named; while the page's resolve is pending
 * (`ResolvePending`) an unnamed asset waits; an asset no resolve names is read the older way
 * (`documentPicture`). `null` reads nothing.
 */
export function useAssetPicture(asset: ResolvedAssetRef | null): {
  picture: AssetPictureState;
  retry: () => void;
} {
  const waiting = useContext(ResolvePending);
  const at = asset === null ? null : assetVersion(asset);
  const key =
    asset === null || asset.status === "restricted"
      ? null
      : at !== null
        ? pictureKey(at)
        : waiting && asset.status === null
          ? null
          : `d:${asset.documentId}:${asset.publicationId ?? ""}`;
  const [round, setRound] = useState(0);
  const [answer, setAnswer] = useState<{
    key: string;
    round: number;
    src: string | null;
  } | null>(null);
  const documentId = asset?.documentId ?? null;
  const publicationId = asset?.publicationId ?? null;
  useEffect(() => {
    if (key === null || documentId === null) return;
    let live = true;
    const reading =
      at !== null
        ? assetPicture(at)
        : documentPicture(documentId, publicationId);
    reading.then(
      (src) => {
        if (live) setAnswer({ key, round, src });
      },
      () => {
        if (live) setAnswer({ key, round, src: null });
      },
    );
    return () => {
      live = false;
    };
    // `key` names `at`, `documentId` and `publicationId`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, round]);
  const current =
    answer !== null && answer.key === key && answer.round === round
      ? answer
      : null;
  return {
    picture:
      current === null
        ? { status: "loading" }
        : current.src === null
          ? { status: "failed" }
          : { status: "ready", src: current.src },
    retry: () => {
      if (key === null || documentId === null) return;
      if (at !== null) forgetAssetPicture(at);
      else forgetDocumentPicture(documentId);
      setRound((n) => n + 1);
    },
  };
}
