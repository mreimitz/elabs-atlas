/**
 * DG-228 D4, DG-329: Properties › Design for a story (UI concept scene 5). For the story's own
 * slides and each shared section's source story it says whether they follow the latest version of
 * their design or are pinned, which version they are drawn with, and what changed up to the
 * latest (`GET /api/v1/stories/{id}/template`, one answer per source). A story whose sources pin
 * different versions lists each with its own (acceptance A2), and Compare draws every slide under
 * the version its source follows beside the latest.
 *
 * The story's own row is the shared design block: Pin and Switch version write
 * `template-version:` (DG-547: `package-version:` when the design is in a theme package), Switch
 * design writes `template:`, through the caller's `onChange` (the
 * Properties window's source path: one undo step, every other byte and comment kept). A story that
 * names no design asks the panel nothing: the tenant's default draws it, and the block says so. A
 * design picked and not yet saved reads from the design list: the panel answers for the saved text
 * alone, so Compare waits for the save. A shared section is pinned in its own story, so its row
 * only reads. The opening and ending pages follow the design and are never pinned (owner default);
 * they are shown as following latest, read-only.
 */
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button, Dialog, StatePanel, Text } from "@elabs-ai/components-ui";
import { compileStory } from "../../server/managed/story-envelope.mjs";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import { parseTemplate } from "../../server/managed/story-template.mjs";
import type {
  TemplateCompareLoader,
  TemplateComparePart,
} from "../history/compare/template-compare";
import {
  namedDesign,
  pinnedVersion,
  setDesignName,
  setPackagePin,
  setTemplateVersion,
} from "../story-player/compare/template-pin";
import type { HostedDesign } from "../design/design-source";
import { shortVersion } from "../design/design-model";
import type { DesignsState } from "./design-default";
import {
  DESIGN_PROPERTIES_LABELS,
  DesignBlock,
  packageNote,
  useDesigns,
  usePackagedDesign,
  type PackagedDesign,
} from "./design-properties";
import { DialogShell } from "../shell/dialog-shell";
import { useKeptTop } from "../shell/kept-top";
import { useNestedDialogEscape } from "../shell/layer-stack";
import { isAbort, managedErrorMessage, type ManagedClient } from "./client";
import type { StoryTemplatePanel as PanelAnswer, TemplateStep } from "./guards";
import { managedClient } from "./store";
import { NewestChanges } from "./newest-changes";
import { usedInHref } from "./used-in";

/** The compare draws with the slide player; it loads on Compare, never with the panel. */
const TemplateCompare = lazy(() =>
  import("../history/compare/template-compare").then((module) => ({
    default: module.TemplateCompare,
  })),
);

// The pin helpers are pure (template-pin.ts); the panel's callers and tests read them here.
export { pinnedVersion, setTemplateVersion };

export const STORY_TEMPLATE_LABELS = {
  heading: "Design",
  loading: "Loading the design…",
  failed: "The design could not be loaded",
  ownSlides: "This story's slides",
  linkedSection: "A shared section",
  pages: DESIGN_PROPERTIES_LABELS.pages,
  followingLatest: "Following latest",
  pinned: "Pinned",
  drawnWith: (template: string, version: string) =>
    `${template} ${shortVersion(version)}`,
  latestIs: (version: string, step: TemplateStep | null) =>
    step
      ? `Latest is ${shortVersion(version)}, a ${step} update.`
      : `${shortVersion(version)} is the latest.`,
  whatChanged: "What changed",
  noSummary: "No summary given.",
  openTemplate: "Open design",
  openOf: (template: string) => `Open design ${template}`,
  pinnedHere: "Pinned in its own story.",
  compare: "Compare with latest",
  seeWhatChanged: (version: string | null) =>
    version
      ? `See what changed in ${shortVersion(version)}`
      : "See what changed",
  compareTitle: "Compare design versions",
  compareDescription:
    "Every slide drawn under the version it follows, beside the latest.",
  compareFollowing: "The previous version beside the latest.",
  close: "Close",
  unpublished: "Not drawn with this design yet.",
} as const;

/** One source whose slides the story shows: the story itself, or a shared section's story. */
export interface TemplateSource {
  documentId: string;
  label: string;
  own: boolean;
}

const WS_LINK = /^ws\/([0-9a-f-]{36})(?:#.*)?$/;

/** The story's own slides first, then each shared section's source story once, in order. */
export function templateSources(
  text: string,
  documentId: string,
): TemplateSource[] {
  const sources: TemplateSource[] = [
    { documentId, label: STORY_TEMPLATE_LABELS.ownSlides, own: true },
  ];
  let sections: { kind: string; link: string | null; title?: unknown }[] = [];
  try {
    sections =
      compileStory(text, parsePresentation(text).slides).story?.sections ?? [];
  } catch {
    // A story the envelope refuses lists its own slides only.
  }
  for (const section of sections) {
    if (section.kind !== "linked" || !section.link) continue;
    const match = WS_LINK.exec(section.link);
    const id = match?.[1];
    if (!id || sources.some((s) => s.documentId === id)) continue;
    const title =
      typeof section.title === "string" && section.title.trim()
        ? section.title.trim()
        : STORY_TEMPLATE_LABELS.linkedSection;
    sources.push({ documentId: id, label: title, own: false });
  }
  return sources;
}

/** The versions Switch template offers: the latest first, then older ones, each once. */
export function switchVersions(panel: PanelAnswer): string[] {
  const versions = [
    panel.latest.version,
    ...panel.changes.map((c) => c.version),
    panel.resolved.version,
  ];
  return versions.filter((v, i) => versions.indexOf(v) === i);
}

export type SourceState =
  | { status: "loading" }
  | { status: "failed"; message: string }
  | { status: "ready"; panel: PanelAnswer }
  // The story's own text names no design: there is no panel to ask, the default draws it.
  | { status: "unnamed" };

export interface SourceRow {
  source: TemplateSource;
  state: SourceState;
}

type PanelClient = Pick<
  ManagedClient,
  | "getStoryTemplatePanel"
  | "getDocument"
  | "getRevision"
  | "listPublications"
  | "getPublicationSnapshot"
>;

/** A template publication, as the compare's pill names it (version null until read). */
export interface CompareSide {
  publicationId: string;
  version: string | null;
}

/** Whether a source follows latest: the story's own without a pin, a linked one in its mode. */
export function followsLatest(
  panel: PanelAnswer,
  own: boolean,
  pinned: string | null,
): boolean {
  return own ? pinned === null : panel.mode === "latest";
}

/**
 * The version a source's slides are compared from, beside the latest. A pinned source: its pin
 * (the story's own as its text says, a shared section as its panel resolved it). A source that
 * follows latest: the publication before the latest (what changed in the newest version), or
 * null when the template has none, and the source is left out of the compare.
 */
export function compareBefore(
  panel: PanelAnswer,
  own: boolean,
  pinned: string | null,
  previous: { id: string } | null,
): CompareSide | null {
  if (followsLatest(panel, own, pinned))
    return previous ? { publicationId: previous.id, version: null } : null;
  const side =
    own && pinned
      ? (versionSide(panel, pinned) ?? panel.resolved)
      : panel.resolved;
  return { publicationId: side.publicationId, version: side.version };
}

/**
 * Whether a compare side can show anything. A side pinned at the latest is a version beside itself:
 * alone it offers no compare, and beside another source it is drawn as unchanged.
 */
export function comparesAVersion(
  panel: PanelAnswer,
  before: CompareSide,
): boolean {
  return before.version !== panel.latest.version;
}

/** The publication numbered highest below `latest` among `items`, or null. */
export function previousPublication<T extends { id: string; number: number }>(
  items: readonly T[],
  latest: number,
): T | null {
  let best: T | null = null;
  for (const item of items)
    if (item.number < latest && (!best || item.number > best.number))
      best = item;
  return best;
}

/** At most this many pages of a template's publications are read to find the previous one. */
const PREVIOUS_PAGES = 5;

/** The template publication before `latest`, read page by page (any order), or null. */
export async function readPrevious(
  client: PanelClient,
  templateDocumentId: string,
  latest: number,
  signal: AbortSignal,
): Promise<{ id: string; number: number } | null> {
  let best: { id: string; number: number } | null = null;
  let cursor: string | undefined;
  for (let page = 0; page < PREVIOUS_PAGES; page++) {
    const answer = await client.listPublications(templateDocumentId, {
      limit: 100,
      signal,
      ...(cursor ? { cursor } : {}),
    });
    const found: { id: string; number: number } | null = previousPublication(
      [...answer.items, ...(best ? [best] : [])],
      latest,
    );
    best = found ? { id: found.id, number: found.number } : null;
    if (best?.number === latest - 1 || !answer.nextCursor) break;
    cursor = answer.nextCursor;
  }
  return best;
}

/** What changed up to the latest, newest first. */
function ChangeList({
  changes,
}: {
  changes: readonly {
    publicationId: string;
    version: string;
    summary?: string | null;
  }[];
}) {
  // The newest, and the rest when asked (P23): the window grows only on the person's word. The
  // versions share a column as wide as the widest, so the summaries start on one edge (P27).
  return (
    <NewestChanges
      heading={STORY_TEMPLATE_LABELS.whatChanged}
      noun="change"
      items={changes}
      keyOf={(change) => change.publicationId}
      listClassName="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-2 gap-y-1"
      rowClassName="col-span-full grid grid-cols-subgrid items-baseline"
      label={(change) => (
        <span className="text-meta font-medium tabular-nums">
          {shortVersion(change.version)}
        </span>
      )}
      row={(change, open, cut) => (
        <>
          <span className="text-meta font-medium tabular-nums">
            {shortVersion(change.version)}
          </span>
          {/* Folded, one line, its words whole in a title when they are cut (P31): a long
              summary would grow the window past the room its loading shape kept. */}
          <Text
            as="span"
            variant="meta"
            tone="muted"
            data-newest-clamp=""
            title={
              !open && cut
                ? change.summary || STORY_TEMPLATE_LABELS.noSummary
                : undefined
            }
            className={open ? "min-w-0 break-words" : "min-w-0 truncate"}
          >
            {change.summary || STORY_TEMPLATE_LABELS.noSummary}
          </Text>
        </>
      )}
    />
  );
}

/** A shared section's row: it only reads, for it is pinned in its own story. */
function SharedSectionCard({ row }: { row: SourceRow }) {
  const { source, state } = row;
  if (state.status !== "ready")
    return (
      <li
        data-slot="story-template-source"
        className="flex min-w-0 flex-col gap-1 rounded-md border border-border p-3"
      >
        <span className="truncate font-medium" title={source.label}>
          {source.label}
        </span>
        <Text
          variant="meta"
          tone="muted"
          role={state.status === "failed" ? "alert" : "status"}
        >
          {state.status === "failed"
            ? `${STORY_TEMPLATE_LABELS.failed}: ${state.message}`
            : STORY_TEMPLATE_LABELS.loading}
        </Text>
      </li>
    );
  const { panel } = state;
  const version = panel.resolved.version;
  const behind = version !== panel.latest.version;
  const template = panel.templateDocument.title;
  const drawn = STORY_TEMPLATE_LABELS.drawnWith(template, version);
  return (
    <li
      data-slot="story-template-source"
      data-mode={panel.mode}
      data-version={version}
      className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3"
    >
      <div className="flex min-w-0 items-baseline gap-2">
        <span
          className="min-w-0 flex-1 truncate font-medium"
          title={source.label}
        >
          {source.label}
        </span>
        <Text
          as="span"
          variant="meta"
          tone="muted"
          data-slot="story-template-mode"
          className="shrink-0"
        >
          {panel.mode === "pinned"
            ? STORY_TEMPLATE_LABELS.pinned
            : STORY_TEMPLATE_LABELS.followingLatest}
        </Text>
      </div>
      <span
        className="truncate"
        title={drawn}
        data-slot="story-template-version"
      >
        {drawn}
      </span>
      {behind ? (
        <Text variant="meta" tone="muted">
          {STORY_TEMPLATE_LABELS.latestIs(panel.latest.version, panel.step)}
        </Text>
      ) : null}
      {behind ? (
        <ChangeList
          changes={panel.changes.filter((c) => c.version !== version)}
        />
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Text variant="meta" tone="muted">
          {STORY_TEMPLATE_LABELS.pinnedHere}
        </Text>
        <Button variant="ghost" size="sm" asChild>
          <a
            href={usedInHref(panel.templateDocument.documentId)}
            data-slot="story-template-open"
            aria-label={STORY_TEMPLATE_LABELS.openOf(template)}
          >
            {STORY_TEMPLATE_LABELS.openTemplate}
          </a>
        </Button>
      </div>
    </li>
  );
}

/** What the story's own row knows beyond its panel: the design list and the text's name. */
export interface OwnDesign {
  named: string | null;
  designs: DesignsState;
  onRetry: () => void;
  onSwitch: (name: string) => void;
  /** Why a person without the controls has none. */
  readOnlyNote: string;
  /** DG-547: the theme package that holds the design; null: its own version pins it. */
  packaged?: PackagedDesign | null;
  /** DG-611: the design cards above choose the design; keep only the pin and versions. */
  hideChoice?: boolean;
}

/**
 * DG-547: the design's version a package pin draws with: what the package's history says, else
 * what the panel resolved for the saved pin, else null.
 */
export function packagedVersion(
  packaged: PackagedDesign,
  panel: PanelAnswer | null,
): string | null {
  return (
    packaged.design ??
    (panel?.mode === "pinned" && !packaged.missing
      ? panel.resolved.version
      : null)
  );
}

const NO_DESIGNS: DesignsState = { status: "failed" };

/** What the story's own row knows: its panel and the design list, whichever answered. */
function ownFacts(row: SourceRow, design: OwnDesign | undefined) {
  const { state } = row;
  const answer = state.status === "ready" ? state.panel : null;
  const named = design ? design.named : (answer?.template ?? null);
  // The panel answers for the saved text: a design picked since is not what it describes.
  const panel = answer && answer.template === named ? answer : null;
  const designs = design?.designs ?? NO_DESIGNS;
  const data = designs.status === "ready" ? designs.hosted.data : null;
  const listed =
    data?.storyDesigns.find((entry) =>
      named ? entry.name === named : entry.isDefault,
    ) ?? null;
  // The design's own label before its document's title, which is what the design calls itself in
  // its file and need not be what it is listed as.
  const label = listed?.label ?? panel?.templateDocument.title ?? null;
  return { named, panel, designs, listed, label };
}

/** The story's own row: the design block, from its panel and the design list. */
function OwnDesignRow({
  row,
  pinned,
  canWrite,
  onPin,
  onCompare,
  compareLabel,
  design,
  titled,
}: {
  row: SourceRow;
  pinned: string | null;
  canWrite: boolean;
  onPin: (version: string | null) => void;
  onCompare: (() => void) | null;
  compareLabel: string | undefined;
  design: OwnDesign | undefined;
  titled: boolean;
}) {
  const { source, state } = row;
  const { named, panel, designs, listed, label } = ownFacts(row, design);
  const latest = panel?.latest.version ?? listed?.version ?? null;
  const packaged = design?.packaged ?? null;
  const held = packaged?.pinned ? packaged : null;
  const version = held
    ? packagedVersion(held, panel)
    : pinned && named
      ? pinned
      : latest;
  const behind = Boolean(panel && version && version !== panel.latest.version);
  const versions = panel ? switchVersions(panel) : [];
  // One swap from shape to block: at opening, until the design list and a named design's panel have
  // answered, since each brings rows of its own. Once drawn, the block stays, and the focus in it:
  // a design chosen here, or a list read again, is not an opening.
  const arriving =
    designs.status === "loading" ||
    Boolean(packaged?.pending) ||
    (state.status === "loading" && named !== null);
  const [drawn, setDrawn] = useState(false);
  if (!drawn && !arriving) setDrawn(true);
  const waiting =
    (!drawn && arriving) ||
    (!label && (state.status === "loading" || designs.status === "loading"));
  const failed =
    !label && state.status === "failed" && designs.status === "failed";
  const hostedEntry =
    designs.status === "ready" && listed
      ? designs.hosted.entries.get(`stories:${listed.name}`)
      : undefined;
  const documentId =
    panel?.templateDocument.documentId ?? hostedEntry?.document.id ?? null;
  return (
    <li className="flex min-w-0 flex-col">
      <DesignBlock
        section="story"
        hideChoice={design?.hideChoice ?? false}
        title={titled ? source.label : undefined}
        named={named}
        listed={listed}
        label={label}
        version={version}
        designs={designs}
        onRetry={design?.onRetry ?? (() => undefined)}
        pinned={held ? held.pinned : named ? pinned : null}
        packaged={packaged}
        conflictLatest={
          held
            ? held.missing
              ? held.latest
              : null
            : panel && pinned && !versions.includes(pinned)
              ? panel.latest.version
              : null
        }
        latestNote={
          held
            ? packageNote(held)
            : behind && panel
              ? STORY_TEMPLATE_LABELS.latestIs(panel.latest.version, panel.step)
              : null
        }
        versions={packaged ? packaged.versions : versions}
        changes={
          behind && panel ? (
            <ChangeList
              changes={panel.changes.filter((c) => c.version !== version)}
            />
          ) : null
        }
        status={waiting ? "loading" : failed ? "failed" : "ready"}
        failure={state.status === "failed" ? state.message : null}
        canWrite={canWrite}
        readOnlyNote={design?.readOnlyNote ?? null}
        onPin={onPin}
        onSwitch={design?.onSwitch ?? (() => undefined)}
        onCompare={onCompare}
        compareLabel={compareLabel}
        openHref={documentId ? usedInHref(documentId) : null}
      />
    </li>
  );
}

/** The design rows once each source's answer is in (or failed): what the window draws. */
export function StoryTemplateRows({
  rows,
  pinned,
  canWrite,
  onPin,
  onCompare,
  compareLabel,
  design,
}: {
  rows: readonly SourceRow[];
  pinned: string | null;
  canWrite: boolean;
  onPin: (version: string | null) => void;
  /** Offered once every source has its answer. */
  onCompare: (() => void) | null;
  /** What Compare says it does, when it is more than a comparison with the latest. */
  compareLabel?: string | undefined;
  /** The design list and the text's name; without it the own row reads its panel alone. */
  design?: OwnDesign;
}) {
  const headingId = useId();
  const own = rows.find((row) => row.source.own);
  return (
    <section
      aria-labelledby={headingId}
      data-slot="story-template-panel"
      className="flex min-w-0 flex-col gap-2"
    >
      <h3 id={headingId} className="text-body font-medium">
        {STORY_TEMPLATE_LABELS.heading}
      </h3>
      <ul className="flex flex-col gap-2">
        {rows.map((row) =>
          row.source.own ? (
            <OwnDesignRow
              key={row.source.documentId}
              row={row}
              pinned={pinned}
              canWrite={canWrite}
              onPin={onPin}
              onCompare={onCompare}
              compareLabel={compareLabel}
              design={design}
              titled={rows.length > 1}
            />
          ) : (
            <SharedSectionCard key={row.source.documentId} row={row} />
          ),
        )}
        {/* Said where a pin can be made; while the design is read too, so the rows stay put. */}
        {own &&
        ownFacts(own, design).named &&
        (ownFacts(own, design).label ||
          ownFacts(own, design).designs.status === "loading") ? (
          <li data-slot="story-template-pages">
            <Text variant="meta" tone="muted">
              {STORY_TEMPLATE_LABELS.pages}
            </Text>
          </li>
        ) : null}
      </ul>
    </section>
  );
}

async function sourceText(
  client: PanelClient,
  documentId: string,
  signal: AbortSignal,
): Promise<string> {
  const document = (await client.getDocument(documentId, signal)).value;
  const revision = await client.getRevision(
    documentId,
    document.headRevisionId,
    signal,
  );
  return revision.yaml;
}

/** Properties › Design for the story `documentId`, whose text the window holds. */
export function StoryTemplatePanel({
  documentId,
  text,
  onChange,
  readOnly,
  mayEdit,
  client = managedClient,
  compareLoader,
  loadDesigns: designLoader,
  hideChoice = false,
}: {
  documentId: string;
  text: string;
  onChange: (next: string) => void;
  /** The person cannot write here. */
  readOnly: boolean;
  /**
   * The person may write this story (`permissions.edit`), whatever view they are on: the word on
   * why the controls are absent. A person who may not write is told only its editors can; one
   * who may, and is outside Edit, is told to switch.
   */
  mayEdit: boolean;
  client?: () => PanelClient;
  compareLoader?: TemplateCompareLoader;
  loadDesigns?: () => Promise<HostedDesign>;
  /** DG-611: the design cards above choose the design. */
  hideChoice?: boolean;
}) {
  const named = namedDesign(text, "template");
  const designs = useDesigns(designLoader);
  const sources = useMemo(
    () => templateSources(text, documentId),
    [text, documentId],
  );
  // Which sources to ask: a story that names no design has no answer of its own.
  const asked = sources.filter((source) => !source.own || named !== null);
  const [attempt, setAttempt] = useState(0);
  const key = `${named ?? ""}|${attempt}|${asked.map((s) => s.documentId).join(",")}`;
  const [answers, setAnswers] = useState<Record<string, SourceState>>({});
  useEffect(() => {
    const controller = new AbortController();
    for (const source of asked)
      client()
        .getStoryTemplatePanel(source.documentId, controller.signal)
        .then(
          (panel) =>
            setAnswers((was) => ({
              ...was,
              [source.documentId]: { status: "ready", panel },
            })),
          (error: unknown) => {
            if (controller.signal.aborted || isAbort(error)) return;
            setAnswers((was) => ({
              ...was,
              [source.documentId]: {
                status: "failed",
                message: managedErrorMessage(error),
              },
            }));
          },
        );
    return () => controller.abort();
    // `key` names the sources; an edit that keeps them reads nothing again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, client]);
  const rows: SourceRow[] = sources.map((source) => ({
    source,
    state:
      source.own && named === null
        ? { status: "unnamed" }
        : (answers[source.documentId] ?? { status: "loading" }),
  }));
  const packaged = usePackagedDesign(
    text,
    "story",
    designs.state.status === "ready" ? designs.state.hosted.data : null,
    client,
  );
  const held = packaged?.pinned ? packaged : null;
  // The story's own pin, whichever key holds it: whether it follows the latest.
  const pinned = held?.pinned ?? pinnedVersion(text);
  // The publication before the latest of each template a source follows at its latest.
  const answered = (source: TemplateSource, panel: PanelAnswer) =>
    !source.own || panel.template === named;
  const following = rows.flatMap(({ source, state }) =>
    state.status === "ready" &&
    answered(source, state.panel) &&
    followsLatest(state.panel, source.own, pinned)
      ? [state.panel]
      : [],
  );
  const previousKey = [
    ...new Set(
      following.map(
        (p) => `${p.templateDocument.documentId}:${p.latest.publicationNumber}`,
      ),
    ),
  ]
    .sort()
    .join(",");
  const [previous, setPrevious] = useState<{
    key: string;
    of: Record<string, { id: string; number: number } | null>;
  } | null>(null);
  useEffect(() => {
    if (!previousKey) return;
    const controller = new AbortController();
    Promise.all(
      previousKey.split(",").map(async (entry) => {
        const [templateDocumentId, latest] = entry.split(":") as [
          string,
          string,
        ];
        // A template whose history cannot be read has no previous version to compare.
        const found = await readPrevious(
          client(),
          templateDocumentId,
          Number(latest),
          controller.signal,
        ).catch(() => null);
        return [entry, found] as const;
      }),
    ).then((found) => {
      if (!controller.signal.aborted)
        setPrevious({ key: previousKey, of: Object.fromEntries(found) });
    });
    return () => controller.abort();
  }, [previousKey, client]);
  const previousOf = (panel: PanelAnswer) =>
    previous?.of[
      `${panel.templateDocument.documentId}:${panel.latest.publicationNumber}`
    ] ?? null;
  const [comparing, setComparing] = useState<TemplateComparePart[] | null>(
    null,
  );
  const [compareError, setCompareError] = useState<string | null>(null);
  const ready =
    rows.every(
      (row) => row.state.status === "ready" || row.state.status === "unnamed",
    ) &&
    (!previousKey || previous?.key === previousKey);
  const sides = ready
    ? rows.flatMap(({ source, state }) => {
        if (state.status !== "ready" || !answered(source, state.panel))
          return [];
        const { panel } = state;
        // A package pin names no version of the design: the compare starts from the one it holds,
        // once the panel (which answers for the saved text) knows that version.
        const design = held && source.own ? packagedVersion(held, panel) : null;
        const before =
          held && source.own
            ? design
              ? versionSide(panel, design)
              : null
            : compareBefore(panel, source.own, pinned, previousOf(panel));
        return before ? [{ source, panel, before }] : [];
      })
    : [];
  const hasCompare = sides.some(({ panel, before }) =>
    comparesAVersion(panel, before),
  );
  // Nothing pinned: the compare can only show what the newest version changed, and says so.
  const allFollow =
    sides.length > 0 &&
    sides.every(({ source, panel }) =>
      followsLatest(panel, source.own, pinned),
    );
  const latests = new Set(sides.map(({ panel }) => panel.latest.version));
  // One compare at a time, and none outliving the panel.
  const compareRun = useRef<AbortController | null>(null);
  useEffect(() => () => compareRun.current?.abort(), []);
  const compare = async () => {
    setCompareError(null);
    compareRun.current?.abort();
    const controller = new AbortController();
    compareRun.current = controller;
    const { signal } = controller;
    try {
      const parts = await Promise.all(
        sides.map(async ({ source, panel, before }) => ({
          key: source.documentId,
          label: source.label,
          text: source.own
            ? text
            : await sourceText(client(), source.documentId, signal),
          before: {
            version:
              before.version ??
              (await publicationVersion(
                client(),
                before.publicationId,
                signal,
              )),
            publicationId: before.publicationId,
          },
          after: {
            version: panel.latest.version,
            publicationId: panel.latest.publicationId,
          },
        })),
      );
      if (!signal.aborted) setComparing(parts);
    } catch (error) {
      if (!signal.aborted && !isAbort(error))
        setCompareError(managedErrorMessage(error));
    }
  };
  const closeCompare = () => {
    compareRun.current?.abort();
    setComparing(null);
  };
  const compareContent = useRef<HTMLDivElement>(null);
  // Over the Properties window: an Escape inside the compare closes the compare only.
  useNestedDialogEscape(comparing !== null, compareContent, closeCompare);
  // DG-329 P42: as the Properties window, it keeps its top from the first press, on a whole pixel,
  // so a view with fewer slides ("Changed only") does not pull its tabs from under the pointer.
  const compareTop = useKeptTop(comparing !== null);
  const placeCompare = compareTop.ref;
  const compareRef = useCallback(
    (node: HTMLDivElement | null) => {
      compareContent.current = node;
      return placeCompare(node);
    },
    [placeCompare],
  );
  return (
    <>
      <StoryTemplateRows
        rows={rows}
        pinned={pinned}
        canWrite={!readOnly}
        onPin={(version) => {
          const next = packaged?.latest
            ? setPackagePin(text, "template", version)
            : setTemplateVersion(text, version);
          if (next !== text) onChange(next);
        }}
        onCompare={ready && hasCompare ? () => void compare() : null}
        compareLabel={
          allFollow
            ? STORY_TEMPLATE_LABELS.seeWhatChanged(
                latests.size === 1 ? ([...latests][0] ?? null) : null,
              )
            : undefined
        }
        design={{
          named,
          designs: designs.state,
          onRetry: () => {
            designs.retry();
            setAttempt((n) => n + 1);
          },
          onSwitch: (name) => {
            const next = setDesignName(text, "template", name);
            if (next !== text) onChange(next);
          },
          readOnlyNote: mayEdit
            ? DESIGN_PROPERTIES_LABELS.notEditing
            : DESIGN_PROPERTIES_LABELS.readOnly("story"),
          packaged,
          hideChoice,
        }}
      />
      {compareError ? (
        <StatePanel
          kind="error"
          size="sm"
          title={STORY_TEMPLATE_LABELS.failed}
          description={compareError}
        />
      ) : null}
      <Dialog
        open={comparing !== null}
        onOpenChange={(open) => (open ? undefined : closeCompare())}
      >
        {comparing ? (
          <DialogShell
            ref={compareRef}
            onPointerDownCapture={compareTop.keep}
            onKeyDownCapture={compareTop.keep}
            size="xl"
            variant="read-only"
            data-slot="story-template-compare-dialog"
            title={STORY_TEMPLATE_LABELS.compareTitle}
            description={
              allFollow
                ? STORY_TEMPLATE_LABELS.compareFollowing
                : STORY_TEMPLATE_LABELS.compareDescription
            }
            closeLabel={STORY_TEMPLATE_LABELS.close}
            bodyClassName="flex flex-col gap-3"
          >
            <Suspense
              fallback={
                <Text tone="muted" role="status">
                  {STORY_TEMPLATE_LABELS.loading}
                </Text>
              }
            >
              <TemplateCompare
                parts={comparing}
                {...(compareLoader ? { loader: compareLoader } : {})}
              />
            </Suspense>
          </DialogShell>
        ) : null}
      </Dialog>
    </>
  );
}

/** The template version a publication holds, from its manifest text. */
async function publicationVersion(
  client: PanelClient,
  publicationId: string,
  signal: AbortSignal,
): Promise<string> {
  const snapshot = await client.getPublicationSnapshot(publicationId, signal);
  const parsed = parseTemplate(snapshot.snapshot.root.yaml);
  if (!parsed.manifest) throw new Error(STORY_TEMPLATE_LABELS.failed);
  return parsed.manifest.version;
}

/** The publication of `version` among the panel's known ones, or null. */
function versionSide(
  panel: PanelAnswer,
  version: string,
): { version: string; publicationId: string } | null {
  if (panel.resolved.version === version) return panel.resolved;
  if (panel.latest.version === version) return panel.latest;
  return panel.changes.find((c) => c.version === version) ?? null;
}
