/**
 * DG-609: what the "Import a file" start of the New design system dialog needs, as pure functions
 * for the tests: the format a file name gives, the size refusal, the request body, and the
 * one-off sentence that reports an import. The server decides again (413, 422).
 */
import type { DesignImportReport } from "../managed/guards";
import type { ImportDesignSystemInput } from "../managed/client";

/** The most a file may be before it is sent (the server's own bound, decoded). */
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;

/** What the file field offers. */
export const IMPORT_ACCEPT = ".md,.json,.pptx,.potx,.pdf";

export type ImportFormat = "design-md" | "tokens-json" | "pptx" | "pdf";

/** The format a file name gives by its extension; null for any other. */
export function importFormatOf(name: string): ImportFormat | null {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return null;
  switch (name.slice(dot + 1).toLowerCase()) {
    case "md":
      return "design-md";
    case "json":
      return "tokens-json";
    case "pptx":
    case "potx":
      return "pptx";
    case "pdf":
      return "pdf";
    default:
      return null;
  }
}

export const IMPORT_FILE_WORDS = {
  unknown:
    "Atlas reads a DESIGN.md, a design tokens file (.json), a PowerPoint (.pptx or .potx) or a PDF. Choose one of those.",
  empty: "This file is empty. Choose another.",
  tooLarge: "This file is larger than 5 MB. Choose a smaller one.",
  unreadable: "Atlas could not read this file. Choose it again.",
} as const;

/** Why a chosen file cannot be sent, as a sentence; null when it can. */
export function importFileProblem(file: {
  name: string;
  size: number;
}): string | null {
  if (importFormatOf(file.name) === null) return IMPORT_FILE_WORDS.unknown;
  if (file.size === 0) return IMPORT_FILE_WORDS.empty;
  if (file.size > IMPORT_MAX_BYTES) return IMPORT_FILE_WORDS.tooLarge;
  return null;
}

/** Standard base64 of `bytes`, in chunks so a large file does not overflow the call stack. */
export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

/**
 * The import request for a file: a DESIGN.md or tokens JSON file goes as text, a PowerPoint or PDF as base64. `bytes`
 * are the file's content.
 */
export function importRequest(input: {
  format: ImportFormat;
  bytes: Uint8Array;
  design: { name: string; label: string };
  folderId: string;
  basedOn?: string | null;
}): ImportDesignSystemInput {
  const common = {
    name: input.design.name,
    label: input.design.label,
    ...(input.folderId ? { folderId: input.folderId } : {}),
    ...(input.basedOn && input.folderId ? { basedOn: input.basedOn } : {}),
  };
  return input.format === "design-md" || input.format === "tokens-json"
    ? {
        ...common,
        format: input.format,
        text: new TextDecoder().decode(input.bytes),
      }
    : { ...common, format: input.format, file: toBase64(input.bytes) };
}

/** How many values an import brought in, all parts together. */
export function broughtCount(brought: DesignImportReport["brought"]): number {
  return (
    brought.colours +
    brought.type +
    brought.scale +
    brought.logos +
    brought.artwork +
    brought.rules +
    (brought.layouts ?? 0) +
    (brought.description ? 1 : 0)
  );
}

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/** The most left-out values the report names; the rest are counted. */
export const REPORT_NAMED = 3;

/**
 * The import's one-off result: a title (how many values came in) and a description (how many
 * need checking, what was left out). Shown once, when the system opens.
 */
export function importReportWords(report: DesignImportReport): {
  title: string;
  description: string;
} {
  const brought = broughtCount(report.brought);
  const left = report.notImported.length + report.notImportedOmitted;
  const named = report.notImported
    .slice(0, REPORT_NAMED)
    .map((item) => item.key)
    .filter(Boolean);
  const rest = left - named.length;
  const parts = [
    report.checks > 0
      ? `${plural(report.checks, "value needs", "values need")} checking.`
      : "Nothing needs checking.",
    left > 0
      ? `Not brought in: ${named.join(", ")}${rest > 0 ? (named.length ? ` and ${rest} more` : plural(rest, "value", "values")) : ""}.`
      : "",
  ];
  return {
    title: `Design system created. ${plural(brought, "value", "values")} brought in.`,
    description: parts.filter(Boolean).join(" "),
  };
}
