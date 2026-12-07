/**
 * DG-537: the hosted page's answers about the Atlas assets on a board (`BoardAssets`). An
 * asset's kind, whether it may be opened, and opening it are the tiles' (`useBoardTiles`).
 */
import { lazy } from "react";
import { documentPicture } from "../../managed/profile/profile-picture";
import { managedClient } from "../../managed/store";
import type { BoardAssets } from "./board-assets";

/** The picker and what it draws load with the first use, not with the board. */
const Picker = lazy(() => import("./board-picker"));

export function managedBoardAssets(selfId: string | null): BoardAssets {
  /** Width over height by image; null while its picture is read and when it cannot be. */
  const aspects = new Map<string, number | null>();
  const readAspect = async (assetId: string) => {
    const address = await documentPicture(assetId);
    if (!address) {
      // Asked again by a later drag: the read may have failed for a moment only.
      aspects.delete(assetId);
      return;
    }
    const picture = new Image();
    await new Promise<void>((done) => {
      picture.onload = () => {
        if (picture.naturalWidth > 0 && picture.naturalHeight > 0)
          aspects.set(assetId, picture.naturalWidth / picture.naturalHeight);
        done();
      };
      picture.onerror = () => done();
      picture.src = address;
    });
  };
  const reading = new Map<string, Promise<void>>();
  const prepare = (assetId: string): Promise<void> => {
    if (aspects.has(assetId)) return reading.get(assetId)!;
    aspects.set(assetId, null);
    const read = readAspect(assetId);
    reading.set(assetId, read);
    return read;
  };
  return {
    selfId,
    aspectOf: (assetId) => aspects.get(assetId) ?? null,
    prepareAspect(assetId) {
      void prepare(assetId);
    },
    async readLinks(links, signal) {
      const { readLinkedAssets } = await import("./managed-links");
      const items = await readLinkedAssets(managedClient(), links, signal);
      // The size is the picture's own from the start, as after a drag.
      await Promise.all(
        (items ?? []).map(({ assetId, kind }) =>
          kind === "image" ? prepare(assetId) : null,
        ),
      );
      return items;
    },
    Picker,
  };
}
