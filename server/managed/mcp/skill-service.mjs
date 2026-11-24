/**
 * DG-333 "Served skill": the skills a signed-in person downloads from the settings MCP tab
 * (`GET /api/v1/mcp-skills`, `GET /api/v1/mcp-skills/{skill}`, and every skill at once from
 * `GET /api/v1/mcp-skills-bundle`), one zip per skill, stamped with the tool contract version
 * and the release the server runs (`ATLAS_RELEASE_VERSION`, "development" without one). A
 * connected assistant reads the same files through `guide` (verbs skills and skill-file;
 * owner decision 2026-11-24, "Assistants too"). The packages are built once, on the first
 * read.
 */
import { MCP_CONTRACT_VERSION } from "./authoring-capabilities.mjs";
import { skillPackages } from "./skill-package.mjs";
import { SKILL_SOURCES } from "./skill-sources.mjs";

/** The download name of a skill's zip. */
export const skillFileName = (name, version) => `${name}-${version}.zip`;

/** The download name of the zip holding every skill. */
export const skillBundleFileName = (version) => `atlas-skills-${version}.zip`;

export function createSkillService({
  build,
  version = MCP_CONTRACT_VERSION,
  sources = SKILL_SOURCES,
} = {}) {
  if (typeof build !== "string" || !build)
    throw new TypeError("A skill service needs the build it serves.");
  let packages;
  const all = () =>
    (packages ??= skillPackages(new Map(Object.entries(sources)), {
      version,
      build,
    }));
  return Object.freeze({
    /**
     * `{version, build, skills: [{name, description, fileName, bytes}], bundle: {fileName,
     * bytes}}`.
     */
    list() {
      const set = all();
      return {
        version: set.version,
        build: set.build,
        skills: set.skills.map(({ name, description, bytes }) => ({
          name,
          description,
          fileName: skillFileName(name, set.version),
          bytes,
        })),
        bundle: {
          fileName: skillBundleFileName(set.version),
          bytes: set.bundle.length,
        },
      };
    },
    /** Every skill in one zip, `{fileName, bytes}`. */
    bundle() {
      const set = all();
      return { fileName: skillBundleFileName(set.version), bytes: set.bundle };
    },
    /**
     * The package as files, for an assistant: `{version, build, skills: [{name,
     * description, files: [{path, bytes}]}]}`, each skill's paths sorted.
     */
    manifest() {
      const set = all();
      return {
        version: set.version,
        build: set.build,
        skills: set.skills.map(({ name, description, files }) => ({
          name,
          description,
          files: [...files.keys()].sort().map((path) => ({
            path,
            bytes: Buffer.byteLength(files.get(path)),
          })),
        })),
      };
    },
    /**
     * One file of a skill's package, `{version, build, text}`; null for a skill or path
     * the package does not hold. `paths(name)` lists a skill's paths (empty when unknown).
     */
    file(name, path) {
      const set = all();
      const files = set.skills.find((entry) => entry.name === name)?.files;
      if (!files?.has(path)) return null;
      return { version: set.version, build: set.build, text: files.get(path) };
    },
    paths(name) {
      const files = all().skills.find((entry) => entry.name === name)?.files;
      return files ? [...files.keys()].sort() : [];
    },
    /** One skill's zip, `{fileName, bytes}`; null for a name that is not a served skill. */
    archive(name) {
      const skill = all().skills.find((entry) => entry.name === name);
      return skill
        ? { fileName: skillFileName(skill.name, version), bytes: skill.zip }
        : null;
    },
  });
}
