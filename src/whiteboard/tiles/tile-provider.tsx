/**
 * DG-537: loads the previews of one hosted board and gives them to everything that draws it (the
 * read view, the editor, the outline). Mounted around the board by its page; it draws nothing.
 *
 * A source is asked again when it changes (the tab's change stream), when the page is looked at
 * again, and about every minute while its tile is near: access withdrawn elsewhere takes a preview
 * off the screen without a reload. Nothing is stored outside the page.
 */
import { useEffect, useMemo, type ReactNode } from "react";
import {
  documentAssetUrl,
  publicationAssetUrl,
} from "../../managed/document-assets";
import { usePageTheme } from "../../managed/figures/render-figure";
import {
  authorReadRefused,
  readDocumentOrPublished,
} from "../../managed/published-read";
import type { DocumentKind } from "../../managed/guards";
import { managedClient } from "../../managed/store";
import { tabChangeStream } from "../../managed/tab-change-stream";
import { navigate } from "../../routes/use-hash";
import { managedPath } from "../../state/managed-path";
import type { HostedSource } from "./tile-content";
import {
  createTileLoader,
  TILE_FRESH_MS,
  type PlacementState,
  type TileLoaderDeps,
} from "./tile-loader";
import type { TileSource } from "./tile-model";
import { BoardTilesContext, type BoardTilesValue } from "./tiles-context";
import "./tiles.css";

/** How long a picture just replaced stays readable for the frame that still shows it. */
const SWAP_MS = 1_000;

/** A same-origin read that failed, with its status for `refused`. */
class TileReadError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`The preview was not answered (${status}).`);
    this.status = status;
  }
}

async function readSource(
  asset: string,
  signal: AbortSignal,
  draftRefused: () => void,
): Promise<HostedSource> {
  const client = managedClient();
  const read = await readDocumentOrPublished(
    {
      getDocument: (id, end) => client.getDocument(id, end),
      // Asked for only once the author read was refused.
      getPublishedDocument: (id, end) => {
        draftRefused();
        return client.getPublishedDocument(id, end);
      },
    },
    asset,
    signal,
  );
  if (read.source === "head")
    return {
      asset,
      title: read.document.title,
      kind: read.document.kind,
      revisionId: read.document.headRevisionId,
      publicationId: null,
      snapshot: null,
    };
  const { document, publication, snapshot } = read.published;
  return {
    asset,
    title: document.title,
    kind: document.kind,
    revisionId: snapshot.root.revisionId,
    publicationId: publication.id,
    snapshot,
  };
}

async function get(address: string, signal: AbortSignal): Promise<Response> {
  const response = await fetch(address, {
    cache: "no-store",
    credentials: "same-origin",
    signal,
  });
  if (!response.ok) throw new TileReadError(response.status);
  return response;
}

/** The objects the placement states answer names; anything malformed is left out. */
export function parsePlacementStates(value: unknown): PlacementState[] {
  const list = (value as { placements?: unknown } | null)?.placements;
  if (!Array.isArray(list)) return [];
  return list.flatMap((item: unknown) => {
    const { id, access } = (item ?? {}) as Record<string, unknown>;
    return typeof id === "string" &&
      (access === "ok" || access === "restricted" || access === "missing")
      ? [{ id, access }]
      : [];
  });
}

export function hostedTileDeps(
  boardId: string,
  publicationId: string | null,
): TileLoaderDeps<HostedSource> {
  return {
    read: readSource,
    refused: (error) =>
      authorReadRefused(error) ||
      (error instanceof TileReadError &&
        (error.status === 403 || error.status === 404)),
    content: async (source, part, tools) => {
      const { hostedTileContent } = await import("./tile-content");
      return hostedTileContent(source, part, tools, {
        client: managedClient(),
        drawing: async () => (await import("./tile-draw")).tileDrawing,
      });
    },
    boardImage: (media) =>
      publicationId
        ? publicationAssetUrl(publicationId, media)
        : documentAssetUrl(media),
    fetchBlob: async (address, signal) => {
      const blob = await (await get(address, signal)).blob();
      if (!blob.type.startsWith("image/")) throw new TileReadError(0);
      return blob;
    },
    states: async (signal) =>
      parsePlacementStates(
        await (
          await get(
            `/api/v1/documents/${encodeURIComponent(boardId)}/placements`,
            signal,
          )
        ).json(),
      ),
    createUrl: (blob) => URL.createObjectURL(blob),
    revokeUrl: (url) => URL.revokeObjectURL(url),
    measure: async (url) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      return { width: image.naturalWidth, height: image.naturalHeight };
    },
    later: (task) => void setTimeout(task, SWAP_MS),
    now: () => Date.now(),
  };
}

/** A browser reports one return to the page as up to two events, close together. */
const RETURN_MS = 1_000;

/** Runs `task` once each time the page is looked at again, until the returned function is called. */
export function onReturn(task: () => void): () => void {
  let last = -Infinity;
  const looked = () => {
    if (document.visibilityState !== "visible") return;
    const now = performance.now();
    if (now - last < RETURN_MS) return;
    last = now;
    task();
  };
  window.addEventListener("focus", looked);
  document.addEventListener("visibilitychange", looked);
  return () => {
    window.removeEventListener("focus", looked);
    document.removeEventListener("visibilitychange", looked);
  };
}

/** The page of a tile's source: a placed scene opens its story at that scene. */
export function openTileSource(
  source: TileSource,
  kind: DocumentKind | null,
): void {
  if (source.type !== "placement") return;
  // Only a story's part has a page of its own.
  if (kind === "story" && source.part !== null)
    navigate({ kind: "story", id: source.asset, at: source.part });
  else navigate({ kind: "doc", path: managedPath(source.asset) });
}

export function TileProvider({
  boardId,
  publicationId = null,
  children,
}: {
  readonly boardId: string;
  /** Set when the page shows the board's published version. */
  readonly publicationId?: string | null;
  readonly children: ReactNode;
}) {
  const theme = usePageTheme();
  const value = useMemo<BoardTilesValue>(
    () => ({
      loader: createTileLoader(hostedTileDeps(boardId, publicationId)),
      open: openTileSource,
    }),
    [boardId, publicationId],
  );
  const { loader } = value;
  useEffect(() => loader.setTheme(theme), [loader, theme]);
  useEffect(() => () => loader.reset(), [loader]);
  useEffect(() => {
    const leave = onReturn(() => loader.refresh());
    const timer = setInterval(() => {
      if (document.visibilityState === "visible")
        loader.refresh({ nearOnly: true });
    }, TILE_FRESH_MS);
    const release = tabChangeStream.acquire();
    const off = tabChangeStream.on("document.changed", (event) =>
      loader.refresh({ assets: [event.resourceId] }),
    );
    return () => {
      clearInterval(timer);
      leave();
      off();
      release();
    };
  }, [loader]);
  return (
    <BoardTilesContext.Provider value={value}>
      {children}
    </BoardTilesContext.Provider>
  );
}
