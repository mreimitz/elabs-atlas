/**
 * DG-296: the hosted save of a follow-up draft: the person's Personal root through the ordinary
 * client, the ordinary document create, then the document opens for editing in an Atlas tab in
 * this window (`afterCreate`, as every New document does; DG-283 link behaviour). Loaded on
 * demand by "Review follow-up", so the story player does not import the app's stores up front.
 */
import { afterCreate } from "./create-target";
import { managedClient } from "./store";
import { saveFollowUp } from "./story-follow-up-save";

export async function saveHostedFollowUp(draft: {
  readonly title: string;
  readonly markdown: string;
  readonly sourceStoryId?: string;
}): Promise<{ id: string; open(): void }> {
  const client = managedClient();
  const saved = await saveFollowUp(draft, {
    privateStory: async (id) => {
      try {
        const { value } = await client.getDocument(id);
        return value.visibility === "private" && value.publicationId === null;
      } catch {
        // This metadata read is an optimization, not permission evidence. If it is unavailable,
        // the ordinary create still makes the authoritative reference/access decision.
        return false;
      }
    },
    personalRootId: async () =>
      (await client.getPersonalArea({ limit: 1 })).value.root.id,
    createDocument: (body) => client.createDocument(body),
  });
  const opened = afterCreate(saved.folderId, saved.id);
  return { id: saved.id, open: opened.open };
}
