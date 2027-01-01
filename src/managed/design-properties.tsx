/**
 * DG-329: Properties › Design. One block says what a story or document draws with on one line
 * (`Design corporate 1.4 · Theme corporate 1.2 · following latest`), then offers Pin, Switch,
 * Compare and Open design; a standalone diagram gets its Theme choice instead. Every write is one
 * change of the front matter (or root) through the caller's `onChange`, so it is one undo step.
 * Theme pins are never offered: a design carries its theme. A design in a theme package (DG-547) is
 * pinned by the package's version (`package-version:`), which holds its theme too.
 */
import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ExternalLink,
  GitCompare,
  Info,
  RotateCcw,
  TriangleAlert,
} from "lucide-react";
import { createPortal } from "react-dom";
import { DesignNoticeSlot } from "./design-notice-slot";
import { parse } from "yaml";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Dialog,
  Label,
  SegmentedField,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Text,
  cn,
} from "@elabs-ai/components-ui";
import type { DesignData } from "../design/design-data";
import type { HostedDesign } from "../design/design-source";
import type { DocumentLook } from "../design/design-fixtures";
import { packageHolding, shortVersion } from "../design/design-model";
import {
  designPin,
  diagramTheme,
  namedDesign,
  packagePin,
  setDesignName,
  setDesignPin,
  setDiagramTheme,
  setPackagePin,
} from "../story-player/compare/template-pin";
import { PersonButton } from "./person-card";
import { DialogShell } from "../shell/dialog-shell";
import { useKeptTop } from "../shell/kept-top";
import { useNestedDialogEscape } from "../shell/layer-stack";
import type { ManagedClient } from "./client";
import {
  CONTROL_ROW_HEIGHT,
  DesignBlockLoading,
  ThemeBlockLoading,
  chosenByFront,
} from "./design-block-loading";
import { rememberDesignCounts } from "./design-count";
import { NewestChanges } from "./newest-changes";
import { loadDesigns, type DesignsState } from "./design-default";
import {
  DESIGN_PROPERTIES_LABELS,
  type DesignSection,
} from "./design-properties-labels";
import type { Publication } from "./guards";
import { takePreparedDesigns } from "./prepare-properties";
import { managedClient } from "./store";
import { usedInHref } from "./used-in";

const DesignThumbnail = lazy(() =>
  import("../design/design-thumbnails").then((module) => ({
    default: module.DesignThumbnail,
  })),
);
const DesignOwners = lazy(() =>
  import("../design/design-thumbnails").then((module) => ({
    default: module.DesignOwners,
  })),
);
const DocumentLookThumbnail = lazy(() =>
  import("../design/design-thumbnails").then((module) => ({
    default: module.DocumentLookThumbnail,
  })),
);

export { DESIGN_PROPERTIES_LABELS };
export type { DesignSection };

const PUBLISHED_ON = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
});

/** A date a publication states, as a person reads it; an unreadable one says nothing. */
function publishedOn(at: string): string {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? "" : PUBLISHED_ON.format(date);
}

/** A version's number in the version list's first column. */
function VersionCell({ version }: { version: string }) {
  return (
    <span className="text-meta font-medium tabular-nums">
      {shortVersion(version)}
    </span>
  );
}

/** A long value gives way before the chevron does. */
const FIELD_TRIGGER = "w-full [&>span]:min-w-0 [&>svg]:shrink-0";

/** How far a menu stays from the screen's edge: the dialog's own margin on a phone. */
const DIALOG_GUTTER = 16;

/** One version newer than the pinned one. Its author proposed it; who approved it may differ. */
export function NewerVersion({ entry }: { entry: DesignVersion }) {
  const published = publishedOn(entry.publication.createdAt);
  return (
    <>
      <VersionCell version={entry.version} />
      <PersonButton
        person={{
          subjectId: entry.publication.author.id,
          name: entry.publication.author.displayName,
        }}
        place="history"
        line={[
          "Proposed this version",
          published ? `published ${published}` : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      />
      <Text as="span" variant="meta" tone="muted" className="min-w-0 truncate">
        {entry.publication.author.displayName}
        {published ? (
          <>
            {" · "}
            <time dateTime={entry.publication.createdAt}>{published}</time>
          </>
        ) : null}
      </Text>
    </>
  );
}

/**
 * A part of the line: it wraps whole, and breaks inside only when alone it cannot fit. Each part
 * holds its separator in its own start padding, and the line sits that far out in a box that
 * clips it, so a separator shows between two parts and never at the start of a row.
 */
function LinePart({
  first = false,
  strong = false,
  slot,
  children,
}: {
  first?: boolean;
  strong?: boolean;
  slot?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-block max-w-full ps-2.5 break-words",
        strong ? "font-medium" : "text-muted-foreground",
      )}
      data-slot={slot}
    >
      {first ? null : (
        <span className="-ms-2.5 inline-block w-2.5 text-center whitespace-pre">
          {"· "}
        </span>
      )}
      {children}
    </span>
  );
}

/** The line that says what draws: its parts in one flow, wrapped between them. */
function DesignLine({ children }: { children: ReactNode }) {
  return (
    <div className="min-w-0 overflow-hidden">
      <p className="m-0 -ms-2.5 text-body" data-design-line="">
        {children}
      </p>
    </div>
  );
}

/** The designs the person may read, read once per opening, with Try again. */
export function useDesigns(load?: () => Promise<HostedDesign>) {
  const [state, setState] = useState<DesignsState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const loader = useRef(load);
  // One read per attempt, however often the effect runs: Strict Mode runs it twice on mount.
  const started = useRef<{
    attempt: number;
    read: Promise<HostedDesign>;
  } | null>(null);
  useEffect(() => {
    let gone = false;
    if (started.current?.attempt !== attempt) {
      // The File menu may have started this read already; it answers once, so Try again reads anew.
      const read =
        loader.current ??
        (() => takePreparedDesigns() ?? loadDesigns(managedClient()));
      started.current = { attempt, read: read() };
    }
    started.current.read.then(
      (hosted) => {
        if (gone) return;
        rememberDesignCounts(hosted.data);
        setState({ status: "ready", hosted });
      },
      () => {
        if (!gone) setState({ status: "failed" });
      },
    );
    return () => {
      gone = true;
    };
  }, [attempt]);
  const retry = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((n) => n + 1);
  }, []);
  return { state, retry };
}

/** A theme as the line names it: its label and its latest published version. */
export function themeOf(data: DesignData | null, name: string | null) {
  if (!data || !name) return null;
  const label = data.themes.find((theme) => theme.name === name)?.label ?? name;
  const version =
    data.themeSummaries.find((theme) => theme.name === name)?.versions[0]
      ?.version ?? null;
  return { label, version };
}

/** DG-547: how a packaged design is pinned: by its theme package's version. */
export interface PackagedDesign {
  /** The package's latest version, which Pin writes; null while the package is not known. */
  latest: string | null;
  /** The package version the text pins, or null: it follows, or pins the design's own version. */
  pinned: string | null;
  /** What the version menu offers, newest first. */
  versions: readonly string[];
  /** The design's version in the pinned package version, or null when it could not be read. */
  design: string | null;
  /** The pin names a package version that does not hold the design. */
  missing: boolean;
  /** The pin's package versions are still being read. */
  pending: boolean;
}

export interface DesignBlockProps {
  section: DesignSection;
  /** Which of the story's sources this is, when it has more than its own. */
  title?: string | undefined;
  /** What the text names; null: the default (or the document's kind) chooses. */
  named: string | null;
  /** The listed design that draws now, for its cover and its theme; null when not listed. */
  listed: {
    name: string;
    label: string;
    version: string;
    theme: string;
  } | null;
  /** The label and version the line says, known from the list or the story's panel. */
  label: string | null;
  version: string | null;
  designs: DesignsState;
  onRetry: () => void;
  /** The text's pin, or null when it follows the latest. */
  pinned: string | null;
  /** DG-547: the theme package the design is in; null: it is pinned by its own version. */
  packaged?: PackagedDesign | null | undefined;
  /** The pin names a version that does not exist: both shown, nothing overwritten. */
  conflictLatest?: string | null | undefined;
  latestNote?: string | null | undefined;
  /** What the version menu offers, besides Follow latest. Empty or one: no menu. */
  versions?: readonly string[] | undefined;
  changes?: ReactNode;
  status: "ready" | "loading" | "failed";
  failure?: string | null | undefined;
  chosenByKind?: boolean | undefined;
  /** DG-611: the design cards above choose the design: no picker, no default or none note. The status line, pin and versions stay. */
  hideChoice?: boolean | undefined;
  canWrite: boolean;
  readOnlyNote?: string | null | undefined;
  onPin: (version: string | null) => void;
  onSwitch: (name: string) => void;
  onCompare?: (() => void) | null | undefined;
  /** What Compare says it does; by default, a comparison with the latest. */
  compareLabel?: string | undefined;
  openHref?: string | null | undefined;
}

/** The switch of designs, with the tenant's default marked. */
function DesignSwitch({
  section,
  data,
  value,
  pin,
  fieldLabel,
  placeholder,
  hint,
  onSwitch,
}: {
  section: DesignSection;
  data: DesignData;
  value: string | null;
  /** The version the current design is held at; the field says what the line says. */
  pin: string | null;
  fieldLabel: string;
  placeholder: string;
  /** What a switch does, when there is something it changes. */
  hint: string | null;
  onSwitch: (name: string) => void;
}) {
  const id = useId();
  const list = section === "story" ? data.storyDesigns : data.documentDesigns;
  return (
    <div className="flex flex-col gap-1.5" data-slot="design-switch">
      <Label htmlFor={id}>{fieldLabel}</Label>
      <Select value={value ?? ""} onValueChange={onSwitch}>
        <SelectTrigger id={id} className={FIELD_TRIGGER}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {list.map((entry) => (
            <SelectItem key={entry.name} value={entry.name}>
              {entry.label}{" "}
              {shortVersion(entry.name === value && pin ? pin : entry.version)}
              {entry.isDefault ? DESIGN_PROPERTIES_LABELS.defaultSuffix : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {hint ? (
        <Text variant="meta" tone="muted" data-slot="design-switch-hint">
          {hint}
        </Text>
      ) : null}
    </div>
  );
}

/** What a story or document draws with, and what its editors can do about it. */
export function DesignBlock({
  section,
  title,
  named,
  listed,
  label,
  version,
  designs,
  onRetry,
  pinned,
  packaged = null,
  conflictLatest,
  latestNote,
  versions = [],
  changes,
  status,
  failure,
  chosenByKind = false,
  hideChoice = false,
  canWrite,
  readOnlyNote,
  onPin,
  onSwitch,
  onCompare,
  compareLabel,
  openHref,
}: DesignBlockProps) {
  const labels = DESIGN_PROPERTIES_LABELS;
  const noticeSlot = useContext(DesignNoticeSlot);
  const data = designs.status === "ready" ? designs.hosted.data : null;
  if (status === "loading")
    return (
      <DesignBlockLoading
        section={section}
        named={named}
        pinned={pinned}
        inPackage={Boolean(packaged?.pinned)}
        chosenByKind={chosenByKind}
        canWrite={canWrite}
        readOnlyNote={readOnlyNote}
        hideChoice={hideChoice}
      />
    );
  const theme = themeOf(data, listed?.theme ?? null);
  const list = data
    ? section === "story"
      ? data.storyDesigns
      : data.documentDesigns
    : [];
  const known = label !== null;
  const mode = pinned ? "pinned" : "latest";
  const defaulted = named === null && !chosenByKind;
  const shownPin = pinned
    ? packaged?.pinned
      ? labels.package(pinned)
      : shortVersion(pinned)
    : null;
  // A pin on a version that does not exist: nothing here may read as if it drew with it.
  const conflict = conflictLatest && pinned ? conflictLatest : null;
  // What Pin holds the design at: a packaged design at its package's version (DG-547).
  const offered = packaged?.latest ?? conflict ?? version;
  const offeredLabel =
    shownPin && !conflict
      ? shownPin
      : packaged?.latest
        ? labels.package(packaged.latest)
        : shortVersion(offered ?? "");
  const state =
    status === "failed"
      ? "error"
      : conflictLatest
        ? "conflict"
        : !known
          ? named
            ? "restricted"
            : "none"
          : !canWrite
            ? "read-only"
            : "ready";
  const offerSwitch =
    !hideChoice &&
    canWrite &&
    data !== null &&
    list.length > 0 &&
    (list.length > 1 || named === null || !listed);
  return (
    <div
      data-slot="story-template-source"
      data-mode={mode}
      data-version={version ?? undefined}
      data-design-state={state}
      className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3"
    >
      {known ? (
        <div
          className={cn(
            "grid items-start gap-3",
            listed && data ? "sm:grid-cols-[10rem_minmax(0,1fr)]" : null,
          )}
        >
          {listed && data ? (
            <span
              className="block overflow-hidden rounded-sm border border-border bg-background"
              data-design-picture=""
            >
              <Suspense fallback={<Skeleton className="aspect-video w-full" />}>
                <DesignThumbnail
                  section={section}
                  name={listed.name}
                  data={data}
                  label=""
                />
              </Suspense>
            </span>
          ) : null}
          <div className="flex min-w-0 flex-col gap-1">
            {title && !hideChoice ? (
              <Text
                variant="meta"
                tone="muted"
                className="truncate"
                title={title}
              >
                {title}
              </Text>
            ) : null}
            <DesignLine>
              {hideChoice ? (
                // The selected card names the design; the line says only what the cards do not.
                version && !conflict ? (
                  <LinePart first strong slot="story-template-version">
                    {labels.versionLine(shortVersion(version))}
                  </LinePart>
                ) : null
              ) : (
                <LinePart first strong slot="story-template-version">
                  {labels.design} {label}
                  {version && !conflict ? ` ${shortVersion(version)}` : ""}
                </LinePart>
              )}
              {theme ? (
                <>
                  {" "}
                  <LinePart
                    first={hideChoice && !(version && !conflict)}
                    slot="design-line-theme"
                  >
                    {labels.themeLine(theme.label, theme.version)}
                  </LinePart>
                </>
              ) : null}{" "}
              <LinePart first={hideChoice && !theme && !(version && !conflict)}>
                <span data-slot="story-template-mode">
                  {conflict
                    ? labels.versionMissing(shortVersion(pinned ?? ""))
                    : shownPin
                      ? labels.pinnedTo(shownPin)
                      : labels.following}
                </span>
              </LinePart>
            </DesignLine>
            {latestNote && !conflict ? (
              <Text variant="meta" tone="muted">
                {latestNote}
              </Text>
            ) : null}
            {chosenByKind ? (
              <Text variant="meta" tone="muted">
                {labels.chosenByKind}
              </Text>
            ) : null}
          </div>
        </div>
      ) : null}
      {status === "failed" ? (
        <Alert variant="destructive">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>{labels.failed}</AlertTitle>
          <AlertDescription className="flex flex-col items-start gap-2">
            {failure ?? null}
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              <RotateCcw aria-hidden="true" />
              {labels.retry}
            </Button>
          </AlertDescription>
        </Alert>
      ) : !known && named ? (
        <Alert variant="warning" data-slot="design-restricted">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>{labels.unavailableTitle(named)}</AlertTitle>
          <AlertDescription>
            {labels.unavailable(section)}
            {data ? (
              <Suspense fallback={null}>
                <DesignOwners data={data} />
              </Suspense>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : hideChoice && !known ? (
        // None named. The cards above offer the readable designs: when there are some, they
        // are the way forward and this says nothing. Only with none readable does it say who
        // to ask.
        list.length > 0 ? null : (
          <div data-slot="design-none-ask" className="flex flex-col">
            <Text variant="meta" tone="muted">
              {labels.noneAsk}
            </Text>
            {data ? (
              <Suspense fallback={null}>
                <DesignOwners data={data} />
              </Suspense>
            ) : null}
          </div>
        )
      ) : hideChoice && defaulted ? null : !known ? (
        <Alert variant="info" data-slot="design-none">
          <Info aria-hidden="true" />
          <AlertTitle>{labels.noneTitle}</AlertTitle>
          <AlertDescription>
            {labels.none(section)}
            {offerSwitch ? null : (
              <>
                {" "}
                {labels.noneAsk}
                {data ? (
                  <Suspense fallback={null}>
                    <DesignOwners data={data} />
                  </Suspense>
                ) : null}
              </>
            )}
          </AlertDescription>
        </Alert>
      ) : defaulted ? (
        <Alert variant="info" data-slot="design-default-note">
          <Info aria-hidden="true" />
          <AlertTitle>{labels.usesDefaultTitle}</AlertTitle>
          <AlertDescription>{labels.usesDefault(section)}</AlertDescription>
        </Alert>
      ) : null}
      {conflict && pinned
        ? (() => {
            const notice = (
              <Alert variant="warning" data-slot="design-conflict">
                <TriangleAlert aria-hidden="true" />
                <AlertTitle>{labels.conflictTitle(pinned)}</AlertTitle>
                <AlertDescription>
                  {labels.conflict(section, pinned, conflict)}
                  {canWrite ? ` ${labels.conflictSettle}` : null}
                </AlertDescription>
              </Alert>
            );
            return hideChoice && noticeSlot
              ? createPortal(notice, noticeSlot)
              : notice;
          })()
        : null}
      {conflict ? null : changes}
      {!canWrite && readOnlyNote && !hideChoice ? (
        <Text variant="meta" tone="muted" data-slot="design-read-only">
          {readOnlyNote}
        </Text>
      ) : null}
      {canWrite && named && offered ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-end gap-2">
            <div data-slot="story-template-versions">
              <SegmentedField
                label={labels.versions}
                options={[
                  { value: "latest", label: labels.follow },
                  { value: "pinned", label: labels.pin(offeredLabel) },
                ]}
                // A pin on no version is neither: the person settles it by choosing one.
                value={conflict ? "" : mode}
                onValueChange={(next) =>
                  onPin(next === "pinned" ? offered : null)
                }
                size="sm"
              />
            </div>
            {versions.length > 1 ? (
              // The field says what it does; the list says which version is in force.
              <Select
                value={(packaged ? packaged.pinned : version) ?? ""}
                onValueChange={(next) => onPin(next)}
              >
                <SelectTrigger
                  data-slot="story-template-switch"
                  aria-label={labels.switchVersion}
                  className={cn(CONTROL_ROW_HEIGHT, "w-auto [&>svg]:shrink-0")}
                >
                  <SelectValue>{labels.switchVersion}</SelectValue>
                </SelectTrigger>
                <SelectContent
                  align="start"
                  collisionPadding={DIALOG_GUTTER}
                  // A long design name wraps inside the screen's margin, as the menu before it did.
                  className="max-w-(--radix-select-content-available-width)"
                >
                  {versions.map((entry, index) => (
                    <SelectItem key={entry} value={entry}>
                      {label}{" "}
                      {packaged ? labels.package(entry) : shortVersion(entry)}
                      {index === 0 ? (
                        <span className="text-muted-foreground">
                          {" "}
                          {labels.latestWord}
                        </span>
                      ) : null}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
          </div>
          {conflict ? null : (
            <Text variant="meta" tone="muted">
              {shownPin
                ? labels.pinHint(section, shownPin)
                : labels.followHint(section)}
            </Text>
          )}
        </div>
      ) : null}
      {offerSwitch && data ? (
        <DesignSwitch
          section={section}
          data={data}
          value={listed && named ? listed.name : null}
          pin={conflict || !pinned ? null : version}
          fieldLabel={named ? labels.switchDesign : labels.chooseDesign}
          placeholder={
            named ? labels.chooseAnotherDesign : labels.noDesignChosen
          }
          hint={named ? labels.switchHint(section, Boolean(pinned)) : null}
          onSwitch={onSwitch}
        />
      ) : null}
      {canWrite && designs.status === "failed" && status !== "failed" ? (
        <div className="flex flex-wrap items-center gap-2">
          <Text as="span" variant="meta" tone="muted">
            {labels.listFailed}
          </Text>
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            <RotateCcw aria-hidden="true" />
            {labels.retry}
          </Button>
        </div>
      ) : null}
      {(onCompare && !conflict) || openHref ? (
        <div className="flex flex-wrap gap-2">
          {onCompare && !conflict ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="story-template-compare"
              onClick={onCompare}
            >
              <GitCompare aria-hidden="true" />
              {compareLabel ?? labels.compare}
            </Button>
          ) : null}
          {openHref ? (
            <Button variant="outline" size="sm" asChild>
              <a
                href={openHref}
                data-slot="story-template-open"
                aria-label={labels.openOf(label ?? "")}
              >
                <ExternalLink aria-hidden="true" />
                {labels.open}
              </a>
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** One published version of a document design: what Properties reads when a document pins one. */
export interface DesignVersion {
  version: string;
  look: DocumentLook;
  publication: Publication;
}

type VersionsClient = Pick<
  ManagedClient,
  "listPublications" | "getPublicationSnapshot"
>;

/** The design's newest published versions, newest first. */
export async function readDesignVersions(
  client: VersionsClient,
  documentId: string,
  signal: AbortSignal,
): Promise<DesignVersion[]> {
  const { documentLookOf } = await import("../design/design-source");
  const page = await client.listPublications(documentId, {
    limit: 10,
    signal,
  });
  const items = [...page.items].sort((a, b) => b.number - a.number);
  return Promise.all(
    items.map(async (publication) => {
      const held = await client.getPublicationSnapshot(publication.id, signal);
      const manifest = (parse(held.snapshot.root.yaml) ?? {}) as Record<
        string,
        unknown
      >;
      return {
        version: String(manifest.version ?? ""),
        look: documentLookOf(manifest),
        publication,
      };
    }),
  );
}

/** One published version of a theme package, with the version it holds each design at. */
interface PackageVersion {
  version: string;
  designs: Readonly<Record<string, string>>;
}

/** The package's newest published versions, newest first; `all` when there are no older ones. */
export async function readPackageVersions(
  client: VersionsClient,
  documentId: string,
  section: DesignSection,
  signal: AbortSignal,
): Promise<{ versions: PackageVersion[]; all: boolean }> {
  const page = await client.listPublications(documentId, {
    limit: 10,
    signal,
  });
  const items = [...page.items].sort((a, b) => b.number - a.number);
  const versions = await Promise.all(
    items.map(async (publication) => {
      const held = await client.getPublicationSnapshot(publication.id, signal);
      const file = (parse(held.snapshot.root.yaml) ?? {}) as Record<
        string,
        unknown
      >;
      const designs = file[`${section}-designs`];
      return {
        version: String(file.version ?? ""),
        designs: Object.fromEntries(
          Object.entries(designs && typeof designs === "object" ? designs : {})
            // A version is text, whatever YAML made of it.
            .map(([name, version]) => [name, String(version)]),
        ),
      };
    }),
  );
  return { versions, all: !page.nextCursor };
}

type PackageRead = { versions: PackageVersion[]; all: boolean };

/** Where the package that holds the design `text` names is read from, when its history is needed. */
function packageOf(
  text: string,
  section: DesignSection,
  data: DesignData | null,
) {
  const key = section === "story" ? "template" : "design";
  const kind = section === "story" ? "story-template" : "document-design";
  const named = namedDesign(text, key);
  const pack = named ? packageHolding(data?.packages, kind, named) : undefined;
  const pinned = packagePin(text) !== null || designPin(text, key) !== null;
  return { named, kind, pack, readId: pack && pinned ? pack.documentId : null };
}

/**
 * DG-547: how the theme package holds the design `text` names, or null for a design in none (its
 * own version pins it, as before packages). `read` is the package's history, null until it is read.
 */
export function packagedDesign(
  text: string,
  section: DesignSection,
  data: DesignData | null,
  read: PackageRead | null,
): PackagedDesign | null {
  const { named, kind, pack, readId } = packageOf(text, section, data);
  if (!named) return null;
  const held = packagePin(text);
  if (!pack) {
    // The server reads a package pin only for a design in a package: one the list shows outside
    // every package follows as if it had none. A design the list does not show may be in one.
    const list =
      section === "story" ? data?.storyDesigns : data?.documentDesigns;
    if (!held || list?.some((entry) => entry.name === named)) return null;
    return {
      latest: null,
      pinned: held,
      versions: [],
      design: null,
      missing: false,
      pending: false,
    };
  }
  const holding = (read?.versions ?? []).filter(
    (entry) => entry.designs[named],
  );
  const pinnedVersion = holding.find((entry) => entry.version === held);
  const current = pack.members.find(
    (member) => member.kind === kind && member.name === named,
  );
  return {
    latest: pack.version,
    pinned: held,
    // The versions the move to packages made for older pins ("1.0.0-pinned.1") are not a choice.
    versions: holding
      .map((entry) => entry.version)
      .filter((version) => version === held || !version.includes("-")),
    design:
      pinnedVersion?.designs[named] ??
      (held === pack.version ? (current?.version ?? null) : null),
    missing: Boolean(
      held && held !== pack.version && read?.all && !pinnedVersion,
    ),
    pending: readId !== null && read === null,
  };
}

/** `packagedDesign`, with the package's history read when the text is pinned. */
export function usePackagedDesign(
  text: string,
  section: DesignSection,
  data: DesignData | null,
  client: () => VersionsClient,
): PackagedDesign | null {
  const { readId } = packageOf(text, section, data);
  const [history, setHistory] = useState<(PackageRead & { id: string }) | null>(
    null,
  );
  useEffect(() => {
    if (!readId) return;
    const controller = new AbortController();
    readPackageVersions(client(), readId, section, controller.signal).then(
      (read) => {
        if (!controller.signal.aborted) setHistory({ id: readId, ...read });
      },
      // Unread history offers no versions and finds no pin missing.
      () => {
        if (!controller.signal.aborted)
          setHistory({ id: readId, versions: [], all: false });
      },
    );
    return () => controller.abort();
  }, [readId, section, client]);
  return packagedDesign(
    text,
    section,
    data,
    history?.id === readId ? history : null,
  );
}

/** What a packaged design's note says when the pin is behind the package's latest version. */
export function packageNote(packaged: PackagedDesign): string | null {
  return packaged.latest && packaged.pinned !== packaged.latest
    ? DESIGN_PROPERTIES_LABELS.latestIs(
        DESIGN_PROPERTIES_LABELS.package(packaged.latest),
      )
    : null;
}

/** Properties › Design for a document. */
export function DocumentDesignPanel({
  text,
  onChange,
  readOnly,
  editing,
  load,
  hideChoice = false,
  client = managedClient,
}: {
  text: string;
  onChange: (next: string) => void;
  /** The person may not write this document. */
  readOnly: boolean;
  editing: boolean;
  load?: () => Promise<HostedDesign>;
  /** DG-611: the design cards above choose it; this panel keeps the version pin. */
  hideChoice?: boolean;
  client?: () => VersionsClient;
}) {
  const labels = DESIGN_PROPERTIES_LABELS;
  const headingId = useId();
  const { state, retry } = useDesigns(load);
  const data = state.status === "ready" ? state.hosted.data : null;
  const hosted = state.status === "ready" ? state.hosted : null;
  const named = namedDesign(text, "design");
  const packaged = usePackagedDesign(text, "document", data, client);
  const held = packaged?.pinned ?? null;
  // The design's own version the text is held at: its pin, or what the pinned package holds.
  const pinned = held ? (packaged?.design ?? null) : designPin(text, "design");
  const isPinned = held !== null || pinned !== null;
  const chosen = named ? null : chosenByFront(text);
  const shownName =
    named ??
    chosen ??
    data?.documentDesigns.find((entry) => entry.isDefault)?.name ??
    null;
  const listed =
    data?.documentDesigns.find((entry) => entry.name === shownName) ?? null;
  const entryId =
    (listed && hosted?.entries.get(`documents:${listed.name}`)?.document.id) ||
    null;
  // Only a pinned document asks for the design's history: following latest there is nothing to
  // catch up on, and every read of it is a snapshot.
  const [history, setHistory] = useState<{
    key: string;
    versions: DesignVersion[];
  } | null>(null);
  const historyKey = pinned && entryId ? entryId : null;
  useEffect(() => {
    if (!historyKey) return;
    const controller = new AbortController();
    readDesignVersions(client(), historyKey, controller.signal).then(
      (versions) => {
        if (!controller.signal.aborted)
          setHistory({ key: historyKey, versions });
      },
      // Unread history offers no versions, and the block stops waiting for it.
      () => {
        if (!controller.signal.aborted)
          setHistory({ key: historyKey, versions: [] });
      },
    );
    return () => controller.abort();
  }, [historyKey, client]);
  // Opened pinned: the history brings rows of its own, so one swap from shape to block. A pin made
  // here keeps the block on show, and the focus in it.
  const [openedPinned] = useState(
    () => packagePin(text) !== null || designPin(text, "design") !== null,
  );
  const historyPending =
    openedPinned &&
    ((historyKey !== null && history === null) || Boolean(packaged?.pending));
  const versions = useMemo(
    () => (history?.key === historyKey ? (history?.versions ?? []) : []),
    [history, historyKey],
  );
  const pinnedEntry = versions.find((entry) => entry.version === pinned);
  const latestEntry = versions[0] ?? null;
  const latestVersion = listed?.version ?? latestEntry?.version ?? null;
  const behind = pinned && latestVersion && pinned !== latestVersion;
  const conflict = held
    ? packaged?.missing
      ? packaged.latest
      : null
    : pinned && versions.length > 0 && !pinnedEntry
      ? latestVersion
      : null;
  const [comparing, setComparing] = useState(false);
  const compareContent = useRef<HTMLDivElement>(null);
  const closeCompare = useCallback(() => setComparing(false), []);
  useNestedDialogEscape(comparing, compareContent, closeCompare);
  // DG-329 P42: as the Properties window, its top stands on a whole pixel and holds from the first
  // press, as the story's Compare does.
  const compareTop = useKeptTop(comparing);
  const placeCompare = compareTop.ref;
  const compareRef = useCallback(
    (node: HTMLDivElement | null) => {
      compareContent.current = node;
      return placeCompare(node);
    },
    [placeCompare],
  );
  const canWrite = editing && !readOnly;
  const newer = useMemo(() => {
    if (!pinnedEntry) return [];
    return versions.filter(
      (entry) => entry.publication.number > pinnedEntry.publication.number,
    );
  }, [versions, pinnedEntry]);
  return (
    <section
      aria-labelledby={headingId}
      data-slot="document-design-panel"
      className="flex min-w-0 flex-col gap-2"
    >
      <h3 id={headingId} className="text-body font-medium">
        {labels.heading}
      </h3>
      <DesignBlock
        section="document"
        hideChoice={hideChoice}
        named={named}
        listed={listed}
        label={listed?.label ?? null}
        version={isPinned ? pinned : (listed?.version ?? null)}
        designs={state}
        onRetry={retry}
        pinned={held ?? pinned}
        packaged={packaged}
        conflictLatest={conflict}
        latestNote={
          held && packaged
            ? packageNote(packaged)
            : behind
              ? labels.latestIs(latestVersion)
              : null
        }
        versions={
          packaged ? packaged.versions : versions.map((entry) => entry.version)
        }
        changes={
          newer.length > 0 ? (
            <NewestChanges
              heading={labels.newerVersions}
              noun="version"
              items={newer}
              keyOf={(entry) => entry.publication.id}
              // One column per part, the version's as wide as the widest, so avatars and names
              // keep one edge however the versions are numbered (P27).
              listClassName="grid grid-cols-[max-content_auto_minmax(0,1fr)] gap-x-2 gap-y-1.5"
              rowClassName="col-span-full grid grid-cols-subgrid items-center"
              label={(entry) => <VersionCell version={entry.version} />}
              row={(entry) => <NewerVersion entry={entry} />}
            />
          ) : null
        }
        status={
          state.status === "loading" || historyPending
            ? "loading"
            : state.status === "failed"
              ? "failed"
              : "ready"
        }
        chosenByKind={chosen !== null}
        canWrite={canWrite}
        readOnlyNote={
          readOnly ? labels.readOnly("document") : labels.notEditing
        }
        onPin={(version) => {
          const next = packaged?.latest
            ? setPackagePin(text, "design", version)
            : setDesignPin(text, "design", version);
          if (next !== text) onChange(next);
        }}
        onSwitch={(name) => {
          const next = setDesignName(text, "design", name);
          if (next !== text) onChange(next);
        }}
        onCompare={
          pinnedEntry && latestEntry && behind ? () => setComparing(true) : null
        }
        openHref={entryId ? usedInHref(entryId) : null}
      />
      <Dialog
        open={comparing}
        onOpenChange={(open) => (open ? undefined : closeCompare())}
      >
        {comparing && pinnedEntry && latestEntry && data && listed ? (
          <DialogShell
            ref={compareRef}
            onPointerDownCapture={compareTop.keep}
            onKeyDownCapture={compareTop.keep}
            size="lg"
            variant="read-only"
            data-slot="design-compare-dialog"
            title={labels.compareTitle}
            description={labels.compareDescription(
              pinnedEntry.version,
              latestEntry.version,
            )}
            closeLabel={labels.close}
            bodyClassName="grid gap-4 sm:grid-cols-2"
          >
            {[
              {
                caption: labels.thisDocument(pinnedEntry.version),
                look: pinnedEntry.look,
              },
              {
                caption: labels.latest(latestEntry.version),
                look: latestEntry.look,
              },
            ].map(({ caption, look }) => (
              <figure key={caption} className="m-0 flex flex-col gap-1.5">
                <figcaption className="text-caption text-muted-foreground">
                  {caption}
                </figcaption>
                <span className="block overflow-hidden rounded-sm border border-border bg-background">
                  <Suspense
                    fallback={<Skeleton className="aspect-video w-full" />}
                  >
                    <DocumentLookThumbnail
                      data={data}
                      theme={listed.theme}
                      look={look}
                      label={caption}
                    />
                  </Suspense>
                </span>
              </figure>
            ))}
          </DialogShell>
        ) : null}
      </Dialog>
    </section>
  );
}

/** Properties › Theme for a standalone diagram. No pin: a theme follows its latest version. */
export function DiagramThemePanel({
  text,
  onChange,
  readOnly,
  editing,
  load,
  hideChoice = false,
}: {
  text: string;
  onChange: (next: string) => void;
  readOnly: boolean;
  editing: boolean;
  load?: () => Promise<HostedDesign>;
  /** DG-611: the design cards above choose the theme; this panel keeps the status line. */
  hideChoice?: boolean;
}) {
  const labels = DESIGN_PROPERTIES_LABELS;
  const headingId = useId();
  const fieldId = useId();
  const { state, retry } = useDesigns(load);
  const data = state.status === "ready" ? state.hosted.data : null;
  const named = diagramTheme(text);
  const summaries = data?.themeSummaries ?? [];
  const fallback = summaries.find((theme) => theme.isDefault)?.name ?? null;
  const shownName = named ?? fallback;
  const listedTheme = summaries.find((theme) => theme.name === shownName);
  const shown = listedTheme ? themeOf(data, listedTheme.name) : null;
  const canWrite = editing && !readOnly;
  const blockState =
    state.status === "loading"
      ? "loading"
      : state.status === "failed"
        ? "error"
        : named && !listedTheme
          ? "restricted"
          : summaries.length === 0
            ? "empty"
            : !canWrite
              ? "read-only"
              : "ready";
  return (
    <section
      aria-labelledby={headingId}
      data-slot="diagram-theme-panel"
      className="flex min-w-0 flex-col gap-2"
    >
      <h3 id={headingId} className="text-body font-medium">
        {labels.themeHeading}
      </h3>
      <div
        data-design-state={blockState}
        aria-busy={state.status === "loading" ? "true" : undefined}
        className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3"
      >
        {state.status === "loading" ? (
          <ThemeBlockLoading
            named={named}
            canWrite={canWrite}
            readOnly={readOnly}
          />
        ) : state.status === "failed" ? (
          <Alert variant="destructive">
            <TriangleAlert aria-hidden="true" />
            <AlertTitle>{labels.themeFailed}</AlertTitle>
            <AlertDescription className="flex flex-col items-start gap-2">
              <Button type="button" variant="outline" size="sm" onClick={retry}>
                <RotateCcw aria-hidden="true" />
                {labels.retry}
              </Button>
            </AlertDescription>
          </Alert>
        ) : (
          <>
            {shown ? (
              <DesignLine>
                <LinePart first strong>
                  {labels.themeLine(shown.label, shown.version)}
                </LinePart>{" "}
                <LinePart>{labels.following}</LinePart>
              </DesignLine>
            ) : null}
            {named && !listedTheme ? (
              <Alert variant="warning" data-slot="design-restricted">
                <TriangleAlert aria-hidden="true" />
                <AlertTitle>{labels.themeUnknownTitle(named)}</AlertTitle>
                <AlertDescription>
                  {labels.themeUnknown}
                  {data ? (
                    <Suspense fallback={null}>
                      <DesignOwners data={data} />
                    </Suspense>
                  ) : null}
                </AlertDescription>
              </Alert>
            ) : summaries.length === 0 ? (
              <Text variant="meta" tone="muted">
                {labels.noThemes}
              </Text>
            ) : !named ? (
              <Alert variant="info" data-slot="design-default-note">
                <Info aria-hidden="true" />
                <AlertTitle>{labels.usesDefaultTheme}</AlertTitle>
                <AlertDescription>
                  {labels.usesDefaultThemeNote}
                </AlertDescription>
              </Alert>
            ) : null}
            {!hideChoice && canWrite && summaries.length > 0 ? (
              <div className="flex flex-col gap-1.5" data-slot="theme-choice">
                <Label htmlFor={fieldId}>
                  {named ? labels.switchTheme : labels.chooseTheme}
                </Label>
                <Select
                  value={named && listedTheme ? named : ""}
                  onValueChange={(name) => {
                    const next = setDiagramTheme(text, name);
                    if (next !== text) onChange(next);
                  }}
                >
                  <SelectTrigger id={fieldId} className={FIELD_TRIGGER}>
                    <SelectValue
                      placeholder={
                        named ? labels.chooseAnotherTheme : labels.noThemeChosen
                      }
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {summaries.map((theme) => {
                      const line = themeOf(data, theme.name);
                      return (
                        <SelectItem key={theme.name} value={theme.name}>
                          {line?.label ?? theme.name}
                          {line?.version
                            ? ` ${shortVersion(line.version)}`
                            : ""}
                          {theme.isDefault ? labels.defaultSuffix : ""}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
            {!canWrite ? (
              <Text variant="meta" tone="muted" data-slot="design-read-only">
                {readOnly ? labels.themeReadOnly : labels.themeNotEditing}
              </Text>
            ) : null}
            <Text variant="meta" tone="muted">
              {labels.themeHost}
            </Text>
          </>
        )}
      </div>
    </section>
  );
}
