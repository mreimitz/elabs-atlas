// DG-103: release content the managed builds ship. The repository catalog's YAML sources and the
// starter files; never examples, templates, components, images or any other workspace file.
const RELEASE_SOURCE =
  /^(?:catalog\/(?:[a-z0-9][a-z0-9-]*\.yaml|parts\/[a-z0-9][a-z0-9-]*\.yaml|\.folders\.yaml)|workspace\/starters\/[a-z]+\/[a-z0-9][a-z0-9-]*\.yaml)$/;
// Organization pack files (docs/organization-pack.md): any file of a pack except its working
// folder (split/), which never ships. The pack plugin only ever names the active pack's files.
const PACK_SOURCE =
  /^pack\/[a-z0-9][a-z0-9-]*\/(?!split\/)[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/;

// DG-348: inside a pack's starters folder only the New diagram starters are release content;
// the seeded examples, templates and components there stay out of every bundle, as in workspace/.
const PACK_STARTER = /^starters\/[a-z]+\/[a-z0-9][a-z0-9-]*\.yaml$/;

/**
 * True for a repository path the managed build may bundle as release content. `starterFolders`
 * are the repository paths of the packs' starters folders (`packStarterFolders`).
 */
export function releaseSourcePath(relative, { starterFolders = [] } = {}) {
  const path = relative.split("?")[0];
  for (const folder of starterFolders)
    if (path.startsWith(`${folder}/`))
      return PACK_STARTER.test(path.slice(folder.length + 1));
  return RELEASE_SOURCE.test(path) || PACK_SOURCE.test(path);
}

/** The repository path of a loaded pack's starters folder, as a list (empty without one). */
export function packStarterFolders(pack, root) {
  const folder = pack?.files?.["starters.folder"];
  if (!folder) return [];
  const prefix = root.endsWith("/") ? root : `${root}/`;
  return folder.startsWith(prefix) ? [folder.slice(prefix.length)] : [];
}
