/**
 * DG-293 chooser: the one insertion model every entry point opens (the outline's Insert, a card's
 * Add after, the empty map, the toolbar). It plugs into the studio through `onInsert`
 * (`useStudioChooser`) and offers, at the insertion point:
 *
 * - DG-612: a scene or section this story already has, when the route is a named one and the
 *   scene is not on it yet: reuse in another order is what routes are for. It comes first, and
 *   is what the dialog opens on when there is one to add;
 * - a new slide, with a layout from the story's template;
 * - an existing Atlas asset as a full-stage scene (diagram, illustration, chart, document
 *   excerpt, image), or, when the point follows a slide and the asset is a diagram or a document, inside
 *   that slide (DG-224's directive). Either way the source holds a reference with the asset's id,
 *   never a copy;
 * - a web demo (its address and the static fallback it needs);
 * - a new empty section;
 * - a shared section, through the picker DG-294 supplies (`onLinkedSection`), or, with a
 *   section library (`sections`), a published shared section found here by title or owner,
 *   previewed, and inserted live: its completion exit leads on to the scene that followed, its
 *   other exits are mapped in the same step, and nothing of its scenes is copied (DG-294);
 * - DG-613 "Other story", with a library that finds stories (`findStoryParts`): one scene
 *   or one whole route of a story the person may read, previewed and inserted live like a shared
 *   section, its one exit `done` leading on to the scene that followed.
 *
 * The video entry stays hidden until RS-26 study 7 decides its source model. An asset the author
 * may not read is listed as "Content unavailable", says why and cannot be chosen; nothing is
 * inserted and the rest of the chooser keeps what the author entered. "Open asset" opens the
 * asset's own editor in a new tab. Every change is a story operation run through the studio
 * context, so Undo restores the exact previous source and an MCP client writes the same bytes.
 */
import {
  Button,
  Dialog,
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
  Tree,
  type TreeNode,
} from "@elabs-ai/components-ui";
import {
  Clapperboard,
  ExternalLink,
  Link2,
  Lock,
  Route as RouteIcon,
  Search,
  SquareStack,
  X,
} from "lucide-react";
import { StudioFailed, TRY_AGAIN } from "./studio-failed";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  StoryAssetSceneType,
  StoryOperation,
} from "../spec/story-ops/story-ops";
import type { SceneOperation } from "../spec/story-ops/scene-ops";
import type { AnyStoryOperation } from "../spec/story-ops/dispatch";
import type { StorySection } from "../../server/managed/story-envelope.mjs";
import { ListCutLine } from "../managed/list-cut-line";
import { NAV_LABELS } from "../managed/nav-labels";
import {
  PersonCardAvatar,
  type PersonCardPerson,
} from "../managed/person-card";
import { DialogShell } from "../shell/dialog-shell";
import { TWO_PANE_HEIGHT_CLASS } from "../shell/dialog-sizes";
import type {
  SceneAccess,
  StudioContext,
  StudioInsertPoint,
} from "./extensions";
import { LayoutSketch, type LayoutSketchShape } from "./layout-sketch";
import { SCENE_TYPE_NAMES, TypeGlyph } from "./studio-map";
import { freshId, routeName, titleOf } from "./studio-model";
import {
  type SectionFindings,
  COMPLETION_EXIT,
  exitTitle,
  inputName,
  insertSectionOperations,
  sourceInterfaceOf,
  successorOf,
  type ReusableSectionEntry,
  type SectionLibrary,
  type StoryPartFindings,
  type StoryParts,
} from "./section-model";
import { followMainLine } from "./map-drop";
import {
  existingStopPlan,
  existingStops,
  type ExistingStop,
} from "./page-plans";
import { ScenePreview } from "../story-player/explore/scene-preview";

/** An Atlas asset the chooser may offer. */
export interface ChooserAsset {
  /** The asset's document id; the scene's reference is `ws/<id>`. */
  id: string;
  title: string;
  /** The full-stage scene type it is shown as. */
  type: Exclude<StoryAssetSceneType, "demo">;
  /** Whether the author may read it; a restricted asset is listed but cannot be chosen. */
  access: SceneAccess;
  /**
   * Who owns it, shown with the shared avatar (owner rule 2026-10-27). A restricted asset's
   * row shows nothing of the asset, its owner included.
   */
  owner?: PersonCardPerson;
}

/** A slide layout of the story's template (DG-222). */
export interface ChooserLayout {
  name: string;
  title: string;
  /**
   * Where the words of the title field go when the layout has no place for a heading: that region's
   * name, or null when it has no text region at all. Left out, they become the slide's heading.
   */
  titleRegion?: string | null;
  /** The slide's shape, from the regions the template places (`layoutSketchOf`). */
  sketch?: LayoutSketchShape | null;
}

/** An open chooser: where the new scene goes and the studio it changes. */
export interface StudioChooserRequest {
  at: StudioInsertPoint;
  context: StudioContext;
  /**
   * A linked instance whose source is to be replaced (DG-294 recovery): the chooser offers only
   * shared sections and replaces the instance in its place instead of inserting one.
   */
  replace?: string;
}

export interface StudioChooserProps {
  /** The open request; null keeps the chooser closed. */
  request: StudioChooserRequest | null;
  onClose(): void;
  /** The template's slide layouts, in the order the picker lists them. */
  layouts: readonly ChooserLayout[];
  /** The Atlas assets matching a query (the hosted wiring searches the workspace). */
  findAssets(
    query: string,
    signal: AbortSignal,
  ): Promise<readonly ChooserAsset[] & { readonly cut?: boolean }>;
  /** The address of an asset's own editor, opened in a new tab. */
  assetHref(asset: ChooserAsset): string;
  /** Opens DG-294's linked-section picker at the point; the entry is shown only with it. */
  onLinkedSection?(at: StudioInsertPoint, context: StudioContext): void;
  /**
   * The published reusable sections the person may read (DG-294); with it the chooser offers
   * "Shared section" as a kind of its own.
   */
  sections?: SectionLibrary;
  /**
   * DG-612: a scene's picture, as the story page draws it (`ScenePicture`); without it an existing
   * scene shows its kind's mark.
   */
  picture?(key: string, width: number): React.ReactNode;
}

export const CHOOSER_LABELS = {
  title: "Add stop",
  first: (route: string) => `Adds the first stop of “${route}”.`,
  after: (title: string, route: string) =>
    `Adds after “${title}” on “${route}”.`,
  kinds: "What to add",
  existing: "Existing stop",
  existingSearch: "Find a stop",
  existingSearchPlaceholder: "Search this story's stops",
  existingResults: (route: string) => `Stops not on “${route}”`,
  existingAllOn: (route: string) =>
    `Every stop of this story is already on “${route}”.`,
  existingNone: "No stop matches.",
  existingOn: (routes: readonly string[]) =>
    routes.length ? `On ${routes.join(", ")}` : "On no route yet",
  addExisting: "Add to route",
  slide: "New slide",
  asset: "Atlas asset",
  demo: "Web demo",
  section: "New section",
  linked: "Shared section",
  layout: "Layout",
  slideTitle: "Title",
  defaultSlideTitle: "New slide",
  search: "Find an asset",
  searchPlaceholder: "Search diagrams, documents and pictures",
  results: "Atlas assets",
  loading: "Looking for assets…",
  none: "No asset matches.",
  loadFailed: "The assets could not be loaded.",
  loadFailedWhy:
    "Nothing you entered is lost. Check the connection, then try again.",
  retry: TRY_AGAIN,
  restricted: "Content unavailable",
  restrictedWhy:
    "You cannot open this asset, so it cannot be added. Ask its owner for access, or choose another.",
  ownerDetail: "Owns this asset",
  open: "Open asset",
  openLabel: (title: string) => `Open ${title} in a new tab`,
  placement: "Place it",
  ownScene: "As its own stop",
  inSlide: (title: string) => `Inside the slide ${title}`,
  address: "Address",
  addressPlaceholder: "https://",
  fallback: "Fallback",
  fallbackHint:
    "What the audience sees when the demo cannot be shown. Required.",
  demoTitle: "Title",
  sectionTitle: "Title",
  defaultSectionTitle: "New section",
  sectionHint:
    "The section starts empty; add its first stop next. When it ends, the story carries on to the next stop.",
  reuse: "Shared section",
  reuseSearch: "Find a section",
  reuseSearchPlaceholder: "Search by name",
  reuseResults: "Shared sections",
  reuseLoading: "Looking for sections…",
  reuseEmpty: "No shared sections you can read yet",
  reuseCutList:
    "This list shows the sections of some stories, not all. Search by name to reach the others.",
  reuseCutSearch:
    "More stories match than this list shows. Add a word to narrow the search.",
  clearSearch: "Clear search",
  reuseNone: "No section matches.",
  reuseLoadFailed: "The sections could not be loaded.",
  sectionOwnerDetail: "Owns the source story",
  openSource: "Open source",
  openSourceLabel: (title: string) =>
    `Open the source of ${title} in a new tab`,
  minutes: (n: number) => `${n} min`,
  scenes: (n: number) => (n === 1 ? "1 stop" : `${n} stops`),
  preview: "Preview",
  previewScenes: "Its stops",
  exitsTitle: "Where it leads",
  completion: "When it ends",
  completionTo: (title: string) => `continues to “${title}”`,
  completionEnd: "the story ends",
  exitLabel: (name: string) => `If it leaves at “${exitTitle(name)}”`,
  /** An unmapped exit: presenting does not offer the link that leaves through it. */
  notMapped: "Not offered when presenting",
  inputsLater: (names: string) => `Fill its inputs after inserting: ${names}.`,
  required: "required",
  addReuse: "Insert shared section",
  fromStory: "Other story",
  storySearch: "Find a story",
  storySearchPlaceholder: "Search stories, stops and routes",
  storyResults: "Stories you can read",
  storyLoading: "Looking for stories…",
  storyEmpty: "No other story you can read yet",
  storyNone: "No story, stop or route matches.",
  storyLoadFailed: "The stories could not be loaded.",
  storyCutList:
    "This list shows some stories, not all. Search by name to reach the others.",
  storyOwnerDetail: "Owns this story",
  openStoryLabel: (title: string) => `Open ${title} in a new tab`,
  partFrom: (story: string) =>
    `From “${story}”, live: a change there shows here.`,
  addPartScene: "Insert stop",
  addPartRoute: "Insert route",
  replaceTitle: "Replace shared section",
  replaceDescription:
    "Choose the shared section to show in its place. The links to it stay.",
  replaceConfirm: "Replace",
  replaced: (title: string) => `Replaced with “${title}”.`,
  addSlide: "Add slide",
  addAsset: "Add asset",
  addDemo: "Add demo",
  addSection: "Add section",
  notAdded: (reason: string) => `Not added: ${reason}`,
  added: (title: string) => `Added ${title}.`,
  addedInside: (asset: string, slide: string) =>
    `Placed ${asset} inside ${slide}.`,
} as const;

type Kind =
  "existing" | "slide" | "asset" | "demo" | "section" | "reuse" | "story";

/** The DG-224 directive an asset type is placed inside a slide with; null when it cannot be. */
export function slideDirectiveOf(
  type: ChooserAsset["type"],
): "diagram" | "include" | null {
  if (type === "diagram") return "diagram";
  if (type === "document-excerpt") return "include";
  return null;
}

/** The operations the chooser runs: what an MCP client sends for the same insertion. */
export function chooserOperations(
  at: StudioInsertPoint,
  choice:
    | {
        kind: "slide";
        id: string;
        layout: string;
        title: string;
        titleRegion?: string | null;
      }
    | { kind: "asset"; id: string; asset: ChooserAsset; inside: string | null }
    | {
        kind: "demo";
        id: string;
        ref: string;
        fallback: string;
        title: string;
      }
    | { kind: "section"; id: string; title: string },
): (StoryOperation | SceneOperation)[] {
  const route = at.route ? { route: at.route } : {};
  switch (choice.kind) {
    case "slide":
      return [
        {
          op: "insertScene",
          after: at.after,
          ...route,
          scene: {
            kind: "slide",
            id: choice.id,
            layout: choice.layout,
            ...(choice.titleRegion === null ? {} : { title: choice.title }),
            ...(choice.titleRegion ? { titleSlot: choice.titleRegion } : {}),
          },
        },
      ];
    case "asset": {
      const ref = `ws/${choice.asset.id}`;
      const directive = slideDirectiveOf(choice.asset.type);
      if (choice.inside && directive)
        return [
          {
            op: "insertSlideAsset",
            slide: choice.inside,
            directive,
            ref,
          },
        ];
      return [
        {
          op: "insertScene",
          after: at.after,
          ...route,
          scene: {
            kind: "asset",
            id: choice.id,
            type: choice.asset.type,
            ref,
            title: choice.asset.title,
          },
        },
      ];
    }
    case "demo":
      return [
        {
          op: "insertScene",
          after: at.after,
          ...route,
          scene: {
            kind: "asset",
            id: choice.id,
            type: "demo",
            ref: choice.ref,
            fallback: choice.fallback,
            ...(choice.title ? { title: choice.title } : {}),
          },
        },
      ];
    case "section":
      return [
        {
          op: "insertSection",
          id: choice.id,
          title: choice.title,
          after: at.after,
          ...route,
        },
      ];
  }
}

/**
 * The operations that replace an instance's source and map the new source's exits as chosen:
 * `replaceSection` keeps the mappings the new source declares, so only a changed one is written.
 */
export function replaceSectionOperations(
  instance: StorySection,
  entry: ReusableSectionEntry,
  exits: Readonly<Record<string, string>>,
): AnyStoryOperation[] {
  const source = sourceInterfaceOf(entry);
  const kept = new Map(instance.exits.map((e) => [e.name, e.to ?? ""]));
  const maps: AnyStoryOperation[] = (entry.exits ?? [COMPLETION_EXIT])
    .filter((name) => name !== COMPLETION_EXIT)
    .flatMap((name) => {
      const to = exits[name] ?? "";
      if (to === (kept.get(name) ?? "")) return [];
      return [
        {
          op: "mapSectionExit" as const,
          instance: instance.id!,
          exit: name,
          to: to || null,
          source,
        },
      ];
    });
  return [
    {
      op: "replaceSection",
      instance: instance.id!,
      link: entry.link,
      source,
    },
    ...maps,
  ];
}

/** The chooser's state for the shell: pass `onInsert` as the studio extension. */
export function useStudioChooser(): {
  request: StudioChooserRequest | null;
  onInsert(at: StudioInsertPoint, context: StudioContext): void;
  /** Opens the chooser to replace a linked instance's source (`sectionStudio`'s `onReplace`). */
  onReplace(instance: string, context: StudioContext): void;
  close(): void;
} {
  const [request, setRequest] = useState<StudioChooserRequest | null>(null);
  const onInsert = useCallback(
    (at: StudioInsertPoint, context: StudioContext) =>
      setRequest({ at, context }),
    [],
  );
  const onReplace = useCallback(
    (instance: string, context: StudioContext) =>
      setRequest({
        at: { after: null, route: null, origin: "card" },
        context,
        replace: instance,
      }),
    [],
  );
  const close = useCallback(() => setRequest(null), []);
  return { request, onInsert, onReplace, close };
}

type Load =
  | { state: "loading" }
  | { state: "failed" }
  | { state: "ready"; assets: readonly ChooserAsset[]; cut?: boolean };

type SectionLoad =
  | { state: "loading" }
  | { state: "failed" }
  | { state: "ready"; sections: readonly ReusableSectionEntry[] };

type StoryLoad =
  | { state: "loading" }
  | { state: "failed" }
  | { state: "ready"; stories: readonly StoryParts[] };

/** A destination choice without a scene: Radix Select keeps "" for its placeholder. */
const NOT_MAPPED = "\u0000none";

const SEARCH_WAIT_MS = 200;
const NO_ASSETS: readonly ChooserAsset[] = [];

export function StudioChooser({
  request,
  onClose,
  layouts,
  findAssets,
  assetHref,
  onLinkedSection,
  sections,
  picture,
}: StudioChooserProps) {
  const open = request !== null;
  // The control that opened the chooser (Add scene, Insert, a card's Add after): every entry
  // point opens it without a `DialogTrigger`, so Radix has nothing to return focus to. It is
  // read before the dialog moves focus inside (layout effects run before Radix's focus scope).
  const opener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const active = document.activeElement;
    opener.current =
      active instanceof HTMLElement && active !== document.body ? active : null;
  }, [open]);
  const onCloseAutoFocus = useCallback((event: Event) => {
    const target = opener.current;
    opener.current = null;
    // An opener that is gone (the empty map's Add first scene) leaves Radix's own handling.
    if (!target?.isConnected) return;
    event.preventDefault();
    target.focus();
  }, []);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      {request ? (
        <ChooserBody
          request={request}
          onClose={onClose}
          layouts={layouts}
          findAssets={findAssets}
          assetHref={assetHref}
          onLinkedSection={onLinkedSection}
          sections={sections}
          picture={picture}
          onCloseAutoFocus={onCloseAutoFocus}
        />
      ) : null}
    </Dialog>
  );
}

function ChooserBody({
  request,
  onClose,
  layouts,
  findAssets,
  assetHref,
  onLinkedSection,
  sections,
  picture,
  onCloseAutoFocus,
}: Omit<StudioChooserProps, "request"> & {
  request: StudioChooserRequest;
  onCloseAutoFocus(event: Event): void;
}) {
  const { at, context } = request;
  const { model } = context;
  const ids = useId();
  // Replacing: the instance whose source is replaced, and its mappings as written now.
  const replacing = request.replace
    ? (model.story?.sections.find(
        (s) => s.id === request.replace && s.kind === "linked",
      ) ?? null)
    : null;
  const keptExits = useMemo(
    () =>
      Object.fromEntries(
        (replacing?.exits ?? []).flatMap((e) =>
          e.name !== COMPLETION_EXIT && e.to ? [[e.name, e.to]] : [],
        ),
      ) as Record<string, string>,
    [replacing],
  );
  // DG-612: the scenes this story has that the route does not take yet; null where the route
  // cannot take a stop by name (a slides-only story's implicit route).
  const reusable = useMemo<readonly ExistingStop[] | null>(() => {
    if (replacing) return null;
    const route =
      model.story?.routes.find((r) => r.id === at.route) ?? model.route;
    if (!route?.id || route.implicit) return null;
    return existingStops(model, at.route);
  }, [replacing, model, at.route]);
  const [kind, setKind] = useState<Kind>(
    replacing ? "reuse" : reusable?.length ? "existing" : "slide",
  );
  const [existingQuery, setExistingQuery] = useState("");
  const [chosenExisting, setChosenExisting] = useState<string | null>(null);
  const [layout, setLayout] = useState(layouts[0]?.name ?? "");
  const [slideTitle, setSlideTitle] = useState<string>(
    CHOOSER_LABELS.defaultSlideTitle,
  );
  const [query, setQuery] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [chosen, setChosen] = useState<string | null>(null);
  const [inside, setInside] = useState(false);
  const [address, setAddress] = useState("");
  const [fallback, setFallback] = useState("");
  const [demoTitle, setDemoTitle] = useState("");
  const [sectionTitle, setSectionTitle] = useState<string>(
    CHOOSER_LABELS.defaultSectionTitle,
  );
  // The refusal's reason, shown in the footer: the dialog's own line, no message (critic r4).
  const [refused, setRefused] = useState<string | null>(null);
  const [reuseQuery, setReuseQuery] = useState("");
  const [reuseAttempt, setReuseAttempt] = useState(0);
  const [reuseLoad, setReuseLoad] = useState<SectionLoad>({
    state: "loading",
  });
  // Kept while the next answer loads, so the sentence does not blink between keystrokes.
  const [reuseCut, setReuseCut] = useState<SectionFindings["cut"]>(null);
  const [chosenSection, setChosenSection] = useState<string | null>(null);
  const [exitMap, setExitMap] = useState<Record<string, string>>(keptExits);
  const [storyQuery, setStoryQuery] = useState("");
  const [storyAttempt, setStoryAttempt] = useState(0);
  const [storyLoad, setStoryLoad] = useState<StoryLoad>({ state: "loading" });
  const [storyCut, setStoryCut] = useState<StoryPartFindings["cut"]>(null);
  const [chosenPart, setChosenPart] = useState<string | null>(null);
  // DG-613: "Other story" needs a library that finds stories.
  const fromStories = Boolean(sections?.findStoryParts);

  useEffect(() => {
    if (kind !== "reuse" || !sections) return;
    const controller = new AbortController();
    setReuseLoad({ state: "loading" });
    const timer = setTimeout(() => {
      sections.findSections(reuseQuery.trim(), controller.signal).then(
        (found) => {
          if (controller.signal.aborted) return;
          setReuseLoad({ state: "ready", sections: found.sections });
          setReuseCut(found.cut);
        },
        () => {
          if (!controller.signal.aborted) setReuseLoad({ state: "failed" });
        },
      );
    }, SEARCH_WAIT_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [kind, reuseQuery, reuseAttempt, sections]);

  useEffect(() => {
    const find = sections?.findStoryParts?.bind(sections);
    if (kind !== "story" || !find) return;
    const controller = new AbortController();
    setStoryLoad({ state: "loading" });
    const timer = setTimeout(() => {
      find(storyQuery.trim(), controller.signal).then(
        (found) => {
          if (controller.signal.aborted) return;
          setStoryLoad({ state: "ready", stories: found.stories });
          setStoryCut(found.cut);
        },
        () => {
          if (!controller.signal.aborted) setStoryLoad({ state: "failed" });
        },
      );
    }, SEARCH_WAIT_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [kind, storyQuery, storyAttempt, sections]);

  useEffect(() => {
    if (kind !== "asset") return;
    const controller = new AbortController();
    setLoad({ state: "loading" });
    const timer = setTimeout(() => {
      findAssets(query.trim(), controller.signal).then(
        (assets) => {
          if (!controller.signal.aborted)
            setLoad({
              state: "ready",
              cut: assets.cut,
              // Video waits for its source model; a demo is an address, not an asset.
              assets: assets.filter((a) =>
                [
                  "diagram",
                  "illustration",
                  "chart",
                  "whiteboard",
                  "document-excerpt",
                  "image",
                ].includes(a.type),
              ),
            });
        },
        () => {
          if (!controller.signal.aborted) setLoad({ state: "failed" });
        },
      );
    }, SEARCH_WAIT_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [kind, query, attempt, findAssets]);

  const route =
    model.story?.routes.find((r) => r.id === at.route) ?? model.route;
  const routeTitle = route ? routeName(model, route) : "Main";
  const description = replacing
    ? CHOOSER_LABELS.replaceDescription
    : at.after === null
      ? CHOOSER_LABELS.first(routeTitle)
      : CHOOSER_LABELS.after(titleOf(model, at.after), routeTitle);
  const afterSlide =
    at.after !== null &&
    model.story?.scenes.some((s) => s.id === at.after && s.type === "slide")
      ? at.after
      : null;
  const asset =
    load.state === "ready"
      ? (load.assets.find((a) => a.id === chosen && a.access === "available") ??
        null)
      : null;
  const canInside = Boolean(
    afterSlide && asset && slideDirectiveOf(asset.type),
  );
  const section =
    reuseLoad.state === "ready"
      ? (reuseLoad.sections.find(
          (s) => s.link === chosenSection && s.access === "available",
        ) ?? null)
      : null;

  const part =
    storyLoad.state === "ready"
      ? (storyLoad.stories
          .flatMap((story) => story.parts)
          .find((p) => p.link === chosenPart && p.access === "available") ??
        null)
      : null;

  const existing =
    reusable?.find((entry) => entry.id === chosenExisting) ?? null;

  const ready =
    kind === "existing"
      ? existing !== null
      : kind === "slide"
        ? Boolean(layout && slideTitle.trim() && !/[\r\n]/.test(slideTitle))
        : kind === "asset"
          ? asset !== null
          : kind === "demo"
            ? Boolean(
                address.trim() && !/\s/.test(address.trim()) && fallback.trim(),
              )
            : kind === "reuse"
              ? section !== null
              : kind === "story"
                ? part !== null
                : Boolean(sectionTitle.trim());

  const chosenLayout = layouts.find((l) => l.name === layout);
  const add = () => {
    if (!ready) return;
    const text = context.text;
    let operations: AnyStoryOperation[];
    let select: string;
    let done: string;
    if (kind === "existing" && existing) {
      // One addStop at the point, the main line following: the same step a drag makes.
      const plan = existingStopPlan(text, model, at, existing.id);
      if (!plan || typeof plan === "string") {
        if (typeof plan === "string") setRefused(plan);
        return;
      }
      if (!context.apply(plan.operations, CHOOSER_LABELS.title, setRefused))
        return;
      context.select(existing.id, "gentle");
      context.announce(plan.done);
      onClose();
      return;
    }
    if (kind === "slide") {
      select = freshId(text, "s-");
      operations = chooserOperations(at, {
        kind: "slide",
        id: select,
        layout,
        title: slideTitle.trim(),
        ...(chosenLayout?.titleRegion === undefined
          ? {}
          : { titleRegion: chosenLayout.titleRegion }),
      });
      done = CHOOSER_LABELS.added(slideTitle.trim());
    } else if (kind === "asset" && asset) {
      const id = freshId(text, "sc-");
      const into = canInside && inside ? afterSlide : null;
      operations = chooserOperations(at, {
        kind: "asset",
        id,
        asset,
        inside: into,
      });
      select = into ?? id;
      done = into
        ? CHOOSER_LABELS.addedInside(asset.title, titleOf(model, into))
        : CHOOSER_LABELS.added(asset.title);
    } else if (kind === "demo") {
      select = freshId(text, "sc-");
      operations = chooserOperations(at, {
        kind: "demo",
        id: select,
        ref: address.trim(),
        fallback: fallback.trim(),
        title: demoTitle.trim(),
      });
      done = CHOOSER_LABELS.added(
        demoTitle.trim() || SCENE_TYPE_NAMES.demo.toLowerCase(),
      );
    } else if (kind === "reuse" && section && replacing) {
      select = replacing.id!;
      operations = replaceSectionOperations(replacing, section, exitMap);
      done = CHOOSER_LABELS.replaced(section.title ?? "");
    } else if (kind === "reuse" && section) {
      select = freshId(text, "in-");
      operations = insertSectionOperations(at, select, section, exitMap);
      done = CHOOSER_LABELS.added(section.title ?? "");
    } else if (kind === "story" && part) {
      // DG-613: a scene or a route has the one exit `done`, mapped to what followed.
      select = freshId(text, "in-");
      operations = insertSectionOperations(at, select, part, {});
      done = CHOOSER_LABELS.added(part.title ?? "");
    } else {
      select = freshId(text, "se-");
      operations = chooserOperations(at, {
        kind: "section",
        id: select,
        title: sectionTitle.trim(),
      });
      done = CHOOSER_LABELS.added(sectionTitle.trim());
    }
    // The context runs the operations as one undoable step; a refusal keeps every field.
    const ok = context.apply(
      // An insertion on the default route keeps its main line in step (critic round 2, 6).
      followMainLine(text, operations),
      replacing ? CHOOSER_LABELS.replaceTitle : CHOOSER_LABELS.title,
      setRefused,
    );
    if (!ok) return;
    context.select(select, "gentle");
    context.announce(done);
    onClose();
  };

  const primaryLabel = {
    existing: CHOOSER_LABELS.addExisting,
    slide: CHOOSER_LABELS.addSlide,
    asset: CHOOSER_LABELS.addAsset,
    demo: CHOOSER_LABELS.addDemo,
    section: CHOOSER_LABELS.addSection,
    reuse: replacing ? CHOOSER_LABELS.replaceConfirm : CHOOSER_LABELS.addReuse,
    story:
      part?.part === "route"
        ? CHOOSER_LABELS.addPartRoute
        : CHOOSER_LABELS.addPartScene,
  }[kind];

  return (
    <DialogShell
      size="md"
      // One height for every kind, so the dialog does not jump as the body swaps; the asset
      // list takes the room the other kinds leave empty.
      className={TWO_PANE_HEIGHT_CLASS}
      bodyClassName="flex flex-col"
      title={replacing ? CHOOSER_LABELS.replaceTitle : CHOOSER_LABELS.title}
      description={description}
      data-slot="studio-chooser"
      data-replace={replacing ? true : undefined}
      onCloseAutoFocus={onCloseAutoFocus}
      onSubmit={(event) => {
        event.preventDefault();
        add();
      }}
      primary={{
        // One width across the kinds, so Cancel holds still as the tabs change.
        label: (
          <span className="inline-block min-w-36 text-center">
            {primaryLabel}
          </span>
        ),
        // The button submits the form above, which adds the scene: no click handler as well.
        disabled: !ready,
        slot: "chooser-add",
      }}
      footerStart={
        // Not an alert: the studio's live region already speaks the reason, inside the dialog too.
        refused ? (
          <span
            className="text-meta text-destructive-text"
            data-slot="chooser-refused"
          >
            {CHOOSER_LABELS.notAdded(refused)}
          </span>
        ) : undefined
      }
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
        {replacing ? null : (
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label id={`${ids}-kinds`}>{CHOOSER_LABELS.kinds}</Label>
            <ToggleGroup
              type="single"
              variant="outline"
              aria-labelledby={`${ids}-kinds`}
              value={kind}
              onValueChange={(value) => {
                if (value) {
                  setKind(value as Kind);
                  setRefused(null);
                }
              }}
              // An even grid, three to a row, where the dialog has room; a phone wraps them.
              className="flex flex-wrap justify-start sm:grid sm:grid-cols-3 sm:gap-1"
              data-slot="chooser-kinds"
            >
              {(
                [
                  ...(reusable
                    ? ([
                        ["existing", CHOOSER_LABELS.existing, "existing"],
                      ] as const)
                    : []),
                  ["slide", CHOOSER_LABELS.slide, "slide"],
                  ["asset", CHOOSER_LABELS.asset, "diagram"],
                  ["demo", CHOOSER_LABELS.demo, "demo"],
                  ["section", CHOOSER_LABELS.section, "section"],
                  ...(sections
                    ? ([["reuse", CHOOSER_LABELS.reuse, "linked"]] as const)
                    : []),
                  ...(fromStories
                    ? ([["story", CHOOSER_LABELS.fromStory, "story"]] as const)
                    : []),
                ] as const
              ).map(([value, label, glyph]) => (
                <ToggleGroupItem
                  key={value}
                  value={value}
                  data-kind={value}
                  className="gap-1.5"
                >
                  {glyph === "linked" ? (
                    <Link2 aria-hidden="true" />
                  ) : glyph === "story" ? (
                    <Clapperboard aria-hidden="true" />
                  ) : glyph === "existing" ? (
                    <SquareStack aria-hidden="true" />
                  ) : (
                    <TypeGlyph type={glyph} />
                  )}
                  {label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            {onLinkedSection ? (
              <Button
                variant="ghost"
                size="sm"
                className="self-start"
                data-slot="chooser-linked"
                onClick={() => {
                  onClose();
                  onLinkedSection(at, context);
                }}
              >
                <Link2 aria-hidden="true" />
                {CHOOSER_LABELS.linked}
              </Button>
            ) : null}
          </div>
        )}

        {kind === "existing" && reusable ? (
          <div
            className="flex min-h-0 min-w-0 flex-1 flex-col gap-3"
            data-slot="chooser-existing"
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${ids}-existing-search`}>
                {CHOOSER_LABELS.existingSearch}
              </Label>
              <div className="relative">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  id={`${ids}-existing-search`}
                  type="search"
                  className={SEARCH_INPUT_CLASS}
                  placeholder={CHOOSER_LABELS.existingSearchPlaceholder}
                  value={existingQuery}
                  onChange={(e) => setExistingQuery(e.target.value)}
                  data-slot="chooser-existing-search"
                />
                <ClearSearch
                  query={existingQuery}
                  onClear={() => setExistingQuery("")}
                />
              </div>
            </div>
            <ExistingList
              entries={reusable}
              query={existingQuery.trim()}
              routeTitle={routeTitle}
              chosen={existing?.id ?? null}
              picture={picture}
              onChoose={(id) => {
                setChosenExisting(id);
                setRefused(null);
              }}
            />
          </div>
        ) : null}

        {kind === "slide" ? (
          <div className="flex flex-col gap-3" data-slot="chooser-slide">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${ids}-slide-title`}>
                {CHOOSER_LABELS.slideTitle}
              </Label>
              <Input
                id={`${ids}-slide-title`}
                value={slideTitle}
                onChange={(e) => setSlideTitle(e.target.value)}
                data-slot="chooser-slide-title"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label id={`${ids}-layouts`}>{CHOOSER_LABELS.layout}</Label>
              <ToggleGroup
                type="single"
                variant="outline"
                aria-labelledby={`${ids}-layouts`}
                value={layout}
                onValueChange={(value) => value && setLayout(value)}
                className="grid grid-cols-2 gap-1"
                data-slot="chooser-layouts"
              >
                {layouts.map((l) => (
                  <ToggleGroupItem
                    key={l.name}
                    value={l.name}
                    data-layout={l.name}
                    className="h-auto min-h-9 justify-start gap-2 py-1.5 text-left whitespace-normal"
                  >
                    {l.sketch ? <LayoutSketch shape={l.sketch} /> : null}
                    <span className="min-w-0">{l.title}</span>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          </div>
        ) : null}

        {kind === "asset" ? (
          <div
            className="flex min-h-0 min-w-0 flex-1 flex-col gap-3"
            data-slot="chooser-asset"
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${ids}-search`}>{CHOOSER_LABELS.search}</Label>
              <div className="relative">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  id={`${ids}-search`}
                  type="search"
                  className={SEARCH_INPUT_CLASS}
                  placeholder={CHOOSER_LABELS.searchPlaceholder}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  data-slot="chooser-search"
                />
                <ClearSearch query={query} onClear={() => setQuery("")} />
              </div>
            </div>
            <AssetList
              load={load}
              chosen={asset?.id ?? null}
              onChoose={(id) => {
                setChosen(id);
                setRefused(null);
              }}
              onRetry={() => setAttempt((n) => n + 1)}
              assetHref={assetHref}
            />
            {canInside && afterSlide ? (
              <div className="flex flex-col gap-1.5">
                <Label id={`${ids}-placement`}>
                  {CHOOSER_LABELS.placement}
                </Label>
                <ToggleGroup
                  type="single"
                  variant="outline"
                  aria-labelledby={`${ids}-placement`}
                  value={inside ? "inside" : "scene"}
                  onValueChange={(value) =>
                    value && setInside(value === "inside")
                  }
                  className="flex flex-wrap justify-start"
                  data-slot="chooser-placement"
                >
                  <ToggleGroupItem value="scene" data-placement="scene">
                    {CHOOSER_LABELS.ownScene}
                  </ToggleGroupItem>
                  <ToggleGroupItem
                    value="inside"
                    data-placement="inside"
                    className="min-w-0"
                  >
                    <span className="truncate">
                      {CHOOSER_LABELS.inSlide(titleOf(model, afterSlide))}
                    </span>
                  </ToggleGroupItem>
                </ToggleGroup>
              </div>
            ) : null}
          </div>
        ) : null}

        {kind === "demo" ? (
          <div className="flex flex-col gap-3" data-slot="chooser-demo">
            <Field id={`${ids}-address`} label={CHOOSER_LABELS.address}>
              <Input
                id={`${ids}-address`}
                type="url"
                inputMode="url"
                placeholder={CHOOSER_LABELS.addressPlaceholder}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                data-slot="chooser-demo-address"
              />
            </Field>
            <Field
              id={`${ids}-fallback`}
              label={CHOOSER_LABELS.fallback}
              hint={CHOOSER_LABELS.fallbackHint}
            >
              <Input
                id={`${ids}-fallback`}
                value={fallback}
                aria-describedby={`${ids}-fallback-hint`}
                onChange={(e) => setFallback(e.target.value)}
                data-slot="chooser-demo-fallback"
              />
            </Field>
            <Field id={`${ids}-demo-title`} label={CHOOSER_LABELS.demoTitle}>
              <Input
                id={`${ids}-demo-title`}
                value={demoTitle}
                onChange={(e) => setDemoTitle(e.target.value)}
                data-slot="chooser-demo-title"
              />
            </Field>
          </div>
        ) : null}

        {kind === "reuse" && sections ? (
          <div
            className="flex min-h-0 min-w-0 flex-1 flex-col gap-3"
            data-slot="chooser-reuse"
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${ids}-reuse-search`}>
                {CHOOSER_LABELS.reuseSearch}
              </Label>
              <div className="relative">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  id={`${ids}-reuse-search`}
                  type="search"
                  className={SEARCH_INPUT_CLASS}
                  placeholder={CHOOSER_LABELS.reuseSearchPlaceholder}
                  value={reuseQuery}
                  aria-describedby={reuseCut ? `${ids}-reuse-cut` : undefined}
                  onChange={(e) => setReuseQuery(e.target.value)}
                  data-slot="chooser-reuse-search"
                />
                <ClearSearch
                  query={reuseQuery}
                  onClear={() => setReuseQuery("")}
                />
              </div>
            </div>
            {/* Always mounted, so a person hears the sentence when the list is cut. */}
            <p
              id={`${ids}-reuse-cut`}
              aria-live="polite"
              className={
                reuseCut ? "text-meta text-muted-foreground" : "sr-only"
              }
              data-slot="chooser-reuse-cut"
            >
              {reuseCut === "list"
                ? CHOOSER_LABELS.reuseCutList
                : reuseCut === "search"
                  ? CHOOSER_LABELS.reuseCutSearch
                  : null}
            </p>
            <SectionList
              load={reuseLoad}
              query={reuseQuery.trim()}
              chosen={section?.link ?? null}
              onChoose={(link) => {
                setChosenSection(link);
                setExitMap(keptExits);
                setRefused(null);
              }}
              onRetry={() => setReuseAttempt((n) => n + 1)}
              sourceHref={sections.sourceHref}
            />
            {section ? (
              <SectionPreview
                section={section}
                context={context}
                successor={
                  replacing
                    ? (replacing.exits.find((e) => e.name === COMPLETION_EXIT)
                        ?.to ?? null)
                    : successorOf(model, at)
                }
                exclude={replacing?.id ?? null}
                exitMap={exitMap}
                onMap={(name, to) =>
                  setExitMap((map) => ({ ...map, [name]: to }))
                }
              />
            ) : null}
          </div>
        ) : null}

        {kind === "story" && fromStories && sections ? (
          <div
            className="flex min-h-0 min-w-0 flex-1 flex-col gap-3"
            data-slot="chooser-story"
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${ids}-story-search`}>
                {CHOOSER_LABELS.storySearch}
              </Label>
              <div className="relative">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  id={`${ids}-story-search`}
                  type="search"
                  className={SEARCH_INPUT_CLASS}
                  placeholder={CHOOSER_LABELS.storySearchPlaceholder}
                  value={storyQuery}
                  aria-describedby={storyCut ? `${ids}-story-cut` : undefined}
                  onChange={(e) => setStoryQuery(e.target.value)}
                  data-slot="chooser-story-search"
                />
                <ClearSearch
                  query={storyQuery}
                  onClear={() => setStoryQuery("")}
                />
              </div>
            </div>
            {/* Always mounted, so a person hears the sentence when the list is cut. */}
            <p
              id={`${ids}-story-cut`}
              aria-live="polite"
              className={
                storyCut ? "text-meta text-muted-foreground" : "sr-only"
              }
              data-slot="chooser-story-cut"
            >
              {storyCut === "list"
                ? CHOOSER_LABELS.storyCutList
                : storyCut === "search"
                  ? CHOOSER_LABELS.reuseCutSearch
                  : null}
            </p>
            <StoryPartList
              load={storyLoad}
              query={storyQuery.trim()}
              chosen={part?.link ?? null}
              onChoose={(link) => {
                setChosenPart(link);
                setRefused(null);
              }}
              onRetry={() => setStoryAttempt((n) => n + 1)}
              sourceHref={sections.sourceHref}
            />
            {part ? (
              <SectionPreview
                section={part}
                context={context}
                successor={successorOf(model, at)}
                exitMap={NO_EXITS}
                onMap={() => {}}
              />
            ) : null}
          </div>
        ) : null}

        {kind === "section" ? (
          <div className="flex flex-col gap-3" data-slot="chooser-section">
            <Field
              id={`${ids}-section-title`}
              label={CHOOSER_LABELS.sectionTitle}
              hint={CHOOSER_LABELS.sectionHint}
            >
              <Input
                id={`${ids}-section-title`}
                value={sectionTitle}
                aria-describedby={`${ids}-section-title-hint`}
                onChange={(e) => setSectionTitle(e.target.value)}
                data-slot="chooser-section-title"
              />
            </Field>
          </div>
        ) : null}
      </div>
    </DialogShell>
  );
}

/** Whether every word of the query is in the scene's title or its kind's name. */
function matchesQuery(entry: ExistingStop, query: string): boolean {
  if (!query) return true;
  const hay =
    `${entry.title} ${SCENE_TYPE_NAMES[entry.type] ?? ""}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => hay.includes(word));
}

/**
 * DG-612: the story's scenes the route does not take, as pictures to choose one from: each with
 * its title and the routes it is on already, so an author sees what they are reusing.
 */
function ExistingList({
  entries,
  query,
  routeTitle,
  chosen,
  picture,
  onChoose,
}: {
  entries: readonly ExistingStop[];
  query: string;
  routeTitle: string;
  chosen: string | null;
  picture: StudioChooserProps["picture"];
  onChoose(id: string): void;
}) {
  const shown = entries.filter((entry) => matchesQuery(entry, query));
  const state = !entries.length ? (
    <StatePanel
      kind="empty"
      size="sm"
      className="border-0 bg-transparent"
      title={CHOOSER_LABELS.existingAllOn(routeTitle)}
    />
  ) : !shown.length ? (
    <StatePanel
      kind="empty"
      size="sm"
      className="border-0 bg-transparent"
      title={CHOOSER_LABELS.existingNone}
    />
  ) : null;
  return (
    <div
      className="min-h-32 flex-1 overflow-auto rounded-md border border-border p-1"
      data-slot="chooser-existing-results"
    >
      <div aria-live="polite" data-slot="chooser-existing-state">
        {state}
      </div>
      {shown.length ? (
        <ToggleGroup
          type="single"
          aria-label={CHOOSER_LABELS.existingResults(routeTitle)}
          value={chosen ?? ""}
          onValueChange={(value) => value && onChoose(value)}
          className="grid grid-cols-2 gap-1 sm:grid-cols-3"
          data-slot="chooser-existing-list"
        >
          {shown.map((entry) => (
            <ToggleGroupItem
              key={entry.id}
              value={entry.id}
              data-existing={entry.id}
              className="h-auto min-w-0 flex-col items-stretch gap-1 p-1.5 text-left whitespace-normal"
            >
              {entry.type === "section" ? (
                <span
                  aria-hidden="true"
                  className="flex aspect-video w-full items-center justify-center rounded-sm bg-muted text-muted-foreground"
                >
                  <TypeGlyph type="section" className="size-6" />
                </span>
              ) : (
                <ScenePreview
                  scene={{
                    key: entry.id,
                    title: entry.title,
                    type: entry.type,
                  }}
                  {...(picture ? { picture } : {})}
                  width={160}
                  className="relative flex aspect-video w-full min-w-0 items-center justify-center overflow-hidden rounded-sm bg-muted"
                />
              )}
              <span className="truncate text-body font-medium">
                {entry.title}
              </span>
              <span
                className="truncate text-caption text-muted-foreground"
                data-slot="chooser-existing-routes"
              >
                {CHOOSER_LABELS.existingOn(entry.routes)}
              </span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      ) : null}
    </div>
  );
}

function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint ? (
        <p id={`${id}-hint`} className="text-meta text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/**
 * A row's trailing content, as the reference picker draws it (`rowAccessory`): the kind in
 * caption type, the owner with the shared avatar, then Open asset. A restricted row has none:
 * nothing of the asset shows.
 */
function assetAccessory(
  asset: ChooserAsset,
  assetHref: (asset: ChooserAsset) => string,
) {
  const owner = asset.owner;
  return (
    <span className="inline-flex items-center gap-1">
      <span className="text-caption text-muted-foreground">
        {SCENE_TYPE_NAMES[asset.type]}
      </span>
      {owner ? (
        <>
          <PersonCardAvatar
            person={owner}
            label={NAV_LABELS.ownerCard(owner.name)}
            detail={CHOOSER_LABELS.ownerDetail}
          />
          <span className="hidden max-w-36 truncate text-caption text-muted-foreground sm:inline">
            {owner.name}
          </span>
        </>
      ) : null}
      <Button
        asChild
        size="icon-sm"
        variant="ghost"
        data-slot="chooser-open-asset"
      >
        <a
          href={assetHref(asset)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={CHOOSER_LABELS.openLabel(asset.title)}
          title={CHOOSER_LABELS.open}
        >
          <ExternalLink aria-hidden="true" />
        </a>
      </Button>
    </span>
  );
}

/**
 * The assets as the reference picker lists its search results (`resultRows`): brand `Tree` rows
 * with the kind's mark. A restricted asset is a disabled row named "Content unavailable" (never
 * its title), still reached by the arrow keys and read with why it cannot be chosen.
 */
function assetRows(
  assets: readonly ChooserAsset[],
  assetHref: (asset: ChooserAsset) => string,
): TreeNode[] {
  return assets.map((asset): TreeNode => {
    if (asset.access !== "available")
      return {
        id: asset.id,
        label: (
          <span className="inline-flex min-w-0 items-center gap-1">
            <span className="truncate">{CHOOSER_LABELS.restricted}</span>
            <span className="sr-only"> ({CHOOSER_LABELS.restrictedWhy})</span>
          </span>
        ),
        icon: <Lock className="size-4 text-muted-foreground" aria-hidden />,
        disabled: true,
      };
    return {
      id: asset.id,
      label: asset.title,
      icon: <TypeGlyph type={asset.type} className="text-muted-foreground" />,
      accessory: assetAccessory(asset, assetHref),
    };
  });
}

function AssetList({
  load,
  chosen,
  onChoose,
  onRetry,
  assetHref,
}: {
  load: Load;
  chosen: string | null;
  onChoose(id: string): void;
  onRetry(): void;
  assetHref(asset: ChooserAsset): string;
}) {
  const assets = load.state === "ready" ? load.assets : NO_ASSETS;
  const nodes = useMemo(
    () => assetRows(assets, assetHref),
    [assets, assetHref],
  );
  const restricted = assets.some((a) => a.access !== "available");
  const selected = useMemo(() => (chosen ? [chosen] : []), [chosen]);
  let state: React.ReactNode = null;
  if (load.state === "loading")
    state = (
      <div data-slot="chooser-loading">
        <StatePanel
          kind="loading"
          size="sm"
          loadingLabel={CHOOSER_LABELS.loading}
        />
      </div>
    );
  else if (load.state === "failed")
    state = (
      <div data-slot="chooser-load-failed">
        <StudioFailed
          title={CHOOSER_LABELS.loadFailed}
          why={CHOOSER_LABELS.loadFailedWhy}
          onRetry={onRetry}
          retrySlot="chooser-retry"
          retryLabel={CHOOSER_LABELS.retry}
        />
      </div>
    );
  else if (!assets.length && !load.cut)
    state = (
      <div data-slot="chooser-none">
        <StatePanel
          kind="empty"
          size="sm"
          className="border-0 bg-transparent"
          title={CHOOSER_LABELS.none}
        />
      </div>
    );
  const list =
    load.state === "ready" && assets.length ? (
      <Tree
        // A new result set starts the tree's Tab row afresh, as the reference picker's does.
        key={assets.map((a) => a.id).join(" ")}
        aria-label={CHOOSER_LABELS.results}
        data-slot="chooser-assets"
        nodes={nodes}
        selectionMode="single"
        selectedIds={selected}
        onSelectionChange={(ids) => {
          const id = ids[0];
          if (id && assets.some((a) => a.id === id && a.access === "available"))
            onChoose(id);
        }}
        scrollSelectionIntoView
      />
    ) : null;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5">
      {/* One bordered box for the list and its states, as the reference picker's. The states
          sit in a region that stays mounted, so each is announced as it comes (loading by its
          own status role, a failure as an alert); the rows themselves are not read out. */}
      <div
        className="min-h-32 flex-1 overflow-auto rounded-md border border-border p-1"
        data-slot="chooser-results"
      >
        <div aria-live="polite" data-slot="chooser-results-state">
          {state}
        </div>
        {list}
        <ListCutLine cut={load.state === "ready" && load.cut} />
      </div>
      {restricted && load.state === "ready" ? (
        <p
          className="text-caption text-muted-foreground"
          data-slot="chooser-restricted-why"
        >
          {CHOOSER_LABELS.restrictedWhy}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The published sections as the reference picker lists its results: brand `Tree` rows with the
 * section mark, the owner with the shared avatar and name, and Open source. A restricted section
 * is a disabled row that reads "Content unavailable" and nothing else (owner decision).
 */
function sectionRows(
  found: readonly ReusableSectionEntry[],
  sourceHref: (link: string) => string,
): TreeNode[] {
  return found.map((entry, index): TreeNode => {
    // A restricted row's key names nothing of the section: not its link, story or id.
    if (entry.access !== "available")
      return {
        id: `:restricted:${index}`,
        label: CHOOSER_LABELS.restricted,
        icon: <Lock className="size-4 text-muted-foreground" aria-hidden />,
        disabled: true,
      };
    const title = entry.title ?? "";
    return {
      id: entry.link,
      label: title,
      icon: <TypeGlyph type="section" className="text-muted-foreground" />,
      accessory: (
        <span className="inline-flex min-w-0 items-center gap-1">
          {entry.owner ? (
            <span
              className="inline-flex min-w-0 items-center gap-1"
              data-slot="chooser-section-owner"
            >
              <PersonCardAvatar
                person={entry.owner}
                label={NAV_LABELS.ownerCard(entry.owner.name)}
                detail={CHOOSER_LABELS.sectionOwnerDetail}
              />
              {/* P7: the asset rows' pattern; a phone shows the avatar only, so the title keeps
                  the row's width. */}
              <span
                className="hidden max-w-36 truncate text-caption text-muted-foreground sm:inline"
                data-slot="chooser-section-owner-name"
              >
                {entry.owner.name}
              </span>
            </span>
          ) : null}
          <Button
            asChild
            size="icon-sm"
            variant="ghost"
            data-slot="chooser-open-source"
          >
            <a
              href={sourceHref(entry.link)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={CHOOSER_LABELS.openSourceLabel(title)}
              title={CHOOSER_LABELS.openSource}
            >
              <ExternalLink aria-hidden="true" />
            </a>
          </Button>
        </span>
      ),
    };
  });
}

const NO_SECTIONS: readonly ReusableSectionEntry[] = [];
const NO_STORIES: readonly StoryParts[] = [];
/** A scene or a route has no exit but `done`, so nothing to map. */
const NO_EXITS: Readonly<Record<string, string>> = {};

/** A story row's id, apart from every part's link (`ws/…#…`). */
const storyRowId = (documentId: string) => `:story:${documentId}`;

/**
 * DG-613: the stories found, each a brand `Tree` row with its owner and Open source, holding its
 * routes (with their stop count) and then its scenes (with their kind) as the rows to choose.
 */
function storyPartRows(
  found: readonly StoryParts[],
  sourceHref: (link: string) => string,
): TreeNode[] {
  return found.map((story): TreeNode => ({
    id: storyRowId(story.documentId),
    label: story.title,
    icon: <Clapperboard className="size-4 text-muted-foreground" aria-hidden />,
    accessory: (
      <span className="inline-flex min-w-0 items-center gap-1">
        {story.owner ? (
          <span
            className="inline-flex min-w-0 items-center gap-1"
            data-slot="chooser-story-owner"
          >
            <PersonCardAvatar
              person={story.owner}
              label={NAV_LABELS.ownerCard(story.owner.name)}
              detail={CHOOSER_LABELS.storyOwnerDetail}
            />
            <span className="hidden max-w-36 truncate text-caption text-muted-foreground sm:inline">
              {story.owner.name}
            </span>
          </span>
        ) : null}
        <Button
          asChild
          size="icon-sm"
          variant="ghost"
          data-slot="chooser-open-story"
        >
          <a
            href={sourceHref(`ws/${story.documentId}`)}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={CHOOSER_LABELS.openStoryLabel(story.title)}
            title={CHOOSER_LABELS.openSource}
          >
            <ExternalLink aria-hidden="true" />
          </a>
        </Button>
      </span>
    ),
    children: story.parts.map((part): TreeNode => ({
      id: part.link,
      label: part.title ?? "",
      icon:
        part.part === "route" ? (
          <RouteIcon className="size-4 text-muted-foreground" aria-hidden />
        ) : (
          <TypeGlyph
            type={part.scenes?.[0]?.type ?? "slide"}
            className="text-muted-foreground"
          />
        ),
      accessory: (
        <span className="text-caption text-muted-foreground">
          {part.part === "route"
            ? CHOOSER_LABELS.scenes(part.scenes?.length ?? 0)
            : (SCENE_TYPE_NAMES[part.scenes?.[0]?.type ?? "slide"] ?? "")}
        </span>
      ),
    })),
  }));
}

function StoryPartList({
  load,
  query,
  chosen,
  onChoose,
  onRetry,
  sourceHref,
}: {
  load: StoryLoad;
  query: string;
  chosen: string | null;
  onChoose(link: string): void;
  onRetry(): void;
  sourceHref(link: string): string;
}) {
  const found = load.state === "ready" ? load.stories : NO_STORIES;
  const nodes = useMemo(
    () => storyPartRows(found, sourceHref),
    [found, sourceHref],
  );
  const expanded = useMemo(
    () => found.map((story) => storyRowId(story.documentId)),
    [found],
  );
  const selected = useMemo(() => (chosen ? [chosen] : []), [chosen]);
  let state: React.ReactNode = null;
  if (load.state === "loading")
    state = (
      <div data-slot="chooser-loading">
        <StatePanel
          kind="loading"
          size="sm"
          loadingLabel={CHOOSER_LABELS.storyLoading}
        />
      </div>
    );
  else if (load.state === "failed")
    state = (
      <div data-slot="chooser-load-failed">
        <StudioFailed
          title={CHOOSER_LABELS.storyLoadFailed}
          why={CHOOSER_LABELS.loadFailedWhy}
          onRetry={onRetry}
          retrySlot="chooser-retry"
          retryLabel={CHOOSER_LABELS.retry}
        />
      </div>
    );
  else if (!found.length)
    state = (
      <div data-slot="chooser-story-empty">
        <StatePanel
          kind="empty"
          size="sm"
          className="border-0 bg-transparent"
          title={query ? CHOOSER_LABELS.storyNone : CHOOSER_LABELS.storyEmpty}
        />
      </div>
    );
  return (
    <div
      className="min-h-28 flex-1 overflow-auto rounded-md border border-border p-1"
      data-slot="chooser-results"
    >
      <div aria-live="polite" data-slot="chooser-results-state">
        {state}
      </div>
      {load.state === "ready" && found.length ? (
        <Tree
          key={expanded.join(" ")}
          aria-label={CHOOSER_LABELS.storyResults}
          data-slot="chooser-story-parts"
          nodes={nodes}
          defaultExpandedIds={expanded}
          expandOn="chevron"
          selectionMode="single"
          selectedIds={selected}
          onSelectionChange={(picked) => {
            const link = picked[0];
            if (
              link &&
              found.some((story) =>
                story.parts.some(
                  (p) => p.link === link && p.access === "available",
                ),
              )
            )
              onChoose(link);
          }}
          scrollSelectionIntoView
        />
      ) : null}
    </div>
  );
}

/** The search box: room for the clear control; the browser's own clear mark stays hidden. */
const SEARCH_INPUT_CLASS = "pl-8 pr-9 [&::-webkit-search-cancel-button]:hidden";

function ClearSearch({ query, onClear }: { query: string; onClear(): void }) {
  if (!query) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={CHOOSER_LABELS.clearSearch}
      className="absolute end-1 top-1/2 size-7 -translate-y-1/2"
      data-slot="chooser-clear-search"
      onClick={onClear}
    >
      <X aria-hidden="true" className="size-3.5" />
    </Button>
  );
}

function SectionList({
  load,
  query,
  chosen,
  onChoose,
  onRetry,
  sourceHref,
}: {
  load: SectionLoad;
  query: string;
  chosen: string | null;
  onChoose(link: string): void;
  onRetry(): void;
  sourceHref(link: string): string;
}) {
  const found = load.state === "ready" ? load.sections : NO_SECTIONS;
  const nodes = useMemo(
    () => sectionRows(found, sourceHref),
    [found, sourceHref],
  );
  const selected = useMemo(() => (chosen ? [chosen] : []), [chosen]);
  let state: React.ReactNode = null;
  if (load.state === "loading")
    state = (
      <div data-slot="chooser-loading">
        {/* P4: one line, the specific one, in place of a title over "Loading…". */}
        <StatePanel
          kind="loading"
          size="sm"
          loadingLabel={CHOOSER_LABELS.reuseLoading}
        />
      </div>
    );
  else if (load.state === "failed")
    state = (
      <div data-slot="chooser-load-failed">
        <StudioFailed
          title={CHOOSER_LABELS.reuseLoadFailed}
          why={CHOOSER_LABELS.loadFailedWhy}
          onRetry={onRetry}
          retrySlot="chooser-retry"
          retryLabel={CHOOSER_LABELS.retry}
        />
      </div>
    );
  else if (!found.length)
    state = (
      <div data-slot="chooser-reuse-empty">
        <StatePanel
          kind="empty"
          size="sm"
          className="border-0 bg-transparent"
          title={query ? CHOOSER_LABELS.reuseNone : CHOOSER_LABELS.reuseEmpty}
        />
      </div>
    );
  return (
    <div
      className="min-h-28 flex-1 overflow-auto rounded-md border border-border p-1"
      data-slot="chooser-results"
    >
      <div aria-live="polite" data-slot="chooser-results-state">
        {state}
      </div>
      {load.state === "ready" && found.length ? (
        <Tree
          key={found.map((s) => s.link).join(" ")}
          aria-label={CHOOSER_LABELS.reuseResults}
          data-slot="chooser-sections"
          nodes={nodes}
          selectionMode="single"
          selectedIds={selected}
          onSelectionChange={(picked) => {
            const link = picked[0];
            if (
              link &&
              found.some((s) => s.link === link && s.access === "available")
            )
              onChoose(link);
          }}
          scrollSelectionIntoView
        />
      ) : null}
    </div>
  );
}

/**
 * The chosen section before it is inserted: its purpose and scenes, and where each exit leads.
 * The completion exit names the scene that followed the insertion point; the others are named
 * options of a Select. Nothing is written until Insert shared section; Cancel leaves the story.
 */
function SectionPreview({
  section,
  context,
  successor,
  exclude = null,
  exitMap,
  onMap,
}: {
  section: ReusableSectionEntry;
  context: StudioContext;
  successor: string | null;
  /** A place an exit may not lead to: the instance being replaced. */
  exclude?: string | null;
  exitMap: Readonly<Record<string, string>>;
  onMap(name: string, to: string): void;
}) {
  const ids = useId();
  const { model } = context;
  const scenes = section.scenes ?? [];
  const facts = [
    CHOOSER_LABELS.scenes(scenes.length),
    section.estimate ? CHOOSER_LABELS.minutes(section.estimate) : null,
    section.audience ?? null,
  ].filter(Boolean);
  const exits = (section.exits ?? [COMPLETION_EXIT]).filter(
    (name) => name !== COMPLETION_EXIT,
  );
  const places = [
    ...(model.story?.scenes ?? []).flatMap((s) => (s.id ? [s.id] : [])),
    ...(model.story?.sections ?? []).flatMap((s) =>
      s.id && s.id !== exclude ? [s.id] : [],
    ),
  ];
  const inputs = section.inputs ?? [];
  return (
    <section
      aria-labelledby={`${ids}-preview`}
      className="flex shrink-0 flex-col gap-2 rounded-md border border-border bg-muted/40 p-3"
      data-slot="chooser-section-preview"
    >
      <h3 id={`${ids}-preview`} className="sr-only">
        {CHOOSER_LABELS.preview}
      </h3>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate font-medium text-body">{section.title}</span>
        {section.story ? (
          <span
            className="text-meta text-muted-foreground"
            data-slot="chooser-part-story"
          >
            {CHOOSER_LABELS.partFrom(section.story)}
          </span>
        ) : null}
        {section.purpose ? (
          <span className="text-meta text-muted-foreground">
            {section.purpose}
          </span>
        ) : null}
        <span className="text-caption text-muted-foreground">
          {facts.join(" · ")}
        </span>
      </div>
      {scenes.length ? (
        <p
          className="line-clamp-2 text-meta text-muted-foreground"
          data-slot="chooser-section-scenes"
        >
          <span className="sr-only">{CHOOSER_LABELS.previewScenes}: </span>
          {scenes.map((scene) => scene.title ?? "").join(" → ")}
        </p>
      ) : null}
      <div className="flex flex-col gap-1.5" data-slot="chooser-exits">
        <span className="font-medium text-meta">
          {CHOOSER_LABELS.exitsTitle}
        </span>
        <p className="text-meta" data-slot="chooser-completion">
          {CHOOSER_LABELS.completion},{" "}
          {successor
            ? CHOOSER_LABELS.completionTo(titleOf(model, successor))
            : CHOOSER_LABELS.completionEnd}
          .
        </p>
        {exits.map((name) => (
          <div
            key={name}
            className="flex min-w-0 items-center gap-2"
            data-slot="chooser-exit"
            data-exit={name}
          >
            <Label
              htmlFor={`${ids}-exit-${name}`}
              className="shrink-0 font-normal"
            >
              {CHOOSER_LABELS.exitLabel(name)}
            </Label>
            <Select
              value={exitMap[name] || NOT_MAPPED}
              onValueChange={(value) =>
                onMap(name, value === NOT_MAPPED ? "" : value)
              }
            >
              <SelectTrigger
                id={`${ids}-exit-${name}`}
                size="sm"
                className="min-w-0 flex-1"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NOT_MAPPED}>
                  {CHOOSER_LABELS.notMapped}
                </SelectItem>
                {places.map((id) => (
                  <SelectItem key={id} value={id}>
                    {titleOf(model, id)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ))}
      </div>
      {inputs.length ? (
        <p className="text-meta text-muted-foreground">
          {CHOOSER_LABELS.inputsLater(
            inputs
              .map((input) =>
                input.required
                  ? `${inputName(input)} (${CHOOSER_LABELS.required})`
                  : inputName(input),
              )
              .join(", "),
          )}
        </p>
      ) : null}
    </section>
  );
}
