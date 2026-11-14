/**
 * DG-261: `::project{ref show=card|name}` in a document (RS-23 contract §8). `show=card` (the
 * default) draws the project card the board draws (`ProjectCardView` with `embed`: no hover
 * action, no drag); `show=name` writes the project's name as a link to its page, from the
 * resolver's title alone, so it reads nothing.
 *
 * The card is read when it nears the viewport, as a figure is (at once on a print view, each
 * read handed to its `track`, the logo and cover pictures too). Reads go through the project
 * page's own (`getProject`, and the releases publication for the last release,
 * `project-embed-model.ts`), authorized as they are; one read per project is shared and the last
 * `CARD_LIMIT` cards are kept. Until the card is read, exactly the status placeholder.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { SurfaceLink } from "../../interaction/surface-link";
import { embedDataProps, type EmbedEntry } from "../document-embeds";
import { documentPicture } from "../profile/profile-picture";
import { ProjectCardView, projectCardHref } from "../project/project-card";
import {
  embedProjectCard,
  firstRelease,
  releasesPublication,
} from "../project/project-embed-model";
import type { ProjectCard } from "../project/project-guards";
import { managedClient } from "../store";
import {
  EmbedPlaceholder,
  NotedPlaceholder,
  embedLabel,
} from "./embed-placeholder";
import { startNear, useFigureDisplay } from "./figure-display";

export const PROJECT_EMBED_LABELS = {
  couldNotRead: "This project could not be shown here.",
} as const;

const CARD_LIMIT = 32;
const cards = new Map<string, Promise<ProjectCard>>();

async function readCard(
  documentId: string,
  draft: boolean,
): Promise<ProjectCard> {
  const client = managedClient();
  const resolved = await client.getProject(documentId);
  const publication = releasesPublication(resolved);
  let lastRelease = null;
  if (publication)
    try {
      const { snapshot } = await client.getPublicationSnapshot(publication);
      lastRelease = firstRelease(snapshot.root.yaml);
    } catch {
      // An unreadable releases document shows no release, as on the board.
    }
  return embedProjectCard(resolved, { draft, lastRelease });
}

/** The card of `documentId`: one read shared by every embed of it; a failed read is forgotten. */
function cardOf(documentId: string, draft: boolean): Promise<ProjectCard> {
  const key = `${documentId}:${draft ? "draft" : "shown"}`;
  const known = cards.get(key);
  if (known) return known;
  if (cards.size >= CARD_LIMIT) {
    const oldest = cards.keys().next().value;
    if (oldest !== undefined) cards.delete(oldest);
  }
  const reading = readCard(documentId, draft);
  reading.catch(() => cards.delete(key));
  cards.set(key, reading);
  return reading;
}

type CardState =
  | { status: "waiting" }
  | { status: "ready"; card: ProjectCard }
  | { status: "failed" };

function useProjectCard(
  entry: EmbedEntry,
  target: RefObject<HTMLDivElement | null>,
  wanted: boolean,
): CardState {
  const documentId = entry.part?.documentId ?? null;
  const draft = entry.state === "draft";
  const key = documentId ? `${documentId}:${draft}` : null;
  const { eager, track } = useFigureDisplay();
  const [state, setState] = useState<{ key: string; value: CardState }>();
  useEffect(() => {
    const element = target.current;
    if (!wanted || !documentId || !key || !element) return;
    let live = true;
    const stop = startNear(
      element,
      () => {
        const work = cardOf(documentId, draft);
        // A print view waits for the card and its pictures as for a figure.
        track?.(
          work.then((card) =>
            Promise.all(
              [card.iconDocumentId, card.coverDocumentId]
                .filter((id): id is string => id !== null)
                .map((id) => documentPicture(id)),
            ),
          ),
        );
        work.then(
          (card) => {
            if (live) setState({ key, value: { status: "ready", card } });
          },
          () => {
            if (live) setState({ key, value: { status: "failed" } });
          },
        );
      },
      eager,
    );
    return () => {
      live = false;
      stop();
    };
  }, [wanted, documentId, draft, key, target, eager, track]);
  return state && state.key === key ? state.value : { status: "waiting" };
}

export function ProjectEmbed({ entry }: { entry: EmbedEntry }) {
  const target = useRef<HTMLDivElement>(null);
  const show = entry.attributes?.show ?? "card";
  const state = useProjectCard(entry, target, show === "card");
  const documentId = entry.part?.documentId;
  if (show === "name" && documentId && entry.target)
    return (
      <div
        role="group"
        aria-label={embedLabel(entry)}
        data-slot="document-embed"
        data-state={entry.state}
        {...embedDataProps(entry)}
        data-card="project-name"
      >
        <SurfaceLink href={projectCardHref({ documentId })}>
          {entry.target.title}
        </SurfaceLink>
      </div>
    );
  if (state.status === "ready")
    return (
      <div
        ref={target}
        role="group"
        aria-label={embedLabel(entry)}
        data-slot="document-embed"
        data-state={entry.state}
        {...embedDataProps(entry)}
        data-card="project"
        className="w-full max-w-sm min-w-0"
      >
        <ProjectCardView card={state.card} embed level={3} />
      </div>
    );
  if (state.status === "failed")
    return (
      <NotedPlaceholder
        entry={entry}
        note={PROJECT_EMBED_LABELS.couldNotRead}
      />
    );
  return <EmbedPlaceholder entry={entry} ref={target} />;
}

/** Test seam: forget every remembered card. */
export function forgetProjectCards(): void {
  cards.clear();
}
