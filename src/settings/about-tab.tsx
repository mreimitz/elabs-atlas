/**
 * Settings → About Atlas (owner decision of 2026-10-14): which release this server runs and
 * when it went live, then the release notes as a history, newest first. The history is the
 * brand-ui changelog block (`changelog-01`) without its release filter, subscription row and
 * banner. The whole section scrolls with the Settings pane, so the version box scrolls away.
 *
 * DG-309: an entry lists the feedback it fixed by title, folded away; `#settings&release=<v>`
 * (the fix notice in the inbox and its email) opens this tab on release `<v>`, its fold open.
 *
 * The update time is read from the release name (`releaseTime`), not stamped into the build:
 * the production bundle must stay reproducible (`pnpm check:managed-reproducible`).
 *
 * DG-389 (contract A2): the box also shows the semantic version and the build date of
 * `GET /api/version`'s `release` (the build is a date name, read the same way). Announcements
 * and feedback stay keyed on the release name (`releaseVersion`).
 */
import { useEffect, useId, useRef, useState } from "react";
import { DialogSection, Text } from "@elabs-ai/components-ui";
import {
  RELEASE_NOTES,
  currentNoteIndex,
  parseVersionResponse,
  releaseTime,
  type ReleaseNote,
  type RunningRelease,
} from "./release-notes";
import {
  RELEASE_TIMELINE_LABELS,
  ReleaseTimeline,
  formatReleaseDay,
  type TimelineRelease,
} from "./release-timeline";
import { managedClient } from "../managed/store";
import type { RenderServiceStatus } from "../managed/admin/guards";

/** DG-382: the administrator's one line about the render service (no URL or token). */
export const RENDER_SERVICE_LABELS = {
  reachable: "Render service: set up and reachable",
  notSetUp: "Render service: not set up on this deployment",
  incomplete: "Render service: set up but its settings are incomplete",
  unreachable: "Render service: set up but not reachable",
  unknown: "Render service: status unavailable",
} as const;

export function renderServiceLine(status: RenderServiceStatus | null): string {
  if (!status) return RENDER_SERVICE_LABELS.unknown;
  if (status.state === "not-configured") return RENDER_SERVICE_LABELS.notSetUp;
  if (status.state !== "configured") return RENDER_SERVICE_LABELS.incomplete;
  return status.reachable === true
    ? RENDER_SERVICE_LABELS.reachable
    : RENDER_SERVICE_LABELS.unreachable;
}

type RenderLineState =
  | { status: "loading" }
  | { status: "ready"; value: RenderServiceStatus | null };

function RenderServiceLine({
  client = managedClient,
}: {
  client?: typeof managedClient;
}) {
  const [state, setState] = useState<RenderLineState>({ status: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    client()
      .getRenderServiceStatus(controller.signal)
      .then(
        (value) => setState({ status: "ready", value }),
        () => {
          if (!controller.signal.aborted)
            setState({ status: "ready", value: null });
        },
      );
    return () => controller.abort();
  }, [client]);
  if (state.status === "loading") return null;
  return (
    <Text tone="muted" role="status" data-slot="about-render-service">
      {renderServiceLine(state.value)}
    </Text>
  );
}

export const ABOUT_LABELS = {
  version: "Version",
  versionHint: "The Atlas release this server runs.",
  semanticVersion: "Version",
  release: "Release",
  build: "Build date",
  lastUpdated: "Last updated",
  commit: "Commit",
  notRecorded: "Not recorded",
  development: "Development build",
  developmentHint:
    "This server runs without a release name, so it has no update time. The notes below are the ones in this build.",
  loading: "Checking…",
  unavailable: "Atlas could not read its version just now.",
  notes: "Release notes",
  notesHint: "What changed in each release, newest first.",
  important: RELEASE_TIMELINE_LABELS.important,
  nextRelease: "Next release",
  types: RELEASE_TIMELINE_LABELS.types,
} as const;

type VersionState =
  | { status: "loading" }
  | { status: "ready"; release: RunningRelease }
  | { status: "unavailable" };

/** `GET /api/version`, read once each time the section opens. */
function useRunningRelease(skip: boolean): VersionState {
  const [state, setState] = useState<VersionState>({ status: "loading" });
  useEffect(() => {
    if (skip) return;
    const controller = new AbortController();
    fetch("/api/version", {
      credentials: "same-origin",
      headers: { accept: "application/json" },
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: unknown) => {
        if (controller.signal.aborted) return;
        const release = parseVersionResponse(body);
        setState(
          release ? { status: "ready", release } : { status: "unavailable" },
        );
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: "unavailable" });
      });
    return () => controller.abort();
  }, [skip]);
  return state;
}

/** A release time in the viewer's own time zone; the release name itself is UTC. */
function ReleaseTimeValue({ at }: { at: Date }) {
  return (
    <time dateTime={at.toISOString()}>
      {at.toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })}
    </time>
  );
}

function ReleaseFacts({
  release,
  note,
}: {
  release: RunningRelease;
  note: ReleaseNote | undefined;
}) {
  // DG-389: the semantic version and the build (date name) the image was given.
  const semver = release.release?.version ?? null;
  const build = release.release?.build ?? null;
  const commit = release.release?.commit ?? release.commit;
  if (!release.version && !semver && !build)
    return (
      <div className="flex flex-col gap-1">
        <Text className="font-medium">{ABOUT_LABELS.development}</Text>
        <Text tone="muted">{ABOUT_LABELS.developmentHint}</Text>
      </div>
    );
  const at = releaseTime(release.version);
  const built = releaseTime(build);
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-body">
      {semver ? (
        <>
          <dt className="text-muted-foreground">
            {ABOUT_LABELS.semanticVersion}
          </dt>
          <dd
            data-slot="about-semver"
            className="font-mono tabular-nums break-all"
          >
            {semver}
          </dd>
        </>
      ) : null}
      {release.version ? (
        <>
          <dt className="text-muted-foreground">{ABOUT_LABELS.release}</dt>
          <dd className="font-mono tabular-nums break-all">
            {release.version}
          </dd>
        </>
      ) : null}
      {build ? (
        <>
          <dt className="text-muted-foreground">{ABOUT_LABELS.build}</dt>
          <dd data-slot="about-build">
            {built ? (
              <ReleaseTimeValue at={built} />
            ) : (
              <span className="font-mono tabular-nums break-all">{build}</span>
            )}
          </dd>
        </>
      ) : null}
      {/* Rolled out, the build is the release name: its time is already the build date.
          A name that is no date keeps its release note's day here. */}
      {release.version && !(release.version === build && built) ? (
        <>
          <dt className="text-muted-foreground">{ABOUT_LABELS.lastUpdated}</dt>
          <dd>
            {at ? (
              <ReleaseTimeValue at={at} />
            ) : note ? (
              <time dateTime={note.date}>{formatReleaseDay(note.date)}</time>
            ) : (
              ABOUT_LABELS.notRecorded
            )}
          </dd>
        </>
      ) : null}
      {commit ? (
        <>
          <dt className="text-muted-foreground">{ABOUT_LABELS.commit}</dt>
          <dd className="font-mono tabular-nums">{commit.slice(0, 7)}</dd>
        </>
      ) : null}
    </dl>
  );
}

function VersionSection({
  state,
  note,
  administrator = false,
}: {
  state: VersionState;
  note: ReleaseNote | undefined;
  administrator?: boolean;
}) {
  return (
    <DialogSection
      data-settings-section="version"
      title={ABOUT_LABELS.version}
      description={ABOUT_LABELS.versionHint}
    >
      <div
        data-slot="about-version"
        className="rounded-lg border border-rule p-4"
      >
        {state.status === "ready" ? (
          <ReleaseFacts release={state.release} note={note} />
        ) : (
          <Text
            tone="muted"
            role={state.status === "unavailable" ? "status" : undefined}
          >
            {state.status === "loading"
              ? ABOUT_LABELS.loading
              : ABOUT_LABELS.unavailable}
          </Text>
        )}
        {administrator ? <RenderServiceLine /> : null}
      </div>
    </DialogSection>
  );
}

/** One release note as an entry of the changelog block. */
function timelineRelease(
  note: ReleaseNote,
  current: boolean,
  runningVersion: string | null,
  focused = false,
): TimelineRelease {
  // An entry is named once its release has run; until then it is the running release (the
  // one `/release` just put live) or, in a development build, the next one.
  const name =
    note.version ?? (current && runningVersion ? runningVersion : null);
  return {
    key: note.version ?? `next-${note.date}`,
    marker: note.version ?? "next",
    date: note.date,
    badge: name ? `v${name}` : ABOUT_LABELS.nextRelease,
    current,
    title: note.title,
    summary: note.summary ?? null,
    important: note.important ?? null,
    changes: note.changes,
    fixed: note.fixedFeedback?.map((item) => item.title) ?? null,
    fixedOpen: focused,
  };
}

/**
 * DG-309: the entry `version` names: the one carrying that name, else the running
 * release's unnamed entry when `version` is the running release. -1 when none.
 */
export function focusedNoteIndex(
  notes: readonly ReleaseNote[],
  version: string | null | undefined,
  runningVersion: string | null,
): number {
  if (!version) return -1;
  const named = notes.findIndex((note) => note.version === version);
  if (named !== -1) return named;
  return version === runningVersion
    ? currentNoteIndex(notes, runningVersion)
    : -1;
}

export function AboutTab({
  release,
  notes = RELEASE_NOTES,
  focusRelease = null,
  administrator = false,
}: {
  /** DG-382: administrators also see whether the render service is set up and reachable. */
  administrator?: boolean;
  /** The running release; read from the server when absent (tests and the preview pass it). */
  release?: RunningRelease;
  notes?: readonly ReleaseNote[];
  /** DG-309: the release a link pointed at (`#settings&release=<v>`); scrolled to, fold open. */
  focusRelease?: string | null;
}) {
  const fetched = useRunningRelease(release !== undefined);
  const state: VersionState = release ? { status: "ready", release } : fetched;
  const runningVersion =
    state.status === "ready" ? state.release.version : null;
  const current = currentNoteIndex(notes, runningVersion);
  const focused = focusedNoteIndex(notes, focusRelease, runningVersion);
  const ids = useId();
  const root = useRef<HTMLDivElement>(null);
  const focusedKey = focused === -1 ? null : `${focused}`;
  useEffect(() => {
    if (focusedKey === null) return;
    const entry =
      root.current?.querySelectorAll("[data-release]")[Number(focusedKey)];
    if (entry instanceof HTMLElement)
      entry.scrollIntoView?.({ block: "start" });
  }, [focusedKey]);
  return (
    <div ref={root} className="flex flex-col gap-8">
      <VersionSection
        state={state}
        note={notes[current]}
        administrator={administrator}
      />
      <DialogSection
        data-settings-section="release-notes"
        title={ABOUT_LABELS.notes}
        description={ABOUT_LABELS.notesHint}
      >
        <ReleaseTimeline
          label={ABOUT_LABELS.notes}
          idPrefix={ids}
          releases={notes.map((note, index) =>
            timelineRelease(
              note,
              index === current,
              runningVersion,
              index === focused,
            ),
          )}
        />
      </DialogSection>
    </div>
  );
}
