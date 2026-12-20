/**
 * DG-329: the shape of Properties › Design and Theme before they arrive: the block as it will stand,
 * row for row, from what the text already says. In the eager graph with nothing heavy, for it also
 * stands in while the panels' code loads, so the window has one shape from its first frame.
 */
import type { ReactNode } from "react";
import { ExternalLink, GitCompare, Info } from "lucide-react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Label,
  Select,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Text,
  ToggleGroup,
  ToggleGroupItem,
  cn,
} from "@elabs-ai/components-ui";
import { shortVersion } from "../design/short-version.mjs";
import { documentChosenDesign } from "../../server/managed/document-kinds.mjs";
import { storyFrontMatter } from "../../server/managed/story-envelope.mjs";
import {
  designPin,
  diagramTheme,
  namedDesign,
  packagePin,
} from "../story-player/compare/template-pin";
import { lastDesignCount } from "./design-count";
import { NEWEST_HEADING_ROW, NEWEST_SHOWN } from "./newest-changes";
import {
  DESIGN_PROPERTIES_LABELS,
  type DesignSection,
} from "./design-properties-labels";

/** One height for the controls of the Versions row: the segmented control's own. */
export const CONTROL_ROW_HEIGHT = "h-control-lg";

/** One row of the line, its text class giving the height, with its bar. */
function LineBar({ bar }: { bar: string }) {
  return (
    <span className="relative block text-body">
      {"\u00a0"}
      <Skeleton className={cn("absolute inset-y-0.5 start-0", bar)} />
    </span>
  );
}

/**
 * A shape as large as what it stands for, whatever the width: the real thing, unseen, under a bar.
 * `data-edge-stand-in`: the body's edge is set by its words, not by the taller bar (`more-below.ts`).
 */
function SameSize({ children }: { children: ReactNode }) {
  return (
    <div data-edge-stand-in className="relative">
      <div className="invisible">{children}</div>
      <Skeleton className="absolute inset-0" />
    </div>
  );
}

/** Whether a document's own front matter or kind chooses its design, by name; null: neither. */
export function chosenByFront(text: string): string | null {
  try {
    const front = storyFrontMatter(text);
    return front ? documentChosenDesign(front.document.toJS()) : null;
  } catch {
    return null;
  }
}

/**
 * The loading shape: the block as it will stand, row for row, from what the text already says: is a
 * design named, is it pinned, may the person write. Words that cannot change are shown; the rest
 * are bars. So the window keeps its size when the read arrives (a pin's list of what changed, which
 * only the read knows, is the exception). Whether Switch design is offered comes from the count the
 * last read kept; before any read, several.
 */
export function DesignBlockLoading({
  section,
  named,
  pinned,
  inPackage = false,
  chosenByKind,
  canWrite,
  readOnlyNote,
  hideChoice = false,
}: {
  section: DesignSection;
  named: string | null;
  pinned: string | null;
  /** DG-611: the design cards choose and name the design: no picker, no default or read-only note. */
  hideChoice?: boolean | undefined;
  /** DG-547: `pinned` is a version of the design's theme package, not of the design. */
  inPackage?: boolean | undefined;
  chosenByKind?: boolean | undefined;
  canWrite: boolean;
  readOnlyNote?: string | null | undefined;
}) {
  const labels = DESIGN_PROPERTIES_LABELS;
  const seen = lastDesignCount(section);
  const offerSwitch =
    !hideChoice && canWrite && (named === null || seen === null || seen > 1);
  const defaulted = named === null && !chosenByKind && !hideChoice;
  const shownPin = pinned
    ? inPackage
      ? labels.package(pinned)
      : shortVersion(pinned)
    : null;
  // A story following latest can show what changed; a pin can be compared with the latest.
  const compares = named !== null && (section === "story" || pinned !== null);
  return (
    <div
      data-slot="story-template-source"
      data-design-state="loading"
      aria-busy="true"
      className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3"
    >
      <span className="sr-only" role="status">
        {labels.loading}
      </span>
      <div aria-hidden="true" className="contents">
        <div className="grid items-start gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
          <span className="block overflow-hidden rounded-sm border border-border">
            <Skeleton className="aspect-video w-full rounded-none" />
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <div>
              {/* With the cards above, the line holds no design name: one row. */}
              {hideChoice ? null : <LineBar bar="w-5/6" />}
              <LineBar bar="w-1/2" />
              {/* A phone's narrow column breaks a pinned line once more. */}
              {pinned ? (
                <span className="sm:hidden">
                  <LineBar bar="w-1/3" />
                </span>
              ) : null}
              {/* Without the design's name the line is shorter, and still breaks once on a phone. */}
              {hideChoice && (named || section === "document") ? (
                <span className="sm:hidden">
                  <LineBar bar="w-1/4" />
                </span>
              ) : null}
              {/* An unnamed story's line breaks once on a phone as well. A named story has that row
                  from the bar above already: a second one drew the window 20 px taller than its read. */}
              {hideChoice && section === "story" && !named ? (
                <span className="sm:hidden">
                  <LineBar bar="w-1/3" />
                </span>
              ) : null}
            </div>
            {chosenByKind ? (
              <Text variant="meta" tone="muted">
                {labels.chosenByKind}
              </Text>
            ) : null}
          </div>
        </div>
        {defaulted ? (
          <SameSize>
            <Alert variant="info">
              <Info aria-hidden="true" />
              <AlertTitle>{labels.usesDefaultTitle}</AlertTitle>
              <AlertDescription>{labels.usesDefault(section)}</AlertDescription>
            </Alert>
          </SameSize>
        ) : null}
        {/* What changed since the pin: its heading's row and the newest row, which is all it shows
            however far behind the pin is (P23). */}
        {pinned ? (
          <div className="flex flex-col gap-1">
            {/* Its heading and its rows each stand under a bar of their own: the edge of a
                window that ends in words then finds them where the read will put its lines. */}
            <SameSize>
              <div className={NEWEST_HEADING_ROW}>
                <span className="text-meta font-medium">{"\u00a0"}</span>
              </div>
            </SameSize>
            <SameSize>
              <div
                className={cn(
                  "flex flex-col",
                  section === "story" ? "gap-1" : "gap-1.5",
                )}
              >
                {Array.from({ length: NEWEST_SHOWN }, (_, index) => (
                  <span
                    key={index}
                    className={cn(
                      "flex items-center text-meta",
                      section === "document" && "min-h-6",
                    )}
                  >
                    {"\u00a0"}
                  </span>
                ))}
              </div>
            </SameSize>
          </div>
        ) : null}
        {!canWrite && readOnlyNote && !hideChoice ? (
          <Text variant="meta" tone="muted">
            {readOnlyNote}
          </Text>
        ) : null}
        {canWrite && named ? (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-end gap-2">
              <div className="flex flex-col items-start gap-1.5">
                <Label>{labels.versions}</Label>
                <SameSize>
                  <ToggleGroup type="single" variant="segmented" size="sm">
                    <ToggleGroupItem value="latest">
                      {labels.follow}
                    </ToggleGroupItem>
                    <ToggleGroupItem value="pinned">
                      {labels.pin(shownPin ?? "1.0")}
                    </ToggleGroupItem>
                  </ToggleGroup>
                </SameSize>
              </div>
              {/* Switch version: a pin has versions to choose from. */}
              {pinned ? (
                <SameSize>
                  {/* Without a value it would show no label, and be too narrow to wrap as it will. */}
                  <Select disabled value={pinned}>
                    <SelectTrigger
                      tabIndex={-1}
                      className={cn(
                        CONTROL_ROW_HEIGHT,
                        "w-auto [&>svg]:shrink-0",
                      )}
                    >
                      <SelectValue>{labels.switchVersion}</SelectValue>
                    </SelectTrigger>
                  </Select>
                </SameSize>
              ) : null}
            </div>
            <Text variant="meta" tone="muted">
              {shownPin
                ? labels.pinHint(section, shownPin)
                : labels.followHint(section)}
            </Text>
          </div>
        ) : null}
        {offerSwitch ? (
          <div className="flex flex-col gap-1.5">
            <Label>{named ? labels.switchDesign : labels.chooseDesign}</Label>
            <Skeleton className="h-control w-full" />
            {named ? (
              <Text variant="meta" tone="muted">
                {labels.switchHint(section, Boolean(pinned))}
              </Text>
            ) : null}
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {compares && section === "story" && !pinned ? (
            // "See what changed in 1.4": only the read knows the version.
            <Skeleton className="h-control-sm w-48" />
          ) : compares ? (
            <SameSize>
              <Button type="button" variant="outline" size="sm" tabIndex={-1}>
                <GitCompare aria-hidden="true" />
                {labels.compare}
              </Button>
            </SameSize>
          ) : null}
          <SameSize>
            <Button type="button" variant="outline" size="sm" tabIndex={-1}>
              <ExternalLink aria-hidden="true" />
              {labels.open}
            </Button>
          </SameSize>
        </div>
      </div>
    </div>
  );
}

/** A diagram's Theme block before the themes are read: its rows, from the text. */
export function ThemeBlockLoading({
  named,
  canWrite,
  readOnly,
  hideChoice = false,
}: {
  named: string | null;
  canWrite: boolean;
  readOnly: boolean;
  /** DG-611: the theme cards choose: no picker skeleton. */
  hideChoice?: boolean | undefined;
}) {
  const labels = DESIGN_PROPERTIES_LABELS;
  return (
    <>
      <span className="sr-only" role="status">
        {labels.loading}
      </span>
      <div aria-hidden="true" className="contents">
        <LineBar bar="w-2/3" />
        {named ? null : (
          <SameSize>
            <Alert variant="info">
              <Info aria-hidden="true" />
              <AlertTitle>{labels.usesDefaultTheme}</AlertTitle>
              <AlertDescription>{labels.usesDefaultThemeNote}</AlertDescription>
            </Alert>
          </SameSize>
        )}
        {hideChoice && canWrite ? null : canWrite ? (
          <div className="flex flex-col gap-1.5">
            <Label>{named ? labels.switchTheme : labels.chooseTheme}</Label>
            <Skeleton className="h-control w-full" />
          </div>
        ) : (
          <Text variant="meta" tone="muted">
            {readOnly ? labels.themeReadOnly : labels.themeNotEditing}
          </Text>
        )}
        <Text variant="meta" tone="muted">
          {labels.themeHost}
        </Text>
      </div>
    </>
  );
}

/**
 * The panel's shape while its code loads: its heading and block, in their final place, drawn from
 * the text as the panel itself will draw them. A story's shared sections take their rows when the
 * code arrives: reading them is the panel's.
 */
export function PropertiesPanelLoading({
  kind,
  text,
  readOnly,
  editing,
  hideChoice = false,
}: {
  kind: "story" | "doc" | "diagram";
  text: string;
  readOnly: boolean;
  editing: boolean;
  /** DG-611: the design cards above choose: the reduced shape of the block. */
  hideChoice?: boolean | undefined;
}) {
  const labels = DESIGN_PROPERTIES_LABELS;
  const canWrite = editing && !readOnly;
  if (kind === "diagram")
    return (
      <section className="flex min-w-0 flex-col gap-2">
        <h3 className="text-body font-medium">{labels.themeHeading}</h3>
        <div
          data-design-state="loading"
          aria-busy="true"
          className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3"
        >
          <ThemeBlockLoading
            named={diagramTheme(text)}
            canWrite={canWrite}
            readOnly={readOnly}
            hideChoice={hideChoice}
          />
        </div>
      </section>
    );
  const section = kind === "story" ? "story" : "document";
  const named = namedDesign(text, kind === "story" ? "template" : "design");
  const inPackage = packagePin(text) !== null;
  const pinned =
    packagePin(text) ??
    designPin(text, kind === "story" ? "template" : "design");
  const note = readOnly ? labels.readOnly(section) : labels.notEditing;
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h3 className="text-body font-medium">{labels.heading}</h3>
      {kind === "story" ? (
        <ul className="flex flex-col gap-2">
          <li className="flex min-w-0 flex-col">
            <DesignBlockLoading
              section="story"
              named={named}
              pinned={named ? pinned : null}
              inPackage={inPackage}
              canWrite={canWrite}
              readOnlyNote={note}
              hideChoice={hideChoice}
            />
          </li>
          {named ? (
            <li>
              <Text variant="meta" tone="muted">
                {labels.pages}
              </Text>
            </li>
          ) : null}
        </ul>
      ) : (
        <DesignBlockLoading
          section="document"
          named={named}
          pinned={pinned}
          inPackage={inPackage}
          chosenByKind={!named && chosenByFront(text) !== null}
          canWrite={canWrite}
          readOnlyNote={note}
          hideChoice={hideChoice}
        />
      )}
    </section>
  );
}
