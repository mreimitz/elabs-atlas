/** Types of research-bundle.mjs: the structure of a research bundle and document links (DG-146). */

import type {
  DocumentPart,
  ParsedDocumentBody,
} from "./document-references.mjs";

/** The topic: the text before the first part boundary (its front matter included). */
export interface BundleTopic {
  kind: "topic";
  /** The topic has no path. */
  path: null;
  /** Always 0: the document's front matter belongs to the topic. */
  start: number;
  /** After the document's front matter (`documentBodyStart`), at most `end`. */
  bodyStart: number;
  /** The first boundary's `start`, or the text length. */
  end: number;
}

/** A part as the parser found it (a copy), marked as a part. */
export interface BundlePart extends DocumentPart {
  kind: "part";
}

/** A part in reading order: never a null path, never a later duplicate. */
export interface BundleOrderedPart extends BundlePart {
  path: string;
}

/** The parse result the functions accept to avoid a second parse. */
export type BundleParse = Pick<ParsedDocumentBody, "parts">;

/** The topic and every boundary in text order (null paths and later duplicates included). */
export function bundleParts(
  text: string,
  parsed?: BundleParse,
): { topic: BundleTopic; parts: BundlePart[] };

/** The first part whose path is `path`, or null. */
export function bundlePart(
  text: string,
  path: string,
  parsed?: BundleParse,
): BundlePart | null;

/**
 * THE reading order of a bundle (DG-141's export uses it): the topic, then the part tree depth
 * first, a node's own part before its children, siblings by first appearance in the text.
 */
export function bundlePartsInReadingOrder(
  text: string,
  parsed?: BundleParse,
): [BundleTopic, ...BundleOrderedPart[]];

/**
 * A document link (RS-10 §2): `ws/<id>`, `ws/<id>#part:<path>`, `ws/<id>#section:<id>` or
 * `ws/<id>#part:<path>/section:<id>`. `part` and `section` are present only when written.
 */
export interface DocumentLink {
  documentId: string;
  part?: string;
  section?: string;
}

/** The link `value` names, or null for anything that is not exactly one of the four forms. */
export function parseDocumentLink(value: unknown): DocumentLink | null;

/** The link's text; throws a TypeError for an invalid id, part path or section id. */
export function formatDocumentLink(link: {
  documentId: string;
  part?: string | null;
  section?: string | null;
}): string;

/** The rules of the topic or of one part folder (copied from `.claude/okf/okf-profile.json`). */
export interface ResearchBundleRule {
  /** The `type` the front matter must name. */
  readonly type: string;
  /** The statuses it may have. */
  readonly statuses: readonly string[];
  /** Whether its body needs a level-1 `# Citations` heading (a warning when missing). */
  readonly citations: boolean;
}

/** The OKF rules table: the topic and each part folder. Deeply frozen. */
export const RESEARCH_BUNDLE_RULES: {
  readonly topic: ResearchBundleRule & {
    readonly type: "Research Topic";
  };
  readonly notes: ResearchBundleRule & { readonly type: "Research Note" };
  readonly outputs: ResearchBundleRule & { readonly type: "Research Output" };
  readonly sources: ResearchBundleRule & { readonly type: "Source Reference" };
};

/** At most this many diagnostics from `researchBundleDiagnostics`. */
export const RESEARCH_BUNDLE_DIAGNOSTIC_LIMIT: 200;

/** A bounded YAML reader: `ok` false when the text is not readable YAML. */
export type ResearchYamlReader = (yaml: string) => {
  ok: boolean;
  value?: unknown;
};

/** One diagnostic of the OKF rules for a part. */
export interface ResearchBundleDiagnostic {
  stage: "dialect";
  code:
    | "yaml-syntax"
    | "wrong-type"
    | "missing-field"
    | "wrong-field-type"
    | "not-in-enum";
  severity: "error" | "warning";
  /** `parts/<part path>` (the part) or `parts/<part path>:<field>` (one field). */
  path: string;
  message: string;
  /** String offsets [start, end) into the whole text. */
  range: [number, number];
}

/**
 * The OKF rules' diagnostics of every checked part of a research document (the caller decides
 * that `text` is one); the topic's fields are the research kind's (document-kinds.mjs).
 */
export function researchBundleDiagnostics(
  text: string,
  options: {
    readYaml: ResearchYamlReader;
    parsed?: Pick<ParsedDocumentBody, "parts" | "headings">;
  },
): ResearchBundleDiagnostic[];

/** The key a YAML line writes at its top level, without trailing blanks, or null (linear time). */
export function topLevelKey(line: string): string | null;
