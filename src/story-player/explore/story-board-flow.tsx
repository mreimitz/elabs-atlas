/**
 * DG-413 (RS-32 v2 README, "Flow tab", agreed 2026-11-24): the parts of the story page's third tab
 * that are the page's own. The canvas is the one flow component (`StudioMap`), mounted by the
 * page's host through `BoardFlow.canvas`; here are the route chooser in the tab row, the shelf
 * of scenes not on the chosen route, and the inspector's route and link views. Every change is
 * one call of the page's story-editing paths or one apply of the studio the canvas edits.
 */
import { useState, type ReactNode } from "react";
import {
  Button,
  Checkbox,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@elabs-ai/components-ui";
import { Copy, Trash2, X } from "lucide-react";
import type { StudioContext } from "../../story-studio/extensions";
import { deleteConnection } from "../../story-studio/connection-panel";
import {
  connectionPlan,
  type ConnectionView,
} from "../../story-studio/route-model";
import { titleOf } from "../../story-studio/studio-model";
import { FLOW_SCENE_MIME } from "../../story-studio/flow-route";
import {
  inheritedTransition,
  TRANSITION_NAMES,
} from "../../design/transition-model";
import type { SceneKey } from "../manifest";
import type { ScenePicture } from "./scene-preview";
import { ScenePreview } from "./scene-preview";
import type { StorylinePageEdit } from "./storyline-page";
import {
  BOARD_EDIT_LABELS as E,
  plural,
  type RouteRow,
} from "./story-board-model";
import {
  FLOW_KINDS,
  FLOW_LABELS as F,
  flowRouteOptions,
  type FlowMeaning,
  type FlowRouteLike,
} from "./story-board-flow-model";
import { CommitField, TransitionSelect } from "./story-board-inspector";

/** What the page's host gives the Flow tab. Without it the page has no Flow tab (harnesses). */
export interface BoardFlow {
  /** The chosen route, or `WHOLE_STORY`, when the host keeps it (Edit: its actions open a route). */
  readonly route?: string | null;
  onRoute?(route: string): void;
  /**
   * The canvas: one route's line (a route id) or the whole story's free map (`WHOLE_STORY`).
   * Reading, a scene chosen on it is the host's to open.
   */
  canvas(route: string): ReactNode;
  /**
   * Edit: the studio the canvas edits (its model, its selection, its one-step apply). The shelf
   * and the inspector read and change the story through it.
   */
  readonly studio?: StudioContext;
}

function Tip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The field where Routes has its Find field: which route the canvas draws, or the whole story.
 * Walk hooks: the trigger carries `data-flow-route`, each option `data-flow-route-value`.
 */
export function FlowChooser({
  routes,
  value,
  onChange,
}: {
  routes: readonly FlowRouteLike[];
  value: string;
  onChange(next: string): void;
}) {
  const options = flowRouteOptions(routes);
  return (
    <div className="sb-flow-pick">
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger
          className="sb-in sb-select"
          aria-label={F.route}
          data-flow-route={value}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem
              key={option.value}
              value={option.value}
              data-flow-route-value={option.value}
            >
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** One scene on the shelf: what its tile shows. */
export interface ShelfScene {
  readonly key: SceneKey;
  readonly title: string;
  readonly kind: string | null;
  readonly type: Parameters<typeof ScenePreview>[0]["scene"]["type"];
}

/**
 * Under the canvas in Edit: the scenes the chosen route does not take. A tile is dragged onto the
 * line (the canvas reads `FLOW_SCENE_MIME`); without a mouse, its picture is a button that adds
 * the scene at the route's end.
 */
export function FlowShelf({
  routeTitle,
  scenes,
  picture,
  onAdd,
}: {
  routeTitle: string;
  scenes: readonly ShelfScene[];
  picture?: ScenePicture;
  onAdd(key: SceneKey): void;
}) {
  return (
    <section
      className="sb-shelf"
      data-flow="shelf"
      aria-label={F.shelfTitle(routeTitle)}
    >
      <p>
        <b>{F.shelfTitle(routeTitle)}</b> · {plural(scenes.length, "scene")} ·{" "}
        {F.shelfHint}
      </p>
      {scenes.length ? (
        <ul className="sb-shelf-row">
          {scenes.map((scene) => (
            <li
              key={scene.key}
              className="sb-shelf-card"
              data-flow-shelf={scene.key}
              draggable
              onDragStart={(event) => {
                event.dataTransfer.setData(FLOW_SCENE_MIME, scene.key);
                event.dataTransfer.setData("text/plain", scene.key);
                event.dataTransfer.effectAllowed = "copyMove";
              }}
            >
              <button
                type="button"
                className="sb-shelf-frame"
                aria-label={F.shelfAdd(scene.title, routeTitle)}
                data-board-tip={F.shelfTip}
                data-board-tip-side="top"
                data-flow-action="add-to-route"
                onClick={() => onAdd(scene.key)}
              >
                <ScenePreview
                  scene={{
                    key: scene.key,
                    title: scene.title,
                    type: scene.type,
                  }}
                  {...(picture ? { picture } : {})}
                  width={192}
                />
              </button>
              <span>
                <b>{scene.title}</b>
                {scene.kind ? <small>{scene.kind}</small> : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** Nothing selected on the canvas: the chosen route (name, for whom, main, transition). */
export function FlowRouteInspector({
  edit,
  row,
}: {
  edit: StorylinePageEdit;
  row: RouteRow;
}) {
  const inherited = inheritedTransition("story", {
    design: edit.transitionDesign ?? null,
  });
  return (
    <>
      <header className="sb-ih" data-board-heading>
        {F.routeHeading}
        <span>· {plural(row.scenes, "scene")}</span>
        <span className="sb-spacer" />
        <Tip label={F.duplicateRoute}>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-7"
            aria-label={F.duplicateRoute}
            data-board-action="duplicate-route"
            disabled={!edit.canAddRoute}
            onClick={() => edit.onNewRoute(row.id)}
          >
            <Copy aria-hidden />
          </Button>
        </Tip>
        <Tip label={F.deleteRoute}>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-7 text-destructive hover:text-destructive"
            aria-label={F.deleteRoute}
            data-board-action="delete-route"
            disabled={row.main}
            onClick={() => edit.onDeleteRoute(row.id)}
          >
            <Trash2 aria-hidden />
          </Button>
        </Tip>
      </header>
      <section className="sb-is">
        <CommitField
          key={`name-${row.id}`}
          value={row.named ? row.title : ""}
          label={F.name}
          placeholder={E.routePrompt}
          slot="route-name"
          onCommit={(next) => {
            if (next) edit.onRenameRoute(row.id, next);
          }}
        />
        <CommitField
          key={`for-${row.id}`}
          value={row.audience ?? ""}
          label={F.forWhom}
          placeholder={F.forPrompt}
          slot="route-audience"
          onCommit={(next) => edit.onRouteAudience(row.id, next || null)}
        />
        <div className="sb-iroutes sb-checks">
          <label data-board-check="main">
            <Checkbox
              checked={row.main}
              disabled={row.main}
              aria-label={F.mainRoute}
              onCheckedChange={(checked) => {
                if (checked === true) edit.onMainRoute(row.id);
              }}
            />
            <span>{F.mainRoute}</span>
            <em>{F.mainHint}</em>
          </label>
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
        <p className="sb-tip">{F.tip}</p>
      </section>
    </>
  );
}

/**
 * A link selected on the canvas: its kind (Next, Detour, Link: the story's continue, explore and
 * go-to), the words readers see, where it starts and where it goes, and delete. The kind and
 * label are written as the studio's connection panel writes them (`connectionPlan`), the delete
 * as its delete (`deleteConnection`).
 */
export function FlowLinkInspector({
  studio,
  view,
  stops,
  onClose,
}: {
  studio: StudioContext;
  view: ConnectionView;
  /** The chosen route's stops, for the scenes' numbers. */
  stops: readonly string[];
  onClose(): void;
}) {
  const { connection } = view;
  const [problem, setProblem] = useState<string | null>(null);
  const model = studio.model;
  const named = (id: string) => {
    const at = stops.indexOf(id);
    return at >= 0 ? `${at + 1} · ${titleOf(model, id)}` : titleOf(model, id);
  };
  const write = (next: { meaning: FlowMeaning; label: string }) => {
    const plan = connectionPlan(view, next);
    if (typeof plan === "string") return setProblem(plan);
    setProblem(null);
    if (!plan) return;
    if (studio.apply(plan.operations, "Edit connection"))
      studio.announce(plan.done);
  };
  const meaning = connection.meaning as FlowMeaning;
  const label = connection.label ?? "";
  const scenes = model.story?.scenes.flatMap((s) => (s.id ? [s.id] : [])) ?? [];
  return (
    <>
      <header className="sb-ih" data-board-heading>
        {F.link}
        <span>· {F.kindLine[meaning]}</span>
        <span className="sb-spacer" />
        <Tip label={`${F.deleteLink}  ⌫`}>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-7 text-destructive hover:text-destructive"
            aria-label={F.deleteLink}
            aria-keyshortcuts="Delete Backspace"
            data-board-action="delete-link"
            disabled={!studio.editable}
            onClick={() => deleteConnection(studio, connection)}
          >
            <Trash2 aria-hidden />
          </Button>
        </Tip>
        <Tip label={`${F.close}  Esc`}>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-7 text-muted-foreground"
            aria-label={F.close}
            data-board-action="close"
            onClick={onClose}
          >
            <X aria-hidden />
          </Button>
        </Tip>
      </header>
      <section className="sb-is">
        <div className="sb-f">
          <span id={`sb-kind-${connection.id}`}>{F.kind}</span>
          <ToggleGroup
            type="single"
            variant="segmented"
            size="sm"
            className="sb-seg"
            aria-labelledby={`sb-kind-${connection.id}`}
            data-board="link-kind"
            value={meaning}
            onValueChange={(next) => {
              if (!next || next === meaning) return;
              write({ meaning: next as FlowMeaning, label });
            }}
          >
            {FLOW_KINDS.map((kind) => (
              <ToggleGroupItem
                key={kind.meaning}
                value={kind.meaning}
                data-board-kind={kind.meaning}
              >
                {kind.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          {problem ? (
            <p className="sb-tip" role="alert" data-board="link-problem">
              {problem}
            </p>
          ) : null}
        </div>
        <CommitField
          key={`label-${connection.id}`}
          value={label}
          label={F.label}
          placeholder={F.labelPrompt}
          slot="link-label"
          onCommit={(next) => write({ meaning, label: next })}
        />
        <label className="sb-f">
          <span>{F.from}</span>
          <Input
            className="sb-in"
            readOnly
            value={named(connection.from ?? "")}
            data-board-field="link-from"
          />
        </label>
        <div className="sb-f">
          <span>{F.to}</span>
          <Select
            value={connection.to ?? ""}
            onValueChange={(to) => {
              if (!to || to === connection.to) return;
              studio.apply(
                [{ op: "retargetConnection", id: connection.id, to }],
                F.retarget,
              );
            }}
          >
            <SelectTrigger
              className="sb-in sb-select"
              aria-label={F.to}
              data-board-field="link-to"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {scenes
                .filter((id) => id !== connection.from)
                .map((id) => (
                  <SelectItem key={id} value={id}>
                    {named(id)}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
      </section>
      <section className="sb-is">
        <p className="sb-tip">
          {F.linkTip(view.from, connection.label ?? null, meaning)}
        </p>
      </section>
    </>
  );
}
