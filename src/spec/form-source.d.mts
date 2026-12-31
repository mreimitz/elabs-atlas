/** Types of form-source.mjs: the form source, version 1 (DG-590). */
import type { TableDiagnostic } from "./table-source.mjs";
import type { SharedLists } from "./table-workbook.mjs";

export type FormNames = "fixed" | "typed";
export type FormAfter = "own" | "totals";
/** A sound form, as its source holds it. */
export interface FormSource {
  form: 1;
  title: string;
  intro?: string;
  /** `ws/<id>`. */
  table: string;
  questions: string[];
  required?: string[];
  names?: Record<string, FormNames>;
  after?: FormAfter;
  once?: boolean;
  hideNames?: boolean;
  /** `YYYY-MM-DD`, the last day the form takes answers. */
  closes?: string;
}
export type FormProblem = TableDiagnostic;
export type AskedType =
  "text" | "number" | "date" | "check" | "choice" | "person" | "link";
export interface FormQuestion {
  key: string;
  label: string;
  type: AskedType;
  options?: string[];
  unit?: string;
  required: boolean;
  many?: true;
  /** Of a link only; absent when the form does not say yet. */
  names?: FormNames;
}

export declare const FORM_LIMITS: {
  readonly source: number;
  readonly problems: number;
};
export declare const HIDDEN_NAMES_ANSWERS: 5;
export declare const FORM_KEYS: readonly (keyof FormSource)[];
export declare const FORM_DEFAULTS: {
  readonly after: FormAfter;
  readonly once: boolean;
  readonly hideNames: boolean;
};
export declare const ASKED_TYPES: readonly AskedType[];

export declare function parseFormSource(text: string): {
  form: FormSource | null;
  problems: FormProblem[];
};
export declare function formSettings(form: FormSource): {
  after: FormAfter;
  once: boolean;
  hideNames: boolean;
  closes: string | null;
};
export declare function askableColumns(table: unknown): {
  askable: { key: string; label: string; type: AskedType }[];
  refused: {
    key: string;
    label: string;
    type: string;
    code: "worked-out";
    message: string;
  }[];
};
export declare function formTableProblems(
  form: Pick<FormSource, "questions" | "names">,
  table: unknown,
): FormProblem[];
export declare function questionsOf(
  form: Pick<FormSource, "questions" | "required" | "names">,
  table: unknown,
  lists?: SharedLists,
): FormQuestion[];
export declare function startingCells(
  form: Pick<FormSource, "questions">,
  table: unknown,
  lists?: SharedLists,
): { status?: string };
export declare function isFormOpen(
  form: Pick<FormSource, "closes">,
  day: string,
  state?: { closed?: boolean },
): boolean;
export declare function showsTotals(
  form: Pick<FormSource, "after" | "hideNames">,
  now: { answers: number; open: boolean },
): boolean;
/** What `changeForm` takes: any key but the version; null takes an optional key away. */
export type FormChange = {
  [K in Exclude<keyof FormSource, "form">]?: FormSource[K] | null;
};
export declare function changeForm(
  yaml: string,
  set: FormChange,
): { yaml: string; problems: FormProblem[] };
