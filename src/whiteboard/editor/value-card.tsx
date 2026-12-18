/**
 * DG-596 (M6): the small card over a sticky, text or shape. "Use as a value" names the object so
 * a calculation can read it as `{Name}`; clicking a drawn calculation opens the formula field
 * with its live result. The card stands beside the object on the board's paper, below it
 * where there is room. Escape closes it (the formula field keeps its own Escape for its list).
 */
import { Button, Input, Switch } from "@elabs-ai/components-ui";
import { Calculator } from "lucide-react";
import {
  useId,
  useMemo,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import { formulaLanguage } from "../../editor/formula/formula-language";
import { FormulaEditor } from "../../editor/formula/formula-editor";
import type {
  FormulaContext,
  FormulaEvaluation,
} from "../../editor/formula/formula-service";
import {
  calcNames,
  dependsOnName,
  findCalcs,
} from "../../spec/whiteboard-formulas.mjs";
import type { EditorController, ValueCard } from "./editor-controller";
import { EDITOR_LABELS as labels } from "./editor-labels";
import { textFieldOf } from "./editor-tools";

const WIDTH = 340;

export function ValueCardView({
  controller,
  card,
  close,
  focusCanvas,
}: {
  controller: EditorController;
  card: ValueCard;
  close: () => void;
  focusCanvas: () => void;
}) {
  const { store } = controller;
  const board = useSyncExternalStore(store.subscribeBoard, store.getBoard);
  useSyncExternalStore(store.subscribeCamera, () => store.getCamera());
  const object = board?.objects.find((o) => o.id === card.id);
  const box = object && "box" in object ? object.box : null;
  if (!board || !object || !box) return null;
  const camera = store.getCamera();
  const rect = {
    x: camera.x + box.x * camera.k,
    y: camera.y + box.y * camera.k,
    w: box.w * camera.k,
    h: box.h * camera.k,
  };
  const done = () => {
    close();
    focusCanvas();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.stopPropagation();
    done();
  };
  return (
    <div
      data-slot="whiteboard-value-card"
      role="group"
      aria-label={
        card.mode === "name" ? labels.valueCardLabel : labels.calculation
      }
      className="pointer-events-auto absolute z-[2] rounded-md bg-surface-elevated p-3 text-sm shadow-ring-sm"
      style={{
        width: WIDTH,
        left: Math.max(8, rect.x),
        top: rect.y + rect.h + 8,
      }}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {card.mode === "name" ? (
        <NameForm
          controller={controller}
          id={card.id}
          name={(object as { name?: string }).name ?? ""}
          done={done}
        />
      ) : (
        <CalcForm
          controller={controller}
          id={card.id}
          index={card.index}
          done={done}
        />
      )}
    </div>
  );
}

function NameForm({
  controller,
  id,
  name,
  done,
}: {
  controller: EditorController;
  id: string;
  name: string;
  done: () => void;
}) {
  const [on, setOn] = useState(name !== "");
  const [typed, setTyped] = useState(name);
  const [refused, setRefused] = useState(false);
  const inputId = useId();
  const save = () => {
    const next = typed.trim();
    if (!on || next === "") {
      if (name !== "") controller.setValueName(id, null);
      done();
      return;
    }
    if (next === name) return done();
    if (controller.setValueName(id, next)) done();
    else setRefused(true);
  };
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <div className="flex items-center gap-2">
        <Switch
          checked={on}
          onCheckedChange={(next) => {
            setOn(next);
            if (!next && name !== "") {
              controller.setValueName(id, null);
              done();
            }
          }}
          aria-labelledby={`${inputId}-use`}
        />
        <label id={`${inputId}-use`} className="font-medium">
          {labels.useAsValue}
        </label>
      </div>
      {on && (
        <label className="flex items-center gap-2" htmlFor={inputId}>
          <span className="text-muted-foreground">{labels.valueName}</span>
          <Input
            id={inputId}
            autoFocus
            value={typed}
            placeholder={labels.valueNamePlaceholder}
            className="h-8 min-w-0 flex-1"
            aria-invalid={refused || undefined}
            onChange={(event) => {
              setTyped(event.target.value);
              setRefused(false);
            }}
          />
        </label>
      )}
      {refused && (
        <p role="alert" className="text-destructive">
          {labels.valueNameTaken}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={done}>
          {labels.calcCancel}
        </Button>
        <Button type="submit" size="sm">
          {labels.calcDone}
        </Button>
      </div>
    </form>
  );
}

function CalcForm({
  controller,
  id,
  index,
  done,
}: {
  controller: EditorController;
  id: string;
  index: number;
  done: () => void;
}) {
  const { store } = controller;
  const board = useSyncExternalStore(store.subscribeBoard, store.getBoard);
  const model = store.getFormulas();
  const object = board?.objects.find((o) => o.id === id) as
    (Record<string, unknown> & { name?: string }) | undefined;
  const field = textFieldOf(object as never);
  const calc = useMemo(
    () =>
      findCalcs(String(field && object ? (object[field] ?? "") : ""))[index],
    [field, object, index],
  );
  const self = object?.name;
  const context: FormulaContext = useMemo(
    () => ({
      kind: "whiteboard",
      names: calcNames(board?.objects ?? [], { exclude: id }),
      self,
      dependsOn:
        model && self
          ? (key: string) => dependsOnName(model, key, self)
          : undefined,
    }),
    [board, id, self, model],
  );
  if (!model || !calc) return null;
  const evaluateSample = (stored: string): FormulaEvaluation => {
    const trial = model.trial(stored, {
      format: calc.format,
      decimals: calc.decimals,
      self,
    });
    return trial.note
      ? { error: trial.circle ? "#CIRCLE!" : "#CALC!", words: trial.note }
      : { value: trial.shown, display: trial.shown };
  };
  return (
    <div className="flex flex-col gap-2">
      <h2 className="flex items-center gap-2 font-semibold">
        <Calculator className="size-4" aria-hidden="true" />
        {labels.calculation}
      </h2>
      <span className="text-muted-foreground">{labels.calcFormula}</span>
      <FormulaEditor
        autoFocus
        value={calc.formula}
        context={context}
        service={formulaLanguage}
        evaluateSample={evaluateSample}
        ariaLabel={labels.calcFormula}
        onSave={(stored) => {
          controller.setCalcFormula(id, index, stored);
          done();
        }}
      />
      <div className="flex justify-end">
        <Button type="button" variant="ghost" size="sm" onClick={done}>
          {labels.calcCancel}
        </Button>
      </div>
    </div>
  );
}
