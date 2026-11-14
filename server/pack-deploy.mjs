// Deploy settings of the active organization pack (docs/organization-pack.md, "Deploy
// settings"): the Azure names, hosts, repository and sign-in labels that release and deploy
// scripts need. Values are data in the pack's `deploy.settings` JSON file, never secrets.
// Scripts read them through `node scripts/pack-value.mjs <path>`; nothing else names them.
import { readFileSync } from "node:fs";
import {
  loadOrganizationPack,
  OrganizationPackError,
} from "./organization-pack.mjs";

const SHAPE = {
  azure: {
    subscription: "string",
    resourceGroup: "string",
    registry: "string",
    registryTask: "string",
    containerApp: "string",
    postgresServer: "string",
    host: "string",
    hostNote: "string",
    decommissionedHosts: "strings",
  },
  repository: { slug: "string", branch: "string" },
  signIn: { accountLabel: "string" },
};
const OPTIONAL = new Set(["azure.hostNote"]);
const SLUG = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const PLACEHOLDER = /<[^<>]+>/;

/** Reads and checks the deploy settings of a loaded pack. Returns a frozen plain object. */
export function loadDeploySettings(pack) {
  const file = pack.files["deploy.settings"];
  const fail = (field, detail) => {
    throw new OrganizationPackError(pack.id, field, detail);
  };
  if (!file)
    fail("deploy.settings", "is not set: the pack has no deploy settings");
  let data;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    fail(
      "deploy.settings",
      `is not valid JSON (${String(error.message).split("\n")[0]})`,
    );
  }
  if (!data || typeof data !== "object" || Array.isArray(data))
    fail("deploy.settings", "must be a JSON object");
  for (const key of Object.keys(data))
    if (!(key in SHAPE))
      fail(`deploy.settings.${key}`, "is not a deploy setting");
  for (const [section, fields] of Object.entries(SHAPE)) {
    const value = data[section];
    if (!value || typeof value !== "object" || Array.isArray(value))
      fail(`deploy.settings.${section}`, "is required and must be an object");
    const allowed = fields;
    for (const key of Object.keys(value))
      if (!(key in allowed))
        fail(`deploy.settings.${section}.${key}`, "is not a deploy setting");
    for (const [key, kind] of Object.entries(allowed)) {
      const path = `${section}.${key}`;
      const item = value[key];
      if (item === undefined) {
        if (OPTIONAL.has(path)) continue;
        fail(`deploy.settings.${path}`, "is required");
      }
      const good =
        kind === "string"
          ? typeof item === "string" && item.trim() !== ""
          : Array.isArray(item) &&
            item.every((x) => typeof x === "string" && x.trim() !== "");
      if (!good)
        fail(
          `deploy.settings.${path}`,
          kind === "string"
            ? "must be a non-empty string"
            : "must be a list of non-empty strings",
        );
    }
  }
  if (
    !SLUG.test(data.repository.slug) &&
    !PLACEHOLDER.test(data.repository.slug)
  )
    fail("deploy.settings.repository.slug", "must look like owner/repository");
  return Object.freeze(JSON.parse(JSON.stringify(data)));
}

/** Loads the active pack's deploy settings (`id` or `ATLAS_PACK` chooses another). */
export function activeDeploySettings(options = {}) {
  const pack = loadOrganizationPack(options);
  return { pack, settings: loadDeploySettings(pack) };
}

/**
 * The value at a dotted path, or the derived `repository.taskContext` (build context of the
 * registry release task) and `repository.cloneUrl`. Returns a string or a list of strings;
 * undefined when the path names nothing.
 */
export function deployValue(settings, path) {
  if (path === "repository.cloneUrl")
    return `https://github.com/${settings.repository.slug}.git`;
  if (path === "repository.taskContext")
    return `${deployValue(settings, "repository.cloneUrl")}#${settings.repository.branch}`;
  let value = settings;
  for (const part of path.split(".")) {
    if (!value || typeof value !== "object" || !Object.hasOwn(value, part))
      return undefined;
    value = value[part];
  }
  return typeof value === "string" || Array.isArray(value) ? value : undefined;
}

/** Paths of every value that is still a placeholder such as `<your-subscription>`. */
export function placeholderPaths(settings) {
  const found = [];
  for (const [section, fields] of Object.entries(settings))
    for (const [key, value] of Object.entries(fields))
      if ([].concat(value).some((item) => PLACEHOLDER.test(item)))
        found.push(`${section}.${key}`);
  return found;
}

/** Throws unless every value is real: a deploy with placeholders is refused. */
export function assertDeployable(pack, settings) {
  const found = placeholderPaths(settings);
  if (found.length)
    throw new OrganizationPackError(
      pack.id,
      "deploy.settings",
      `still holds placeholder values (${found.join(", ")}); fill pack/${pack.id}/${pack.manifest.deploy.settings} before a release or deploy`,
    );
}
