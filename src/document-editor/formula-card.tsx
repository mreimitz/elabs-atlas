/**
 * DG-596 (M5): the small card over a value or calculation of the document ("Calculation" and
 * "Value" in the Insert menu; a click on a drawn result). A value has a name (unique in the
 * document; a taken name is refused in words) and its text; a calculation has the formula field
 * (names after `{` are the document's values, with their sample values), a name it may carry,
 * a format and decimals. The live result is the preview's own answer. Every change writes the
 * directive text exactly as its source syntax (the atom's `source`), so the Markdown source bar
 * shows it and untouched directives round-trip byte for byte. Enter saves and closes. Escape
 * closes the formula list first (the formula field's own), and a second Escape closes the card;
 * a directive that was inserted and never saved goes again with it.
 */
import {
  Button,
  Input,
  Popover,
  PopoverAnchor,
  PopoverContent,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@elabs-ai/components-ui";
import type { VirtualElement } from "@floating-ui/react-dom";
import { Calculator, Hash, Trash2 } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { FormulaEditor } from "../editor/formula/formula-editor";
import { formulaLanguage } from "../editor/formula/formula-language";
import type {
  FormulaContext,
  FormulaEvaluation,
} from "../editor/formula/formula-service";
import type { AtlasEditorHandle } from "./engine/create-editor";
import { FORMULA } from "./engine/formula-node";
import {
  atomAttrs,
  draftOf,
  formulaAtoms,
  labelHasLineBreak,
  namesBesides,
  nameProblem,
  trialOf,
  type FormulaDraft,
} from "./formula-card-model";
import type { EditorState } from "@milkdown/kit/prose/state";

export const FORMULA_CARD_LABELS = {
  calcTitle: "Calculation",
  valueTitle: "Value",
  formula: "Formula",
  name: "Name",
  valueText: "Value",
  nameOptional: "Name (optional)",
  format: "Format",
  decimals: "Decimals",
  currencyCode: "Currency code",
  automatic: "Automatic",
  number: "Number",
  percent: "Percent",
  currency: "Currency",
  date: "Date",
  result: "Shows",
  remove: "Remove",
  cancel: "Cancel",
  done: "Done",
  sample: "This document",
  nameEmpty: "A value needs a name.",
  formulaEmpty: "This calculation is empty.",
  labelLine: "A value or a formula has to stay on one line.",
} as const;

const L = FORMULA_CARD_LABELS;
const AUTO = "auto";
const FORMATS = ["number", "percent", "currency", "date"] as const;

/** Where a card stands: the atom's position, and whether it was just inserted. */
export interface FormulaCardTarget {
  pos: number;
  fresh: boolean;
}

export function FormulaCard({
  handle,
  state,
  target,
  close,
  report,
}: {
  handle: AtlasEditorHandle;
  state: EditorState;
  target: FormulaCardTarget;
  close: () => void;
  /**
   * Reports the document's change at once. A card's edit is a finished change, so it does not
   * wait for the engine's delayed report: an autosave is due straight away.
   */
  report: () => void;
}) {
  const atoms = useMemo(() => formulaAtoms(state.doc), [state.doc]);
  const index = atoms.findIndex((a) => a.pos === target.pos);
  const atom = atoms[index];
  const [draft, setDraft] = useState<FormulaDraft | null>(() =>
    atom ? draftOf(atom.node) : null,
  );
  const [problem, setProblem] = useState<string | null>(null);
  const saved = useRef(!target.fresh);
  /** The source text of the directive as the card last saw or wrote it. */
  const known = useRef<string | null>(
    atom ? String(atom.node.attrs.source) : null,
  );
  const nameId = useId();
  const textId = useId();

  // The directive went (undo, a deletion): the card goes with it.
  useEffect(() => {
    if (!atom) close();
  }, [atom, close]);

  const anchor = useMemo<VirtualElement>(
    () => ({
      contextElement: handle.view().dom,
      getBoundingClientRect: () => {
        const dom = handle.view().nodeDOM(target.pos) as HTMLElement | null;
        return dom?.getBoundingClientRect?.() ?? new DOMRect(0, 0, 0, 0);
      },
    }),
    [handle, target.pos],
  );

  const trial = useMemo(
    () => (draft && index >= 0 ? trialOf(atoms, index, draft) : null),
    [atoms, index, draft],
  );
  const names = useMemo(
    () => (index >= 0 ? namesBesides(atoms, index) : []),
    [atoms, index],
  );
  const context: FormulaContext = useMemo(
    () => ({
      kind: "document",
      names,
      ...(draft && draft.name.trim() !== "" ? { self: draft.name.trim() } : {}),
    }),
    [names, draft],
  );

  /** Writes `next` into the document when its name is acceptable. */
  const commit = useCallback(
    (next: FormulaDraft): boolean => {
      if (index < 0) return false;
      if (next.kind === "value" && next.name.trim() === "") {
        setProblem(L.nameEmpty);
        return false;
      }
      if (labelHasLineBreak(next.label)) {
        setProblem(L.labelLine);
        return false;
      }
      const refused = nameProblem(trialOf(atoms, index, next));
      setProblem(refused);
      if (refused) return false;
      const view = handle.view();
      const current = view.state.doc.nodeAt(target.pos);
      if (!current) return false;
      view.dispatch(
        view.state.tr.setNodeMarkup(target.pos, undefined, atomAttrs(next)),
      );
      report();
      saved.current = true;
      known.current = atomAttrs(next).source;
      setDraft(next);
      return true;
    },
    [atoms, index, handle, target.pos, report],
  );

  const remove = useCallback(() => {
    const view = handle.view();
    const node = view.state.doc.nodeAt(target.pos);
    // Only the card's own atom goes: another node there now (an edit moved things) stays.
    if (
      node &&
      node.type.name === FORMULA &&
      node.attrs.source === known.current
    ) {
      view.dispatch(
        view.state.tr.delete(target.pos, target.pos + node.nodeSize),
      );
      report();
    }
    close();
  }, [handle, target.pos, close, report]);

  /** Escape or a click away: the card closes, and an unsaved new directive goes. */
  const dismiss = useCallback(() => {
    if (!saved.current) remove();
    else close();
  }, [remove, close]);

  if (!atom || !draft) return null;
  const calc = draft.kind === "calc";
  const evaluateSample = (stored: string): FormulaEvaluation => {
    const result = trialOf(atoms, index, { ...draft, label: stored });
    // An error value keeps its own code (#DIV/0!, #REF!); only a refused formula is #CALC!.
    const failed = result?.value as { error?: unknown; message?: unknown };
    if (
      result?.error != null &&
      typeof failed === "object" &&
      failed !== null &&
      typeof failed.error === "string"
    )
      return {
        error: failed.error,
        words:
          typeof failed.message === "string" ? failed.message : result.error,
      };
    if (!result || result.error !== null)
      return {
        error: "#CALC!",
        words: result?.error ?? L.formulaEmpty,
      };
    return { value: result.text, display: result.text };
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (commit(draft)) close();
  };
  const [formatKind, code] = draft.format.split(":");
  const formatValue = formatKind ? formatKind : AUTO;
  const setFormat = (kind: string, currency = code || "CHF") =>
    commit({
      ...draft,
      format:
        kind === AUTO
          ? ""
          : kind === "currency"
            ? `currency:${currency}`
            : kind,
    });

  return (
    <Popover open onOpenChange={(open) => !open && dismiss()}>
      <PopoverAnchor virtualRef={{ current: anchor as unknown as Element }} />
      <PopoverContent
        align="start"
        sideOffset={8}
        collisionPadding={16}
        onOpenAutoFocus={(event) => {
          // A calculation's formula field takes the focus itself.
          if (calc) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          try {
            handle.view().focus();
          } catch {
            // The editor went with the page: nothing to hand the focus back to.
          }
        }}
        className="w-[min(24rem,calc(100vw-2rem))] p-4"
        data-slot="atlas-formula-card"
        data-kind={draft.kind}
        role="dialog"
        aria-label={calc ? L.calcTitle : L.valueTitle}
      >
        <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            {calc ? (
              <Calculator className="size-4" aria-hidden="true" />
            ) : (
              <Hash className="size-4" aria-hidden="true" />
            )}
            {calc ? L.calcTitle : L.valueTitle}
          </h2>
          {calc ? (
            <div className="flex flex-col gap-1">
              <span className="text-meta text-muted-foreground">
                {L.formula}
              </span>
              <FormulaEditor
                autoFocus
                value={draft.label}
                context={context}
                service={formulaLanguage}
                evaluateSample={evaluateSample}
                sampleLabel={L.sample}
                ariaLabel={L.formula}
                onSave={(stored) => {
                  if (stored.trim() === "") return;
                  if (commit({ ...draft, label: stored })) close();
                }}
              />
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              <label
                htmlFor={textId}
                className="text-meta text-muted-foreground"
              >
                {L.valueText}
              </label>
              <Input
                id={textId}
                value={draft.label}
                className="h-8"
                onChange={(event) =>
                  setDraft({ ...draft, label: event.target.value })
                }
                onBlur={() => commit(draft)}
              />
            </div>
          )}
          <div className="flex flex-col gap-1">
            <label htmlFor={nameId} className="text-meta text-muted-foreground">
              {calc ? L.nameOptional : L.name}
            </label>
            <Input
              id={nameId}
              value={draft.name}
              className="h-8"
              aria-invalid={problem !== null || undefined}
              autoFocus={!calc}
              onChange={(event) => {
                setProblem(null);
                setDraft({ ...draft, name: event.target.value });
              }}
              onBlur={() => commit(draft)}
            />
          </div>
          {calc ? (
            <div className="flex gap-2">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-meta text-muted-foreground">
                  {L.format}
                </span>
                <Select
                  value={formatValue}
                  onValueChange={(kind) => setFormat(kind)}
                >
                  <SelectTrigger aria-label={L.format} className="h-8">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={AUTO}>{L.automatic}</SelectItem>
                    {FORMATS.map((kind) => (
                      <SelectItem key={kind} value={kind}>
                        {L[kind]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {formatKind === "currency" ? (
                <div className="flex w-20 flex-col gap-1">
                  <span className="text-meta text-muted-foreground">
                    {L.currencyCode}
                  </span>
                  <Input
                    aria-label={L.currencyCode}
                    value={code ?? ""}
                    maxLength={3}
                    className="h-8 uppercase"
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        format: `currency:${event.target.value}`,
                      })
                    }
                    onBlur={() => commit(draft)}
                  />
                </div>
              ) : null}
              <div className="flex w-24 flex-col gap-1">
                <span className="text-meta text-muted-foreground">
                  {L.decimals}
                </span>
                <Select
                  value={draft.decimals === "" ? AUTO : draft.decimals}
                  onValueChange={(next) =>
                    commit({ ...draft, decimals: next === AUTO ? "" : next })
                  }
                >
                  <SelectTrigger aria-label={L.decimals} className="h-8">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={AUTO}>{L.automatic}</SelectItem>
                    {[0, 1, 2, 3, 4, 5, 6].map((n) => (
                      <SelectItem key={n} value={String(n)}>
                        {n}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          ) : (
            <p
              data-slot="formula-card-live"
              aria-live="polite"
              className="text-meta text-muted-foreground"
            >
              {L.result}:{" "}
              <b className="text-foreground tabular-nums">{trial?.text}</b>
            </p>
          )}
          {problem ? (
            <p role="alert" className="text-meta text-destructive-text">
              {problem}
            </p>
          ) : null}
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={L.remove}
              title={L.remove}
              onClick={remove}
            >
              <Trash2 aria-hidden="true" />
            </Button>
            <span className="me-auto" />
            <Button type="button" variant="ghost" size="sm" onClick={dismiss}>
              {L.cancel}
            </Button>
            {calc ? null : (
              <Button type="submit" size="sm">
                {L.done}
              </Button>
            )}
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
