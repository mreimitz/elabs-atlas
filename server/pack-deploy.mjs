// Deploy settings (docs/organization-pack.md, "Deploy settings"): the Azure names, hosts and
// repository that release and deploy scripts need. Since pack contract 2 they are no part of the
// organization pack: they live in `deploy/<target>/settings.json` at the repository root (the
// edition repository's deploy folder, contract C), today the one target `azure`. Values are data,
// never secrets. Scripts read them through `node scripts/pack-value.mjs <path>`; nothing else
// names them.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));

/** The deploy targets this checkout reads settings for. */
export const DEPLOY_TARGETS = Object.freeze(["azure"]);

/** The settings file of `target`, relative to the repository root. */
export const deploySettingsPath = (target = "azure") =>
  `deploy/${target}/settings.json`;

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
};
const OPTIONAL = new Set(["azure.hostNote"]);
const SLUG = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const PLACEHOLDER = /<[^<>]+>/;

/** Deploy settings that cannot be used. `message` is one line naming the file and the field. */
export class DeploySettingsError extends Error {
  constructor(file, field, detail) {
    super(
      field
        ? `Deploy settings (${file}): ${field} ${detail}`
        : `Deploy settings (${file}): ${detail}`,
    );
    this.name = "DeploySettingsError";
    this.code = "deploy-settings-invalid";
    this.file = file;
    this.field = field ?? null;
  }
}

/**
 * Reads and checks the deploy settings of `target` under `root`. Returns a frozen plain object.
 * Throws DeploySettingsError for a missing, unreadable or malformed file.
 */
export function loadDeploySettings({
  root = repositoryRoot,
  target = "azure",
} = {}) {
  if (!DEPLOY_TARGETS.includes(target))
    throw new DeploySettingsError(
      deploySettingsPath(target),
      null,
      `names no deploy target (known: ${DEPLOY_TARGETS.join(", ")})`,
    );
  const file = deploySettingsPath(target);
  const fail = (field, detail) => {
    throw new DeploySettingsError(file, field, detail);
  };
  let text;
  try {
    text = readFileSync(join(root, file), "utf8");
  } catch (error) {
    if (error.code === "ENOENT")
      fail(null, "does not exist: this checkout has no deploy settings");
    throw error;
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    fail(null, `is not valid JSON (${String(error.message).split("\n")[0]})`);
  }
  if (!data || typeof data !== "object" || Array.isArray(data))
    fail(null, "must be a JSON object");
  for (const key of Object.keys(data))
    if (!(key in SHAPE)) fail(key, "is not a deploy setting");
  for (const [section, fields] of Object.entries(SHAPE)) {
    const value = data[section];
    if (!value || typeof value !== "object" || Array.isArray(value))
      fail(section, "is required and must be an object");
    for (const key of Object.keys(value))
      if (!(key in fields))
        fail(`${section}.${key}`, "is not a deploy setting");
    for (const [key, kind] of Object.entries(fields)) {
      const path = `${section}.${key}`;
      const item = value[key];
      if (item === undefined) {
        if (OPTIONAL.has(path)) continue;
        fail(path, "is required");
      }
      const good =
        kind === "string"
          ? typeof item === "string" && item.trim() !== ""
          : Array.isArray(item) &&
            item.every((x) => typeof x === "string" && x.trim() !== "");
      if (!good)
        fail(
          path,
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
    fail("repository.slug", "must look like owner/repository");
  return Object.freeze(JSON.parse(JSON.stringify(data)));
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
export function assertDeployable(settings, { target = "azure" } = {}) {
  const found = placeholderPaths(settings);
  if (found.length)
    throw new DeploySettingsError(
      deploySettingsPath(target),
      null,
      `still holds placeholder values (${found.join(", ")}); fill it before a release or deploy`,
    );
}
