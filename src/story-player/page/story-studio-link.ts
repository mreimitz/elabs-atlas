/**
 * DG-292: "Open in studio" on the hosted story page, for a person who may edit the story.
 *
 * Nothing here decides a permission. The answer is the one the document page already gives
 * (`document-view.tsx`): the signed-in person's own read of the story's document
 * (`GET /api/v1/documents/{id}`, the author read) through `documentPermissions(…, "head").edit`,
 * which follows the server's `canEdit: false` and the session's write offer. A refused or failed
 * read (a reader of the publication only gets 404) means no link. Without a session (the probe
 * failed, or no gate) nothing is read and there is no link.
 *
 * The story route calls this and hands the answer to the surface as `studioHref`. The answer is
 * kept per session and story for the page's life (`answers`): a hash jump remounts the mode
 * surface, and leaving Present for Explore remounts the route, and neither reads the document
 * again; opening another story reads that story's document.
 */
import { useEffect, useState } from "react";
import { documentPermissions } from "../../managed/document-permissions";
import { useManagedSession } from "../../managed/session";
import type { ManagedSession } from "../../managed/session-api";
import { managedClient } from "../../managed/store";
import { usedInHref } from "../../managed/used-in";

/** One person's answer for one story: the read in flight, then its result. */
interface Held {
  readonly storyId: string;
  readonly href: Promise<string | null>;
  /** Set once the read answered, so a remount shows the link at once. */
  settled?: { readonly href: string | null };
}

/**
 * The answer per signed-in session, for the page's life: one entry per session, for the story
 * it last asked about. Another story replaces it (the answer is never another story's); a new
 * session (sign-in again, another person) has no entry. Only a refusal (403, 404) is kept as an
 * answer; any other failure (no answer: the client's network error has status 0, or a server
 * error) is forgotten, so the next mount asks again.
 */
const answers = new WeakMap<ManagedSession, Held>();

function studioHrefFor(session: ManagedSession, storyId: string): Held {
  const held = answers.get(session);
  if (held && held.storyId === storyId) return held;
  const entry: Held = {
    storyId,
    href: managedClient()
      .getDocument(storyId)
      .then(({ value }) =>
        documentPermissions(session, value, "head").edit
          ? `${usedInHref(storyId)}&edit-story`
          : null,
      )
      .catch((error: unknown) => {
        const status = (error as { status?: unknown } | null)?.status;
        const refused = status === 403 || status === 404;
        if (!refused && answers.get(session) === entry) answers.delete(session);
        return null;
      })
      .then((href) => {
        entry.settled = { href };
        return href;
      }),
  };
  answers.set(session, entry);
  return entry;
}

/** The answer already known for this session and story, else null. */
function knownHref(
  session: ManagedSession | null,
  storyId: string,
  enabled: boolean,
): string | null {
  if (!session || !enabled) return null;
  const held = answers.get(session);
  return held?.storyId === storyId ? (held.settled?.href ?? null) : null;
}

/** The story's studio address (`#m/doc/<id>`) when the person may edit it, else null. */
export function useStudioHref(storyId: string, enabled = true): string | null {
  const session = useManagedSession();
  const [href, setHref] = useState<string | null>(() =>
    knownHref(session, storyId, enabled),
  );
  useEffect(() => {
    setHref(knownHref(session, storyId, enabled));
    if (!session || !enabled) return undefined;
    let live = true;
    void studioHrefFor(session, storyId).href.then((answer) => {
      // Not the author read (404, 403) or no answer: no studio link, nothing else changes.
      if (live) setHref(answer);
    });
    return () => {
      live = false;
    };
  }, [session, storyId, enabled]);
  return href;
}
