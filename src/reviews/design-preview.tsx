/**
 * DG-552: the Preview tab of a design proposal in Reviews: every design of the proposal as it
 * would be once published, drawn the way its own page draws it, then on real work the reader may
 * open. An approver sees what they approve, for a new design as much as for a changed one. A
 * draft's own preview (`design-draft-preview.tsx`) draws the same with `DesignsDrawn`.
 *
 * Every picture draws with the proposed theme and its pictures, never the app's tokens or the
 * published theme's. A sample is drawn by the renderer its type really uses: the slide renderer,
 * the print layout and the figure renderer.
 */
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  Badge,
  Button,
  SegmentedField,
  Skeleton,
  StatePanel,
  Text,
  cn,
} from "@elabs-ai/components-ui";
import type { TemplateManifest } from "../../server/managed/story-template.mjs";
import { ContentArtworkContext } from "../catalog/content-artwork";
import { DesignDataProvider, useDesignData } from "../design/design-data";
import type { ArtworkPiece } from "../design/design-fixtures";
import {
  MEMBER_WORDS,
  memberVersions,
  packageLabel,
} from "../design/design-model";
import { documentLookOf, storyModelOf } from "../design/design-source";
import { DocumentLookPreview } from "../design/document-look";
import { PreviewSlide } from "../design/story-design-editor";
import { ThemePreview } from "../design/theme-preview";
import { drawUnder } from "../history/compare/template-compare";
import {
  firstPages,
  type FirstPage,
} from "../home/create/preview/document-page";
import { useSize } from "../home/create/preview/picture";
import { usePreviewVisible } from "../home/use-preview-visible";
import { isAbort } from "../managed/client";
import { coverLogoArt } from "../managed/document-export/designs/cover-logo";
import { coverLogoSetting } from "../managed/document-export/designs/zones";
import { printDesignOf } from "../managed/document-export/load-print-design";
import {
  FigureDisplayContext,
  READING_DISPLAY,
} from "../managed/figures/figure-display";
import { convertedChartMap } from "../managed/converted-charts";
import type {
  ConvertedChart,
  DesignPreview,
  DesignPreviewDesign,
  DesignPreviewSample,
} from "../managed/guards";
import { managedClient } from "../managed/store";
import { storyArtworkUrl } from "../managed/story-artwork";
import {
  FigureCardPicture,
  SlideCardPicture,
} from "../managed/studio-scene-render";
import { templatePreviewResolve } from "../managed/template-preview-model";
import { toHash } from "../routes/use-hash";
import type { EffectiveTheme } from "../spec/theme-resolution.mjs";
import { slideIconText, useIcons } from "../story-editor/slides-pane";
import { setDesignName } from "../story-player/compare/template-pin";
import { schemeAttributes } from "../themes/app-theme";
import { contentThemeRoot } from "../themes/content-root.mjs";
import { ContentThemeScope } from "../themes/content-theme-context";
import {
  DESIGN_IMPACT_LABELS,
  DESIGN_PREVIEW_LABELS as LABELS,
  followerRoute,
  sampleVariables,
} from "./design-impact-model";
import type { DesignPreviewLoad } from "./use-design-preview";

type Scheme = "light" | "dark";

/** How many of a story's slides, and of a document's pages, a sample shows. */
const SAMPLE_SLIDES = 3;
const SAMPLE_PAGES = 2;

/** The sentences a draft's preview says in its own words. */
type PreviewWords = {
  [K in keyof typeof LABELS]: (typeof LABELS)[K] extends string ? K : never;
}[keyof typeof LABELS];

const GRID =
  "grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-4";
const FRAME = "relative overflow-hidden rounded-sm border border-border";

/** Mounts its children once its place nears the viewport, and keeps them. */
function Near({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const { ref, visible } = usePreviewVisible();
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (visible) setSeen(true);
  }, [visible]);
  return (
    <div ref={ref} className={cn("min-w-0", seen ? null : className)}>
      {seen ? children : null}
    </div>
  );
}

/** A sample's text as it was read, with the converted charts it places (DG-557). */
interface SampleText {
  text: string | null;
  charts?: ConvertedChart[] | undefined;
  failed: boolean;
}

/** A sample's stored text, read once; null until then. */
function useSampleText(sample: DesignPreviewSample): SampleText {
  const { documentId, publicationId, revisionId } = sample;
  const [state, setState] = useState<SampleText>({
    text: null,
    failed: false,
  });
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setState({ text: null, failed: false });
    const client = managedClient();
    (publicationId
      ? client
          .getPublicationSnapshot(publicationId, signal)
          .then((read) => read.snapshot.root)
      : client.getRevision(documentId, revisionId, signal)
    ).then(
      (read) => {
        if (!signal.aborted)
          setState({
            text: read.yaml,
            charts: read.convertedCharts,
            failed: false,
          });
      },
      (error: unknown) => {
        if (!signal.aborted && !isAbort(error))
          setState({ text: null, failed: true });
      },
    );
    return () => controller.abort();
  }, [documentId, publicationId, revisionId]);
  return state;
}

function SampleNote({ children }: { children: ReactNode }) {
  return (
    <Text variant="meta" tone="muted" data-slot="design-preview-note">
      {children}
    </Text>
  );
}

function Waiting({ count, className }: { count: number; className: string }) {
  return (
    <div role="status" aria-label={LABELS.sampleLoading} className={GRID}>
      {Array.from({ length: count }, (_, index) => (
        <Skeleton key={index} className={cn("w-full rounded-sm", className)} />
      ))}
    </div>
  );
}

interface SampleProps {
  design: DesignPreviewDesign;
  theme: EffectiveTheme;
  sample: DesignPreviewSample;
  scheme: Scheme;
}

const NO_TREE = { slides: [] };

/** A story's first slides, compiled and drawn under the proposed design. */
function StorySlides({ design, theme, text }: SampleProps & { text: string }) {
  const manifest = design.manifest as unknown as TemplateManifest;
  const slides = useMemo(() => {
    try {
      // An example names another design, or none: here it is drawn as if it named this one.
      return drawUnder(setDesignName(text, "template", design.name), {
        manifest,
        contract: design.contract ?? {},
      });
    } catch {
      return null;
    }
  }, [text, manifest, design.contract, design.name]);
  const shown = useMemo(() => slides?.slice(0, SAMPLE_SLIDES) ?? [], [slides]);
  const compilation = useMemo(
    () =>
      ({
        tree: shown.length
          ? { slides: shown.map((one) => one.deck.slide) }
          : NO_TREE,
      }) as Parameters<typeof useIcons>[0],
    [shown],
  );
  const icons = useIcons(compilation, manifest);
  const options = useMemo(
    () => ({
      resolve: (ref: string) => templatePreviewResolve(ref, theme),
      icon: (ref: string) => slideIconText(ref, manifest),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- icons: the cache grew
    [theme, manifest, icons],
  );
  if (!slides?.length) return <SampleNote>{LABELS.sampleFailed}</SampleNote>;
  return (
    <>
      <ul className={GRID}>
        {shown.map((one) => (
          <li key={one.key} className="flex min-w-0 flex-col gap-1.5">
            <div
              className={cn(FRAME, "aspect-video")}
              data-slot="design-preview-slide"
            >
              <SlideCardPicture
                slide={one.deck}
                template={manifest}
                contentTheme={theme}
                options={options}
              />
            </div>
            <span
              className="truncate text-caption text-muted-foreground"
              title={one.title ?? undefined}
            >
              {one.title}
            </span>
          </li>
        ))}
      </ul>
      {slides.length > shown.length ? (
        <SampleNote>
          {LABELS.firstSlides(shown.length, slides.length)}
        </SampleNote>
      ) : null}
    </>
  );
}

/** One laid-out page in a shadow root of its own, as wide as its box. */
function PagePicture({ page }: { page: FirstPage }) {
  const [frame, room] = useSize<HTMLDivElement>();
  const sheet = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = sheet.current;
    if (!host) return;
    const inner = document.createElement("div");
    inner.attachShadow({ mode: "open" }).append(...page.nodes);
    host.replaceChildren(inner);
  }, [page]);
  return (
    <div
      ref={frame}
      inert
      className={cn(FRAME, "bg-white")}
      style={{ aspectRatio: `${page.width} / ${page.height}` }}
      data-slot="design-preview-page"
    >
      <div
        ref={sheet}
        className="absolute top-0 left-0 origin-top-left"
        style={{
          width: page.width,
          height: page.height,
          transform: `scale(${page.width ? room.width / page.width : 0})`,
        }}
      />
    </div>
  );
}

/** A document's first pages, laid out by its own PDF path under the proposed design. */
function DocumentPages({
  design,
  theme,
  sample,
  text,
  charts,
}: SampleProps & { text: string; charts: ConvertedChart[] | undefined }) {
  const [pages, setPages] = useState<FirstPage[] | "failed" | null>(null);
  const { publicationId, revisionId, title } = sample;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setPages(null);
    firstPages(text, title, signal, SAMPLE_PAGES, {
      design: printDesignOf(
        design.name,
        { manifest: design.manifest, logo: coverLogoSetting(design.manifest) },
        theme,
      ),
      images: publicationId
        ? { kind: "publication", publicationId }
        : { kind: "document", revisionId },
      convertedCharts: convertedChartMap(charts),
    }).then(
      (laidOut) => {
        if (!signal.aborted) setPages(laidOut);
      },
      () => {
        if (!signal.aborted) setPages("failed");
      },
    );
    return () => controller.abort();
  }, [design, theme, text, charts, title, publicationId, revisionId]);
  if (pages === "failed") return <SampleNote>{LABELS.sampleFailed}</SampleNote>;
  if (!pages)
    return <Waiting count={SAMPLE_PAGES} className="aspect-210/297" />;
  return (
    <ul className={GRID}>
      {pages.map((page, index) => (
        <li key={index}>
          <PagePicture page={page} />
        </li>
      ))}
    </ul>
  );
}

/** A diagram or illustration, drawn by the figure renderer under the proposed theme. */
function Figure({ sample, scheme }: Pick<SampleProps, "sample" | "scheme">) {
  const frame = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const host = frame.current;
    if (!host) return;
    const check = () =>
      setFailed(host.querySelector('[data-thumbnail="sketch"]') !== null);
    const observer = new MutationObserver(check);
    observer.observe(host, {
      subtree: true,
      childList: true,
      attributeFilter: ["data-thumbnail"],
    });
    check();
    return () => observer.disconnect();
  }, []);
  const display = useMemo(
    () => ({ ...READING_DISPLAY, theme: scheme }),
    [scheme],
  );
  const { documentId, publicationId, revisionId } = sample;
  const part = useMemo(
    () => ({ documentId, revisionId, publicationId }),
    [documentId, revisionId, publicationId],
  );
  return (
    <>
      <div
        ref={frame}
        role="img"
        aria-label={LABELS.picture(
          sample.title || DESIGN_IMPACT_LABELS.untitled,
          DESIGN_IMPACT_LABELS[scheme],
        )}
        className={cn(FRAME, "aspect-video", failed && "hidden")}
        data-slot="design-preview-figure"
      >
        <FigureDisplayContext.Provider value={display}>
          <FigureCardPicture part={part} lens="technical" />
        </FigureDisplayContext.Provider>
      </div>
      {failed ? <SampleNote>{LABELS.sampleFailed}</SampleNote> : null}
    </>
  );
}

function TextSample(props: SampleProps) {
  const { text, charts, failed } = useSampleText(props.sample);
  const story = props.design.kind === "story-template";
  if (failed) return <SampleNote>{LABELS.sampleUnread}</SampleNote>;
  if (text === null)
    return (
      <Waiting
        count={story ? SAMPLE_SLIDES : SAMPLE_PAGES}
        className={story ? "aspect-video" : "aspect-210/297"}
      />
    );
  return story ? (
    <StorySlides {...props} text={text} />
  ) : (
    <DocumentPages {...props} text={text} charts={charts} />
  );
}

function Sample(props: SampleProps) {
  const { design, sample } = props;
  const title = sample.title || DESIGN_IMPACT_LABELS.untitled;
  return (
    <li
      className="flex min-w-0 flex-col gap-2"
      data-slot="design-preview-sample"
      data-document={sample.documentId}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium" title={title}>
          {title}
        </span>
        <Badge variant="secondary" className="shrink-0">
          {sample.follows ? LABELS.follows : LABELS.example}
        </Badge>
        <Button asChild variant="ghost" size="sm" className="shrink-0">
          <a
            href={toHash(followerRoute(sample.kind, sample.documentId))}
            aria-label={DESIGN_IMPACT_LABELS.openItem(title)}
          >
            {DESIGN_IMPACT_LABELS.open}
          </a>
        </Button>
      </div>
      <Near className={design.kind === "theme" ? "aspect-video" : "h-40"}>
        {design.kind === "theme" ? (
          <Figure {...props} />
        ) : (
          <TextSample {...props} />
        )}
      </Near>
    </li>
  );
}

/** A design drawn as its own page in the Design area draws it. */
function DesignDrawing({ design, theme, scheme }: Omit<SampleProps, "sample">) {
  const variables = useMemo(
    () =>
      sampleVariables(
        Object.entries(contentThemeRoot(scheme, theme).style).map(
          ([name, value]) => [name, String(value)] as const,
        ),
      ),
    [scheme, theme],
  );
  if (design.kind === "theme")
    return (
      <div style={variables as CSSProperties}>
        <ThemePreview scheme={scheme} />
      </div>
    );
  if (design.kind === "document-design") {
    const logos = (
      design.manifest.overrides as
        { logos?: Record<string, unknown> } | undefined
    )?.logos;
    return (
      <DocumentLookPreview
        look={documentLookOf(design.manifest)}
        variables={variables}
        logos={{
          primary: coverLogoArt(logos?.primary, theme.logos.primary),
          inverse: coverLogoArt(logos?.inverse, theme.logos.inverse),
        }}
      />
    );
  }
  const model = storyModelOf(design.manifest);
  return (
    <ul className={GRID} aria-label={LABELS.layouts}>
      {model.layouts.map((layout) => (
        <li key={layout.name} className="flex min-w-0 flex-col gap-1.5">
          <PreviewSlide model={model} layout={layout} variables={variables} />
          <span className="text-caption text-muted-foreground">
            {layout.title}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The proposed theme's own pictures, as the design drawings look a picture up. */
function themePictures(theme: EffectiveTheme): ArtworkPiece[] {
  return Object.entries(theme.artwork).map(([slug, piece]) => ({
    id: slug,
    label:
      typeof (piece as { label?: unknown } | null)?.label === "string"
        ? (piece as { label: string }).label
        : slug,
    // A picture the theme retires draws nothing, never the published theme's.
    src: storyArtworkUrl(`design/${slug}`, theme) ?? "",
    kind: "Line art",
  }));
}

function DesignSection({ design, theme, scheme }: Omit<SampleProps, "sample">) {
  const data = useDesignData();
  const own = useMemo(
    () => ({ ...data, artwork: themePictures(theme) }),
    [data, theme],
  );
  const change =
    design.change === "unchanged"
      ? LABELS.unchanged
      : LABELS.standalone[design.change];
  const id = `design-preview-${design.documentId}`;
  return (
    <section
      aria-labelledby={id}
      data-slot="design-preview-design"
      data-kind={design.kind}
      data-design={design.name}
      data-change={design.change}
      className="flex min-w-0 flex-col gap-3 border-t border-rule pt-4"
    >
      <div className="flex min-w-0 flex-col">
        <h3 id={id} className="min-w-0 break-words text-subtitle">
          {typeof design.manifest.title === "string" && design.manifest.title
            ? design.manifest.title
            : packageLabel({ name: design.name, label: null })}
        </h3>
        <Text variant="meta" tone="muted">
          {[
            MEMBER_WORDS.kind[design.kind],
            memberVersions(design.previousVersion, design.version),
            change,
          ]
            .filter(Boolean)
            .join(" · ")}
        </Text>
      </div>
      <DesignDataProvider value={own}>
        <ContentArtworkContext.Provider value={theme.artwork}>
          <ContentThemeScope theme={theme} scheme={scheme}>
            <div
              {...schemeAttributes(scheme)}
              className="contents"
              data-slot="design-preview-scheme"
            >
              <Near className="h-60">
                <DesignDrawing design={design} theme={theme} scheme={scheme} />
              </Near>
            </div>
            {design.samples.length ? (
              <div className="flex min-w-0 flex-col gap-3">
                <h4 className="text-meta font-medium">
                  {LABELS.onWork[design.kind]}
                </h4>
                {design.kind === "document-design" && scheme === "dark" ? (
                  <SampleNote>{LABELS.paper}</SampleNote>
                ) : null}
                <ul
                  className={
                    design.kind === "theme" ? GRID : "flex flex-col gap-5"
                  }
                >
                  {design.samples.map((sample) => (
                    <Sample
                      key={sample.documentId}
                      design={design}
                      theme={theme}
                      sample={sample}
                      scheme={scheme}
                    />
                  ))}
                </ul>
              </div>
            ) : (
              <SampleNote>{LABELS.noSamples[design.kind]}</SampleNote>
            )}
          </ContentThemeScope>
        </ContentArtworkContext.Provider>
      </DesignDataProvider>
    </section>
  );
}

/**
 * DG-608 (C6): one sample drawn under one theme and scheme, as a proposal's preview draws it; the
 * system editor's samples panel puts a draft's and a publication's side by side.
 */
export function ThemedSampleFigure({
  sample,
  theme,
  scheme,
}: {
  sample: DesignPreviewSample;
  theme: EffectiveTheme;
  scheme: Scheme;
}) {
  const data = useDesignData();
  const own = useMemo(
    () => ({ ...data, artwork: themePictures(theme) }),
    [data, theme],
  );
  return (
    <DesignDataProvider value={own}>
      <ContentArtworkContext.Provider value={theme.artwork}>
        <ContentThemeScope theme={theme} scheme={scheme}>
          <div {...schemeAttributes(scheme)} className="contents">
            <Near className="aspect-video">
              <Figure sample={sample} scheme={scheme} />
            </Near>
          </div>
        </ContentThemeScope>
      </ContentArtworkContext.Provider>
    </DesignDataProvider>
  );
}

/** Designs before they are published: each as its own page draws it, then on real work. */
export function DesignsDrawn({
  preview,
  intro,
}: {
  preview: Pick<DesignPreview, "designs" | "themes" | "omitted">;
  intro: string;
}) {
  const [scheme, setScheme] = useState<Scheme>("light");
  const themes = useMemo(
    () => new Map(preview.themes.map((one) => [one.id, one.theme])),
    [preview],
  );
  return (
    <div
      data-slot="design-preview"
      data-scheme={scheme}
      className="flex min-w-0 flex-col gap-4"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <Text variant="meta" tone="muted" className="min-w-0">
          {intro}
        </Text>
        <SegmentedField
          label={LABELS.scheme}
          className="[&>label]:sr-only"
          value={scheme}
          onValueChange={(value) => setScheme(value as Scheme)}
          options={[
            { value: "light", label: DESIGN_IMPACT_LABELS.light },
            { value: "dark", label: DESIGN_IMPACT_LABELS.dark },
          ]}
        />
      </div>
      {preview.designs.map((design) => (
        <DesignSection
          key={design.documentId}
          design={design}
          theme={themes.get(design.theme)!}
          scheme={scheme}
        />
      ))}
      {preview.omitted > 0 ? (
        <SampleNote>{LABELS.omitted(preview.omitted)}</SampleNote>
      ) : null}
    </div>
  );
}

/** Why there is no preview to draw (yet). `words` says what differs from a proposal's. */
export function PreviewMissing({
  load,
  words: own = {},
  onRetry,
}: {
  load: Exclude<DesignPreviewLoad, { status: "ready" }>;
  words?: Partial<Record<PreviewWords, string>>;
  onRetry: () => void;
}) {
  const say = { ...LABELS, ...own };
  if (load.status === "loading")
    return (
      <div data-slot="design-preview-loading">
        <StatePanel kind="loading" size="sm" title={say.loading} />
      </div>
    );
  const words = {
    restricted: [say.restrictedTitle, say.restrictedBody],
    decided: [say.decidedTitle, say.decidedBody],
    unreadable: [say.unreadableTitle, say.unreadableBody],
    capacity: [LABELS.capacityTitle, LABELS.capacityBody],
    failed: [LABELS.failed, load.status === "failed" ? load.message : ""],
  }[load.status];
  const again = load.status === "capacity" || load.status === "failed";
  return (
    <div data-slot={`design-preview-${load.status}`}>
      <StatePanel
        // A proposal that is decided, or not this person's to read, is no fault of anything.
        kind={
          load.status === "restricted" || load.status === "decided"
            ? undefined
            : "error"
        }
        size="sm"
        title={words[0]!}
        description={words[1]}
        actions={
          again ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onRetry}
            >
              {LABELS.retry}
            </Button>
          ) : undefined
        }
      />
    </div>
  );
}

/** The tab: the preview, or why there is none. */
export default function DesignPreviewTab({
  load,
  onRetry,
}: {
  load: DesignPreviewLoad;
  onRetry: () => void;
}) {
  return load.status === "ready" ? (
    <DesignsDrawn preview={load.preview} intro={LABELS.intro} />
  ) : (
    <PreviewMissing load={load} onRetry={onRetry} />
  );
}
