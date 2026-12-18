/**
 * DG-596 M2b: the real formula language behind the editor's `FormulaLanguageService`. A thin
 * mapping of `src/spec/formula/` onto the interface; no logic of its own beyond the two shapes
 * that differ (the checker's `dependsOn` returns keys, the editor's answers yes or no; the
 * checker's `maxArgs` may be infinite).
 */
import {
  FORMULA_FUNCTIONS,
  NOT_AVAILABLE,
  check,
  parse,
  readFormula,
  showFormula,
  tokenize,
} from "../../spec/formula/index.mjs";
import type {
  FormulaContext,
  FormulaDiagnostic,
  FormulaFunction,
  FormulaLanguageService,
  FormulaParseResult,
  FormulaToken,
} from "./formula-service";

const functions = FORMULA_FUNCTIONS as unknown as readonly FormulaFunction[];

export const formulaLanguage: FormulaLanguageService = {
  functions,
  notAvailable: NOT_AVAILABLE as Readonly<Record<string, string>>,
  tokenize: (text) => tokenize(text) as FormulaToken[],
  parse: (text) => parse(text) as FormulaParseResult,
  check: (ast, context: FormulaContext) => {
    const { dependsOn, ...rest } = context;
    return check(ast, {
      ...rest,
      // The editor asks "does this key use the calculation being edited?"; the checker walks
      // keys, so a yes leads straight to that calculation. The host's `dependsOn` must be
      // transitive (a key that reaches `self` through others also answers yes): the checker
      // does not walk further than the one step this returns.
      dependsOn:
        dependsOn && context.self !== undefined
          ? (key: string) => (dependsOn(key) ? [context.self as string] : [])
          : undefined,
    }) as FormulaDiagnostic[];
  },
  readFormula: (display, names) => readFormula(display, names),
  showFormula: (stored, names) => showFormula(stored, names),
};
