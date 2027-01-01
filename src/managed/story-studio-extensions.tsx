/**
 * The story studio as the hosted app shows it: the shell (`StoryStudio`) with its parts plugged in
 * over the hosted server's reads. Every part is the studio's own, built and reviewed in
 * `src/story-studio/`; this module only gives each one its data.
 *
 * - The chooser (`StudioChooser`): the template's layouts, the workspace's assets
 *   (`studioAssetFinder`) and the shared sections the person may read (`story-section-library.ts`).
 * - The Scene tab: `sectionStudio` around `withConnectionPanel(scenePanel(...))`; an asset the
 *   session manifest answers with a placeholder shows as restricted, never with its content.
 * - The Readiness tab or, on a phone, its sheet behind a toolbar button (`readinessPanel`,
 *   `StudioReadinessSheet`). No Routes tab: routes are built on the map (DG-413 milestone 7).
 * - The Validation tab: the shell's list under why the last save was refused and which slides are
 *   unfinished. The studio's own model is read without the template, so those two come from here.
 *
 * Nothing here decides permission. Each read is a permissioned route; the manifest and the
 * readiness report answer an author's view of the head revision, and refuse anyone else alike.
 */
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  StatePanel,
  toast,
  ToolbarButton,
} from "@elabs-ai/components-ui";
import { ClipboardCheck, TriangleAlert } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import {
  isUnfinishedFinding,
  unfinishedSentence,
} from "../../server/managed/story-save-problems.mjs";
import { layoutDisplayName } from "../story-editor/layout-name";
import type { StoryTemplateState } from "../story-editor/template-load";
import { isPlaceholder, type StoryManifest } from "../story-player/manifest";
import { fetchStoryManifest } from "../story-player/page/manifest-client";
import {
  withConnectionPanel,
  type ConnectionMotion,
} from "../story-studio/connection-panel";
import type {
  SceneAccess,
  StudioContext,
  StudioExtensions,
  StudioIssue,
  StudioPanel,
} from "../story-studio/extensions";
import {
  readinessPanel,
  StudioReadinessSheet,
  type ReadinessPanelOptions,
} from "../story-studio/readiness-panel";
import { scenePanel } from "../story-studio/scene-panel";
import {
  incompleteSectionIssues,
  sectionStudio,
} from "../story-studio/section-studio";
import {
  StoryStudio,
  STUDIO_LABELS,
  ValidationPanel,
} from "../story-studio/story-studio";
import {
  StudioChooser,
  useStudioChooser,
  type ChooserAsset,
  type ChooserLayout,
} from "../story-studio/studio-chooser";
import { layoutSketchOf } from "../story-studio/layout-sketch";
import { readStudio, restrictedIds } from "../story-studio/studio-model";
import { studioActions } from "../story-studio/studio-store";
import { STUDIO_TOAST_POSITION } from "../story-studio/studio-toast";
import { managedPath } from "../state/managed-path";
import {
  managedEditing,
  useManagedEditing,
} from "./editing/use-managed-editing";
import type { RefusedProblem } from "./guards";
import { READINESS_LABELS } from "./story-readiness-model";
import {
  createHostedSectionLibrary,
  documentHref,
  studioAssetFinder,
  parseWorkspaceRef,
} from "./story-section-library";
import { managedClient } from "./store";
import {
  liveSceneThumbnails,
  useLiveSlides,
  type LiveSlides,
} from "./studio-scene-render";
import { studioSceneThumbnail } from "./studio-scene-thumbnail";

export const HOSTED_STUDIO_LABELS = {
  /** The card's flag on a slide with an empty required area. */
  needsContent: "Needs content",
  refusedTitle: "This change is not saved",
  unfinishedTitle: (n: number) =>
    n === 1 ? "A stop needs content" : "Stops that need content",
  unfinishedWhy: (n: number) =>
    `The story keeps saving. Until ${n === 1 ? "it is" : "these are"} filled it cannot be approved or published, and readers keep any version already published.`,
  loadingSource: "Reading the shared section…",
  openStop: "Open stop",
  openSection: "Open section",
  openLabel: (sentence: string) => `Open: ${sentence}`,
  accessUnchecked: "Could not check access",
  accessUncheckedWhy:
    "A stop you cannot read may look ordinary here until you open it.",
  accessRetry: "Try again",
} as const;

const MANIFEST_WAIT_MS = 400;

interface Contract {
  layouts?: readonly {
    id: string;
    main?: string | null;
    regions?: readonly {
      name: string;
      type?: string;
    }[];
  }[];
  kinds?: readonly { id: string; defaultLayout?: string }[];
}

/**
 * A heading lands in a layout's title region or else its main region; a layout with neither would
 * refuse it. There the chooser's title goes into the first text region, or nowhere without one.
 */
function titleRegionOf(layout: {
  main?: string | null;
  regions?: readonly { name: string; type?: string }[];
}): Pick<ChooserLayout, "titleRegion"> {
  const regions = layout.regions ?? [];
  if (layout.main || regions.some((region) => region.name === "title"))
    return {};
  return {
    titleRegion:
      regions.find((region) => region.type === "inline")?.name ?? null,
  };
}

/**
 * What a layout's sketch reads, from the template's manifest: the compiler's contract leaves out
 * where a region sits.
 */
interface SketchManifest {
  canvas?: { width?: number; height?: number };
  layouts?: Readonly<
    Record<
      string,
      {
        surface?: string;
        regions?: Readonly<
          Record<
            string,
            {
              type?: string;
              at?: { x: number; y: number; w: number; h: number };
            }
          >
        >;
      }
    >
  >;
}

/**
 * The layouts a new slide may take, as the chooser lists them: the story kind's own first, because
 * the chooser starts on the first and a slide without a layout would take that one too.
 */
export function chooserLayouts(
  contract: Contract | null,
  text: string,
  manifest: SketchManifest | null = null,
): ChooserLayout[] {
  const layouts = (contract?.layouts ?? []).map((layout) => ({
    name: layout.id,
    title: layoutDisplayName(layout.id),
    ...titleRegionOf(layout),
    sketch: layoutSketchOf(
      Object.entries(manifest?.layouts?.[layout.id]?.regions ?? {}).map(
        ([name, region]) => ({ name, ...region }),
      ),
      manifest?.canvas,
      manifest?.layouts?.[layout.id]?.surface,
    ),
  }));
  const kind = parsePresentation(text).frontMatter?.data?.kind;
  const first = contract?.kinds?.find((k) => k.id === kind)?.defaultLayout;
  return first
    ? [
        ...layouts.filter((l) => l.name === first),
        ...layouts.filter((l) => l.name !== first),
      ]
    : layouts;
}

/** A sentence about a slide, and the slide to open from it (null when it has no id). */
export interface UnfinishedSlide {
  sentence: string;
  sceneId: string | null;
}

/** The slides with an empty required area, by slide id, and each one's sentence. */
/**
 * A linked instance's view while its source is still on its way: "reading", so its card and
 * outline row draw a skeleton title rather than the "(no title)" fallback or "0 stops" (N3).
 */
export function readingWhilePending(
  pending: (link: string) => boolean,
  view: NonNullable<StudioExtensions["linkedSection"]>,
): NonNullable<StudioExtensions["linkedSection"]> {
  return (section, context) =>
    section.link && pending(section.link)
      ? { state: "reading" }
      : view(section, context);
}

export function unfinishedSlidesOf(
  contract: Record<string, unknown> | null,
  text: string,
): { flags: Map<string, StudioIssue[]>; slides: UnfinishedSlide[] } {
  const flags = new Map<string, StudioIssue[]>();
  const slides: UnfinishedSlide[] = [];
  if (!contract) return { flags, slides };
  const { diagnostics } = compilePresentation(text, contract, null, {
    purpose: "save",
  });
  for (const finding of diagnostics) {
    if (!isUnfinishedFinding(finding)) continue;
    const sentence = unfinishedSentence(text, finding);
    if (!slides.some((slide) => slide.sentence === sentence))
      slides.push({ sentence, sceneId: finding.slide ?? null });
    if (finding.slide)
      flags.set(finding.slide, [
        { sentence: HOSTED_STUDIO_LABELS.needsContent, tone: "warning" },
      ]);
  }
  return { flags, slides };
}

/**
 * DG-367: what the connection panel's transition picker reads. The design's list and stage come
 * from the head manifest (null while it cannot be read: the picker then offers every name the
 * engine draws); the story's default is read from the text this page holds, so an edit shows at
 * once.
 */
export function connectionMotionOf(
  manifest: StoryManifest | null,
  text: string,
): ConnectionMotion {
  const defaults = (
    parsePresentation(text).frontMatter?.data as
      { defaults?: { transition?: unknown } } | null | undefined
  )?.defaults;
  return {
    design: manifest?.design ?? null,
    storyTransition:
      typeof defaults?.transition === "string" ? defaults.transition : null,
  };
}

/** The scenes the session manifest answers with a placeholder: the author may not see them. */
export function restrictedScenesOf(
  manifest: StoryManifest | null,
): ReadonlySet<string> {
  return new Set(
    (manifest?.scenes ?? []).filter(isPlaceholder).map((scene) => scene.id),
  );
}

/** The story needs the manifest: it has a part whose source this person may not be able to read. */
export function readsSources(text: string): boolean {
  const story = readStudio(text).story;
  return Boolean(
    story?.sections.some((section) => section.kind === "linked") ||
    story?.scenes.some((scene) => scene.type !== "slide"),
  );
}

/**
 * The head revision's session manifest, read again when a save moves the head. `failed`: the read
 * did not answer, so what this person may read is not known; the server still refuses at each read.
 */
export function useHeadManifest(
  storyId: string,
  revisionId: string | null,
  wanted: boolean,
): { manifest: StoryManifest | null; failed: boolean; retry(): void } {
  const [manifest, setManifest] = useState<StoryManifest | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!wanted || !revisionId) {
      setManifest(null);
      setFailed(false);
      return;
    }
    const controller = new AbortController();
    const wait = setTimeout(() => {
      fetchStoryManifest(storyId, {
        view: "revision-live",
        signal: controller.signal,
      }).then(
        (read) => {
          setManifest(read);
          setFailed(false);
        },
        () => {
          if (controller.signal.aborted) return;
          setManifest(null);
          setFailed(true);
        },
      );
    }, MANIFEST_WAIT_MS);
    return () => {
      clearTimeout(wait);
      controller.abort();
    };
  }, [storyId, revisionId, wanted, attempt]);
  return { manifest, failed, retry };
}

/**
 * The head revision the editor last acknowledged. Not the page's references: their read is 404 for
 * a story with a part this person may not read, and that is the story the manifest has to answer.
 */
function useHeadRevision(path: string): string | null {
  return useManagedEditing((s) =>
    s.documentId !== null && managedPath(s.documentId) === path
      ? (s.loaded?.head.id ?? null)
      : null,
  );
}

interface RefusedSave {
  message: string;
  problems: readonly RefusedProblem[];
}

/** Why the last save of this story was refused, while it stands. */
function useRefusedSave(path: string): RefusedSave | null {
  const status = useManagedEditing((s) =>
    s.status.kind === "invalid" &&
    s.documentId !== null &&
    managedPath(s.documentId) === path
      ? s.status
      : null,
  );
  return useMemo(
    () =>
      status
        ? { message: status.message, problems: status.problems ?? [] }
        : null,
    [status],
  );
}

/** "Open slide", or "Open section" for a shared section's id. */
function openLabelOf(context: StudioContext, sceneId: string): string {
  return context.model.story?.sections.some((s) => s.id === sceneId)
    ? HOSTED_STUDIO_LABELS.openSection
    : HOSTED_STUDIO_LABELS.openStop;
}

/** What is left of a refusal's text after its problems: how many more, and how it comes back. */
function refusalTail({ message, problems }: RefusedSave): string | null {
  const said = problems.map((p) => p.message).join(" ");
  return said && message.startsWith(said)
    ? message.slice(said.length).trim()
    : null;
}

/** A sentence and the slide it names, one action away. */
function ProblemRow({
  context,
  sentence,
  sceneId,
}: {
  context: StudioContext;
  sentence: string;
  sceneId: string | null;
}) {
  return (
    <li className="flex flex-col items-start gap-1">
      <span>{sentence}</span>
      {sceneId ? (
        <Button
          size="sm"
          variant="outline"
          aria-label={HOSTED_STUDIO_LABELS.openLabel(sentence)}
          data-slot="studio-open-problem"
          onClick={() => context.open(sceneId)}
        >
          {openLabelOf(context, sceneId)}
        </Button>
      ) : null}
    </li>
  );
}

/** The Validation tab: why the save was refused, what is unfinished, then the story's own list. */
export function HostedValidation({
  context,
  restricted,
  unfinished,
}: {
  context: StudioContext;
  restricted: ReadonlySet<string>;
  unfinished: readonly UnfinishedSlide[];
}) {
  const refusal = useRefusedSave(context.path);
  const quiet =
    (refusal !== null || unfinished.length > 0) &&
    context.model.diagnostics.length === 0;
  const tail = refusal ? refusalTail(refusal) : null;
  return (
    <div className="flex flex-col gap-3">
      {refusal ? (
        <Alert variant="destructive" data-slot="studio-save-refused">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>{HOSTED_STUDIO_LABELS.refusedTitle}</AlertTitle>
          <AlertDescription className="flex flex-col gap-2">
            {tail !== null ? (
              <>
                <ul className="flex flex-col gap-2">
                  {refusal.problems.map((problem) => (
                    <ProblemRow
                      key={problem.message}
                      context={context}
                      sentence={problem.message}
                      sceneId={problem.sceneId}
                    />
                  ))}
                </ul>
                {tail ? <span>{tail}</span> : null}
              </>
            ) : (
              refusal.message
            )}
          </AlertDescription>
        </Alert>
      ) : null}
      {unfinished.length ? (
        <Alert
          variant="warning"
          data-slot="studio-unfinished"
          // brand-ui's Alert inks its icon with the text; the triangle keeps its amber (N6).
          className="[&>svg]:text-warning-text"
        >
          <TriangleAlert aria-hidden="true" className="text-warning-text" />
          <AlertTitle>
            {HOSTED_STUDIO_LABELS.unfinishedTitle(unfinished.length)}
          </AlertTitle>
          <AlertDescription className="flex flex-col gap-2">
            <ul className="flex flex-col gap-2">
              {unfinished.map(({ sentence, sceneId }) => (
                <ProblemRow
                  key={sentence}
                  context={context}
                  sentence={sentence}
                  sceneId={sceneId}
                />
              ))}
            </ul>
            <span>{HOSTED_STUDIO_LABELS.unfinishedWhy(unfinished.length)}</span>
          </AlertDescription>
        </Alert>
      ) : null}
      {quiet ? null : (
        <ValidationPanel context={context} restricted={restricted} />
      )}
    </div>
  );
}

/**
 * A phone's refused save has no panel to open: a toast that stands until the save goes through,
 * with the slide one tap away. Rendered in the toolbar, so its action has the studio's context.
 */
export function PhoneRefusal({ context }: { context: StudioContext }) {
  const refusal = useRefusedSave(context.path);
  const opens = useRef(context.open);
  opens.current = context.open;
  const id = `studio-refused:${context.path}`;
  const message = refusal?.message ?? null;
  const sceneId = refusal?.problems.find((p) => p.sceneId)?.sceneId ?? null;
  const label = sceneId ? openLabelOf(context, sceneId) : null;
  useEffect(() => {
    if (message === null) return;
    toast.error(HOSTED_STUDIO_LABELS.refusedTitle, {
      id,
      description: message,
      duration: Number.POSITIVE_INFINITY,
      position: STUDIO_TOAST_POSITION,
      ...(sceneId && label
        ? {
            action: {
              label,
              onClick: () => opens.current(sceneId),
            },
          }
        : {}),
    });
  }, [id, message, sceneId, label]);
  return null;
}

/** What this person may read could not be read: said quietly, with the way to ask again. */
export function AccessUnchecked({
  retry,
  phone,
}: {
  retry(): void;
  phone: boolean;
}) {
  return (
    <span
      role="status"
      className="flex items-center gap-1 text-meta text-muted-foreground"
      data-slot="studio-access-unchecked"
      title={HOSTED_STUDIO_LABELS.accessUncheckedWhy}
    >
      <span className={phone ? "sr-only" : undefined}>
        {HOSTED_STUDIO_LABELS.accessUnchecked}
      </span>
      <Button
        size="sm"
        variant="ghost"
        aria-label={`${HOSTED_STUDIO_LABELS.accessUnchecked}. ${HOSTED_STUDIO_LABELS.accessRetry}`}
        data-slot="studio-access-retry"
        onClick={retry}
      >
        {HOSTED_STUDIO_LABELS.accessRetry}
      </Button>
    </span>
  );
}

/** "Check readiness" on a phone, where the studio has no right panel: its sheet. */
function PhoneReadiness({
  context,
  options,
  showOutline,
}: {
  context: StudioContext;
  options: ReadinessPanelOptions;
  showOutline(): void;
}) {
  const [open, setOpen] = useState(false);
  const sheetOptions = useMemo(
    () => ({ ...options, showOutline }),
    [options, showOutline],
  );
  return (
    <>
      <ToolbarButton
        size="icon-sm"
        variant="ghost"
        aria-label={READINESS_LABELS.check}
        title={READINESS_LABELS.check}
        data-slot="studio-check-readiness"
        onClick={() => setOpen(true)}
      >
        <ClipboardCheck />
      </ToolbarButton>
      <StudioReadinessSheet
        context={context}
        options={sheetOptions}
        open={open}
        onOpenChange={setOpen}
      />
    </>
  );
}

const assetHref = (asset: ChooserAsset) => documentHref(asset.id);

const referenceHref = (ref: string) => {
  const reference = parseWorkspaceRef(ref);
  return reference ? documentHref(reference.documentId) : null;
};

/** The hosted studio of one story. Mounted only while the map shows. */
export function HostedStudio({
  path,
  storyId,
  text,
  onSourceEdit,
  editable,
  phone,
  template,
  thumbnails,
}: {
  path: string;
  storyId: string;
  text: string;
  onSourceEdit(text: string): void;
  editable: boolean;
  phone: boolean;
  template: StoryTemplateState;
  thumbnails: { documentId: string; revisionId: string } | null;
}) {
  const [libraryVersion, libraryChanged] = useReducer((n: number) => n + 1, 0);
  const library = useMemo(
    () =>
      createHostedSectionLibrary({
        storyId,
        reads: managedClient(),
        onChange: libraryChanged,
      }),
    [storyId],
  );
  const revisionId = thumbnails?.revisionId ?? null;
  const documentId = thumbnails?.documentId ?? null;
  const wanted = useMemo(() => readsSources(text), [text]);
  const head = useHeadRevision(path);
  const {
    manifest,
    failed: accessUnchecked,
    retry: retryAccess,
  } = useHeadManifest(storyId, head, wanted);
  useEffect(() => library.update(text, manifest), [library, text, manifest]);
  // Owner report 2026-11-15: the map's cards draw their slides and diagrams in the browser, from
  // the text this page holds; the thumbnail service's picture stays for every other scene.
  const liveSlides = useLiveSlides(text, template);

  const contract =
    template.status === "ready" ? template.template.contract : null;
  const sketchManifest =
    template.status === "ready"
      ? (template.template.manifest as SketchManifest)
      : null;
  const layouts = useMemo(
    () => chooserLayouts(contract, text, sketchManifest),
    [contract, text, sketchManifest],
  );
  const { flags, slides: unfinishedSlides } = useMemo(
    () => unfinishedSlidesOf(contract, text),
    [contract, text],
  );
  // Same words, same list: the Validation tab holds still while unrelated text changes.
  const unfinishedKey = JSON.stringify(unfinishedSlides);
  const unfinished = useMemo<UnfinishedSlide[]>(
    () => JSON.parse(unfinishedKey) as UnfinishedSlide[],
    [unfinishedKey],
  );

  // A shared section left without a required input: its outline row flags it (N5).
  const sectionFlags = useMemo(
    () =>
      incompleteSectionIssues(readStudio(text).story?.sections ?? [], library),
    // libraryVersion: a source's read answered.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [text, library, libraryVersion],
  );

  const restrictedScenes = useMemo(
    () => restrictedScenesOf(manifest),
    [manifest],
  );
  const sceneAccess = useCallback(
    (scene: { id?: string | null }): SceneAccess =>
      scene.id && restrictedScenes.has(scene.id) ? "restricted" : "available",
    [restrictedScenes],
  );

  const reads = useRef(managedClient());
  const findAssets = useMemo(() => studioAssetFinder(reads.current), []);
  const chooser = useStudioChooser();
  const { onInsert, onReplace } = chooser;

  const readiness = useMemo<ReadinessPanelOptions>(
    () => ({
      storyId,
      phone,
      sourceHref: documentHref,
      // DG-622: Switch to a new tab sets the demo's open mode; the check waits for its save.
      newTab: (sceneId) => [{ op: "setSceneEntry", id: sceneId, open: "tab" }],
      saved: async () => {
        const editing = managedEditing();
        await editing.saveNow();
        await editing.idle();
      },
      preview: () => {
        window.open(
          `${location.pathname}${location.search}#story/${storyId}`,
          "_blank",
          "noopener",
        );
      },
    }),
    [storyId, phone],
  );

  const connectionMotion = useMemo(
    () => connectionMotionOf(manifest, text),
    [manifest, text],
  );

  const extensions = useMemo<StudioExtensions>(() => {
    const scene: StudioPanel = withConnectionPanel(
      scenePanel({ access: sceneAccess, assetHref: referenceHref }),
      connectionMotion,
    );
    const sections = sectionStudio({
      library,
      scene,
      phone,
      // A picked asset's title is read by id: a finder without that read does not typecheck.
      findAssets: findAssets satisfies { titleOf: unknown },
      onReplace,
      restricted: (id) => (id ? restrictedScenes.has(id) : false),
    });
    const sectionTab = sections.panels[0]!;
    const pendingLink = (context: StudioContext) => {
      const selected = context.model.story?.sections.find(
        (section) => section.id === context.selection,
      );
      return selected?.kind === "linked" && selected.link
        ? library.pending(selected.link)
        : false;
    };
    const validation: StudioPanel = {
      id: "validation",
      label: STUDIO_LABELS.validationTab,
      render: (context) => (
        <HostedValidation
          context={context}
          restricted={restrictedIds(context.model, sceneAccess)}
          unfinished={unfinished}
        />
      ),
    };
    return {
      ...hostedCardExtensions({
        liveSlides,
        manifest,
        thumbnails:
          documentId && revisionId ? { documentId, revisionId } : null,
        sceneAccess,
        sceneIssues: flags,
      }),
      onInsert,
      outlineIssues: sectionFlags,
      panels: [
        {
          ...sectionTab,
          render: (context) =>
            pendingLink(context) ? (
              <StatePanel
                kind="loading"
                size="sm"
                loadingLabel={HOSTED_STUDIO_LABELS.loadingSource}
              />
            ) : (
              sectionTab.render(context)
            ),
        },
        validation,
        readinessPanel(readiness),
      ],
      linkedSection: readingWhilePending(
        (link) => library.pending(link),
        sections.linkedSection,
      ),
      sectionInputs: (section, context) =>
        section.link && library.pending(section.link)
          ? null
          : sections.sectionInputs(section, context),
      ...(phone || accessUnchecked
        ? {
            toolbarEnd: (context, actions) => (
              <>
                {accessUnchecked ? (
                  <AccessUnchecked retry={retryAccess} phone={phone} />
                ) : null}
                {phone ? (
                  <>
                    <PhoneRefusal context={context} />
                    <PhoneReadiness
                      context={context}
                      options={readiness}
                      showOutline={actions.showOutline}
                    />
                  </>
                ) : null}
              </>
            ),
          }
        : {}),
    };
    // libraryVersion: a source's read answered, so the cards and the panel ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    library,
    libraryVersion,
    sceneAccess,
    connectionMotion,
    restrictedScenes,
    phone,
    findAssets,
    onInsert,
    onReplace,
    flags,
    unfinished,
    readiness,
    documentId,
    revisionId,
    liveSlides,
    manifest,
    accessUnchecked,
    retryAccess,
    sectionFlags,
  ]);

  // The map's only other sign of a refused save is a mark on the page's tab. The Validation tab
  // opens once per refusal, not on each retry: a person may be typing the fix in another tab. A
  // phone has no panel, so its message stands until the save goes through.
  const refusal = useRefusedSave(path)?.message ?? null;
  const saved = useManagedEditing((s) => s.status.kind === "saved");
  const shownRefusal = useRef(false);
  useEffect(() => {
    if (saved) shownRefusal.current = false;
    if (!refusal) return;
    studioActions.announce(path, refusal);
    if (!phone && !shownRefusal.current)
      studioActions.setPanel(path, "validation");
    shownRefusal.current = true;
  }, [refusal, saved, path, phone]);
  useEffect(() => {
    if (saved) toast.dismiss(`studio-refused:${path}`);
  }, [saved, path]);
  useEffect(() => () => void toast.dismiss(`studio-refused:${path}`), [path]);

  return (
    <>
      <StoryStudio
        path={path}
        text={text}
        onSourceEdit={onSourceEdit}
        editable={editable}
        phone={phone}
        extensions={extensions}
      />
      <StudioChooser
        request={chooser.request}
        onClose={chooser.close}
        layouts={layouts}
        findAssets={findAssets}
        assetHref={assetHref}
        sections={library}
      />
    </>
  );
}

/**
 * What a hosted flow canvas's cards draw: the slide or diagram from the text the page holds (the
 * thumbnail service's picture for every other scene), which scenes this person may not open, and
 * the unfinished slides' flags. The studio and the story page's Flow tab (DG-413) build their
 * cards from this one place.
 */
export function hostedCardExtensions({
  liveSlides,
  manifest,
  thumbnails,
  sceneAccess,
  sceneIssues,
}: {
  liveSlides: LiveSlides | null;
  manifest: StoryManifest | null;
  thumbnails: { documentId: string; revisionId: string } | null;
  /** Without it, read from the manifest (`restrictedScenesOf`). */
  sceneAccess?: (scene: { id?: string | null }) => SceneAccess;
  sceneIssues: Map<string, StudioIssue[]>;
}): Required<
  Pick<StudioExtensions, "sceneThumbnail" | "sceneAccess" | "sceneIssues">
> {
  const restricted = sceneAccess ? null : restrictedScenesOf(manifest);
  return {
    ...liveSceneThumbnails(
      liveSlides,
      manifest,
      studioThumbnails(
        thumbnails?.documentId ?? null,
        thumbnails?.revisionId ?? null,
      ).sceneThumbnail,
    ),
    sceneAccess:
      sceneAccess ??
      ((scene) =>
        scene.id && restricted?.has(scene.id) ? "restricted" : "available"),
    sceneIssues,
  };
}

function studioThumbnails(
  documentId: string | null,
  revisionId: string | null,
): StudioExtensions {
  return documentId && revisionId
    ? studioSceneThumbnail(documentId, revisionId)
    : {};
}
