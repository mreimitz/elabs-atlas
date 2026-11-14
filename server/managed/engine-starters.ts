/**
 * DG-112: the starter files the release ships (`workspace/starters/<kind>/<id>.yaml`, the
 * only workspace files the managed engine may bundle, see scripts/managed-release-sources.mjs,
 * with the organization pack's layered over them, DG-348 `src/managed/release-starters.ts`),
 * for the hosted `diagram_kinds` tool. The same files the hosted app's New diagram lists
 * (`src/managed/bundled-starters.ts`).
 */
import { RELEASE_STARTER_SOURCES } from "../../src/managed/release-starters";

export interface StarterFile {
  kind: string;
  id: string;
  text: string;
}

/** Every bundled starter file, sorted by kind then id. */
export const STARTER_FILES: readonly StarterFile[] =
  RELEASE_STARTER_SOURCES.map(({ path, text }) => {
    const [kind, file] = path.split("/").slice(-2);
    return { kind, id: file.replace(/\.yaml$/, ""), text };
  }).sort(
    (a, b) =>
      a.kind.localeCompare(b.kind) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
