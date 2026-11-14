/**
 * DG-293 S5: the route editor, the studio's "Routes" panel. Lists the story's named routes (the
 * default one is the main path, called "Main" when it has no title, never by its id), creates a
 * route, adds and removes a route's stops, marks each stop essential or optional, and makes a
 * route the main path. Every change is a story operation run through the studio context, so it is
 * one undoable step and writes only the route's own lines. The panel shows no duration: scene
 * estimates do not exist yet.
 */
import {
  Badge,
  Button,
  Checkbox,
  cn,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@elabs-ai/components-ui";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Fragment, useId, useState, type FormEvent } from "react";
import type { StudioContext, StudioPanel } from "./extensions";
import {
  addStopPlan,
  addableStops,
  mainPathPlan,
  moveStopPlan,
  newRoutePlan,
  optionalPlan,
  removeStopPlan,
  routeOnlySteps,
  routeNameProblem,
  routeRows,
  ROUTE_LABELS,
  stopRows,
  type Plan,
} from "./route-model";
import { lockProps } from "./studio-model";
import { studioRefusedToast } from "./studio-toast";

/** The lock props of a control with their class split off, so the caller can merge its own. */
function lockedProps(readOnly: boolean) {
  const lock = lockProps(readOnly);
  if (!("className" in lock)) return { props: lock, className: undefined };
  const { className, ...props } = lock;
  return { props, className };
}

/**
 * A move control at the end of its route. It is aria-disabled, not natively disabled: a stop moved
 * to an end keeps the focus (React puts it back on the pressed button after the move, which a
 * natively disabled button would refuse).
 */
const end = (atEnd: boolean) =>
  atEnd
    ? ({
        "aria-disabled": true,
        "data-at-end": "true",
        className: "opacity-50 cursor-not-allowed",
      } as const)
    : {};

/** Runs a plan as one undoable step and announces what happened. */
function run(
  context: StudioContext,
  label: string,
  plan: Plan | string | null,
) {
  if (!plan) return false;
  if (typeof plan === "string") {
    // A refused plan (a route's last stop, say) says why on screen too, not only to the live region.
    studioRefusedToast(context, plan);
    return false;
  }
  const ok = context.apply(plan.operations, label);
  if (ok) context.announce(plan.done);
  return ok;
}

export function RouteEditor({ context }: { context: StudioContext }) {
  const { model, editable } = context;
  const rows = routeRows(model);
  const [picked, setPicked] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const list = useId();
  const current =
    rows.find((r) => r.id === picked) ?? rows.find((r) => r.main) ?? rows[0];

  if (!model.story)
    return (
      <p className="text-meta text-muted-foreground">{ROUTE_LABELS.noStory}</p>
    );

  return (
    <div
      className="flex flex-col gap-4"
      data-slot="route-editor"
      role="region"
      aria-label={ROUTE_LABELS.region}
    >
      {!editable ? (
        <p
          className="text-meta text-muted-foreground"
          data-slot="route-readonly"
        >
          {ROUTE_LABELS.readOnly}
        </p>
      ) : null}
      <RadioGroup
        value={current?.id ?? ""}
        onValueChange={setPicked}
        aria-label={ROUTE_LABELS.heading}
        className="gap-1"
        data-slot="route-list"
      >
        {rows.map((route) => {
          const optionId = `${list}-${route.id}`;
          const selected = route.id === current?.id;
          return (
            <div
              key={route.id}
              className={cn(
                "flex items-center gap-2 rounded-md border px-2 py-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                selected ? "border-primary bg-muted" : "hover:bg-muted",
              )}
            >
              <RadioGroupItem
                id={optionId}
                value={route.id}
                aria-label={ROUTE_LABELS.select(route.name)}
                data-route-row={route.main ? "main" : "other"}
              />
              <Label
                htmlFor={optionId}
                className="flex min-w-0 flex-1 flex-col items-stretch gap-0.5 text-body font-normal"
              >
                <span
                  className="flex min-w-0 items-center gap-2"
                  data-slot="route-row-head"
                >
                  <span className="min-w-0 truncate font-medium">
                    {route.name}
                  </span>
                  {route.main ? (
                    <Badge variant="secondary" className="shrink-0">
                      {ROUTE_LABELS.mainPath}
                    </Badge>
                  ) : null}
                  <span className="ml-auto shrink-0 text-meta text-muted-foreground">
                    {ROUTE_LABELS.stops(route.stops)}
                  </span>
                </span>
                {route.audience ? (
                  <span className="block truncate text-meta text-muted-foreground">
                    {route.audience}
                  </span>
                ) : null}
              </Label>
            </div>
          );
        })}
      </RadioGroup>

      {editable ? (
        creating ? (
          <NewRouteForm context={context} onDone={() => setCreating(false)} />
        ) : (
          <Button
            variant="outline"
            size="sm"
            data-slot="route-new"
            onClick={() => setCreating(true)}
          >
            <Plus aria-hidden="true" />
            {ROUTE_LABELS.newRoute}
          </Button>
        )
      ) : null}

      {current ? <RouteStops context={context} routeId={current.id} /> : null}
    </div>
  );
}

function NewRouteForm({
  context,
  onDone,
}: {
  context: StudioContext;
  onDone: () => void;
}) {
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const field = useId();
  const hint = useId();
  const error = useId();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const plan = newRoutePlan(context.text, context.model, name);
    if (typeof plan === "string") {
      setProblem(plan);
      return;
    }
    if (run(context, "New route", plan)) onDone();
  };
  return (
    <form
      className="flex flex-col gap-2 rounded-md border p-2"
      data-slot="route-new-form"
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onDone();
        }
      }}
    >
      <label htmlFor={field} className="text-meta font-medium">
        {ROUTE_LABELS.newRouteName}
      </label>
      <Input
        id={field}
        value={name}
        autoFocus
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${hint} ${error}` : hint}
        onChange={(event) => {
          setName(event.target.value);
          setProblem(
            problem
              ? routeNameProblem(context.model, event.target.value)
              : null,
          );
        }}
      />
      <p id={hint} className="text-meta text-muted-foreground">
        {ROUTE_LABELS.newRouteHint}
      </p>
      {problem ? (
        <p
          id={error}
          role="alert"
          className="text-meta text-destructive-text"
          data-slot="route-new-problem"
        >
          {problem}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm">
          {ROUTE_LABELS.createRoute}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          {ROUTE_LABELS.cancel}
        </Button>
      </div>
    </form>
  );
}

function RouteStops({
  context,
  routeId,
}: {
  context: StudioContext;
  routeId: string;
}) {
  const { model, editable } = context;
  const route = routeRows(model).find((r) => r.id === routeId);
  const stops = stopRows(model, routeId);
  const addable = addableStops(model, routeId);
  const steps = routeOnlySteps(model, routeId);
  const [toAdd, setToAdd] = useState("");
  const selectId = useId();
  const checkId = useId();
  if (!route) return null;
  const locked = !editable || route.implicit;
  const lock = lockedProps(!editable);
  const moveProps = (atEnd: boolean) =>
    editable ? end(atEnd) : { ...lock.props, className: lock.className };
  return (
    <section
      className="flex flex-col gap-2"
      data-slot="route-stops"
      aria-label={ROUTE_LABELS.stopList(route.name)}
    >
      <div className="flex items-center gap-2">
        <h3 className="min-w-0 flex-1 truncate text-body font-medium">
          {route.name}
        </h3>
        {editable && !route.main ? (
          <Button
            size="sm"
            variant="outline"
            data-slot="route-make-main"
            aria-label={ROUTE_LABELS.makeMainFor(route.name)}
            onClick={() =>
              run(context, "Set main path", mainPathPlan(model, route.id))
            }
          >
            {ROUTE_LABELS.makeMain}
          </Button>
        ) : null}
      </div>
      {route.main ? (
        <p className="text-meta text-muted-foreground">{ROUTE_LABELS.isMain}</p>
      ) : null}
      {route.implicit ? (
        <p className="text-meta text-muted-foreground">
          {ROUTE_LABELS.slidesOnly}
        </p>
      ) : null}
      {stops.length ? (
        <ol className="flex flex-col gap-1" data-slot="route-stop-list">
          {stops.map((stop, index) => (
            <Fragment key={stop.id}>
              <li
                data-stop={index + 1}
                className="flex flex-col gap-1 rounded-md border px-2 py-1.5"
              >
                <div className="flex items-start gap-2">
                  <span className="w-5 shrink-0 text-meta text-muted-foreground">
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1 break-words text-body">
                    {stop.title}
                  </span>
                </div>
                <div className="flex items-center gap-1 pl-7">
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <Checkbox
                      id={`${checkId}-${stop.id}`}
                      checked={stop.optional}
                      disabled={editable && route.implicit}
                      aria-label={ROUTE_LABELS.skippable(stop.title)}
                      {...lock.props}
                      className={lock.className}
                      onCheckedChange={(value) =>
                        run(
                          context,
                          value === true ? "Mark optional" : "Mark essential",
                          optionalPlan(
                            model,
                            route.id,
                            stop.id,
                            value === true,
                          ),
                        )
                      }
                    />
                    <Label
                      htmlFor={`${checkId}-${stop.id}`}
                      className="text-meta font-normal"
                    >
                      {ROUTE_LABELS.optional}
                    </Label>
                  </div>
                  {!route.implicit ? (
                    <>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={ROUTE_LABELS.moveEarlier(stop.title)}
                        title={ROUTE_LABELS.moveEarlier(stop.title)}
                        data-slot="route-move-earlier"
                        {...moveProps(index === 0)}
                        onClick={() =>
                          run(
                            context,
                            "Move stop",
                            moveStopPlan(
                              model,
                              route.id,
                              stop.id,
                              -1,
                              context.text,
                            ),
                          )
                        }
                      >
                        <ArrowUp />
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={ROUTE_LABELS.moveLater(stop.title)}
                        title={ROUTE_LABELS.moveLater(stop.title)}
                        data-slot="route-move-later"
                        {...moveProps(index === stops.length - 1)}
                        onClick={() =>
                          run(
                            context,
                            "Move stop",
                            moveStopPlan(
                              model,
                              route.id,
                              stop.id,
                              1,
                              context.text,
                            ),
                          )
                        }
                      >
                        <ArrowDown />
                      </Button>
                    </>
                  ) : null}
                  {!locked ? (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={ROUTE_LABELS.removeStop(stop.title)}
                      title={ROUTE_LABELS.removeStop(stop.title)}
                      data-slot="route-remove-stop"
                      onClick={() =>
                        run(
                          context,
                          "Remove stop",
                          removeStopPlan(model, route.id, stop.id),
                        )
                      }
                    >
                      <Trash2 />
                    </Button>
                  ) : null}
                </div>
              </li>
              {steps.has(index) ? (
                <li
                  data-slot="route-only-step"
                  className="pl-7 text-meta text-muted-foreground"
                >
                  {ROUTE_LABELS.routeStep}
                </li>
              ) : null}
            </Fragment>
          ))}
        </ol>
      ) : (
        <p className="text-meta text-muted-foreground">
          {ROUTE_LABELS.stopsEmpty}
        </p>
      )}
      {!locked ? (
        addable.length ? (
          <div className="flex items-center gap-2" data-slot="route-add-stop">
            <Label htmlFor={selectId} className="sr-only">
              {ROUTE_LABELS.addStopField}
            </Label>
            <Select value={toAdd} onValueChange={setToAdd}>
              <SelectTrigger id={selectId} size="sm" className="min-w-0 flex-1">
                <SelectValue placeholder={ROUTE_LABELS.addStopChoose} />
              </SelectTrigger>
              <SelectContent>
                {addable.map((scene) => (
                  <SelectItem key={scene.id} value={scene.id}>
                    {scene.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              size="sm"
              variant="outline"
              disabled={!toAdd}
              onClick={() => {
                if (
                  run(context, "Add stop", addStopPlan(model, route.id, toAdd))
                )
                  setToAdd("");
              }}
            >
              {ROUTE_LABELS.addStopButton}
            </Button>
          </div>
        ) : (
          <p className="text-meta text-muted-foreground">
            {ROUTE_LABELS.noMoreScenes}
          </p>
        )
      ) : null}
    </section>
  );
}

/** The studio's `routes` panel; it replaces the shell's plain list of routes. */
export const routesPanel: StudioPanel = {
  id: "routes",
  label: "Routes",
  render: (context) => <RouteEditor context={context} />,
};
