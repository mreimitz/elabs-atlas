/**
 * DG-348: the New diagram starters the release ships (`starters/<kind>/<id>.yaml`), each with its
 * path below the starter layout and its text. Shared by the hosted New diagram
 * (`bundled-starters.ts`) and the content engine (`server/managed/engine-starters.ts`).
 *
 * This file's own body is the base list, the repository's `workspace/starters/`. Every build that
 * bundles the app (the atlasPack plugin, server/organization-pack-plugin.mjs) serves this module
 * with the active organization pack's starters layered over the base instead
 * (server/organization-pack-starters.mjs); a run without the plugin, such as a unit test's
 * module runner, sees the base list.
 */
const FILES = import.meta.glob<string>("../../workspace/starters/*/*.yaml", {
  query: "?raw",
  import: "default",
  eager: true,
});

export const RELEASE_STARTER_SOURCES: readonly {
  path: string;
  text: string;
}[] = Object.freeze(
  Object.entries(FILES).map(([path, text]) => ({
    path: path.slice("../../workspace/".length),
    text,
  })),
);
