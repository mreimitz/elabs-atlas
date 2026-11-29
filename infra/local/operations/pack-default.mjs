// The default update repository of the local operations service: `repository.slug` of the
// checkout's deploy settings, deploy/azure/settings.json (docs/organization-pack.md, "Deploy
// settings"; no part of the organization pack since pack contract 2). The operations image holds
// no Node dependencies, so this reads the JSON file directly. A missing or malformed file, or a
// slug that is still a placeholder, gives "": the form field stays empty and the person enters
// the repository in Settings.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));

export function defaultUpdatesRepository({
  file = join(root, "deploy", "azure", "settings.json"),
} = {}) {
  try {
    const slug = JSON.parse(readFileSync(file, "utf8")).repository?.slug;
    return typeof slug === "string" && /^[^<>\s]+\/[^<>\s]+$/.test(slug)
      ? slug
      : "";
  } catch {
    return "";
  }
}
