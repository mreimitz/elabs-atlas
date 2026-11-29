/**
 * Step 1 of contract C5 (DG-393): `atlas pack check --edition <path>`. Checks an edition
 * repository's declaration (`atlas.edition.json`, contract C2) and the pack it names, offline.
 * Every problem names the key or value it is about; nothing here reads the network.
 */
import Ajv2020 from "ajv/dist/2020.js";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  OrganizationPackError,
  validatePackManifest,
} from "../server/organization-pack.mjs";

export const EDITION_FILE = "atlas.edition.json";
const SCHEMA_FILE = new URL(
  "../edition-template/atlas.edition.schema.json",
  import.meta.url,
);

/** Keys of a pack that only a source fork may carry (pack contract 2, B). */
export const EDITION_FORBIDDEN_PACK_KEYS = ["deploy", "local", "guard"];

const DIGEST = /@(sha256:[0-9a-f]{64})$/;

function readJson(file, label, problems) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    problems.push(`${label}: cannot be read (${error.code ?? error.message})`);
    return undefined;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    problems.push(`${label}: is not valid JSON (${error.message})`);
    return undefined;
  }
}

/** The key a schema error is about, as `atlas.builder`. */
function keyOf(error) {
  const path = error.instancePath
    .split("/")
    .slice(1)
    .map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"));
  if (error.keyword === "additionalProperties")
    path.push(error.params.additionalProperty);
  if (error.keyword === "required") path.push(error.params.missingProperty);
  return path.join(".") || "(root)";
}

function schemaProblems(declaration) {
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  const validate = ajv.compile(JSON.parse(readFileSync(SCHEMA_FILE, "utf8")));
  if (validate(declaration)) return [];
  return validate.errors.map((error) => {
    const key = keyOf(error);
    if (error.keyword === "additionalProperties")
      return `${EDITION_FILE}: ${key} is not a key of an edition declaration`;
    if (error.keyword === "required")
      return `${EDITION_FILE}: ${key} is missing`;
    const value =
      error.keyword === "pattern"
        ? ` (${JSON.stringify(valueAt(declaration, key))})`
        : "";
    return `${EDITION_FILE}: ${key} ${error.message}${value}`;
  });
}

function valueAt(object, key) {
  return key.split(".").reduce((value, part) => value?.[part], object);
}

/**
 * Check the edition repository at `path` (its folder, or its `atlas.edition.json`).
 * With `manifest` (a release manifest of the declared Atlas version, read from a file so no
 * registry is needed) the declared digests are compared against it. Returns
 * `{ok, problems, notes, edition}`.
 * @param {{path: string, manifestFile?: string}} options
 */
export function checkEdition({ path, manifestFile }) {
  const problems = [];
  const notes = [];
  const given = resolve(path);
  const isFile = existsSync(given) && statSync(given).isFile();
  const dir = isFile ? resolve(given, "..") : given;
  const file = isFile ? given : join(dir, EDITION_FILE);
  const declaration = readJson(file, EDITION_FILE, problems);
  if (declaration === undefined) return { ok: false, problems, notes };
  const shape = schemaProblems(declaration);
  problems.push(...shape);
  const edition =
    typeof declaration?.edition === "string" ? declaration.edition : null;
  const atlas = declaration?.atlas ?? {};

  const packPath =
    typeof declaration?.pack === "string" ? declaration.pack : null;
  if (packPath !== null && /^pack\/[a-z][a-z0-9-]{0,31}$/.test(packPath)) {
    const id = packPath.slice("pack/".length);
    if (edition !== null && edition !== id)
      problems.push(
        `${EDITION_FILE}: pack "${packPath}" must be "pack/${edition}" (edition "${edition}" equals the pack ID)`,
      );
    const manifestPath = join(dir, packPath, "pack.json");
    if (!existsSync(manifestPath))
      problems.push(`${EDITION_FILE}: pack "${packPath}" holds no pack.json`);
    else {
      const manifest = readJson(
        manifestPath,
        `${packPath}/pack.json`,
        problems,
      );
      if (
        manifest &&
        typeof manifest === "object" &&
        !Array.isArray(manifest)
      ) {
        const stripped = { ...manifest };
        for (const key of EDITION_FORBIDDEN_PACK_KEYS) {
          if (!Object.hasOwn(manifest, key)) continue;
          problems.push(
            `${packPath}/pack.json: ${key} is a source fork key and an edition refuses it (deploy settings live in deploy/<target>/, local ports and guard stay in a source fork)`,
          );
          delete stripped[key];
        }
        const version =
          typeof atlas.version === "string" ? atlas.version : undefined;
        try {
          validatePackManifest(stripped, { id, atlasVersion: version });
        } catch (error) {
          if (!(error instanceof OrganizationPackError)) throw error;
          problems.push(`${packPath}/pack.json: ${error.message}`);
        }
      }
    }
  }

  if (manifestFile === undefined)
    notes.push("digests not compared: no --manifest");
  else compareDigests({ atlas, manifestFile, problems });
  return { ok: problems.length === 0, problems, notes, edition };
}

function compareDigests({ atlas, manifestFile, problems }) {
  const release = readJson(
    manifestFile,
    `release manifest ${manifestFile}`,
    problems,
  );
  if (!release || typeof release !== "object") return;
  if (typeof atlas.version === "string" && release.version !== atlas.version)
    problems.push(
      `${EDITION_FILE}: atlas.version "${atlas.version}" is not the release manifest's version "${release.version}"`,
    );
  const compare = (key, declared, expected, what) => {
    if (typeof declared !== "string") return;
    const digest = DIGEST.exec(declared)?.[1];
    if (!digest) return;
    if (typeof expected !== "string")
      problems.push(
        `${EDITION_FILE}: ${key} cannot be compared: the release manifest names no ${what}`,
      );
    else if (digest !== expected)
      problems.push(
        `${EDITION_FILE}: ${key} digest ${digest} is not the release manifest's ${what} ${expected}`,
      );
  };
  compare(
    "atlas.builder",
    atlas.builder,
    release.images?.["atlas-builder"],
    "atlas-builder digest",
  );
  compare(
    "atlas.runtime",
    atlas.runtime,
    DIGEST.exec(String(release.runtimeBase))?.[1],
    "runtimeBase digest",
  );
}
