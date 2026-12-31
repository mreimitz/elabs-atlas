/** Types of form-start.mjs: what a new form can start from (DG-590). */
import type { FormAfter, FormProblem } from "./form-source.mjs";

export type FormStartId = "blank" | "poll" | "feedback" | "request";
export interface FormStart {
  readonly id: FormStartId;
  readonly name: string;
  readonly line: string;
  readonly intro: string | null;
  readonly after: FormAfter;
  /** The columns the form asks; the table's others are the owner's. */
  readonly questions: readonly string[];
  readonly table: {
    readonly one: string;
    readonly columns: readonly {
      readonly key: string;
      readonly label: string;
      readonly type: string;
      readonly options?: readonly string[];
    }[];
    readonly views: readonly object[];
  };
}
export declare const ANSWERS_REF: "ws/<answers>";
export declare const FORM_STARTS: readonly FormStart[];
export declare const FOR_A_TABLE: {
  readonly id: "table";
  readonly name: string;
};
export declare function formStart(id: string): FormStart | null;
export declare function newForm(
  id: string,
  name?: string | null,
):
  | { form: string; table: string; error: "" }
  | { form: null; table: null; error: string }
  | null;
export declare function formAt(
  yaml: string,
  tableId: string,
): { yaml: string; problems: FormProblem[] };
export declare function formForTable(
  source: unknown,
  given: { id: string; name?: string | null },
): { form: string; error: "" } | { form: null; error: string };
