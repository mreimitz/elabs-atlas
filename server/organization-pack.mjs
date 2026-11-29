// The organization pack loader (docs/organization-pack.md). One loader for server start,
// scripts, unit tests and the Vite builds (server/organization-pack-plugin.mjs). It selects
// the active pack, validates its manifest against schema/organization-pack.v2.json, checks the
// Atlas range it declares against the running Atlas version and resolves every file the
// manifest names. A pack is data and styling only; this module never
// imports or runs anything from a pack directory.
import Ajv2020 from "ajv/dist/2020.js";
import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
} from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** The pack contract versions this Atlas reads: `oldest` to `current`, inclusive. */
export const PACK_CONTRACT = Object.freeze({ current: 2, oldest: 2 });
/** The pack upstream ships; active when no other pack is present or chosen. */
export const NEUTRAL_PACK = "neutral";
/** Folder inside a pack that holds working material; it never ships and is never referenced. */
export const PACK_WORKING_FOLDER = "split";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const PACK_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const schemaFile = fileURLToPath(
  new URL("../schema/organization-pack.v2.json", import.meta.url),
);

/** A pack that cannot be selected or loaded. `message` is one line naming the pack and field. */
export class OrganizationPackError extends Error {
  constructor(pack, field, detail) {
    const subject = pack ? `Organization pack "${pack}"` : "Organization pack";
    super(field ? `${subject}: ${field} ${detail}` : `${subject}: ${detail}`);
    this.name = "OrganizationPackError";
    this.code = "organization-pack-invalid";
    this.pack = pack ?? null;
    this.field = field ?? null;
  }
}

let compiled;
let collectedPaths = [];

function validator() {
  if (compiled) return compiled;
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  // Marks a string field as a file inside the pack. Validation only records where the field
  // is; loadOrganizationPack checks the file itself once the manifest is well-formed.
  ajv.addKeyword({
    keyword: "x-pack-path",
    schemaType: "boolean",
    errors: false,
    validate(enabled, data, _schema, context) {
      if (enabled && typeof data === "string")
        collectedPaths.push({ pointer: context.instancePath, value: data });
      return true;
    },
  });
  // Marks a string field as a folder inside the pack (DG-348: the starters folder). The same
  // checks as a file field, except that the path must name a directory.
  ajv.addKeyword({
    keyword: "x-pack-folder",
    schemaType: "boolean",
    errors: false,
    validate(enabled, data, _schema, context) {
      if (enabled && typeof data === "string")
        collectedPaths.push({
          pointer: context.instancePath,
          value: data,
          kind: "folder",
        });
      return true;
    },
  });
  compiled = ajv.compile(JSON.parse(readFileSync(schemaFile, "utf8")));
  return compiled;
}

const fieldOf = (pointer) =>
  pointer
    .split("/")
    .slice(1)
    .map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"))
    .join(".");

const joinField = (base, name) => (base ? `${base}.${name}` : name);

function describe(error) {
  const field = fieldOf(error.instancePath);
  // A key of a map (wording, email images) that its propertyNames rule refuses.
  if (typeof error.propertyName === "string")
    return [
      field || "(manifest)",
      `has an invalid key "${error.propertyName}"`,
    ];
  switch (error.keyword) {
    case "required":
      return [joinField(field, error.params.missingProperty), "is required"];
    case "additionalProperties":
      return [
        joinField(field, error.params.additionalProperty),
        "is not a field of the pack contract",
      ];
    case "propertyNames":
      return [
        field || "(manifest)",
        `has an invalid key "${error.params.propertyName}"`,
      ];
    case "const":
      return [field, `must be ${JSON.stringify(error.params.allowedValue)}`];
    case "pattern":
      if (error.schemaPath === "#/properties/atlas/pattern")
        return [
          field,
          'must be a range of Atlas versions such as ">=1.0.0 <2.0.0" (comparators >=, >, <=, <, = before MAJOR.MINOR.PATCH; || between alternatives)',
        ];
      if (
        error.schemaPath.includes("/$defs/path/") ||
        error.schemaPath.includes("/$defs/folder/")
      )
        return [
          field,
          "must be a relative path inside the pack directory ('/'-separated, no segment starting with a dot)",
        ];
      return [field, `has an invalid value (${error.message})`];
    default:
      return [field || "(manifest)", error.message];
  }
}

const NUMBER = "(0|[1-9]\\d*)";
const VERSION = new RegExp(
  `^${NUMBER}\\.${NUMBER}\\.${NUMBER}(?:-([0-9A-Za-z.-]+))?$`,
);
const COMPARATOR = new RegExp(
  `^(>=|<=|>|<|=)?${NUMBER}\\.${NUMBER}\\.${NUMBER}$`,
);

const compareTriples = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/**
 * A declared Atlas range (`atlas` in pack.json): alternatives separated by `||`, each a list of
 * comparators separated by spaces, all of which must hold. Returns the alternatives as lists of
 * `{ operator, version: [major, minor, patch] }`, or null for text that is no range.
 */
export function parseAtlasRange(text) {
  if (typeof text !== "string" || !text.trim()) return null;
  const alternatives = [];
  for (const part of text.split("||")) {
    const comparators = part.trim().split(/\s+/);
    if (comparators.length === 1 && comparators[0] === "") return null;
    const set = [];
    for (const comparator of comparators) {
      const match = COMPARATOR.exec(comparator);
      if (!match) return null;
      set.push({
        operator: match[1] ?? "=",
        version: [Number(match[2]), Number(match[3]), Number(match[4])],
      });
    }
    alternatives.push(set);
  }
  return alternatives;
}

/**
 * Whether `version` (MAJOR.MINOR.PATCH, optionally with a pre-release such as `-rc.1`) lies in
 * the declared range. A pre-release is compared by its base version (contract 2, B1).
 */
export function satisfiesAtlasRange(range, version) {
  const alternatives = parseAtlasRange(range);
  const match = VERSION.exec(String(version));
  if (!alternatives || !match) return false;
  const base = [Number(match[1]), Number(match[2]), Number(match[3])];
  const holds = ({ operator, version: bound }) => {
    const order = compareTriples(base, bound);
    if (operator === ">=") return order >= 0;
    if (operator === "<=") return order <= 0;
    if (operator === ">") return order > 0;
    if (operator === "<") return order < 0;
    return order === 0;
  };
  return alternatives.some((set) => set.every(holds));
}

/**
 * The running Atlas version the declared ranges are checked against: `ATLAS_VERSION` (baked into
 * the builder image) when it names a release or a release candidate, otherwise the `version` of
 * this checkout's package.json. An `edge` build (`0.0.0-edge.<sha>`) names no release, so it is
 * checked as the package version it was built from.
 */
export function runningAtlasVersion({
  env = process.env,
  packageFile = join(repositoryRoot, "package.json"),
} = {}) {
  const baked = String(env.ATLAS_VERSION ?? "").trim();
  if (baked) {
    const match = VERSION.exec(baked);
    if (!match)
      throw new OrganizationPackError(
        null,
        "ATLAS_VERSION",
        `"${baked}" is not a version (MAJOR.MINOR.PATCH, optionally -<pre-release>)`,
      );
    if (!(match[4] ?? "").startsWith("edge."))
      return `${match[1]}.${match[2]}.${match[3]}`;
  }
  let version;
  try {
    version = JSON.parse(readFileSync(packageFile, "utf8")).version;
  } catch (error) {
    throw new OrganizationPackError(
      null,
      "package.json",
      `cannot be read for the running Atlas version (${String(error.message).split("\n")[0]})`,
    );
  }
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version))
    throw new OrganizationPackError(
      null,
      "package.json",
      `version ${JSON.stringify(version)} is not MAJOR.MINOR.PATCH`,
    );
  return version;
}

/** Refuses a pack whose declared range excludes `version`; both are named in the message. */
export function assertAtlasRange(manifest, version, { id } = {}) {
  const pack = id ?? manifest?.id ?? null;
  if (!satisfiesAtlasRange(manifest.atlas, version))
    throw new OrganizationPackError(
      pack,
      "atlas",
      `declares Atlas ${manifest.atlas}; this is Atlas ${version}`,
    );
}

/** The one line that tells the owner of a contract 1 pack how to convert it. */
export const CONTRACT_1_CONVERSION =
  'contract 1 is no longer read: this Atlas reads pack contract 2 only. Convert the pack: set "contract": 2; add "atlas" with the Atlas versions it works with (for example ">=0.1.0 <1.0.0"); move the file deploy.settings names out of the pack to deploy/azure/settings.json at the repository root, with signIn.accountLabel as the product.wording key of that name, delete deploy.expectations and remove "deploy"; keep local and guard only in a source fork (docs/organization-pack.md, "Converting a contract 1 pack")';

/**
 * Validates a parsed manifest; returns the list of declared pack paths. Throws on the first
 * problem. With `atlasVersion` it also refuses a pack whose declared range excludes it.
 */
export function validatePackManifest(
  manifest,
  { id, contract = PACK_CONTRACT, atlasVersion } = {},
) {
  const pack = id ?? (typeof manifest?.id === "string" ? manifest.id : null);
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest))
    throw new OrganizationPackError(pack, "pack.json", "must be a JSON object");
  const version = manifest.contract;
  if (!Number.isInteger(version))
    throw new OrganizationPackError(
      pack,
      "contract",
      "must be an integer: the pack contract version the manifest was written for",
    );
  if (version === 1 && contract.oldest === 2)
    throw new OrganizationPackError(pack, null, CONTRACT_1_CONVERSION);
  if (version < contract.oldest)
    throw new OrganizationPackError(
      pack,
      "contract",
      `${version} is too old: this Atlas reads pack contract ${contract.oldest} to ${contract.current}; update the pack (docs/organization-pack.md, Versioning)`,
    );
  if (version > contract.current)
    throw new OrganizationPackError(
      pack,
      "contract",
      `${version} is newer than this Atlas reads (${contract.oldest} to ${contract.current}); update Atlas or use a pack written for contract ${contract.current}`,
    );
  if (Object.hasOwn(manifest, "deploy"))
    throw new OrganizationPackError(
      pack,
      "deploy",
      "is not part of pack contract 2: deployment settings live outside the pack, in deploy/<target>/settings.json at the repository root (docs/organization-pack.md, Deploy settings)",
    );
  const validate = validator();
  collectedPaths = [];
  const valid = validate(manifest);
  const paths = collectedPaths;
  collectedPaths = [];
  if (!valid) {
    const [field, detail] = describe(validate.errors[0]);
    const more = validate.errors.length - 1;
    throw new OrganizationPackError(
      pack,
      field,
      more
        ? `${detail} (and ${more} more problem${more > 1 ? "s" : ""})`
        : detail,
    );
  }
  if (id !== undefined && manifest.id !== id)
    throw new OrganizationPackError(
      id,
      "id",
      `is "${manifest.id}" but must equal the pack directory name "${id}"`,
    );
  if (atlasVersion !== undefined)
    assertAtlasRange(manifest, atlasVersion, { id: pack });
  return paths.map(({ pointer, value, kind = "file" }) => ({
    field: fieldOf(pointer),
    value,
    kind,
  }));
}

const within = (parent, child) =>
  child === parent ||
  child.startsWith(parent.endsWith(sep) ? parent : parent + sep);

/**
 * The absolute path of `value`, a manifest path field, inside the pack directory. Refuses a
 * path that escapes the directory (also through a symbolic link), points into the working
 * folder, or names no regular file (with `kind: "folder"`: no directory).
 */
export function resolvePackFile(pack, field, value, { kind = "file" } = {}) {
  const directory = pack.directory;
  const absolute = resolve(directory, value);
  const inside = relative(directory, absolute);
  if (!within(directory, absolute) || inside === "" || inside.startsWith(".."))
    throw new OrganizationPackError(
      pack.id,
      field,
      `"${value}" escapes the pack directory`,
    );
  if (inside.split(sep)[0] === PACK_WORKING_FOLDER)
    throw new OrganizationPackError(
      pack.id,
      field,
      `"${value}" points into ${PACK_WORKING_FOLDER}/, which is working material and never ships`,
    );
  if (!existsSync(absolute))
    throw new OrganizationPackError(
      pack.id,
      field,
      `"${value}" names no file in the pack`,
    );
  const real = realpathSync(absolute);
  const realDirectory = realpathSync(directory);
  if (!within(realDirectory, real))
    throw new OrganizationPackError(
      pack.id,
      field,
      `"${value}" escapes the pack directory through a symbolic link`,
    );
  if (relative(realDirectory, real).split(sep)[0] === PACK_WORKING_FOLDER)
    throw new OrganizationPackError(
      pack.id,
      field,
      `"${value}" leads into ${PACK_WORKING_FOLDER}/ through a symbolic link; ${PACK_WORKING_FOLDER}/ is working material and never ships`,
    );
  if (
    kind === "folder" ? !statSync(real).isDirectory() : !statSync(real).isFile()
  )
    throw new OrganizationPackError(
      pack.id,
      field,
      kind === "folder"
        ? `"${value}" is not a folder`
        : `"${value}" is not a regular file`,
    );
  return absolute;
}

const packsDirectory = (root) => join(root, "pack");

function isPackDirectory(root, id) {
  const directory = join(packsDirectory(root), id);
  try {
    // A pack directory is a real directory, never a link to somewhere else.
    if (!lstatSync(directory).isDirectory()) return false;
  } catch {
    return false;
  }
  try {
    // lstat: a pack.json that is a link still marks the folder, so loading it refuses clearly.
    lstatSync(join(directory, "pack.json"));
    return true;
  } catch {
    return false;
  }
}

/**
 * Which pack is active. `ATLAS_PACK=<id>` chooses one. Unset or empty: the neutral pack when no
 * other pack exists, the only other pack when exactly one exists, and a refusal when several
 * exist (never a silent fallback). Returns `{ id, source }` with source "env", "single" or
 * "neutral".
 */
export function resolvePackId({
  root = repositoryRoot,
  env = process.env,
} = {}) {
  const chosen = (env.ATLAS_PACK ?? "").trim();
  if (chosen) {
    if (!PACK_ID.test(chosen))
      throw new OrganizationPackError(
        chosen,
        "ATLAS_PACK",
        "is not a pack id (lowercase letters, digits and '-')",
      );
    if (!isPackDirectory(root, chosen))
      throw new OrganizationPackError(
        chosen,
        "ATLAS_PACK",
        `names no pack: pack/${chosen}/pack.json does not exist`,
      );
    return { id: chosen, source: "env" };
  }
  let names = [];
  try {
    names = readdirSync(packsDirectory(root));
  } catch {
    names = [];
  }
  const others = names
    .filter((name) => name !== NEUTRAL_PACK && PACK_ID.test(name))
    .filter((name) => isPackDirectory(root, name))
    .sort();
  if (others.length === 1) return { id: others[0], source: "single" };
  if (others.length > 1) {
    const error = new OrganizationPackError(
      null,
      null,
      `several packs found (${others.join(", ")}): set ATLAS_PACK`,
    );
    error.field = "ATLAS_PACK";
    throw error;
  }
  if (!isPackDirectory(root, NEUTRAL_PACK))
    throw new OrganizationPackError(
      NEUTRAL_PACK,
      "pack.json",
      `is missing (pack/${NEUTRAL_PACK}/pack.json); with no other pack and no ATLAS_PACK it is the active pack`,
    );
  return { id: NEUTRAL_PACK, source: "neutral" };
}

const SOURCES = Object.freeze({
  env: "chosen by ATLAS_PACK",
  single: "the only pack besides neutral",
  neutral: "no other pack present",
  explicit: "named by the caller",
});

/** The one line a build prints about the active pack: its id and how it was chosen. */
export function packChoiceLine(pack) {
  return `Organization pack "${pack.id}" active (${pack.source}: ${SOURCES[pack.source] ?? pack.source})`;
}

const announced = new Set();
/**
 * Default `log` of loadOrganizationPack: prints packChoiceLine to stderr once per process and
 * pack, so each build prints it once. Silent inside `node --test` runs (NODE_TEST_CONTEXT).
 */
function announce(line) {
  if (process.env.NODE_TEST_CONTEXT || announced.has(line)) return;
  announced.add(line);
  process.stderr.write(line + "\n");
}

function deepFreeze(value) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/**
 * Loads and validates the active pack (or `id`) and checks its declared Atlas range against
 * `atlasVersion` (default: runningAtlasVersion). Returns a frozen
 * `{ id, source, contract, directory, manifest, files }`, where `files` maps each manifest path
 * field ("theme.css.0", "brand.logo", "brand.email.header", the folder "starters.folder") to its
 * absolute path. Throws
 * OrganizationPackError for a pack that cannot be used. On success it calls `log` with
 * packChoiceLine (default: once per process to stderr; `log: null` is silent).
 */
export function loadOrganizationPack({
  root = repositoryRoot,
  env = process.env,
  id,
  contract = PACK_CONTRACT,
  atlasVersion,
  log = announce,
} = {}) {
  const selected = id
    ? { id, source: "explicit" }
    : resolvePackId({ root, env });
  if (!PACK_ID.test(selected.id))
    throw new OrganizationPackError(selected.id, "id", "is not a pack id");
  const directory = join(packsDirectory(root), selected.id);
  if (!isPackDirectory(root, selected.id))
    throw new OrganizationPackError(
      selected.id,
      "pack.json",
      `does not exist (pack/${selected.id}/pack.json)`,
    );
  if (lstatSync(join(directory, "pack.json")).isSymbolicLink())
    throw new OrganizationPackError(
      selected.id,
      "pack.json",
      "is a symbolic link; a pack's manifest must be a regular file inside the pack",
    );
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(directory, "pack.json"), "utf8"));
  } catch (error) {
    throw new OrganizationPackError(
      selected.id,
      "pack.json",
      `is not valid JSON (${String(error.message).split("\n")[0]})`,
    );
  }
  const paths = validatePackManifest(manifest, {
    id: selected.id,
    contract,
    atlasVersion: atlasVersion ?? runningAtlasVersion({ env }),
  });
  const pack = { id: selected.id, directory };
  const files = {};
  for (const { field, value, kind } of paths)
    files[field] = resolvePackFile(pack, field, value, { kind });
  delete manifest.$schema;
  const loaded = deepFreeze({
    id: selected.id,
    source: selected.source,
    contract: manifest.contract,
    directory,
    manifest,
    files,
  });
  log?.(packChoiceLine(loaded));
  return loaded;
}
