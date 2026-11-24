/**
 * DG-411 (RS-32 v2 README, editing rules 2, 4 and 5): the one inspector of the story page in Edit.
 * Nothing selected: the story (its routes, each a jump to its row, and the default transition).
 * A scene on a route: the scene (Edit <kind> first, title, what readers are told, how many routes
 * share it), Stop / Optional / Off for that route and its transition. A scene picked on the Scenes
 * tab: every route with a checkbox and the scene's place on it; a detour names its scene instead.
 * Every change is one call of the story-editing paths the DG-363 page used (`StorylinePageEdit`).
 */
import { useEffect, useState, type ReactNode } from "react";
import {
  Button,
  Checkbox,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@elabs-ai/components-ui";
import { Copy, GitBranch, Pencil, Trash2, X } from "lucide-react";
import {
  inheritedTransition,
  isNamedTransition,
  TRANSITION_NAMES,
} from "../../design/transition-model";
import type { NamedTransition } from "../stage/transition-resolve";
import type { SceneKey, SceneType } from "../manifest";
import type { StorylinePageEdit } from "./storyline-page";
import {
  BOARD_EDIT_LABELS as E,
  editSceneLabel,
  kindName,
  needsPrompt,
  sceneUse,
  type RouteRow,
} from "./story-board-model";
import type { Visibility } from "./storyline-model";
import type { OpeningTab } from "./explore-session";
import { FLOW_LABELS } from "./story-board-flow-model";

/** A scene on a route (Routes tab), or a scene without a route (Scenes tab). */
export interface BoardSelection {
  readonly route: string | null;
  readonly key: SceneKey;
}

export interface InspectedScene {
  readonly key: SceneKey;
  /** The title as written; a raw token or nothing shows the prompt. */
  readonly title: string | null;
  readonly type: SceneType | null;
  readonly linked: boolean;
  /** The scene it hangs from, when it is a detour no route stops at. */
  readonly detourOf: string | null;
}

const DEFAULT = "default";

function Tip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

/** A text field that writes when it loses focus or on Enter, and gives back on Escape. */
export function CommitField({
  value,
  label,
  placeholder,
  multiline = false,
  readOnly = false,
  slot,
  onCommit,
}: {
  value: string;
  label: string;
  placeholder: string;
  multiline?: boolean;
  readOnly?: boolean;
  slot: string;
  onCommit(next: string): void;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => {
    const next = text.replace(/\s*[\r\n]+\s*/g, " ").trim();
    if (next !== value.trim()) onCommit(next);
  };
  const shared = {
    value: text,
    placeholder,
    readOnly,
    "aria-label": label,
    "data-board-field": slot,
    onChange: (
      event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => setText(event.target.value),
    onBlur: commit,
    onKeyDown: (
      event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setText(value);
      } else if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        (event.currentTarget as HTMLElement).blur();
      }
    },
  };
  return (
    <label className="sb-f">
      <span>{label}</span>
      {multiline ? (
        <Textarea {...shared} rows={2} className="sb-in sb-area" />
      ) : (
        <Input {...shared} className="sb-in" />
      )}
    </label>
  );
}

export function TransitionSelect({
  label,
  value,
  offered,
  defaultLabel,
  slot,
  onChange,
}: {
  label: string;
  value: string | null;
  offered: readonly NamedTransition[];
  defaultLabel: string;
  slot: string;
  onChange(next: NamedTransition | null): void;
}) {
  const own =
    isNamedTransition(value) && offered.includes(value) ? value : null;
  return (
    <div className="sb-f">
      <span>{label}</span>
      <Select
        value={own ?? DEFAULT}
        onValueChange={(next) =>
          onChange(next === DEFAULT ? null : (next as NamedTransition))
        }
      >
        <SelectTrigger
          className="sb-in sb-select"
          aria-label={label}
          data-board-field={slot}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={DEFAULT}>{defaultLabel}</SelectItem>
          {offered.map((name) => (
            <SelectItem key={name} value={name}>
              {TRANSITION_NAMES[name]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export interface BoardInspectorProps {
  readonly edit: StorylinePageEdit;
  readonly rows: readonly RouteRow[];
  readonly tab: OpeningTab;
  readonly selection: BoardSelection | null;
  readonly scene: InspectedScene | null;
  /**
   * DG-413, Flow tab: what the inspector shows when no scene is inspected (the route, or the
   * link selected on the canvas) and which of the two it is. Without it, the story.
   */
  readonly flow?: { readonly mode: "route" | "link"; readonly view: ReactNode };
  onClose(): void;
  /** The story's route list: brings that row into view. */
  onJump(routeId: string): void;
}

export function BoardInspector(props: BoardInspectorProps) {
  const { selection, scene } = props;
  return (
    <aside
      className="sb-insp"
      data-board="inspector"
      data-inspecting={
        selection && scene ? "scene" : (props.flow?.mode ?? "story")
      }
      aria-label={
        selection && scene
          ? E.scene(null)
          : props.flow
            ? props.flow.mode === "link"
              ? FLOW_LABELS.link
              : FLOW_LABELS.routeHeading
            : E.story
      }
    >
      {selection && scene ? (
        <SceneInspector {...props} selection={selection} scene={scene} />
      ) : props.flow ? (
        props.flow.view
      ) : (
        <StoryInspector {...props} />
      )}
    </aside>
  );
}

function StoryInspector({ edit, rows, tab, onJump }: BoardInspectorProps) {
  const inherited = inheritedTransition("story", {
    design: edit.transitionDesign ?? null,
  });
  return (
    <>
      <header className="sb-ih">{E.story}</header>
      <section className="sb-is">
        <h4>{E.routesHeading}</h4>
        <div className="sb-iroutes">
          {rows.map((row) => (
            <button
              key={row.id}
              type="button"
              data-board-jump={row.id}
              onClick={() => onJump(row.id)}
            >
              <span aria-hidden />
              <span>{row.named ? row.title : E.routePrompt}</span>
              <em>
                {row.main ? E.mainCount(row.frames.length) : row.frames.length}
              </em>
            </button>
          ))}
        </div>
      </section>
      {edit.offeredTransitions && edit.onStoryTransition ? (
        <section className="sb-is">
          <TransitionSelect
            label={E.storyTransition}
            value={edit.storyTransition ?? null}
            offered={edit.offeredTransitions}
            defaultLabel={TRANSITION_NAMES[inherited.name]}
            slot="story-transition"
            onChange={(next) => edit.onStoryTransition?.(next)}
          />
        </section>
      ) : null}
      <section className="sb-is">
        <p className="sb-tip">{tab === "scenes" ? E.tipScenes : E.tipRoutes}</p>
      </section>
    </>
  );
}

function SceneInspector({
  edit,
  rows,
  selection,
  scene,
  onClose,
}: BoardInspectorProps & {
  selection: BoardSelection;
  scene: InspectedScene;
}) {
  const key = scene.key;
  const row = selection.route
    ? (rows.find((r) => r.id === selection.route) ?? null)
    : null;
  const at = row ? row.frames.findIndex((f) => f.key === key) : -1;
  const uses = sceneUse(rows, key);
  const shared = uses.filter((u) => u.position !== null).length;
  const kind = scene.linked ? "Section" : (kindName(scene.type) ?? "");
  const own = edit.ownScenes.has(key);
  const title = needsPrompt(scene.title) ? "" : (scene.title ?? "").trim();
  const heading =
    row && at >= 0
      ? E.scene(at + 1)
      : scene.detourOf !== null
        ? E.detour
        : E.scene(null);
  const state: Visibility = row ? edit.visibilityOf(key, row.id) : "off";
  const onlyHere = row
    ? (uses.find((u) => u.route === row.id)?.only ?? false)
    : false;
  const inherited = inheritedTransition("scene", {
    design: edit.transitionDesign ?? null,
    story: edit.storyTransition ?? null,
  });
  const inheritedName = TRANSITION_NAMES[inherited.name];
  // A scene that is some route's only stop stays: Delete says why (the DG-363 page's rule).
  const only = own ? edit.onlyStopOf(key) : null;
  return (
    <>
      <header className="sb-ih" data-board-heading>
        {heading}
        {kind ? <span>· {kind}</span> : null}
        <span className="sb-spacer" />
        <Tip label={E.addDetour}>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-7"
            aria-label={E.addDetour}
            data-board-action="add-detour"
            disabled={!own}
            onClick={() =>
              edit.onAddDetailScene(key, `More on ${title || kind}`)
            }
          >
            <GitBranch aria-hidden />
          </Button>
        </Tip>
        <Tip label={E.duplicate}>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-7"
            aria-label={E.duplicate}
            data-board-action="duplicate"
            disabled={!own}
            onClick={() => edit.onDuplicate(key, false)}
          >
            <Copy aria-hidden />
          </Button>
        </Tip>
        <Tip label={E.deleteScene}>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-7 text-destructive hover:text-destructive"
            aria-label={E.deleteScene}
            data-board-action="delete"
            disabled={!own || only !== null}
            title={only !== null ? E.onlyStop(only) : undefined}
            onClick={() => {
              edit.onDeleteScene(key);
              onClose();
            }}
          >
            <Trash2 aria-hidden />
          </Button>
        </Tip>
        <Tip label={E.close}>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-7 text-muted-foreground"
            aria-label={E.close}
            data-board-action="close"
            onClick={onClose}
          >
            <X aria-hidden />
          </Button>
        </Tip>
      </header>
      <section className="sb-is">
        <Button
          type="button"
          variant="secondary"
          className="sb-edit-scene"
          data-board-action="edit-scene"
          data-scene={key}
          onClick={() => edit.onEditScene(key)}
        >
          <Pencil aria-hidden />
          {editSceneLabel(scene.type, scene.linked)}
        </Button>
        <CommitField
          key={`title-${key}`}
          value={title}
          label={E.title}
          placeholder={E.titlePrompt}
          readOnly={!own}
          slot="scene-title"
          onCommit={(next) => {
            if (next) edit.onRenameScene(key, next);
          }}
        />
        <CommitField
          key={`told-${key}`}
          value={edit.explanationOf(key) ?? ""}
          label={E.told}
          placeholder={E.toldPrompt}
          multiline
          readOnly={!own}
          slot="scene-told"
          onCommit={(next) => edit.onExplanation(key, next || null)}
        />
        {row && shared > 1 ? (
          <p className="sb-tip" data-board="shared">
            {E.shared(shared)}
          </p>
        ) : null}
      </section>
      {!row ? (
        scene.detourOf !== null ? (
          <section className="sb-is">
            <p className="sb-tip" data-board="detour-of">
              {E.detourNote(scene.detourOf)}
            </p>
          </section>
        ) : (
          <section className="sb-is">
            <h4>
              {E.onRoutes}{" "}
              <span className="sb-ih-n">
                · {E.onRoutesCount(shared, rows.length)}
              </span>
            </h4>
            <ul className="sb-iroutes sb-checks" data-board="route-checks">
              {uses.map((use) => {
                const on = use.position !== null;
                return (
                  <li key={use.route}>
                    <label data-board-check={use.route}>
                      <Checkbox
                        checked={on}
                        disabled={on && use.only}
                        aria-label={use.title}
                        onCheckedChange={(checked) =>
                          edit.onVisibility(
                            key,
                            use.route,
                            checked === true ? "stop" : "off",
                          )
                        }
                      />
                      <span>{use.title}</span>
                      <em>{on ? E.position(use.position!) : ""}</em>
                    </label>
                  </li>
                );
              })}
            </ul>
          </section>
        )
      ) : (
        <section className="sb-is">
          <div className="sb-f">
            <span id={`sb-on-${row.id}`}>{E.onRoute(row.title)}</span>
            <ToggleGroup
              type="single"
              variant="segmented"
              size="sm"
              className="sb-seg"
              aria-labelledby={`sb-on-${row.id}`}
              data-board="visibility"
              value={state}
              onValueChange={(next) => {
                if (!next || next === state) return;
                edit.onVisibility(key, row.id, next as Visibility);
                if (next === "off") onClose();
              }}
            >
              <ToggleGroupItem value="stop" data-board-state="stop">
                {E.stop}
              </ToggleGroupItem>
              <ToggleGroupItem value="optional" data-board-state="optional">
                {E.optional}
              </ToggleGroupItem>
              <ToggleGroupItem
                value="off"
                data-board-state="off"
                disabled={onlyHere}
                title={onlyHere ? E.onlyStop(row.title) : undefined}
              >
                {E.off}
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
          {edit.offeredTransitions && edit.onSceneTransition ? (
            <TransitionSelect
              key={`tr-${key}`}
              label={E.sceneTransition}
              value={edit.sceneTransitionOf?.(key) ?? null}
              offered={edit.offeredTransitions}
              defaultLabel={
                inherited.source === "the story's default"
                  ? E.storyDefault(inheritedName)
                  : E.builtIn(inheritedName)
              }
              slot="scene-transition"
              onChange={(next) => edit.onSceneTransition?.(key, next)}
            />
          ) : null}
        </section>
      )}
    </>
  );
}
