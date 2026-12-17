/**
 * DG-547: what a theme package draft's page shows, from the draft's text, the published package
 * and the server's answer about the draft (`getDesignDraftPackage`). Pure, for the tests.
 */
import { parse } from "yaml";
import type { DesignPackage, MemberKind } from "../../design/design-model";
import { readAt, setScalar } from "../../spec/design-splice.mjs";
import { parseVersion } from "../../spec/semver.mjs";
import type { DesignPackageBump } from "../guards";

export interface PackageDraftRow {
  kind: MemberKind;
  name: string;
  /** How the draft differs from the published package; null: not at all. */
  change: "changed" | "added" | "removed" | null;
  /** The version the published package holds; null for a design the draft adds. */
  currentVersion: string | null;
  /** The version submitting would publish; null for a design the draft removes. */
  nextVersion: string | null;
  /** Why a changed design needs its step. */
  reasons: readonly string[];
  /**
   * What Edit opens: the person's draft of the design, else a draft from the version the package
   * holds. Null where there is nothing to edit here: a removed design, or an added one, whose
   * changes are its own until the package holds it.
   */
  edit: { draftId: string } | { publicationId: string } | null;
}

export interface PackageDraftText {
  name: string | null;
  label: string | null;
  description: string | null;
  version: string | null;
  members: { kind: MemberKind; name: string; version: string }[];
}

const words = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

/** The draft's text as the page reads it; null while it is not YAML with keys. */
export function readPackageDraft(text: string): PackageDraftText | null {
  let value: unknown;
  try {
    value = parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const file = value as Record<string, unknown>;
  const designs = (kind: MemberKind, key: string) => {
    const map = file[key];
    return map && typeof map === "object" && !Array.isArray(map)
      ? Object.entries(map).map(([name, version]) => ({
          kind,
          name,
          version: String(version),
        }))
      : [];
  };
  const theme = words(file.theme);
  return {
    name: words(file.package),
    label: words(file.label),
    description: words(file.description),
    version: words(file.version),
    members: [
      ...(theme
        ? [
            {
              kind: "theme" as const,
              name: theme,
              version: String(file["theme-version"] ?? ""),
            },
          ]
        : []),
      ...designs("story-template", "story-designs"),
      ...designs("document-design", "document-designs"),
    ],
  };
}

/**
 * The page's rows: the designs the draft names, its theme first, then those it removes. `bump`
 * holds only designs that differ, so one it does not name is as published.
 */
export function packageDraftRows(
  draft: PackageDraftText | null,
  pack: DesignPackage | undefined,
  bump: Pick<DesignPackageBump, "members"> | null,
): PackageDraftRow[] {
  const published = pack?.members ?? [];
  const named = draft?.members ?? published;
  const key = (entry: { kind: string; name: string }) =>
    `${entry.kind}:${entry.name}`;
  const held = new Set(named.map(key));
  return [...named, ...published.filter((entry) => !held.has(key(entry)))].map(
    ({ kind, name, version }) => {
      const before = published.find((m) => m.kind === kind && m.name === name);
      const diff = bump?.members.find(
        (m) => m.kind === kind && m.name === name,
      );
      const change = !held.has(key({ kind, name }))
        ? "removed"
        : pack && !before
          ? "added"
          : diff?.change === "changed"
            ? "changed"
            : null;
      return {
        kind,
        name,
        change,
        currentVersion: before?.version ?? diff?.currentVersion ?? null,
        nextVersion:
          change === "removed"
            ? null
            : change === "changed"
              ? (diff?.proposedVersion ?? null)
              : (before?.version ?? diff?.proposedVersion ?? (version || null)),
        reasons: diff?.reasons ?? [],
        edit:
          change === "removed" || change === "added"
            ? null
            : diff?.draftId
              ? { draftId: diff.draftId }
              : before
                ? { publicationId: before.publicationId }
                : null,
      };
    },
  );
}

/** Whether `value` can be a package's version (a release, as the server asks). */
export function isPackageVersion(value: string): boolean {
  const version = parseVersion(value.trim());
  return version !== null && version.pre.length === 0;
}

/**
 * The text with the package's own version set, one change of one value; null when the line cannot
 * be written here (the person changes it in Source).
 */
export function withPackageVersion(
  text: string,
  version: string,
): string | null {
  const read = readAt(text, ["version"]);
  if (!read.ok) return null;
  const result = setScalar(text, {
    path: ["version"],
    value: version.trim(),
    read: read.value as string | null | undefined,
  });
  return result.ok ? result.text : null;
}
