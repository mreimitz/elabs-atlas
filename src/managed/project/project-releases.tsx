/**
 * DG-262: a project's Releases section (RS-23 board 05; in the page's main column, DG-311): the
 * project's releases document (front matter `kind: release-notes`, one `## <version> — <date>` per
 * release) read as a timeline by `releasesFromDocument` and drawn by the changelog block Settings
 * → About Atlas uses. The reader sees the version they may read, as the About card does
 * (`InlineDocument`): the publication when there is one, else, for the authors of a draft, the
 * head. The page shows the newest few and links the rest to the document. DG-338 (pages in one
 * hop): the project's resolve names that version, so it is one request, remembered with the page
 * (`page-cache.ts`); only a version the resolve did not name is read the older way.
 *
 * *Add release* (the owner and co-owners) writes `## <next version> — <today>` and one empty
 * bullet at the top of the head revision (`insertRelease`), saves it as a new revision, and opens
 * the document in the editor with the cursor on that bullet. Publishing it is the document's own
 * flow; followers are told when it publishes (the server's `project-release`).
 */
import { useContext, useId, useMemo, useState, type ReactNode } from "react";
import { Button, StatePanel, Text, toast } from "@elabs-ai/components-ui";
import { Plus } from "lucide-react";
import { SurfaceLink } from "../../interaction/surface-link";
import { managedErrorMessage } from "../client";
import { usePageRead } from "../page-cache";
import { ResolvePending, assetVersion, readAssetText } from "./asset-read";
import { PROFILE_PHONE_TARGET, ProfileSection } from "../profile/profile-page";
import { managedClient } from "../store";
import { usedInHref } from "../used-in";
import { revealDocumentSource } from "../markdown-document-workspace";
import { managedPath } from "../../state/managed-path";
import { openDoc } from "../../shell/mode-store";
import { focusDocTab } from "../../shell/focus";
import {
  insertRelease,
  releasesFromDocument,
  type DocumentRelease,
} from "../../settings/releases-from-document";
import {
  ReleaseTimeline,
  type TimelineRelease,
} from "../../settings/release-timeline";
import type { AssetView } from "./project-view";

export const RELEASES_TAB_LABELS = {
  title: "Releases",
  timeline: (name: string) => `Releases of ${name}`,
  all: (n: number) => `All ${n} releases`,
  loading: "Opening the releases…",
  restricted: "You cannot read the releases document.",
  unavailable: "The releases document could not be opened.",
  empty: "No releases yet.",
  add: "Add release",
  adding: "Adding…",
  summary: (version: string) => `Added release ${version}`,
  failed: "Could not add a release",
} as const;

/** The older two-step read, for a releases document the resolve named no version for. */
async function readReleases(
  documentId: string,
  published: boolean,
  signal: AbortSignal,
): Promise<string> {
  const client = managedClient();
  if (published)
    return (await client.getPublishedDocument(documentId, signal)).snapshot.root
      .yaml;
  const { value: document } = await client.getDocument(documentId, signal);
  return (
    await client.getRevision(document.id, document.headRevisionId, signal)
  ).yaml;
}

/** The timeline's entries: newest first, the first one marked current. */
export function timelineReleases(
  releases: readonly DocumentRelease[],
): TimelineRelease[] {
  return releases.map((release, index) => ({
    key: `${index}-${release.version ?? release.heading ?? ""}`,
    marker: release.version ?? `release-${index + 1}`,
    date: release.date,
    badge: release.version,
    current: index === 0,
    title: release.version === null ? (release.heading ?? null) : null,
    summary: release.note || null,
    changes: release.changes,
  }));
}

/** The 1-based line of `heading` in `markdown` (the first one). */
function lineOf(markdown: string, heading: string): number {
  const lines = markdown.split("\n");
  const index = lines.findIndex((line) => line.replace(/\r$/, "") === heading);
  return index < 0 ? 1 : index + 1;
}

/**
 * *Add release*: the next heading at the top of the head revision, saved; then the editor opens
 * at its empty bullet. Throws a refusal (a stale head, a draft lock) for the caller to show.
 */
export async function addRelease(
  documentId: string,
  today: Date,
): Promise<{ version: string; line: number }> {
  const client = managedClient();
  const { value: document, etag } = await client.getDocument(documentId);
  const head = await client.getRevision(document.id, document.headRevisionId);
  const added = insertRelease(head.yaml, today);
  await client.saveRevision(
    document.id,
    {
      expectedRevisionId: head.id,
      yaml: added.markdown,
      schemaVersion: head.schemaVersion,
      summary: RELEASES_TAB_LABELS.summary(added.version),
    },
    etag,
  );
  // The empty bullet two lines below the heading.
  return {
    version: added.version,
    line: lineOf(added.markdown, added.heading) + 2,
  };
}

export function ProjectReleases({
  name,
  releases,
  mayAdd,
  lead,
  limit,
}: {
  /** The project's name, for the timeline's label. */
  name: string;
  releases: AssetView;
  /** The owner or a co-owner, outside the Form: offer *Add release*. */
  mayAdd: boolean;
  /** Above the timeline (the Form's row for the releases document). */
  lead?: ReactNode;
  /** Show the newest `limit` releases and link the rest to the document. */
  limit?: number;
}) {
  const id = useId();
  const restricted = releases.status === "restricted";
  const { documentId } = releases;
  const published = releases.publicationId !== null;
  const [adding, setAdding] = useState(false);
  const waiting = useContext(ResolvePending);
  const at = assetVersion(releases);
  const version =
    at === null
      ? String(published)
      : "publicationId" in at
        ? `p:${at.publicationId}`
        : `r:${at.revisionId}`;
  const { state: loaded } = usePageRead<DocumentRelease[]>(
    restricted || (at === null && waiting)
      ? null
      : ["project-releases", documentId],
    {
      read: async (signal) =>
        releasesFromDocument(
          at !== null
            ? (await readAssetText(at, signal)).text
            : await readReleases(documentId, published, signal),
        ),
    },
    { version },
  );
  const entries = useMemo(
    () => (loaded.kind === "ready" ? timelineReleases(loaded.value) : []),
    [loaded],
  );
  const shownEntries =
    limit === undefined ? entries : entries.slice(0, Math.max(limit, 0));

  const add = async () => {
    if (adding) return;
    setAdding(true);
    try {
      const { line } = await addRelease(documentId, new Date());
      const path = managedPath(documentId);
      revealDocumentSource(path, { line, col: 3 });
      openDoc(path, { mode: "edit" });
      focusDocTab(path);
    } catch (error) {
      toast.error(RELEASES_TAB_LABELS.failed, {
        description: managedErrorMessage(error),
      });
    } finally {
      setAdding(false);
    }
  };

  const body = restricted ? (
    <Text tone="muted">{RELEASES_TAB_LABELS.restricted}</Text>
  ) : loaded.kind === "loading" ? (
    <StatePanel kind="loading" title={RELEASES_TAB_LABELS.loading} />
  ) : loaded.kind === "failed" ? (
    <Text tone="muted">{RELEASES_TAB_LABELS.unavailable}</Text>
  ) : entries.length === 0 ? (
    <Text tone="muted">{RELEASES_TAB_LABELS.empty}</Text>
  ) : (
    <div className="flex min-w-0 flex-col gap-3">
      <ReleaseTimeline
        label={RELEASES_TAB_LABELS.timeline(name)}
        releases={shownEntries}
        idPrefix={id}
      />
      {shownEntries.length < entries.length ? (
        <SurfaceLink
          href={usedInHref(documentId)}
          data-slot="project-all-releases"
          className="self-start rounded-sm text-meta"
        >
          {RELEASES_TAB_LABELS.all(entries.length)}
        </SurfaceLink>
      ) : null}
    </div>
  );

  return (
    <div data-slot="project-release-timeline" className="min-w-0">
      <ProfileSection
        variant="eyebrow"
        slot="project-releases"
        title={RELEASES_TAB_LABELS.title}
        action={
          mayAdd && !restricted ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className={PROFILE_PHONE_TARGET}
              data-slot="project-add-release"
              aria-busy={adding || undefined}
              disabled={adding}
              onClick={() => void add()}
            >
              <Plus aria-hidden="true" />
              {adding ? RELEASES_TAB_LABELS.adding : RELEASES_TAB_LABELS.add}
            </Button>
          ) : null
        }
      >
        {lead}
        {body}
      </ProfileSection>
    </div>
  );
}
