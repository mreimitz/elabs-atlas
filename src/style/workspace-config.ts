import { parseDocument } from "yaml";
import { selectionIssues } from "./resolve-style";
import { readStyleSelection } from "../spec/dialect/aliases";
import type { StyleIssue, WorkspaceStyleConfig } from "./types";
export const STYLE_CONFIG_PATH = "atlas.config.yaml";
export function parseStyleConfig(text: string): {
  config?: WorkspaceStyleConfig;
  issues: StyleIssue[];
} {
  const fail = (
    message: string,
    path: (string | number)[] = [],
  ): { issues: StyleIssue[] } => ({
    issues: [
      { code: "style-config", source: STYLE_CONFIG_PATH, path, message },
    ],
  });
  if (text.length > 16_000)
    return fail("Workspace style configuration exceeds 16,000 characters.");
  try {
    const doc = parseDocument(text, { uniqueKeys: true });
    if (doc.errors.length) return fail(doc.errors[0]!.message);
    const data: unknown = doc.toJS({ maxAliasCount: 20 });
    if (data === null) return { config: {}, issues: [] };
    if (typeof data !== "object" || Array.isArray(data))
      return fail("Workspace configuration must be an object.");
    for (const key of Object.keys(data))
      if (key !== "styles")
        return fail("Only styles is supported in workspace configuration.", [
          key,
        ]);
    const value = data as Record<string, unknown>;
    const issues =
      "styles" in value
        ? selectionIssues(value.styles, ["styles"], undefined, {
            lensesOnly: true,
          }).map((issue) => ({
            ...issue,
            source: STYLE_CONFIG_PATH,
          }))
        : [];
    return issues.length
      ? { issues }
      : { config: spelledConfig(data as WorkspaceStyleConfig), issues };
  } catch (error) {
    return fail(
      error instanceof Error
        ? error.message
        : "Invalid workspace style configuration.",
    );
  }
}
/** DG-354: the configuration with each lens's profile in the pack's spelling (`readStyleSelection`). */
function spelledConfig(data: WorkspaceStyleConfig): WorkspaceStyleConfig {
  const config = structuredClone(data);
  if (config.styles) config.styles = readStyleSelection(config.styles);
  return config;
}
