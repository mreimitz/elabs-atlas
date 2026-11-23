/**
 * DG-293 S1: the story studio shell, the story's "Story map" view. Outline on the left
 * (collapsible), the map in the centre, a right panel with named tabs (scene, routes, validation,
 * extensible), and a breadcrumb over the map while a section is focused. Every change is a story
 * operation, made at once (DG-365, RS-32 D6: no Confirm bar; Undo is the way back), run through
 * the studio store and
 * written to the page's text store (`onSourceEdit`), which saves it like a typed edit. DG-365
 * (RS-32 D6): Undo and Redo step the story's one history (`story-history.ts`), the same steps
 * Slides and Source take back. On a phone the outline is the surface and the map pans and zooms only.
 */
import {
  Badge,
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  cn,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Toggle,
  Toolbar,
  ToolbarButton,
  TooltipProvider,
} from "@elabs-ai/components-ui";
import {
  Map as MapIcon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Redo2,
  Undo2,
  ListTree,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import type { StoryOperation } from "../spec/story-ops/story-ops";
import { InspectorPanel } from "../compat/flow";
import { shortcutText } from "../shell/keymap";
import { WithTooltip } from "../shell/with-tooltip";
import { connectionView } from "./route-model";
import { storyEditorActions } from "../story-editor/store";
import {
  recordStoryChange,
  storyHistoryActions,
  useStoryHistory,
} from "../story-editor/story-history";
import type {
  StudioContext,
  StudioExtensions,
  StudioInsertPoint,
  StudioIssue,
  StudioPanel,
} from "./extensions";
import { SCENE_TYPE_NAMES, StudioMap, TypeGlyph } from "./studio-map";
import {
  EDGE_NAMES,
  freshId,
  lockProps,
  plainDiagnostic,
  READ_ONLY_ID,
  READ_ONLY_NOTE,
  readStudio,
  restrictedIds,
  RESTRICTED_OPEN,
  routeName,
  shownTitle,
  titleOf,
  withShownNames,
  type StudioModel,
} from "./studio-model";
import { dispatchStoryOperations } from "../spec/story-ops/dispatch";
import { followMainLine } from "./map-drop";
import { linkedReading, linkedStateTitles } from "./card-preview";
import { StudioOutline } from "./studio-outline";
import {
  refusalSentence,
  STUDIO_MESSAGES,
  studioActions,
  studioState,
  useStudioState,
} from "./studio-store";
import {
  bindStudioText,
  dismissStudioChangeToast,
  studioRefusedToast,
  studioUndoToast,
} from "./studio-toast";

export const STUDIO_LABELS = {
  region: "Story studio",
  connection: (meaning: string) => `${meaning} connection`,
  fromTo: (from: string, to: string) => `From ${from} to ${to}`,
  // A pressed-state toggle keeps one label; aria-pressed carries the state.
  outlineToggle: "Outline",
  panelToggle: "Story panel",
  wholeStory: "Whole story",
  addScene: "Add stop",
  undo: "Undo",
  redo: "Redo",
  undone: "Undone.",
  redone: "Redone.",
  emptyTitle: "This story has no stops yet",
  addFirst: "Add first stop",
  outlineTab: "Outline",
  mapTab: "Map",
  toolbar: "Story studio",
  panelTitle: "Story panel",
  larger: "Open on a larger screen to arrange the map.",
  newSlideTitle: "New slide",
  newSlideLayout: "title-content",
  added: (title: string) => `Added ${title}.`,
  sceneTab: "Stop",
  routesTab: "Routes",
  validationTab: "Validation",
  noSelection: "Select a stop on the map or in the outline.",
  defaultRoute: "Default",
  stops: (n: number) => (n === 1 ? "1 stop" : `${n} stops`),
  noProblems: "No problems found.",
  stop: (n: number, of: number) => `Stop ${n} of ${of}`,
  offRoute: "Not on the default route",
  opened: (title: string) => `Opened ${title} in the slide editor.`,
} as const;

/** The shell's own right panel tabs, in order (an extension panel with one of these ids replaces it). */
export const STUDIO_TABS = ["scene", "routes", "validation"] as const;

export interface StoryStudioProps {
  path: string;
  /** The source the page holds. */
  text: string;
  /** Writes a new source to the page's text store (saved with the head's etag). */
  onSourceEdit(text: string): void;
  editable: boolean;
  /**
   * Read-only mode (a reader without edit rights): every editing control stays visible but
   * disabled and labelled, and no edit or save is made. `editable={false}` means the same.
   */
  readOnly?: boolean;
  phone: boolean;
  extensions?: StudioExtensions;
}

const NO_EXTENSIONS: StudioExtensions = {};

function isTextField(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(
    el &&
    (el.tagName === "INPUT" ||
      el.tagName === "TEXTAREA" ||
      el.isContentEditable ||
      el.closest?.(".monaco-editor")),
  );
}

export function StoryStudio({
  path,
  text,
  onSourceEdit,
  editable,
  readOnly: readOnlyProp = false,
  phone,
  extensions = NO_EXTENSIONS,
}: StoryStudioProps) {
  const read = useMemo(() => readStudio(text), [text]);
  // The scenes the author may not see: their titles read "Content unavailable" and never open.
  const restricted = useMemo(
    () => restrictedIds(read, extensions.sceneAccess),
    [read, extensions.sceneAccess],
  );
  const state = useStudioState(path);
  // Callbacks read the latest source: a change applies to the text the page holds now.
  const textRef = useRef(text);
  textRef.current = text;
  // The change messages' Undo is refused once any view has changed the text since the change.
  useEffect(() => bindStudioText(path, () => textRef.current), [path]);
  // A studio change is one step of the story's one history; Undo and Redo write through
  // `onSourceEdit` itself, so what they restore is not recorded again.
  const write = useCallback(
    (next: string) => {
      recordStoryChange(path, textRef.current, next);
      onSourceEdit(next);
    },
    [path, onSourceEdit],
  );
  const history = useStoryHistory(path, text, onSourceEdit, false);
  // A refusal says why on screen as well as to the live region (studio-toast.ts): a sighted
  // author otherwise sees nothing happen (critic round 3, the outline's Delete on a route's last
  // stop). Every refusal the shell makes goes through here.
  const refuse = useCallback(
    (message: string) =>
      studioRefusedToast(
        { path, announce: (said) => studioActions.announce(path, said) },
        message,
      ),
    [path],
  );
  // Every way back: the toolbar, the keyboard, a message's own Undo. The message goes with the
  // change. A step the studio made is said in its own words (its entry moves with it); a step
  // made in another view is said plainly.
  const undoChange = useCallback(() => {
    const current = textRef.current;
    const entry = studioState(path).undo.at(-1);
    if (!storyHistoryActions.undo(path, current, onSourceEdit)) {
      studioActions.announce(path, STUDIO_MESSAGES.nothingToUndo);
      return false;
    }
    if (entry?.after === current) studioActions.undo(path, current, () => {});
    else studioActions.announce(path, STUDIO_LABELS.undone);
    dismissStudioChangeToast(path);
    return true;
  }, [path, onSourceEdit]);
  const redoChange = useCallback(() => {
    const current = textRef.current;
    const entry = studioState(path).redo.at(-1);
    if (!storyHistoryActions.redo(path, current, onSourceEdit)) {
      studioActions.announce(path, STUDIO_MESSAGES.nothingToRedo);
      return false;
    }
    if (entry?.before === current) studioActions.redo(path, current, () => {});
    else studioActions.announce(path, STUDIO_LABELS.redone);
    return true;
  }, [path, onSourceEdit]);
  // A phone edits in the outline (insert, reorder, rename, delete); only its map is read-only.
  const readOnly = readOnlyProp || !editable;
  const [phoneTab, setPhoneTab] = useState<"outline" | "map">("outline");
  // The control that had focus when the panel opened (a row, the toggle): closing the panel
  // with the keyboard hands focus back to it, never to the page.
  const panelRef = useRef<HTMLElement | null>(null);
  const panelOpener = useRef<HTMLElement | null>(null);
  const wasPanelOpen = useRef(false);
  // Undo and Redo each go disabled when their stack runs out. One holding focus would drop it to
  // the page, where Cmd+Z no longer reaches the studio: it hands focus to the other, which has just
  // come alive, or, when a stale history emptied both, to the toolbar's next live control (a phone's
  // tabs are passed over: Radix activates one that takes focus, which would change what shows). A
  // held key's repeats stop at the handover: they would run on through the other, and back.
  const rootRef = useRef<HTMLDivElement | null>(null);
  const handedOver = useRef(false);
  const stopHeldKey = (event: KeyboardEvent<HTMLElement>) => {
    if (!event.repeat) handedOver.current = false;
    else if (handedOver.current) event.preventDefault();
  };
  const undoOff = !readOnly && !history.canUndo;
  const redoOff = !readOnly && !history.canRedo;
  useLayoutEffect(() => {
    const root = rootRef.current;
    const at = document.activeElement;
    if (!root || !at || !root.contains(at)) return;
    const own = at.getAttribute("data-slot");
    if (
      (own !== "studio-undo" || !undoOff) &&
      (own !== "studio-redo" || !redoOff)
    )
      return;
    const other = own === "studio-undo" ? "studio-redo" : "studio-undo";
    const live = [
      ...root.querySelectorAll<HTMLElement>(
        '[data-slot="studio-toolbar"] button:not(:disabled):not([role="tab"])',
      ),
    ];
    handedOver.current = true;
    (
      root.querySelector<HTMLElement>(
        `[data-slot="${other}"]:not(:disabled)`,
      ) ??
      live.find(
        (button) =>
          at.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING,
      ) ??
      live.at(-1) ??
      root.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
    )?.focus({ preventScroll: true });
  }, [undoOff, redoOff]);

  const linkedSection = extensions.linkedSection;
  const context = useMemo<StudioContext>(() => {
    const contextOf = (model: StudioModel): StudioContext => ({
      path,
      text,
      model,
      editable: !readOnly,
      selection: state.selection,
      apply(operations, label, refused) {
        if (readOnly) return false;
        const result = studioActions.apply(
          path,
          textRef.current,
          operations,
          label,
          write,
        );
        // The store said it to the live region; the screen says it in the caller's own line
        // when it has one (critic round 4, POLISH 4), otherwise in a message.
        if (!result.ok) {
          if (refused) refused(result.message);
          else refuse(STUDIO_MESSAGES.refused(result.message));
        }
        return result.ok;
      },
      propose(operations, label, done) {
        // DG-365 (RS-32 D6): made at once, said in a message with Undo; no Confirm waits. A
        // refusal is said once, before anything runs (a held key says it once per press).
        if (readOnly) return false;
        const dry = dispatchStoryOperations(textRef.current, operations);
        if (!dry.ok) {
          refuse(STUDIO_MESSAGES.refused(refusalSentence(dry)));
          return false;
        }
        const said = done ?? `${label}.`;
        const result = studioActions.apply(
          path,
          textRef.current,
          operations,
          label,
          write,
          said,
        );
        if (!result.ok) return false;
        if (result.changed)
          studioUndoToast({ path, message: said, undo: undoChange });
        return true;
      },
      select(id, how) {
        studioActions.select(path, id, id === null ? false : (how ?? true));
      },
      open(id) {
        if (restricted.has(id)) {
          refuse(RESTRICTED_OPEN);
          return;
        }
        const scene = model.story?.scenes.find((s) => s.id === id);
        if (scene?.type === "slide") {
          const index = parsePresentation(textRef.current).slides.findIndex(
            (slide) => slide.attributes.id === id,
          );
          studioActions.leaveFor(path, id);
          storyEditorActions.present(path, {
            slideId: id,
            index: Math.max(0, index),
          });
          storyEditorActions.setSurface("slides");
          studioActions.announce(
            path,
            STUDIO_LABELS.opened(shownTitle(model, id)),
          );
          return;
        }
        studioActions.select(path, id, true);
        studioActions.setPanel(path, "scene");
      },
      announce(message) {
        studioActions.announce(path, message);
      },
      undo() {
        if (readOnly) return false;
        return undoChange();
      },
    });
    // A linked instance is named everywhere as its card is (its source's current title, or the
    // state when nothing of the source shows): the outline, the panels' tabs, and every change
    // and validation sentence read the model's one lookup. Asked of the read model's context.
    const probe = contextOf(read);
    const view: Parameters<typeof linkedStateTitles>[1] = (section) =>
      linkedSection?.(section, probe) ?? null;
    const names = linkedStateTitles(read, view);
    return contextOf(withShownNames(read, names, linkedReading(read, view)));
  }, [
    path,
    text,
    read,
    restricted,
    readOnly,
    state.selection,
    write,
    undoChange,
    refuse,
    linkedSection,
  ]);
  const model = context.model;

  const insert = useCallback(
    (at: StudioInsertPoint) => {
      if (readOnly) return;
      if (extensions.onInsert) {
        extensions.onInsert(at, context);
        return;
      }
      const id = freshId(textRef.current, "s-");
      const operation: StoryOperation = {
        op: "insertScene",
        scene: {
          kind: "slide",
          id,
          layout: STUDIO_LABELS.newSlideLayout,
          title: STUDIO_LABELS.newSlideTitle,
        },
        after: at.after,
        ...(at.route ? { route: at.route } : {}),
      };
      const result = studioActions.apply(
        path,
        textRef.current,
        // The main line's continues follow the new stop (critic round 2, finding 6).
        followMainLine(textRef.current, [operation]),
        STUDIO_LABELS.addScene,
        write,
        STUDIO_LABELS.added(STUDIO_LABELS.newSlideTitle),
      );
      if (!result.ok) refuse(STUDIO_MESSAGES.refused(result.message));
      // The map and the toolbar move focus to the new card; the outline keeps it on its own rows
      // (it focuses the new row itself).
      if (result.ok)
        studioActions.select(
          path,
          id,
          at.origin === "outline" ? true : "focus",
        );
    },
    [readOnly, extensions, context, path, write, refuse],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isTextField(event.target)) return;
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    if (mod && !readOnly && (key === "z" || key === "y")) {
      event.preventDefault();
      if (key === "y" || event.shiftKey) redoChange();
      else undoChange();
    } else if (event.key === "Escape" && !event.defaultPrevented) {
      // The innermost open thing closes first: the panel, then the selection. An Escape a menu,
      // a dialog or a panel field inside the studio already took closes only that.
      if (state.panel !== null && !phone) {
        event.preventDefault();
        closePanel();
      } else if (state.selection) {
        event.preventDefault();
        studioActions.select(path, null);
      }
    }
  };

  const empty = (model.story?.scenes.length ?? 0) === 0;
  // The outline row says what its card says on its face too (a shared section's empty inputs).
  const outlineIssues = useMemo(() => {
    const extra = extensions.outlineIssues;
    if (!extra?.size) return extensions.sceneIssues;
    const merged = new Map<string, StudioIssue[]>();
    for (const source of [extensions.sceneIssues, extra])
      for (const [id, list] of source ?? [])
        merged.set(id, [...(merged.get(id) ?? []), ...list]);
    return merged;
  }, [extensions.sceneIssues, extensions.outlineIssues]);
  const tabs = useMemo(
    () => panelsOf(extensions.panels ?? [], context, restricted),
    [extensions.panels, context, restricted],
  );
  const panelOpen = state.panel !== null && !phone;
  // DG-413 milestone 5: selecting a connection opens its inspector beside the map (which narrows,
  // so the inspector never covers a scene). Once per selection: closing it keeps it closed.
  const shownConnection = useRef<string | null>(null);
  useEffect(() => {
    const connection =
      !readOnly && !phone && connectionView(model, state.selection)
        ? state.selection
        : null;
    if (connection && connection !== shownConnection.current) {
      if (state.panel === null && tabs.some((tab) => tab.id === "scene"))
        studioActions.setPanel(path, "scene");
    }
    shownConnection.current = connection;
  }, [readOnly, phone, model, state.selection, state.panel, tabs, path]);
  useEffect(() => {
    if (panelOpen && !wasPanelOpen.current) {
      const active = document.activeElement as HTMLElement | null;
      panelOpener.current =
        active &&
        active !== document.body &&
        !panelRef.current?.contains(active)
          ? active
          : null;
    }
    wasPanelOpen.current = panelOpen;
  }, [panelOpen]);
  // A card's Details (DG-385) always answers: focus moves to the panel's heading (the open tab's
  // `data-panel-heading`, or the tab itself), and a panel that already showed the card pulses once.
  // Declared after the opener's effect, which must read the focus before it moves.
  const revealSeen = useRef(state.reveal?.request ?? 0);
  const [pulse, setPulse] = useState(0);
  const reveal = state.reveal;
  useEffect(() => {
    if (!reveal || reveal.request === revealSeen.current) return;
    revealSeen.current = reveal.request;
    if (!panelOpen) return;
    if (reveal.pulse) setPulse(reveal.request);
    const heading = () => {
      const content = panelRef.current?.querySelector<HTMLElement>(
        '[data-slot="studio-panel-content"][data-state="active"]',
      );
      return (
        content?.querySelector<HTMLElement>("[data-panel-heading]") ?? content
      );
    };
    const now = heading();
    if (now) return now.focus();
    const frame = requestAnimationFrame(() => heading()?.focus());
    return () => cancelAnimationFrame(frame);
  }, [reveal, panelOpen]);
  const closePanel = () => {
    const focusWasInside = panelRef.current?.contains(document.activeElement);
    studioActions.setPanel(path, null);
    if (!focusWasInside) return;
    const opener = panelOpener.current;
    requestAnimationFrame(() => {
      const back =
        opener && opener.isConnected
          ? opener
          : document.querySelector<HTMLElement>(
              '[data-slot="studio-panel-toggle"]',
            );
      back?.focus();
    });
  };

  const outlinePane = (
    <StudioOutline
      context={context}
      restricted={restricted}
      linkedNames={model.shown}
      sceneIssues={outlineIssues}
      onInsert={(at) => insert(at)}
    />
  );
  // An empty story's map shows the "Add first scene" placeholder card (owner review
  // 2026-11-07); a phone's map is read-only but still offers it, as its outline inserts.
  const mapPane = (
    <StudioMap
      path={path}
      context={context}
      extensions={extensions}
      readOnly={readOnly || phone}
      canInsert={!readOnly}
      notice={phone && !empty ? STUDIO_LABELS.larger : undefined}
      onInsert={(at) => insert(at)}
      onUndo={undoChange}
    />
  );

  return (
    <div
      ref={rootRef}
      data-slot="story-studio"
      data-phone={phone || undefined}
      role="region"
      aria-label={STUDIO_LABELS.region}
      className="flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-background"
      onKeyDown={onKeyDown}
      onKeyDownCapture={stopHeldKey}
    >
      <Tabs
        value={phoneTab}
        onValueChange={(next) => setPhoneTab(next as "outline" | "map")}
        className="contents"
      >
        <TooltipProvider>
          <Toolbar
            aria-label={STUDIO_LABELS.toolbar}
            data-slot="studio-toolbar"
            className="flex min-h-12 min-w-0 flex-wrap items-center gap-1 border-b border-border px-2 py-1"
          >
            {phone ? (
              <TabsList aria-label={STUDIO_LABELS.region}>
                {(["outline", "map"] as const).map((tab) => (
                  <TabsTrigger
                    key={tab}
                    value={tab}
                    data-slot="studio-phone-tab"
                    data-tab={tab}
                    className="gap-2 [&_svg]:size-4"
                  >
                    {tab === "outline" ? (
                      <ListTree aria-hidden="true" />
                    ) : (
                      <MapIcon aria-hidden="true" />
                    )}
                    {tab === "outline"
                      ? STUDIO_LABELS.outlineTab
                      : STUDIO_LABELS.mapTab}
                  </TabsTrigger>
                ))}
              </TabsList>
            ) : (
              <WithTooltip label={STUDIO_LABELS.outlineToggle}>
                <Toggle
                  variant="outline"
                  size="sm"
                  data-slot="studio-outline-toggle"
                  pressed={state.outlineOpen}
                  onPressedChange={(next) =>
                    studioActions.setOutlineOpen(path, next)
                  }
                >
                  {state.outlineOpen ? (
                    <PanelLeftClose aria-hidden="true" />
                  ) : (
                    <PanelLeftOpen aria-hidden="true" />
                  )}
                </Toggle>
              </WithTooltip>
            )}
            <StudioBreadcrumb
              path={path}
              chain={state.focus}
              titleOf={(id) => titleOf(model, id)}
            />
            <span className="ml-auto flex items-center gap-1">
              {extensions.toolbarEnd?.(context, {
                showOutline: () => setPhoneTab("outline"),
              })}
              <ToolbarButton
                size="icon-sm"
                variant="ghost"
                aria-label={STUDIO_LABELS.undo}
                title={`${STUDIO_LABELS.undo} (${shortcutText(["Mod", "Z"])})`}
                data-slot="studio-undo"
                disabled={undoOff}
                {...lockProps(readOnly)}
                onClick={undoChange}
              >
                <Undo2 />
              </ToolbarButton>
              <ToolbarButton
                size="icon-sm"
                variant="ghost"
                aria-label={STUDIO_LABELS.redo}
                title={`${STUDIO_LABELS.redo} (${shortcutText(["Mod", "Shift", "Z"])})`}
                data-slot="studio-redo"
                disabled={redoOff}
                {...lockProps(readOnly)}
                onClick={redoChange}
              >
                <Redo2 />
              </ToolbarButton>
              {!phone ? (
                <WithTooltip label={STUDIO_LABELS.panelToggle}>
                  <Toggle
                    variant="outline"
                    size="sm"
                    data-slot="studio-panel-toggle"
                    pressed={panelOpen}
                    onPressedChange={(next) =>
                      studioActions.setPanel(
                        path,
                        next ? (tabs[0]?.id ?? "scene") : null,
                      )
                    }
                  >
                    {panelOpen ? (
                      <PanelRightClose aria-hidden="true" />
                    ) : (
                      <PanelRightOpen aria-hidden="true" />
                    )}
                  </Toggle>
                </WithTooltip>
              ) : null}
            </span>
          </Toolbar>
        </TooltipProvider>
        {readOnly ? (
          <p
            role="note"
            data-slot="studio-readonly"
            id={READ_ONLY_ID}
            className="border-b bg-muted px-3 py-1.5 text-meta text-muted-foreground"
          >
            {READ_ONLY_NOTE}
          </p>
        ) : null}
        <div className="flex min-h-0 min-w-0 flex-1">
          {phone ? (
            <>
              <TabsContent
                value="outline"
                className="min-w-0 flex-1"
                data-slot="studio-outline-pane"
              >
                {outlinePane}
              </TabsContent>
              <TabsContent
                value="map"
                className="min-w-0 flex-1"
                data-slot="studio-map-pane"
              >
                {mapPane}
              </TabsContent>
            </>
          ) : (
            <>
              {state.outlineOpen ? (
                <aside
                  data-slot="studio-outline-pane"
                  className="flex w-65 shrink-0 flex-col border-r"
                >
                  <div className="min-h-0 flex-1 overflow-y-auto">
                    {outlinePane}
                  </div>
                </aside>
              ) : null}
              <div className="min-w-0 flex-1" data-slot="studio-map-pane">
                {mapPane}
              </div>
              {panelOpen ? (
                <aside
                  ref={panelRef}
                  data-slot="studio-panel"
                  data-pulse={pulse ? pulse : undefined}
                  aria-label={STUDIO_LABELS.panelTitle}
                  className="flex h-full min-h-0 shrink-0"
                  onAnimationEnd={(event) => {
                    if (event.animationName === "studio-panel-pulse")
                      setPulse(0);
                  }}
                >
                  <InspectorPanel
                    open
                    onOpenChange={(next) => {
                      if (!next) closePanel();
                    }}
                    onClose={closePanel}
                    title={STUDIO_LABELS.panelTitle}
                    width="20rem"
                    selectionKey={state.selection ?? undefined}
                  >
                    <Tabs
                      value={state.panel ?? undefined}
                      onValueChange={(id) => studioActions.setPanel(path, id)}
                      className="flex flex-col gap-3"
                    >
                      {/* Extension tabs can outgrow the narrow panel: the list wraps
                          to a second row, so every tab stays whole and reachable. The
                          triggers' narrow padding keeps the four built-in tabs on one
                          row in the 255 px list, also with the neutral pack's system
                          font (DG-359; at px-1.5 Readiness wrapped alone). */}
                      <TabsList
                        aria-label={STUDIO_LABELS.panelTitle}
                        className="h-auto w-full flex-wrap justify-start"
                      >
                        {tabs.map((tab) => (
                          <TabsTrigger
                            key={tab.id}
                            value={tab.id}
                            data-tab={tab.id}
                            className="flex-1 px-1 tabs-underline:px-1"
                          >
                            {tab.label}
                          </TabsTrigger>
                        ))}
                      </TabsList>
                      {tabs.map((tab) => (
                        <TabsContent
                          key={tab.id}
                          value={tab.id}
                          data-slot="studio-panel-content"
                        >
                          {tab.render(context)}
                        </TabsContent>
                      ))}
                    </Tabs>
                  </InspectorPanel>
                </aside>
              ) : null}
            </>
          )}
        </div>
      </Tabs>
      <div
        role="status"
        aria-live="polite"
        className="sr-only"
        data-slot="studio-status"
      >
        {/* A fresh node per message, so the same sentence twice (a refusal repeated) is spoken
            twice: this region is a refusal's one voice; its toast is hidden from readers. */}
        <span key={state.status.request}>{state.status.message}</span>
      </div>
    </div>
  );
}

function StudioBreadcrumb({
  path,
  chain,
  titleOf,
}: {
  path: string;
  chain: readonly string[];
  titleOf(id: string): string;
}) {
  if (!chain.length) return null;
  return (
    <Breadcrumb data-slot="studio-breadcrumb" className="min-w-0">
      <BreadcrumbList>
        <BreadcrumbItem>
          <BreadcrumbLink asChild>
            <button type="button" onClick={() => studioActions.focus(path, [])}>
              {STUDIO_LABELS.wholeStory}
            </button>
          </BreadcrumbLink>
        </BreadcrumbItem>
        {chain.map((id, i) => (
          <BreadcrumbFragment key={id}>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              {i === chain.length - 1 ? (
                <BreadcrumbPage>{titleOf(id)}</BreadcrumbPage>
              ) : (
                <BreadcrumbLink asChild>
                  <button
                    type="button"
                    onClick={() =>
                      studioActions.focus(path, chain.slice(0, i + 1))
                    }
                  >
                    {titleOf(id)}
                  </button>
                </BreadcrumbLink>
              )}
            </BreadcrumbItem>
          </BreadcrumbFragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

const BreadcrumbFragment = ({ children }: { children: ReactNode }) => (
  <>{children}</>
);

/** The shell's tabs with the extension panels applied: same id replaces, others follow. */
function panelsOf(
  extra: readonly StudioPanel[],
  _context: StudioContext,
  restricted: ReadonlySet<string>,
): StudioPanel[] {
  const own: StudioPanel[] = [
    {
      id: "scene",
      label: STUDIO_LABELS.sceneTab,
      render: (c) => <ScenePanel context={c} restricted={restricted} />,
    },
    {
      id: "routes",
      label: STUDIO_LABELS.routesTab,
      render: (c) => <RoutesPanel context={c} />,
    },
    {
      id: "validation",
      label: STUDIO_LABELS.validationTab,
      render: (c) => <ValidationPanel context={c} restricted={restricted} />,
    },
  ];
  const byId = new Map(extra.map((p) => [p.id, p]));
  const out = own.map((p) => byId.get(p.id) ?? p);
  for (const p of extra) if (!own.some((o) => o.id === p.id)) out.push(p);
  return out;
}

export interface ShellPanelProps {
  context: StudioContext;
  restricted: ReadonlySet<string>;
}

function ScenePanel({ context, restricted }: ShellPanelProps) {
  const { model, selection } = context;
  if (!selection)
    return (
      <p className="text-meta text-muted-foreground">
        {STUDIO_LABELS.noSelection}
      </p>
    );
  const connection = model.story?.connections.find((c) => c.id === selection);
  const routeEdge = /^route:(.+)>(.+)$/.exec(selection);
  if (connection?.meaning || routeEdge) {
    const kind = connection?.meaning ?? "route";
    const from = connection?.from ?? routeEdge?.[1] ?? "";
    const to = connection?.to ?? routeEdge?.[2] ?? null;
    return (
      <div className="flex flex-col gap-2" data-slot="studio-edge-panel">
        <div className="text-meta text-muted-foreground">
          {STUDIO_LABELS.connection(EDGE_NAMES[kind])}
        </div>
        {connection?.label ? (
          <div
            className="font-medium text-body"
            data-slot="studio-edge-panel-label"
          >
            {connection.label}
          </div>
        ) : null}
        <div className="text-meta text-muted-foreground">
          {STUDIO_LABELS.fromTo(
            shownTitle(model, from, restricted),
            to ? shownTitle(model, to, restricted) : (connection?.exit ?? ""),
          )}
        </div>
      </div>
    );
  }
  const scene = model.story?.scenes.find((s) => s.id === selection);
  const section = model.story?.sections.find((s) => s.id === selection);
  const stops = model.route?.stops ?? [];
  const stop = stops.indexOf(selection);
  const type = scene?.type ?? (section ? "section" : "slide");
  return (
    <div className="flex flex-col gap-2" data-slot="studio-scene-panel">
      <div className="flex items-center gap-2 text-meta text-muted-foreground">
        <TypeGlyph type={type} />
        {SCENE_TYPE_NAMES[type]}
      </div>
      <div
        className="font-medium text-body"
        role="heading"
        aria-level={3}
        tabIndex={-1}
        data-panel-heading
      >
        {shownTitle(model, selection, restricted)}
      </div>
      <div className="text-meta text-muted-foreground">
        {stop >= 0
          ? STUDIO_LABELS.stop(stop + 1, stops.length)
          : STUDIO_LABELS.offRoute}
      </div>
    </div>
  );
}

function RoutesPanel({ context }: { context: StudioContext }) {
  const routes = context.model.story?.routes ?? [];
  return (
    <ul className="flex flex-col gap-2" data-slot="studio-routes-panel">
      {routes.map((route) => (
        <li key={route.id} className="flex items-center gap-2 text-body">
          <span className="min-w-0 flex-1 truncate">
            {routeName(context.model, route)}
          </span>
          {route.id === context.model.route?.id ? (
            <Badge variant="secondary">{STUDIO_LABELS.defaultRoute}</Badge>
          ) : null}
          <span className="text-meta text-muted-foreground">
            {STUDIO_LABELS.stops(route.stops.length)}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function ValidationPanel({ context, restricted }: ShellPanelProps) {
  const problems = context.model.diagnostics;
  if (!problems.length)
    return (
      <p className="text-meta text-muted-foreground">
        {STUDIO_LABELS.noProblems}
      </p>
    );
  return (
    <ul className="flex flex-col gap-2" data-slot="studio-validation-panel">
      {problems.map((d, i) => (
        <li
          key={`${d.code}-${i}`}
          data-code={d.code}
          className={cn("text-body")}
        >
          {plainDiagnostic(context.model, d, restricted)}
        </li>
      ))}
    </ul>
  );
}
