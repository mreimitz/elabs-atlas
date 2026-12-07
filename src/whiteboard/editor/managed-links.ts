/**
 * DG-537: what pasted Atlas links name, read as the author. One read per source, however many
 * links name it. Null when one of them does not open for this person or names a scene its story
 * does not have; the reason is not told apart.
 */
import { storyScene } from "../../home/asset-cover-model";
import {
  readDocumentOrPublished,
  type DocumentRead,
} from "../../managed/published-read";
import type { ManagedClient } from "../../managed/client";
import type { AtlasLink } from "./atlas-links";
import type { PlacedAsset } from "./placement";

type Client = Pick<
  ManagedClient,
  "getDocument" | "getPublishedDocument" | "getRevision"
>;

/** The scene of `text` an address names: its own key, or that key and a step in it. */
function sceneAt(text: string, at: string): string | null {
  const step = at.lastIndexOf("/");
  for (const key of step > 0 ? [at, at.slice(0, step)] : [at]) {
    const scene = storyScene(text, key);
    if (scene && scene !== "gone") return scene.sceneId;
  }
  return null;
}

export async function readLinkedAssets(
  client: Client,
  links: readonly AtlasLink[],
  signal: AbortSignal,
): Promise<PlacedAsset[] | null> {
  const once = <T>(read: (id: string) => Promise<T>) => {
    const asked = new Map<string, Promise<T>>();
    return (id: string) => {
      const held = asked.get(id) ?? read(id);
      asked.set(id, held);
      return held;
    };
  };
  const source = once<DocumentRead>((id) =>
    readDocumentOrPublished(client, id, signal),
  );
  const text = once(async (id) => {
    const read = await source(id);
    return read.source === "published"
      ? read.published.snapshot.root.yaml
      : (await client.getRevision(id, read.document.headRevisionId, signal))
          .yaml;
  });
  const items = await Promise.all(
    links.map(async ({ assetId, story }): Promise<PlacedAsset | null> => {
      const read = await source(assetId);
      const { kind } =
        read.source === "head" ? read.document : read.published.document;
      if (!story) return { assetId, kind };
      if (kind !== "story") return null;
      if (story.at === null) return { assetId, kind };
      const part = sceneAt(await text(assetId), story.at);
      return part ? { assetId, kind, part } : null;
    }),
  );
  return items.every((item) => item !== null) ? items : null;
}
