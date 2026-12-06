/**
 * Types of safe-yaml.mjs (DG-64, DG-440, DG-441): the bounded YAML read and the YAML write
 * bounds. Pure and browser-safe (it imports only `yaml`, asset-kinds.mjs and store-errors.mjs);
 * DG-443's browser design-default reader holds a stored design to the write bounds with it.
 */
import type { parseAllDocuments } from "yaml";

/** The bounded, alias-free YAML read; throws `read-budget-exceeded` past its budget. */
export function safeYaml(
  yaml: string,
  budget?: { readonly lexemes: number; readonly nodes: number },
): { ok: true; value: unknown } | { ok: false };

/** The bounds a YAML write is held to (`YAML_WRITE_LIMITS`, `YAML_CATALOG_WRITE_LIMITS`). */
export interface YamlWriteLimits {
  readonly bytes: number;
  readonly depth: number;
  readonly flowDepth: number;
  readonly indent: number;
  readonly aliases: number;
  readonly aliasExpansion: number;
  readonly keyComparisons: number;
  readonly lexeme: number;
}
export const YAML_WRITE_LIMITS: YamlWriteLimits;
export const YAML_CATALOG_WRITE_LIMITS: YamlWriteLimits;

/** The name of a bound `yamlWriteProblem` reports. */
export type YamlBound =
  | "bytes"
  | "lexeme"
  | "flowDepth"
  | "indent"
  | "aliases"
  | "aliasExpansion"
  | "keyComparisons"
  | "depth"
  | "tags"
  | "schema";

/** The first bound a text breaks: its name, a sentence naming it, and where when known. */
export interface YamlWriteProblem {
  bound: YamlBound;
  message: string;
  range?: [number, number];
}

/** The first bound of `limits` that `text` breaks, or null when it holds all of them. */
export function yamlWriteProblem(
  text: unknown,
  limits?: YamlWriteLimits,
  options?: { parse?: typeof parseAllDocuments },
): YamlWriteProblem | null;

/** The source formats whose text is held to the YAML write bounds. */
export const YAML_SOURCE_FORMATS: readonly string[];

/** One `content-unreadable` dialect error naming a bound. */
export interface YamlBoundDiagnostic {
  severity: "error";
  stage: "dialect";
  code: "content-unreadable";
  message: string;
  range?: [number, number];
}

/** The diagnostics of kind `kind`'s text `yaml` past its kind's bounds, else null. */
export function yamlBoundsDiagnostics(
  kind: string,
  yaml: unknown,
): YamlBoundDiagnostic[] | null;

/** The diagnostics of one problem `yamlWriteProblem` found. */
export function yamlProblemDiagnostics(found: {
  message: string;
  range?: [number, number];
}): YamlBoundDiagnostic[];

/** `invalid-content` (HTTP 422) carrying `diagnostics` and `yamlLimit: true`. */
export function yamlLimitError(diagnostics: YamlBoundDiagnostic[]): Error & {
  code: "invalid-content";
  diagnostics: YamlBoundDiagnostic[];
  yamlLimit: true;
};

/** Throws `yamlLimitError` when kind `kind`'s text `yaml` is past its kind's bounds. */
export function requireYamlBounds(kind: string, yaml: unknown): void;

/** DG-533: a whiteboard's read budget for `safeYaml`. */
export const WHITEBOARD_READ_BUDGET: {
  readonly lexemes: number;
  readonly nodes: number;
};
