/** Types of story-template.mjs: the brand template manifest, its contract and versions (DG-222). */

export interface TemplateDiagnostic {
  code:
    | "template-yaml"
    | "template-schema"
    | "template-reference"
    | "template-literal";
  severity: "error";
  /** JSON pointer into the manifest. */
  path: string;
  message: string;
  /** The failing JSON Schema keyword (template-schema only). */
  keyword?: string;
}

/** A manifest that passed validateTemplate (schema/story-template.v1.json). */
export type TemplateManifest = Record<string, unknown> & {
  template: string;
  version: string;
  /** PDF sheet dimensions in points; absent retains the legacy print size. */
  printSize?: { width: number; height: number };
  /** False omits invisible PDF bookmark headings; defaults to true. */
  printOutline?: boolean;
  waitingScreen?: { source: string };
  stage?: {
    background?:
      | {
          kind: "colour";
          colour: import("../../src/spec/story-stage.mjs").StageRole;
        }
      | {
          kind: "gradient";
          from: import("../../src/spec/story-stage.mjs").StageRole;
          to: import("../../src/spec/story-stage.mjs").StageRole;
          angle?: number;
        }
      | {
          kind: "image";
          artwork: string;
          colour?: import("../../src/spec/story-stage.mjs").StageRole;
        };
    transition?: import("../../src/spec/story-stage.mjs").StageTransition;
  };
};

export interface TemplateVocabulary {
  pattern: string;
  issued: string[];
  ink: Record<string, string>;
  /** A `pr-fill-*` class always names its ink; a DG-430 panel fill (`pr-<panel>`) may leave it inherited. */
  fill: Record<string, { background: string; ink?: string }>;
  /** DG-418: `pr-outline-<token>` (solid) and `pr-outline-dashed-<token>` (dashed) classes. */
  outline: Record<string, { token: string; style: "solid" | "dashed" }>;
  /** One CSS text; every rule sits inside `@layer content`. */
  css: string;
}

export type ReleaseLevel = "major" | "minor" | "patch";
export interface BumpReason {
  bump: ReleaseLevel;
  path: string;
  message: string;
}

export const TEMPLATE_SCHEMA: Record<string, unknown>;
export const SCHEMA_KEYWORDS: readonly string[];
export const MAX_TEMPLATE_LENGTH: number;
export const CLASS_PATTERN: string;

export function validateTemplate(value: unknown): TemplateDiagnostic[];
export function parseTemplate(text: string): {
  manifest: TemplateManifest | null;
  diagnostics: TemplateDiagnostic[];
};
export function templateVocabulary(
  manifest: TemplateManifest,
): TemplateVocabulary | null;
/** The compiler contract (story-compile.mjs `contract`), or null when invalid. */
export function contractFromManifest(
  manifest: TemplateManifest,
  options?: { icons?: Record<string, string[]> },
): Record<string, unknown> | null;

export function compareVersions(a: string, b: string): -1 | 0 | 1 | null;
export function requiredBump(
  previous: TemplateManifest,
  next: TemplateManifest,
): {
  /** The minimum step: major when anything was removed or narrowed, else patch. */
  bump: "major" | "patch";
  /** The highest level the reasons suggest (additions suggest minor). */
  suggested: ReleaseLevel;
  reasons: BumpReason[];
};
export function checkPublication(
  previous: TemplateManifest | null,
  next: TemplateManifest,
): {
  ok: boolean;
  declared: ReleaseLevel | null;
  required: "major" | "patch" | null;
  reasons: BumpReason[];
  problems: {
    code: "version-not-greater" | "version-bump-too-small";
    message: string;
  }[];
};
/** DG-321: the version-step half of `checkPublication`, for any design kind. */
export function checkPublicationStep(
  previousVersion: string,
  version: string,
  required: { bump: "major" | "patch"; reasons: BumpReason[] },
): {
  ok: boolean;
  declared: ReleaseLevel | null;
  required: "major" | "patch";
  reasons: BumpReason[];
  problems: {
    code: "version-not-greater" | "version-bump-too-small";
    message: string;
  }[];
};
