// The default update repository of the local operations service: the active organization
// pack's deploy.repository.slug (docs/organization-pack.md, "Deploy settings"). The operations
// image holds no Node dependencies, so this reads the pack's JSON files directly and repeats
// the pack selection rule of server/organization-pack.mjs: ATLAS_PACK, else the only pack other
// than "neutral", else "neutral". Where the loader would refuse (several packs and no
// ATLAS_PACK, an unknown pack, a symbolic link instead of a pack directory or pack.json) or the
// slug is a placeholder, the result is "": the form field stays empty and the person enters the
// repository in Settings.
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));

export function defaultUpdatesRepository({
  env = process.env,
  directory = join(root, "pack"),
} = {}) {
  try {
    const kind = (path) => {
      try {
        return lstatSync(path);
      } catch {
        return null;
      }
    };
    const hasPack = (id) =>
      !!kind(join(directory, id))?.isDirectory() &&
      !!kind(join(directory, id, "pack.json"))?.isFile();
    let id = (env.ATLAS_PACK ?? "").trim();
    if (!id) {
      const others = readdirSync(directory).filter(
        (name) => name !== "neutral" && hasPack(name),
      );
      if (others.length > 1) return "";
      id = others.length === 1 ? others[0] : "neutral";
    }
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(id) || !hasPack(id)) return "";
    const manifest = JSON.parse(
      readFileSync(join(directory, id, "pack.json"), "utf8"),
    );
    const file = manifest.deploy?.settings;
    if (typeof file !== "string" || file.includes("..")) return "";
    const slug = JSON.parse(readFileSync(join(directory, id, file), "utf8"))
      .repository?.slug;
    return typeof slug === "string" && /^[^<>\s]+\/[^<>\s]+$/.test(slug)
      ? slug
      : "";
  } catch {
    return "";
  }
}
