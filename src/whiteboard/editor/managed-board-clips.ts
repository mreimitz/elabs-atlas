/**
 * DG-542: what a paste of copied whiteboard objects asks the hosted server (`ClipServer`). The
 * source board answers which of its placements this person cannot open (the placement states the
 * tiles read); a picture is read through its asset address, which the server answers only to a
 * person who can open it, and stored again in the target board's own Media.
 */
import {
  documentAssetUrl,
  isAssetContentType,
} from "../../managed/document-assets";
import { parsePlacementStates } from "../tiles/placement-states";
import type { ClipServer } from "./board-clip";
import type { BoardImages } from "./board-images";

type Fetch = (address: string, init: RequestInit) => Promise<Response>;

async function read(
  fetcher: Fetch,
  address: string,
  signal: AbortSignal,
): Promise<Response> {
  const response = await fetcher(address, {
    cache: "no-store",
    credentials: "same-origin",
    signal,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response;
}

/** The clip server of board `boardId`; without `images` no picture can be copied onto it. */
export function managedBoardClips(
  boardId: string,
  images: BoardImages | undefined,
  fetcher: Fetch = (address, init) => fetch(address, init),
): ClipServer {
  return {
    board: boardId,
    async states(board, signal) {
      const response = await read(
        fetcher,
        `/api/v1/documents/${encodeURIComponent(board)}/placements`,
        signal,
      );
      return parsePlacementStates(await response.json());
    },
    async picture(media, signal) {
      if (!images) throw new Error("This board takes no pictures.");
      const blob = await (
        await read(fetcher, documentAssetUrl(media), signal)
      ).blob();
      if (!isAssetContentType(blob.type))
        throw new Error("The copied picture is not an image.");
      const file = new File([blob], "image", { type: blob.type });
      const size = await images.measure(file);
      return images.upload(file, {
        size,
        signal,
        onProgress: () => undefined,
      });
    },
  };
}
