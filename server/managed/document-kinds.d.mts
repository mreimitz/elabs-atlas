/** Shared, pure document kind registry and front-matter check (DG-140). */

/**
 * Owner decision of 2026-10-16 (DG-146): the severity of a research topic's `type` or `status`
 * outside its fixed choices; the single place that decides whether such a value blocks a shared
 * save.
 */
export const RESEARCH_TOPIC_CHOICE_SEVERITY: "warning";
export type DocumentKindId =
  | "solution-design"
  | "reference-architecture"
  | "product-description"
  | "research"
  | "customer-story"
  | "release-notes";
/** DG-260: the kinds the Document step offers (`offered` is not `false`). */
export type OfferedDocumentKindId = Exclude<DocumentKindId, "release-notes">;

export type DocumentExportStyle =
  | "customer-cover"
  | "internal-reference"
  | "customer-brochure"
  | "internal-report";

export type DocumentKindField =
  | { readonly name: string; readonly type: "text" }
  | {
      readonly name: string;
      readonly type: "one-of";
      readonly values: readonly string[];
      /**
       * The severity of a text outside `values` (a value that is not text is then
       * `wrong-field-type`, an error); absent: every value outside is an error.
       */
      readonly outside?: "error" | "warning";
    }
  | { readonly name: string; readonly type: "text-list" };

export interface DocumentKindSection {
  readonly title: string;
  readonly guidance: string;
}

export interface DocumentKind {
  readonly id: DocumentKindId;
  readonly label: string;
  readonly description: string;
  readonly exportStyle: DocumentExportStyle;
  /** DG-249: the main hero's variant when neither the body nor the front matter's `hero` names one. */
  readonly heroDefault: MainHeroVariant;
  readonly fields: readonly DocumentKindField[];
  readonly sections: readonly DocumentKindSection[];
  /** DG-260: `false` for a kind only its own flow creates (release notes); absent otherwise. */
  readonly offered?: false;
}

export interface FrontMatterDiagnostic {
  stage: "dialect";
  code: "missing-field" | "wrong-field-type" | "not-in-enum";
  /** `error`, or a one-of field's `outside` severity for a text outside its values. */
  severity: "error" | "warning";
  /** The front-matter field name, such as `customer` or `kind`. */
  path: string;
  message: string;
}

export const DOCUMENT_KINDS: readonly DocumentKind[];
export const DOCUMENT_KIND_IDS: readonly DocumentKindId[];
export function documentKind(id: DocumentKindId): DocumentKind;
export function documentKind(id: unknown): DocumentKind | undefined;
/** The diagnostic for one required field of `kind` and its value, or null when it is fine. */
export function fieldDiagnostic(
  kind: DocumentKind,
  field: DocumentKindField,
  value: unknown,
): FrontMatterDiagnostic | null;
/** `value` is the parsed front matter; null is empty front matter. */
export function frontMatterDiagnostics(
  value: unknown,
  options?: { published?: readonly string[] },
): FrontMatterDiagnostic[];

/** DG-249: a document's main hero variant, the values of the front matter's `hero`. */
export type MainHeroVariant = "editorial" | "split" | "cover";
export const MAIN_HERO_VARIANTS: readonly MainHeroVariant[];
/**
 * DG-249: the variant the Web view draws the main hero with: `written` (the body hero's) when it
 * is a main one, else the front matter's `hero`, else the kind's `heroDefault`, else editorial.
 */
export function heroVariantOf(
  value: unknown,
  written?: string,
): MainHeroVariant;

/** DG-377: the archetypes the front matter's `reader` names (RS-33 contract 4 section 1). */
export type ReaderArchetype = "article" | "reference" | "hub";
export const READER_ARCHETYPES: readonly ReaderArchetype[];
/** DG-377: the warning for a `reader` outside `READER_ARCHETYPES`, or null. */
export function readerDiagnostic(value: unknown): FrontMatterDiagnostic | null;

/** DG-166: the designs a document can name in its front matter's `design`. */
export type DocumentDesignId = "plain" | "whitepaper";
export const DOCUMENT_DESIGN_IDS: readonly DocumentDesignId[];
/** DG-166: the design each export style prints with when `design` names none. */
export const EXPORT_STYLE_DESIGNS: Readonly<
  Record<DocumentExportStyle, DocumentDesignId>
>;
/** DG-166: the diagnostic of a front matter's `design` value, or null when it is fine. */
export function designDiagnostic(
  value: unknown,
  options?: { published?: readonly string[] },
): FrontMatterDiagnostic | null;
/** DG-166: `design` when it names one, else the kind's export style's, else `plain`. */
export function documentDesignOf(
  value: unknown,
  tenantDefault?: string | null,
): DocumentDesignId;
export function documentChosenDesign(value: unknown): DocumentDesignId | null;
