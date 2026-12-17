/**
 * DG-228 D4: a story's slides under two template versions, on DG-214's compare chrome: the two
 * versions as pills, the views as tabs (Side by side, Overlay, Changed only), changed slides
 * marked with the Visual tab's badges. The slides are drawn in the browser (DG-226's thumbnails
 * exist only for a live publication): each source of the story (its own slides, and each linked
 * section's) compiles under its own pair of versions, so a story whose sources pin different
 * versions compares every slide under the version that slide follows. `template-slide-diff.ts`
 * decides which slides changed. Reads only.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Badge,
  Button,
  StatePanel,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Text,
} from "@elabs-ai/components-ui";
import { compilePresentation } from "../../../server/managed/story-compile.mjs";
import {
  parseTemplate,
  type TemplateManifest,
} from "../../../server/managed/story-template.mjs";
import { shortVersion } from "../../design/design-model";
import { isAbort, managedErrorMessage } from "../../managed/client";
import { managedClient } from "../../managed/store";
import { COMPARE_BADGE } from "./compare-marks";
import {
  deckSlides,
  type DeckSlide,
} from "../../story-player/slide/slide-deck";
import {
  slideMarkup,
  slideTitle,
  SlideView,
} from "../../story-player/slide/slide-view";
import {
  changedCount,
  layoutFingerprint,
  sharedFingerprint,
  templateSlideDiff,
  type SlideChange,
  type SlideDiffRow,
  type VersionSlide,
} from "../../story-player/compare/template-slide-diff";
import {
  packagePin,
  pinnedVersion,
  setTemplateVersion,
} from "../../story-player/compare/template-pin";

export const TEMPLATE_COMPARE_LABELS = {
  views: "Views of the comparison",
  sideBySide: "Side by side",
  overlay: "Overlay",
  changedOnly: "Changed only",
  loading: "Drawing the slides under both versions…",
  failed: "The slides could not be drawn",
  version: (side: string, version: string) => `${side} · ${version}`,
  before: "Before",
  after: "After",
  summary: (changed: number, total: number) =>
    total === 1
      ? changed === 0
        ? "No slide changed."
        : "The slide changed."
      : changed === 0
        ? `No slide changed among ${total}.`
        : `${changed} of ${total} slides changed.`,
  noChanges: "No slide changed.",
  /**
   * DG-329 P44: the empty "Changed only" view of a story of one source, whose summary above has
   * just said nothing changed: the way to the slides, not the summary again.
   */
  showAll: "Side by side shows every slide.",
  noSlides: "This source has no slides.",
  notDrawn: "Not drawn under this version.",
  slide: (number: number | null, title: string | null) =>
    [number === null ? null : `Slide ${number}`, title]
      .filter(Boolean)
      .join(" · ") || "A slide",
  change: {
    changed: "Changed",
    added: "Added",
    removed: "Removed",
    unchanged: "Unchanged",
  } satisfies Record<SlideChange, string>,
  overlayOf: (before: string, after: string) =>
    `${shortVersion(after)} drawn over ${shortVersion(before)}`,
} as const;

export type TemplateCompareView = "side" | "overlay" | "changed";

/** One template publication, as a pill names it. */
export interface TemplateVersionSide {
  version: string;
  publicationId: string;
}

/** One source of the story compared under its own two versions. */
export interface TemplateComparePart {
  /** Stable key; never shown. */
  key: string;
  /** What people call the source ("This story", a shared section's title). */
  label: string;
  /** The source's story text. */
  text: string;
  before: TemplateVersionSide;
  after: TemplateVersionSide;
}

export interface LoadedTemplateVersion {
  manifest: TemplateManifest;
  contract: Record<string, unknown>;
}

/** How a template version is read; the harness supplies its own. */
export interface TemplateCompareLoader {
  template(
    side: TemplateVersionSide,
    signal: AbortSignal,
  ): Promise<LoadedTemplateVersion>;
}

/** The hosted server: the publication's contract and its manifest text. */
export const hostedTemplateCompareLoader: TemplateCompareLoader = {
  async template(side, signal) {
    const client = managedClient();
    const [contract, snapshot] = await Promise.all([
      client.getTemplatePublicationContract(side.publicationId, signal),
      client.getPublicationSnapshot(side.publicationId, signal),
    ]);
    const parsed = parseTemplate(snapshot.snapshot.root.yaml);
    if (!parsed.manifest) throw new Error(TEMPLATE_COMPARE_LABELS.failed);
    return { manifest: parsed.manifest, contract: contract.contract };
  },
};

interface DrawnSlide extends VersionSlide {
  deck: DeckSlide;
}
interface DrawnPart {
  part: TemplateComparePart;
  before: TemplateManifest;
  after: TemplateManifest;
  rows: (SlideDiffRow & {
    before: DrawnSlide | null;
    after: DrawnSlide | null;
  })[];
}

/**
 * The source's presented slides under one version, with what decides their look. A source that
 * pins another version is drawn as if it pinned this one: compiled with its own pin against this
 * version's contract, the compiler refuses the pin (L-001) and draws the components without the
 * contract (no ratios, part titles or icons), which differs from the pinned draw on every slide
 * that has a component.
 */
export function drawUnder(
  text: string,
  version: LoadedTemplateVersion,
): DrawnSlide[] {
  const pinned = pinnedVersion(text);
  // DG-547: a theme package pin names neither side's own version, so it gives way to it.
  const source =
    packagePin(text) === null &&
    (pinned === null || pinned === version.manifest.version)
      ? text
      : setTemplateVersion(text, version.manifest.version);
  // DG-329: the compared versions are the design the story follows, so a story naming none is
  // drawn with them, as its save compiles it. A story naming one is unchanged by the flag.
  const compiled = compilePresentation(source, version.contract, undefined, {
    defaultTemplate: true,
  });
  return deckSlides(compiled.tree ?? { slides: [] }, version.manifest).map(
    (deck) => ({
      deck,
      key: deck.id ?? `#${deck.index}`,
      number: deck.position + 1,
      title: slideTitle(deck.slide),
      markup: slideMarkup(deck, version.manifest),
      layout: layoutFingerprint(version.manifest, deck.slide.layout),
    }),
  );
}

/** Every part drawn under both its versions, or why it could not be. */
function useDrawnParts(
  parts: readonly TemplateComparePart[],
  loader: TemplateCompareLoader,
):
  | { status: "loading" }
  | { status: "failed"; message: string }
  | { status: "ready"; parts: DrawnPart[] } {
  const key = parts
    .map(
      (p) =>
        `${p.key}:${p.before.publicationId}:${p.after.publicationId}:${p.text.length}`,
    )
    .join("|");
  const [state, setState] = useState<{
    key: string;
    value:
      | { status: "failed"; message: string }
      | { status: "ready"; parts: DrawnPart[] };
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const cache = new Map<string, Promise<LoadedTemplateVersion>>();
    const read = (side: TemplateVersionSide) => {
      if (!cache.has(side.publicationId))
        cache.set(side.publicationId, loader.template(side, controller.signal));
      return cache.get(side.publicationId)!;
    };
    Promise.all(
      parts.map(async (part): Promise<DrawnPart> => {
        const [before, after] = await Promise.all([
          read(part.before),
          read(part.after),
        ]);
        const older = drawUnder(part.text, before);
        const newer = drawUnder(part.text, after);
        const rows = templateSlideDiff(
          {
            version: part.before.version,
            shared: sharedFingerprint(before.manifest),
            slides: older,
          },
          {
            version: part.after.version,
            shared: sharedFingerprint(after.manifest),
            slides: newer,
          },
        ) as DrawnPart["rows"];
        return {
          part,
          before: before.manifest,
          after: after.manifest,
          rows,
        };
      }),
    ).then(
      (drawn) => setState({ key, value: { status: "ready", parts: drawn } }),
      (error: unknown) => {
        if (controller.signal.aborted || isAbort(error)) return;
        setState({
          key,
          value: { status: "failed", message: managedErrorMessage(error) },
        });
      },
    );
    return () => controller.abort();
    // `key` names the parts; a new array with the same parts draws nothing again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, loader]);
  return state?.key === key ? state.value : { status: "loading" };
}

function Pill({ side, version }: { side: string; version: string }) {
  return (
    <div
      data-slot="compare-version"
      data-side={side.toLowerCase()}
      className="flex min-w-0 flex-1 flex-col rounded-md border border-border px-3 py-2"
    >
      <span className="text-meta text-muted-foreground">{side}</span>
      <span className="font-medium">{shortVersion(version)}</span>
    </div>
  );
}

/** A slide row's frame: the compare's colours, added green, changed amber, removed red. */
export const SLIDE_ROW_CLASS =
  "flex min-w-0 flex-col gap-2 rounded-md border border-border p-2 data-[change=added]:border-success data-[change=changed]:border-warning data-[change=removed]:border-destructive";

export function ChangeBadge({ change }: { change: SlideChange }) {
  if (change === "unchanged") return null;
  return (
    <Badge
      data-slot="template-compare-change"
      // The compare's own colours (owner decision 2026-11-07): added green, changed amber,
      // removed red.
      variant={COMPARE_BADGE[change]}
    >
      {TEMPLATE_COMPARE_LABELS.change[change]}
    </Badge>
  );
}

function Thumb({
  slide,
  manifest,
  version,
  name,
  caption = true,
}: {
  slide: DrawnSlide | null;
  manifest: TemplateManifest;
  version: string;
  name: string;
  caption?: boolean;
}) {
  return (
    <figure className="flex min-w-0 flex-col gap-1">
      {caption ? (
        <figcaption className="text-meta text-muted-foreground">
          {shortVersion(version)}
        </figcaption>
      ) : null}
      {slide ? (
        <div className="overflow-hidden rounded-md border border-border">
          <SlideView
            slide={slide.deck}
            manifest={manifest}
            beat={slide.deck.beats}
            mode="render"
            plainHeadings
            label={`${name} · ${shortVersion(version)}`}
          />
        </div>
      ) : (
        <div className="grid aspect-video place-items-center rounded-md border border-dashed border-border p-2">
          <Text variant="meta" tone="muted">
            {TEMPLATE_COMPARE_LABELS.notDrawn}
          </Text>
        </div>
      )}
    </figure>
  );
}

function PartRows({
  drawn,
  view,
  onShowAll,
}: {
  drawn: DrawnPart;
  view: TemplateCompareView;
  /** The story's only source: its empty "Changed only" view offers Side by side instead. */
  onShowAll: (() => void) | null;
}) {
  const { part } = drawn;
  const rows =
    view === "changed"
      ? drawn.rows.filter((row) => row.change !== "unchanged")
      : drawn.rows;
  if (drawn.rows.length === 0)
    return <Text tone="muted">{TEMPLATE_COMPARE_LABELS.noSlides}</Text>;
  if (rows.length === 0)
    return onShowAll ? (
      <Button
        type="button"
        variant="link"
        className="h-auto self-start whitespace-normal p-0 text-left"
        data-slot="template-compare-show-all"
        onClick={onShowAll}
      >
        {TEMPLATE_COMPARE_LABELS.showAll}
      </Button>
    ) : (
      <Text tone="muted">{TEMPLATE_COMPARE_LABELS.noChanges}</Text>
    );
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((row) => {
        const name = TEMPLATE_COMPARE_LABELS.slide(row.number, row.title);
        return (
          <li
            key={row.key}
            data-slot="template-compare-slide"
            data-change={row.change}
            className={SLIDE_ROW_CLASS}
          >
            <div className="flex min-w-0 items-center gap-2">
              <span
                className="min-w-0 flex-1 truncate font-medium"
                title={name}
              >
                {name}
              </span>
              <ChangeBadge change={row.change} />
            </div>
            {view === "overlay" ? (
              <div className="flex max-w-xl flex-col gap-1">
                <Text as="span" variant="meta" tone="muted">
                  {TEMPLATE_COMPARE_LABELS.overlayOf(
                    part.before.version,
                    part.after.version,
                  )}
                </Text>
                <div data-slot="template-compare-overlay" className="relative">
                  <Thumb
                    slide={row.before}
                    manifest={drawn.before}
                    version={part.before.version}
                    name={name}
                    caption={false}
                  />
                  {row.after ? (
                    <div className="absolute inset-0 opacity-50">
                      <Thumb
                        slide={row.after}
                        manifest={drawn.after}
                        version={part.after.version}
                        name={name}
                        caption={false}
                      />
                    </div>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                <Thumb
                  slide={row.before}
                  manifest={drawn.before}
                  version={part.before.version}
                  name={name}
                />
                <Thumb
                  slide={row.after}
                  manifest={drawn.after}
                  version={part.after.version}
                  name={name}
                />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function TemplateCompare({
  parts,
  loader = hostedTemplateCompareLoader,
  initialView = "side",
}: {
  parts: readonly TemplateComparePart[];
  loader?: TemplateCompareLoader;
  initialView?: TemplateCompareView;
}) {
  const drawn = useDrawnParts(parts, loader);
  const [view, setView] = useState<TemplateCompareView>(initialView);
  // P44: the empty view's link leaves the focus on the tab it chose, as a press on that tab would.
  const sideTab = useRef<HTMLButtonElement>(null);
  const showAll = () => {
    setView("side");
    sideTab.current?.focus();
  };
  const totals = useMemo(
    () =>
      drawn.status === "ready"
        ? {
            changed: drawn.parts.reduce((n, p) => n + changedCount(p.rows), 0),
            total: drawn.parts.reduce((n, p) => n + p.rows.length, 0),
          }
        : null,
    [drawn],
  );
  if (drawn.status === "loading")
    return (
      <StatePanel
        kind="loading"
        size="sm"
        title={TEMPLATE_COMPARE_LABELS.loading}
      />
    );
  if (drawn.status === "failed")
    return (
      <StatePanel
        kind="error"
        title={TEMPLATE_COMPARE_LABELS.failed}
        description={drawn.message}
      />
    );
  return (
    <div data-slot="template-compare" className="flex min-w-0 flex-col gap-3">
      {totals ? (
        <Text role="status" data-slot="template-compare-summary">
          {TEMPLATE_COMPARE_LABELS.summary(totals.changed, totals.total)}
        </Text>
      ) : null}
      <Tabs
        value={view}
        onValueChange={(next) => setView(next as TemplateCompareView)}
        className="flex min-w-0 flex-col gap-3"
      >
        <TabsList aria-label={TEMPLATE_COMPARE_LABELS.views}>
          <TabsTrigger ref={sideTab} value="side">
            {TEMPLATE_COMPARE_LABELS.sideBySide}
          </TabsTrigger>
          <TabsTrigger value="overlay">
            {TEMPLATE_COMPARE_LABELS.overlay}
          </TabsTrigger>
          <TabsTrigger value="changed">
            {TEMPLATE_COMPARE_LABELS.changedOnly}
          </TabsTrigger>
        </TabsList>
        {(["side", "overlay", "changed"] as const).map((tab) => (
          <TabsContent key={tab} value={tab} className="flex flex-col gap-4">
            {drawn.parts.map((part) => (
              <section
                key={part.part.key}
                data-slot="template-compare-part"
                aria-label={part.part.label}
                className="flex min-w-0 flex-col gap-2"
              >
                {drawn.parts.length > 1 ? (
                  <h3 className="truncate font-medium" title={part.part.label}>
                    {part.part.label}
                  </h3>
                ) : null}
                <div className="flex gap-2">
                  <Pill
                    side={TEMPLATE_COMPARE_LABELS.before}
                    version={part.part.before.version}
                  />
                  <Pill
                    side={TEMPLATE_COMPARE_LABELS.after}
                    version={part.part.after.version}
                  />
                </div>
                {tab === view ? (
                  <PartRows
                    drawn={part}
                    view={tab}
                    onShowAll={drawn.parts.length === 1 ? showAll : null}
                  />
                ) : null}
              </section>
            ))}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
