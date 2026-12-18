/**
 * DG-160: the right side of the reference picker: what the chosen part looks like and how it
 * will be embedded. A diagram or component is drawn as the document would draw its figure
 * (`DiagramFigure`, through the same authorized reads: the author read first, the publication
 * when that is refused); a document shows its first lines; a catalog entry its card. Under the
 * preview, the embed form: figure (lens, caption), story (whole or a step), element (a node),
 * include (whole or a section). Steps, nodes and sections come from the same fragment source
 * the source completion uses. DG-261: a project file is shown as its card or its name, as the
 * document will show it (`ProjectEmbed`). DG-258: a product file as its card, its icon or its
 * name (`ProductEmbed`). DG-224: on a slide (`slide`), a diagram's form is how it appears there
 * (`SlideAppearanceField`), and the preview draws it in the chosen lens. DG-224 (S23): a story is
 * embedded as a section of it (its default route without a choice) or as one scene, both chosen
 * from the story's own source (`storyOutline`); the preview draws the part as a document does
 * (`StoryPart`). DG-540: a whiteboard gets a page of its own (`whiteboard-scope.tsx`, loaded
 * when a board is chosen): "Show in document" and the scope's controls, then the preview.
 */
import {
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatePanel,
  ToggleGroup,
  ToggleGroupItem,
  cn,
} from "@elabs-ai/components-ui";
import { Maximize2 } from "lucide-react";
import {
  Suspense,
  lazy,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { DocumentationMarkdown } from "../../documentation/documentation-markdown";
import {
  createFragmentSource,
  type FragmentItem,
} from "../authoring/fragments";
import type { EmbedEntry } from "../document-embeds";
import type { DocumentKind } from "../guards";
import { CatalogCard } from "../figures/catalog-card";
import { ChartFigure } from "../figures/chart-figure";
import { DiagramFigure, figureRequest } from "../figures/diagram-figure";
import { FigureLightbox } from "../figures/figure-lightbox-dialog";
import { usePartContent } from "../figures/part-content";
import { ProductEmbed } from "../figures/product-embed";
import { ProjectEmbed } from "../figures/project-embed";
import { StoryPart } from "../figures/story-part";
import { readDocumentOrPublished } from "../published-read";
import { managedClient } from "../store";
import { formsFor, type EmbedForm, type PartPick } from "./model";
import { SlideAppearanceField } from "./slide-appearance";
import { previewScenes, storyOutline } from "./story-forms";

/** DG-540: the whiteboard page and a board's picture, loaded only when a board is chosen. */
const WhiteboardScope = lazy(() => import("./whiteboard-scope"));
const WhiteboardFigureSheet = lazy(
  () => import("../figures/whiteboard-figure-sheet"),
);

export const PREVIEW_LABELS = {
  loading: "Loading the part…",
  unavailable: "This part cannot be shown.",
  embedAs: "Embed as",
  figure: "Figure",
  story: "Story",
  element: "Element card",
  include: "Included document",
  catalog: "Catalog card",
  project: "Project",
  product: "Product",
  /** DG-554: a saved chart, placed whole. */
  "chart-asset": "Chart",
  /** DG-540: a whiteboard, whole or one part of it (its own page). */
  whiteboard: "Whiteboard",
  show: "Show",
  card: "Card",
  icon: "Icon",
  name: "Name",
  lens: "Lens",
  technical: "Technical",
  visual: "Visual",
  caption: "Caption",
  captionHint: "Shown under the figure; nothing is shown when empty.",
  step: "Step",
  wholeStory: "The whole story",
  node: "Element",
  chooseNode: "Choose an element",
  section: "Section",
  wholeDocument: "The whole document",
  firstLines: "First lines",
  /** DG-285 (RS-24): how a drawn figure is shown, and the larger view. */
  previewSize: "Preview size",
  fit: "Fit",
  actual: "100%",
  expand: "Expand preview",
  /** DG-224: a diagram on a slide (its form is shown alone, as "How it appears"). */
  slide: "On the slide",
  /** DG-224 (S23): a story's scene or section. */
  scene: "Scene",
  chooseScene: "Choose a scene",
  defaultRoute: "The story's default route",
  /** DG-540: a board's preview that did not load (Insert stays possible). */
  previewFailed: "This preview could not be loaded.",
  tryAgain: "Try again",
} as const;

/** DG-285 (RS-24): a drawn figure fitted whole into the preview, or at its own size. */
export type PreviewZoom = "fit" | "actual";

/**
 * The figure's picture, fitted (never cropped: at most the preview's height, its width kept in
 * proportion) or at its natural size (the preview scrolls).
 */
const ZOOM_CLASS: Readonly<Record<PreviewZoom, string>> = {
  fit: "[&_[data-slot=document-figure]_img]:max-h-[var(--pick-preview-fit)] [&_[data-slot=document-figure]_img]:w-auto [&_[data-slot=document-figure]_img]:object-contain",
  actual:
    "[&_[data-slot=document-figure]_img]:max-w-none [&_[data-slot=framed-picture-window]]:max-w-none",
};

/** The preview box's padding (`p-3`) on each side, in CSS pixels. */
const BOX_PADDING = 12;

/** The fitted picture's height: the preview box's inner height, as the box resizes. */
function useFitHeight() {
  // A callback ref: the box mounts only once something is chosen, after the first render.
  const [element, box] = useState<HTMLDivElement | null>(null);
  const [height, setHeight] = useState<number | null>(null);
  useEffect(() => {
    if (!element || typeof ResizeObserver === "undefined") return;
    const measure = () =>
      setHeight(Math.max(0, element.clientHeight - 2 * BOX_PADDING));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return { box, height };
}

const FIRST_LINES = 1500;

/** A workspace part as read for its preview (also the settings window's, DG-177). */
export interface Loaded {
  part: {
    documentId: string;
    revisionId: string;
    publicationId: string | null;
  };
  state: "published" | "draft";
  kind: DocumentKind;
  /** DG-177: the part's own title, as read. */
  title: string;
  /** DG-195: the folder it lives in, for the block editor's header. */
  folderId: string | null;
  /** DG-574: the document, story or whiteboard a chart belongs to. */
  parentDocumentId: string | null;
  /** The document's text (a document, story or whiteboard pick only). */
  text?: string;
}

/** The kinds whose text the preview reads: a document's first lines, a story's parts, a board. */
function readsText(kind: DocumentKind): boolean {
  return kind === "doc" || kind === "story" || kind === "whiteboard";
}

export function useLoadedPart(pick: PartPick | null): {
  status: "idle" | "loading" | "ready" | "failed";
  loaded?: Loaded;
  /** Reads the part again (DG-540: a board preview's "Try again"). */
  retry: () => void;
} {
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{
    key: string;
    status: "loading" | "ready" | "failed";
    loaded?: Loaded;
  }>();
  const key =
    pick && pick.source === "ws" ? `${pick.documentId}#${attempt}` : null;
  const documentId = pick && pick.source === "ws" ? pick.documentId : null;
  useEffect(() => {
    if (!key || !documentId) return;
    const controller = new AbortController();
    setAnswer({ key, status: "loading" });
    const client = managedClient();
    void (async () => {
      try {
        const read = await readDocumentOrPublished(
          client,
          documentId,
          controller.signal,
        );
        let loaded: Loaded;
        if (read.source === "head") {
          const { document } = read;
          loaded = {
            part: {
              documentId: document.id,
              revisionId: document.headRevisionId,
              publicationId: document.publicationId,
            },
            state: document.publicationId ? "published" : "draft",
            kind: document.kind,
            title: document.title,
            folderId: document.folderId,
            parentDocumentId: document.parentDocumentId ?? null,
          };
          if (readsText(document.kind))
            loaded.text = (
              await client.getRevision(
                document.id,
                document.headRevisionId,
                controller.signal,
              )
            ).yaml;
        } else {
          const { published } = read;
          loaded = {
            part: {
              documentId: published.document.id,
              revisionId: published.snapshot.root.revisionId,
              publicationId: published.publication.id,
            },
            state: "published",
            kind: published.document.kind,
            title: published.document.title,
            folderId: published.document.folderId,
            // Whoever may edit the parent gets the author read above.
            parentDocumentId: null,
          };
          if (readsText(published.document.kind))
            loaded.text = published.snapshot.root.yaml;
        }
        if (!controller.signal.aborted)
          setAnswer({ key, status: "ready", loaded });
      } catch {
        if (!controller.signal.aborted) setAnswer({ key, status: "failed" });
      }
    })();
    return () => controller.abort();
  }, [key, documentId]);
  const retry = () => setAttempt((count) => count + 1);
  if (!key) return { status: "idle", retry };
  if (!answer || answer.key !== key) return { status: "loading", retry };
  return { status: answer.status, loaded: answer.loaded, retry };
}

/** DG-261: the entry a project embed draws from, as the document will. */
function projectEntryFor(
  loaded: Loaded,
  pick: PartPick,
  show: "card" | "name",
): EmbedEntry {
  return {
    offset: 0,
    directive: "project",
    state: loaded.state,
    target: { title: pick.title, kind: "project", changedSinceApproval: false },
    part: loaded.part,
    attributes: show === "name" ? { show } : {},
  };
}

/** DG-258: the entry a product embed draws from, as the document will. */
function productEntryFor(
  loaded: Loaded,
  pick: PartPick,
  show: "card" | "icon" | "name",
): EmbedEntry {
  return {
    offset: 0,
    directive: "product",
    state: loaded.state,
    target: { title: pick.title, kind: "product", changedSinceApproval: false },
    part: loaded.part,
    attributes: show === "card" ? {} : { show },
  };
}

/** DG-554: the entry a placed chart draws from, as the document will (its head revision). */
function chartEntryFor(loaded: Loaded, pick: PartPick): EmbedEntry {
  return {
    offset: 0,
    directive: "chart-asset",
    state: loaded.state,
    target: { title: pick.title, kind: "chart", changedSinceApproval: false },
    part: loaded.part,
    attributes: {},
  };
}

/** DG-554: the chart a pick places, drawn as the document will. */
function ChartPreview({ entry }: { entry: EmbedEntry }) {
  const target = useRef<HTMLDivElement>(null);
  const state = usePartContent(entry.part ?? null, target);
  return <ChartFigure entry={entry} state={state} target={target} />;
}

/** DG-224 (S23): the entry a story part draws from, as the document will. */
export function storyEntryFor(
  loaded: Loaded,
  form: Extract<EmbedForm, { form: "scene" | "section" }>,
): EmbedEntry {
  return {
    offset: 0,
    directive: form.form,
    state: loaded.state,
    part: loaded.part,
    scenes: previewScenes(storyOutline(loaded.text), form, loaded.part),
  };
}

/** The directive entry a figure component draws from (the preview is always internal). */
function entryFor(loaded: Loaded, pick: PartPick, form: EmbedForm): EmbedEntry {
  const directive =
    form.form === "story"
      ? "story"
      : form.form === "element"
        ? "element"
        : "diagram";
  return {
    offset: 0,
    directive,
    state: loaded.state,
    target: {
      title: pick.title,
      kind: loaded.kind === "component" ? "component" : "diagram",
      changedSinceApproval: false,
    },
    part: loaded.part,
    attributes: {
      ...((form.form === "figure" || form.form === "slide") &&
      form.lens === "visual"
        ? { lens: "visual" as const }
        : {}),
      ...(form.form === "figure" && form.caption
        ? { caption: form.caption }
        : {}),
      ...(form.form === "story" && form.step ? { step: form.step } : {}),
      ...(form.form === "element" ? { node: form.node } : {}),
    },
  };
}

export function useFragments(
  pick: PartPick | null,
  attr: "step" | "node" | "section" | null,
) {
  const source = useMemo(() => createFragmentSource(managedClient()), []);
  const [items, setItems] = useState<{
    key: string;
    items: FragmentItem[];
  } | null>(null);
  const key =
    pick && pick.source === "ws" && attr ? `${pick.documentId}:${attr}` : null;
  useEffect(() => {
    if (!key || !pick || pick.source !== "ws" || !attr) return;
    const controller = new AbortController();
    void source
      .items(pick.documentId, attr, controller.signal)
      .then((found) => {
        if (!controller.signal.aborted) setItems({ key, items: found });
      });
    return () => controller.abort();
  }, [key, pick, attr, source]);
  return items && items.key === key ? items.items : [];
}

export function PickPreview({
  pick,
  form,
  onForm,
  formless = false,
  slide = false,
}: {
  pick: PartPick | null;
  form: EmbedForm;
  onForm: (form: EmbedForm) => void;
  /** DG-260: the preview alone, without the embed form (a choose-only picker embeds nothing). */
  formless?: boolean;
  /** DG-224: the part goes on a slide: a diagram offers how it appears there. */
  slide?: boolean;
}) {
  const loaded = useLoadedPart(pick);
  const attr =
    form.form === "story"
      ? "step"
      : form.form === "element"
        ? "node"
        : form.form === "include"
          ? "section"
          : null;
  const fragments = useFragments(pick, attr);
  const storyText =
    loaded.status === "ready" && loaded.loaded?.kind === "story"
      ? loaded.loaded.text
      : undefined;
  const outline = useMemo(() => storyOutline(storyText), [storyText]);
  const id = useId();
  const [zoom, setZoom] = useState<PreviewZoom>("fit");
  const [expanded, setExpanded] = useState(false);
  const fit = useFitHeight();
  if (!pick) return null;
  const forms = formsFor(pick, { slide });
  const t = PREVIEW_LABELS;
  // DG-285: a diagram's figure can be fitted, shown at its size, or expanded.
  const figureEntry =
    pick.source === "ws" &&
    loaded.status === "ready" &&
    loaded.loaded &&
    loaded.loaded.kind !== "doc" &&
    loaded.loaded.kind !== "project" &&
    loaded.loaded.kind !== "product" &&
    loaded.loaded.kind !== "story" &&
    loaded.loaded.kind !== "whiteboard"
      ? entryFor(loaded.loaded, pick, form)
      : null;
  const request = figureEntry ? figureRequest(figureEntry) : null;
  const title = figureEntry?.target?.title ?? pick.title;
  const fitStyle: CSSProperties | undefined =
    fit.height === null
      ? undefined
      : ({ "--pick-preview-fit": `${fit.height}px` } as CSSProperties);
  const board =
    pick.source === "ws" &&
    loaded.status === "ready" &&
    loaded.loaded?.kind === "whiteboard"
      ? loaded.loaded
      : null;
  // DG-540: a board to place gets its own page: "Show in document", its controls, the preview.
  if (board && !formless && form.form === "whiteboard")
    return (
      <Suspense fallback={<StatePanel kind="loading" title={t.loading} />}>
        <WhiteboardScope
          text={board.text ?? ""}
          title={pick.title || board.title}
          boardId={board.part.documentId}
          publicationId={board.part.publicationId}
          scope={form.scope}
          onScope={(scope) =>
            onForm(
              scope ? { form: "whiteboard", scope } : { form: "whiteboard" },
            )
          }
        />
      </Suspense>
    );
  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-4"
      data-slot="reference-preview"
    >
      {request ? (
        <div
          className="flex flex-wrap items-center justify-end gap-2"
          data-slot="reference-preview-controls"
        >
          <ToggleGroup
            type="single"
            size="sm"
            variant="segmented"
            aria-label={t.previewSize}
            value={zoom}
            onValueChange={(value) => {
              if (value) setZoom(value as PreviewZoom);
            }}
          >
            <ToggleGroupItem value="fit">{t.fit}</ToggleGroupItem>
            <ToggleGroupItem value="actual">{t.actual}</ToggleGroupItem>
          </ToggleGroup>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setExpanded(true)}
            data-slot="reference-preview-expand"
          >
            <Maximize2 aria-hidden="true" />
            {t.expand}
          </Button>
        </div>
      ) : null}
      {request && expanded ? (
        // The lightbox the Web presentation's figures expand into, over the picker: Escape or
        // its close button returns to the picker, and focus to Expand preview.
        <FigureLightbox
          slides={[{ title, picture: { kind: "figure", request, alt: title } }]}
          start={0}
          onSelect={() => undefined}
          onClose={() => setExpanded(false)}
        />
      ) : null}
      <div
        ref={fit.box}
        className={cn(
          "min-h-0 flex-1 overflow-auto rounded-md border border-border bg-surface p-3",
          request && "md:min-h-60",
          request && ZOOM_CLASS[zoom],
        )}
        data-zoom={request ? zoom : undefined}
        style={fitStyle}
      >
        {pick.source === "catalog" ? (
          <CatalogCard
            entry={{
              offset: 0,
              directive: "catalog",
              state: "catalog",
              reference: pick.ref,
            }}
          />
        ) : loaded.status === "loading" || loaded.status === "idle" ? (
          <StatePanel kind="loading" title={t.loading} />
        ) : (loaded.status === "failed" || !loaded.loaded) &&
          pick.kind === "whiteboard" ? (
          // DG-540: a board's preview failed; Insert places the whole board all the same.
          <div
            className="flex flex-col items-start gap-2"
            data-slot="whiteboard-preview-failed"
          >
            <p className="m-0 text-muted-foreground">{t.previewFailed}</p>
            {/* A labelled control that is not the accent: the gray plate. */}
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={loaded.retry}
            >
              {t.tryAgain}
            </Button>
          </div>
        ) : loaded.status === "failed" || !loaded.loaded ? (
          <StatePanel kind="empty" title={t.unavailable} />
        ) : loaded.loaded.kind === "doc" ? (
          <div className="prose-sm">
            <DocumentationMarkdown
              text={(loaded.loaded.text ?? "").slice(0, FIRST_LINES)}
            />
          </div>
        ) : loaded.loaded.kind === "project" ? (
          <ProjectEmbed
            entry={projectEntryFor(
              loaded.loaded,
              pick,
              form.form === "project" ? form.show : "card",
            )}
          />
        ) : loaded.loaded.kind === "story" ? (
          form.form === "scene" || form.form === "section" ? (
            <StoryPart entry={storyEntryFor(loaded.loaded, form)} />
          ) : null
        ) : loaded.loaded.kind === "whiteboard" ? (
          <Suspense fallback={<StatePanel kind="loading" title={t.loading} />}>
            <WhiteboardFigureSheet
              text={loaded.loaded.text ?? ""}
              scope={null}
              boardId={loaded.loaded.part.documentId}
              publicationId={loaded.loaded.part.publicationId}
              label={pick.title}
              invalid={<StatePanel kind="empty" title={t.unavailable} />}
              removed={null}
            />
          </Suspense>
        ) : loaded.loaded.kind === "chart" ? (
          <ChartPreview entry={chartEntryFor(loaded.loaded, pick)} />
        ) : loaded.loaded.kind === "product" ? (
          <ProductEmbed
            entry={productEntryFor(
              loaded.loaded,
              pick,
              form.form === "product" ? form.show : "card",
            )}
          />
        ) : (
          <DiagramFigure entry={entryFor(loaded.loaded, pick, form)} />
        )}
      </div>
      {!formless &&
      form.form !== "whiteboard" &&
      (forms.length > 1 || forms[0] !== "catalog") ? (
        <div className="flex flex-col gap-3" data-slot="reference-form">
          {forms.length > 1 ? (
            <div className="flex flex-col gap-1">
              <Label id={`${id}-form`}>{t.embedAs}</Label>
              <ToggleGroup
                type="single"
                size="sm"
                variant="segmented"
                className="self-start"
                aria-labelledby={`${id}-form`}
                value={form.form}
                onValueChange={(value) => {
                  if (!value) return;
                  if (value === "figure")
                    onForm({ form: "figure", lens: "technical" });
                  else if (value === "story") onForm({ form: "story" });
                  else if (value === "element")
                    onForm({ form: "element", node: "" });
                  else if (value === "include") onForm({ form: "include" });
                  else if (value === "project")
                    onForm({ form: "project", show: "card" });
                  else if (value === "product")
                    onForm({ form: "product", show: "card" });
                  else if (value === "scene")
                    onForm({ form: "scene", scene: "" });
                  else if (value === "section") onForm({ form: "section" });
                }}
              >
                {forms.map((name) => (
                  <ToggleGroupItem key={name} value={name} data-form={name}>
                    {t[name]}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          ) : null}
          {form.form === "slide" ? (
            <SlideAppearanceField
              form={form}
              onForm={onForm}
              part={
                loaded.status === "ready" && loaded.loaded
                  ? loaded.loaded.part
                  : null
              }
            />
          ) : null}
          {form.form === "figure" ? (
            <>
              <div className="flex flex-col gap-1">
                <Label id={`${id}-lens`}>{t.lens}</Label>
                <ToggleGroup
                  type="single"
                  size="sm"
                  variant="segmented"
                  className="self-start"
                  aria-labelledby={`${id}-lens`}
                  value={form.lens}
                  onValueChange={(value) => {
                    if (value === "technical" || value === "visual")
                      onForm({ ...form, lens: value });
                  }}
                >
                  <ToggleGroupItem value="technical">
                    {t.technical}
                  </ToggleGroupItem>
                  <ToggleGroupItem value="visual">{t.visual}</ToggleGroupItem>
                </ToggleGroup>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor={`${id}-caption`}>{t.caption}</Label>
                <Input
                  id={`${id}-caption`}
                  value={form.caption ?? ""}
                  placeholder={pick.title}
                  onChange={(event) =>
                    onForm({ ...form, caption: event.target.value })
                  }
                />
              </div>
            </>
          ) : null}
          {form.form === "project" ? (
            <div className="flex flex-col gap-1">
              <Label id={`${id}-show`}>{t.show}</Label>
              <ToggleGroup
                type="single"
                size="sm"
                variant="segmented"
                className="self-start"
                aria-labelledby={`${id}-show`}
                value={form.show}
                onValueChange={(value) => {
                  if (value === "card" || value === "name")
                    onForm({ form: "project", show: value });
                }}
              >
                <ToggleGroupItem value="card">{t.card}</ToggleGroupItem>
                <ToggleGroupItem value="name">{t.name}</ToggleGroupItem>
              </ToggleGroup>
            </div>
          ) : null}
          {form.form === "product" ? (
            <div className="flex flex-col gap-1">
              <Label id={`${id}-show`}>{t.show}</Label>
              <ToggleGroup
                type="single"
                size="sm"
                variant="segmented"
                className="self-start"
                aria-labelledby={`${id}-show`}
                value={form.show}
                onValueChange={(value) => {
                  if (value === "card" || value === "icon" || value === "name")
                    onForm({ form: "product", show: value });
                }}
              >
                <ToggleGroupItem value="card">{t.card}</ToggleGroupItem>
                <ToggleGroupItem value="icon">{t.icon}</ToggleGroupItem>
                <ToggleGroupItem value="name">{t.name}</ToggleGroupItem>
              </ToggleGroup>
            </div>
          ) : null}
          {form.form === "story" ? (
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-step`}>{t.step}</Label>
              <Select
                value={form.step ?? "__whole"}
                onValueChange={(value) =>
                  onForm({
                    form: "story",
                    ...(value === "__whole" ? {} : { step: value }),
                  })
                }
              >
                <SelectTrigger id={`${id}-step`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__whole">{t.wholeStory}</SelectItem>
                  {fragments.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.title
                        ? `${item.title} (${item.value})`
                        : item.value}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          {form.form === "element" ? (
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-node`}>{t.node}</Label>
              <Select
                value={form.node}
                onValueChange={(value) =>
                  onForm({ form: "element", node: value })
                }
              >
                <SelectTrigger id={`${id}-node`} className="w-full">
                  <SelectValue placeholder={t.chooseNode} />
                </SelectTrigger>
                <SelectContent>
                  {fragments.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.title
                        ? `${item.title} (${item.value})`
                        : item.value}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          {form.form === "scene" ? (
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-scene`}>{t.scene}</Label>
              <Select
                value={form.scene}
                onValueChange={(value) =>
                  onForm({ form: "scene", scene: value })
                }
              >
                <SelectTrigger id={`${id}-scene`} className="w-full">
                  <SelectValue placeholder={t.chooseScene} />
                </SelectTrigger>
                <SelectContent>
                  {outline.scenes.map((scene) => (
                    <SelectItem key={scene.id} value={scene.id}>
                      {scene.title ? `${scene.title} (${scene.id})` : scene.id}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          {form.form === "section" ? (
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-story-section`}>{t.section}</Label>
              <Select
                value={form.section ?? "__route"}
                onValueChange={(value) =>
                  onForm({
                    form: "section",
                    ...(value === "__route" ? {} : { section: value }),
                  })
                }
              >
                <SelectTrigger id={`${id}-story-section`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__route">{t.defaultRoute}</SelectItem>
                  {outline.sections.map((section) => (
                    <SelectItem key={section.id} value={section.id}>
                      {section.title
                        ? `${section.title} (${section.id})`
                        : section.id}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          {form.form === "include" ? (
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-section`}>{t.section}</Label>
              <Select
                value={form.section ?? "__whole"}
                onValueChange={(value) =>
                  onForm({
                    form: "include",
                    ...(value === "__whole" ? {} : { section: value }),
                  })
                }
              >
                <SelectTrigger id={`${id}-section`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__whole">{t.wholeDocument}</SelectItem>
                  {fragments.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.title
                        ? `${item.title} (${item.value})`
                        : item.value}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
