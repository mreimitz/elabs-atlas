/**
 * DG-293 scene panel: the right panel's Scene tab. It replaces the shell's default tab through
 * the `panels` extension (`scenePanel()`), and edits the selected scene with story operations
 * run through the studio context, so the source changes only in the intended lines and Undo
 * restores it exactly:
 *
 * - a native scene edits its entry state (a diagram's lens, an image's alt text, a document
 *   excerpt's section heading, a demo's address), its explanation, presenter notes and fallback;
 * - a slide scene edits its explanation and opens the slide editor in place ("Edit slide", the
 *   DG-225 editor with its return path, through `context.open`);
 * - a scene whose asset the author may not open shows "Content unavailable", says why and offers
 *   to remove the scene or keep it; keeping it changes nothing.
 *
 * DG-365 (RS-32 D6): no Save and no Discard. A field is written as one undoable step when it is
 * left or on Enter (Cmd/Ctrl+Enter in a text area), the lens when it is chosen; Escape in a field
 * puts back the text it had before the typing, and going away writes what is still typed. A
 * refusal keeps the typing and says why in the panel's own line.
 *
 * The panel shows titles and plain words, never ids. Read-only mode shows the same fields, disabled.
 */
import {
  Button,
  cn,
  Input,
  Label,
  Textarea,
  ToggleGroup,
  ToggleGroupItem,
} from "@elabs-ai/components-ui";
import { ExternalLink, Lock, PencilLine } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import type { StoryScene } from "../../server/managed/story-envelope.mjs";
import type { SceneOperation } from "../spec/story-ops/scene-ops";
import type { SceneAccess, StudioContext, StudioPanel } from "./extensions";
import { hasSteps, SceneSteps } from "./scene-steps";
import { SCENE_TYPE_NAMES, TypeGlyph } from "./studio-map";
import { lockProps, READ_ONLY_NOTE, routeName, titleOf } from "./studio-model";

export const SCENE_PANEL_LABELS = {
  tab: "Stop",
  noSelection: "Select a stop on the map or in the outline.",
  stop: (n: number, of: number, route: string) =>
    `Stop ${n} of ${of} on ${route}`,
  offRoute: (route: string) => `Not on ${route}`,
  connection: "Connection",
  fromTo: (from: string, to: string) => `From ${from} to ${to}`,
  section: (n: number) =>
    n === 0 ? "No stops yet" : n === 1 ? "1 stop" : `${n} stops`,
  linkedSection: "Shared section",
  editSlide: "Edit slide",
  open: "Open asset",
  openLabel: (title: string) => `Open ${title} in a new tab`,
  entry: "Opens at",
  lens: "Lens",
  technical: "Technical",
  visual: "Visual",
  alt: "Alt text",
  altHint: "Describes the picture for readers who cannot see it.",
  heading: "Section heading",
  headingHint: "Leave empty to show the whole document.",
  address: "Address",
  explanation: "Explanation",
  explanationHint: "What the reader is told about this stop.",
  notes: "Presenter notes",
  fallback: "Fallback",
  fallbackHint: "What the audience sees when the stop cannot be shown.",
  fallbackRequired:
    "What the audience sees when the demo cannot be shown. A demo needs one.",
  provisional: "Video stops cannot be edited here yet.",
  edit: "Edit stop",
  saved: "Stop saved.",
  needsFallback: "A demo needs a fallback first.",
  notSaved: (reason: string) =>
    `Not saved: ${reason} Your changes are still here.`,
  readOnly: READ_ONLY_NOTE,
  restricted: "Content unavailable",
  restrictedWhy:
    "You cannot open the asset this stop shows, so its content is hidden. The stop stays in the story for readers who can open it.",
  remove: "Remove stop",
  keep: "Keep stop",
  kept: "Kept. Nothing in the story changed.",
  removed: "Stop removed.",
} as const;

export interface ScenePanelOptions {
  /** Whether the author may open a scene's asset; restricted shows "Content unavailable". */
  access?(scene: StoryScene): SceneAccess;
  /** The address of an Atlas reference's own editor (`ws/<id>`), opened in a new tab; null: none. */
  assetHref?(ref: string): string | null;
}

/** The Scene tab, for the studio's `panels` extension. */
export function scenePanel(options: ScenePanelOptions = {}): StudioPanel {
  return {
    id: "scene",
    label: SCENE_PANEL_LABELS.tab,
    render: (context) => <ScenePanel context={context} {...options} />,
  };
}

export function ScenePanel({
  context,
  access,
  assetHref,
}: { context: StudioContext } & ScenePanelOptions) {
  const { model, selection } = context;
  if (!selection)
    return (
      <p className="text-meta text-muted-foreground">
        {SCENE_PANEL_LABELS.noSelection}
      </p>
    );
  const story = model.story;
  const scene = story?.scenes.find((s) => s.id === selection);
  if (scene)
    return (
      <SceneEditor
        // A new selection starts from the source again.
        key={selection}
        context={context}
        scene={scene}
        access={access?.(scene) ?? "available"}
        assetHref={assetHref}
      />
    );
  const section = story?.sections.find((s) => s.id === selection);
  if (section)
    return (
      <div className="flex flex-col gap-2" data-slot="scene-panel-section">
        <div className="flex items-center gap-2 text-meta text-muted-foreground">
          <TypeGlyph type="section" />
          {section.kind === "linked"
            ? SCENE_PANEL_LABELS.linkedSection
            : SCENE_TYPE_NAMES.section}
        </div>
        <div
          className="font-medium text-body"
          role="heading"
          aria-level={3}
          tabIndex={-1}
          data-panel-heading
        >
          {titleOf(model, selection)}
        </div>
        <div className="text-meta text-muted-foreground">
          {SCENE_PANEL_LABELS.section(section.scenes.length)}
        </div>
      </div>
    );
  const connection = story?.connections.find((c) => c.id === selection);
  const routeEdge = /^route:(.+)>(.+)$/.exec(selection);
  const from = connection?.from ?? routeEdge?.[1];
  const toId = connection?.to ?? routeEdge?.[2] ?? null;
  const to = toId ? titleOf(model, toId) : (connection?.exit ?? "");
  return (
    <div className="flex flex-col gap-2" data-slot="scene-panel-edge">
      <div className="text-meta text-muted-foreground">
        {SCENE_PANEL_LABELS.connection}
      </div>
      {connection?.label ? (
        <div className="font-medium text-body">{connection.label}</div>
      ) : null}
      {from ? (
        <div className="text-meta text-muted-foreground">
          {SCENE_PANEL_LABELS.fromTo(titleOf(model, from), to)}
        </div>
      ) : null}
    </div>
  );
}

interface Draft {
  explanation: string;
  notes: string;
  fallback: string;
  lens: "technical" | "visual";
  alt: string;
  heading: string;
  address: string;
}

const HEADING = /#section:(.*)$/;

function draftOf(scene: StoryScene): Draft {
  const ref = scene.entry.ref ?? "";
  return {
    explanation: scene.explanation ?? "",
    notes: scene.notes ?? "",
    fallback: scene.fallback ?? "",
    lens: scene.entry.lens ?? "technical",
    alt: scene.entry.alt ?? "",
    heading: HEADING.exec(ref)?.[1] ?? "",
    address: ref,
  };
}

/** The operations that write a draft's changed fields; empty when nothing changed. */
export function sceneEditOperations(
  scene: StoryScene,
  draft: Draft,
): SceneOperation[] {
  const id = scene.id;
  if (!id) return [];
  const was = draftOf(scene);
  const text = (value: string) => (value.trim() ? value : null);
  const ops: SceneOperation[] = [];
  if (scene.type === "diagram" && draft.lens !== was.lens)
    ops.push({ op: "setSceneEntry", id, lens: draft.lens });
  // Each field compares what would be written (trimmed, or blank as none) with what is saved.
  if (scene.type === "image" && draft.alt.trim() !== was.alt)
    ops.push({ op: "setSceneEntry", id, alt: text(draft.alt.trim()) });
  if (scene.type === "document-excerpt" && draft.heading.trim() !== was.heading)
    ops.push({
      op: "setSceneEntry",
      id,
      heading: text(draft.heading.trim()),
    });
  if (scene.type === "demo" && draft.address.trim() !== was.address)
    ops.push({ op: "setSceneEntry", id, ref: draft.address.trim() });
  if ((text(draft.explanation) ?? "") !== was.explanation)
    ops.push({
      op: "setSceneExplanation",
      id,
      explanation: text(draft.explanation),
    });
  if (scene.type !== "slide") {
    if ((text(draft.notes) ?? "") !== was.notes)
      ops.push({ op: "setSceneNotes", id, notes: text(draft.notes) });
    if (draft.fallback.trim() !== was.fallback)
      ops.push({
        op: "setSceneFallback",
        id,
        fallback: text(draft.fallback.trim()),
      });
  }
  return ops;
}

function SceneEditor({
  context,
  scene,
  access,
  assetHref,
}: {
  context: StudioContext;
  scene: StoryScene;
  access: SceneAccess;
  assetHref?: ScenePanelOptions["assetHref"];
}) {
  const ids = useId();
  const { model, editable } = context;
  const id = scene.id!;
  // What is typed and not yet written, per field; a field not here shows the story's value, so
  // an Undo or an edit elsewhere shows at once in every field not being typed in.
  const [typed, setTyped] = useState<Partial<Draft>>({});
  const draft: Draft = { ...draftOf(scene), ...typed };
  // The refusal's reason: the panel's own line, no message (critic round 4).
  const [refused, setRefused] = useState<string | null>(null);
  const [kept, setKept] = useState(false);
  const stops = model.route?.stops ?? [];
  const stop = stops.indexOf(id);
  const routeTitle = model.route ? routeName(model, model.route) : "Main";
  const demoNeedsFallback = scene.type === "demo" && !draft.fallback.trim();
  const latest = useRef({ scene, typed, context });
  latest.current = { scene, typed, context };
  const set = (patch: Partial<Draft>) => {
    latest.current.typed = { ...latest.current.typed, ...patch };
    setTyped(latest.current.typed);
    setRefused(null);
  };
  /**
   * Writes what is typed as one undoable step (a field left, Enter, a lens chosen, the panel
   * going away). A refusal keeps every field as typed and says why.
   */
  const commit = useCallback((unmounting = false) => {
    const { scene, typed, context } = latest.current;
    if (!Object.keys(typed).length || !context.editable) return;
    const next = { ...draftOf(scene), ...typed };
    const ops = sceneEditOperations(scene, next);
    const done = () => {
      latest.current.typed = {};
      if (!unmounting) setTyped({});
    };
    if (!ops.length) return done();
    if (scene.type === "demo" && !next.fallback.trim()) {
      if (!unmounting) setRefused(SCENE_PANEL_LABELS.needsFallback);
      return;
    }
    const refuse = unmounting ? () => {} : setRefused;
    if (context.apply(ops, SCENE_PANEL_LABELS.edit, refuse)) {
      done();
      if (!unmounting) setRefused(null);
      context.announce(SCENE_PANEL_LABELS.saved);
    }
  }, []);
  // Going away (another stop selected, the panel closed) writes what is still typed.
  useEffect(() => () => commit(true), [commit]);
  /** Enter writes a one-line field (Cmd/Ctrl+Enter a text area); Escape puts its text back. */
  const fieldKeys =
    (field: keyof Draft, multiline = false) =>
    (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (event.key === "Escape") {
        if (!(field in latest.current.typed)) return;
        event.preventDefault();
        event.stopPropagation();
        const { [field]: _dropped, ...rest } = latest.current.typed;
        latest.current.typed = rest;
        setTyped(rest);
        setRefused(null);
      } else if (
        event.key === "Enter" &&
        !event.nativeEvent.isComposing &&
        (!multiline || event.metaKey || event.ctrlKey)
      ) {
        event.preventDefault();
        commit();
      }
    };
  const fieldProps = (field: keyof Draft, multiline = false) => ({
    onBlur: () => commit(),
    onKeyDown: fieldKeys(field, multiline),
  });
  const ref = scene.entry.ref ?? "";
  const href = ref.startsWith("ws/")
    ? (assetHref?.(ref.replace(HEADING, "")) ?? null)
    : null;
  const title = titleOf(model, id);

  const header = (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2 text-meta text-muted-foreground">
        <TypeGlyph type={scene.type} />
        {SCENE_TYPE_NAMES[scene.type]}
      </div>
      <div
        className="font-medium text-body break-words"
        data-slot="scene-panel-title"
        role="heading"
        aria-level={3}
        tabIndex={-1}
        data-panel-heading
      >
        {access === "restricted" ? SCENE_PANEL_LABELS.restricted : title}
      </div>
      <div className="text-meta text-muted-foreground">
        {stop >= 0
          ? SCENE_PANEL_LABELS.stop(stop + 1, stops.length, routeTitle)
          : SCENE_PANEL_LABELS.offRoute(routeTitle)}
      </div>
    </div>
  );

  if (access === "restricted")
    return (
      <div
        className="flex flex-col gap-3"
        data-slot="scene-panel"
        data-restricted="true"
      >
        {header}
        <div
          className="flex flex-col gap-2 rounded-md border bg-muted p-3"
          data-slot="scene-panel-restricted"
        >
          <div className="flex items-center gap-2 font-medium text-body">
            <Lock aria-hidden="true" className="size-4 text-muted-foreground" />
            {SCENE_PANEL_LABELS.restricted}
          </div>
          <p className="text-meta text-muted-foreground">
            {SCENE_PANEL_LABELS.restrictedWhy}
          </p>
          {kept ? (
            <p
              className="text-meta text-muted-foreground"
              role="status"
              data-slot="scene-panel-kept"
            >
              {SCENE_PANEL_LABELS.kept}
            </p>
          ) : editable ? (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                data-slot="scene-panel-keep"
                onClick={() => {
                  setKept(true);
                  context.announce(SCENE_PANEL_LABELS.kept);
                }}
              >
                {SCENE_PANEL_LABELS.keep}
              </Button>
              <Button
                size="sm"
                variant="outline"
                data-slot="scene-panel-remove"
                onClick={() => {
                  if (
                    context.apply(
                      [{ op: "removeScene", id }],
                      SCENE_PANEL_LABELS.remove,
                    )
                  ) {
                    context.select(null);
                    context.announce(SCENE_PANEL_LABELS.removed);
                  }
                }}
              >
                {SCENE_PANEL_LABELS.remove}
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    );

  return (
    <form
      className="flex min-w-0 flex-col gap-4"
      data-slot="scene-panel"
      onSubmit={(event) => {
        event.preventDefault();
        commit();
      }}
    >
      {header}
      {!editable ? (
        <p
          className="text-meta text-muted-foreground"
          data-slot="scene-panel-read-only"
        >
          {SCENE_PANEL_LABELS.readOnly}
        </p>
      ) : null}
      {scene.type === "slide" || href ? (
        <div className="flex flex-wrap gap-2">
          {scene.type === "slide" ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              {...lockProps(!editable)}
              data-slot="scene-panel-edit-slide"
              onClick={() => context.open(id)}
            >
              <PencilLine aria-hidden="true" />
              {SCENE_PANEL_LABELS.editSlide}
            </Button>
          ) : null}
          {href ? (
            <Button
              asChild
              size="sm"
              variant="outline"
              data-slot="scene-panel-open-asset"
            >
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={SCENE_PANEL_LABELS.openLabel(title)}
              >
                <ExternalLink aria-hidden="true" />
                {SCENE_PANEL_LABELS.open}
              </a>
            </Button>
          ) : null}
        </div>
      ) : null}

      {scene.provisional ? (
        <p className="text-meta text-muted-foreground">
          {SCENE_PANEL_LABELS.provisional}
        </p>
      ) : null}

      {scene.type === "diagram" ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-meta text-muted-foreground" id={`${ids}-lens`}>
            {SCENE_PANEL_LABELS.lens}
          </span>
          <ToggleGroup
            type="single"
            variant="outline"
            aria-labelledby={`${ids}-lens`}
            value={draft.lens}
            {...lockProps(!editable)}
            onValueChange={(value) => {
              if (!editable || !value) return;
              // A choice, not typing: written at once.
              set({ lens: value as Draft["lens"] });
              commit();
            }}
            className={cn(
              "justify-start",
              !editable && "cursor-not-allowed opacity-50",
            )}
            data-slot="scene-panel-lens"
          >
            <ToggleGroupItem value="technical" data-lens="technical">
              {SCENE_PANEL_LABELS.technical}
            </ToggleGroupItem>
            <ToggleGroupItem value="visual" data-lens="visual">
              {SCENE_PANEL_LABELS.visual}
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
      ) : null}
      {hasSteps(scene) ? <SceneSteps context={context} scene={scene} /> : null}
      {scene.type === "image" ? (
        <Field
          id={`${ids}-alt`}
          label={SCENE_PANEL_LABELS.alt}
          hint={SCENE_PANEL_LABELS.altHint}
        >
          <Input
            id={`${ids}-alt`}
            value={draft.alt}
            readOnly={!editable}
            {...lockProps(!editable)}
            aria-describedby={`${ids}-alt-hint`}
            onChange={(e) => set({ alt: e.target.value })}
            {...fieldProps("alt")}
            data-slot="scene-panel-alt"
          />
        </Field>
      ) : null}
      {scene.type === "document-excerpt" ? (
        <Field
          id={`${ids}-heading`}
          label={SCENE_PANEL_LABELS.heading}
          hint={SCENE_PANEL_LABELS.headingHint}
        >
          <Input
            id={`${ids}-heading`}
            value={draft.heading}
            readOnly={!editable}
            {...lockProps(!editable)}
            aria-describedby={`${ids}-heading-hint`}
            onChange={(e) => set({ heading: e.target.value })}
            {...fieldProps("heading")}
            data-slot="scene-panel-heading"
          />
        </Field>
      ) : null}
      {scene.type === "demo" ? (
        <Field id={`${ids}-address`} label={SCENE_PANEL_LABELS.address}>
          <Input
            id={`${ids}-address`}
            type="url"
            inputMode="url"
            value={draft.address}
            readOnly={!editable}
            {...lockProps(!editable)}
            onChange={(e) => set({ address: e.target.value })}
            {...fieldProps("address")}
            data-slot="scene-panel-address"
          />
        </Field>
      ) : null}

      <Field
        id={`${ids}-explanation`}
        label={SCENE_PANEL_LABELS.explanation}
        hint={SCENE_PANEL_LABELS.explanationHint}
      >
        <Textarea
          id={`${ids}-explanation`}
          rows={3}
          value={draft.explanation}
          readOnly={!editable}
          {...lockProps(!editable)}
          aria-describedby={`${ids}-explanation-hint`}
          onChange={(e) => set({ explanation: e.target.value })}
          {...fieldProps("explanation", true)}
          data-slot="scene-panel-explanation"
        />
      </Field>
      {scene.type !== "slide" ? (
        <>
          <Field id={`${ids}-notes`} label={SCENE_PANEL_LABELS.notes}>
            <Textarea
              id={`${ids}-notes`}
              rows={3}
              value={draft.notes}
              readOnly={!editable}
              {...lockProps(!editable)}
              onChange={(e) => set({ notes: e.target.value })}
              {...fieldProps("notes", true)}
              data-slot="scene-panel-notes"
            />
          </Field>
          <Field
            id={`${ids}-fallback`}
            label={SCENE_PANEL_LABELS.fallback}
            hint={
              scene.type === "demo"
                ? SCENE_PANEL_LABELS.fallbackRequired
                : SCENE_PANEL_LABELS.fallbackHint
            }
          >
            <Input
              id={`${ids}-fallback`}
              value={draft.fallback}
              readOnly={!editable}
              {...lockProps(!editable)}
              aria-invalid={demoNeedsFallback || undefined}
              aria-describedby={`${ids}-fallback-hint`}
              onChange={(e) => set({ fallback: e.target.value })}
              {...fieldProps("fallback")}
              data-slot="scene-panel-fallback"
            />
          </Field>
        </>
      ) : null}

      {editable && refused ? (
        // Not an alert: the studio's live region already speaks the reason.
        <p
          className="text-meta text-destructive-text"
          data-slot="scene-panel-refused"
        >
          {SCENE_PANEL_LABELS.notSaved(refused)}
        </p>
      ) : null}
    </form>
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
