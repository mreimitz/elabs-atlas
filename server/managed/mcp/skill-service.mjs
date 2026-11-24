/**
 * DG-333 "Served skill": the skills a signed-in person downloads from the settings MCP tab
 * (`GET /api/v1/mcp-skills`, `GET /api/v1/mcp-skills/{skill}`), one zip per skill, stamped
 * with the tool contract version and the release the server runs (`ATLAS_RELEASE_VERSION`,
 * "development" without one). The packages are built once, on the first read.
 */
import { MCP_CONTRACT_VERSION } from "./authoring-capabilities.mjs";
import { skillPackages } from "./skill-package.mjs";
import { SKILL_SOURCES } from "./skill-sources.mjs";

/** The download name of a skill's zip. */
export const skillFileName = (name, version) => `${name}-${version}.zip`;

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
    /** `{version, build, skills: [{name, description, fileName, bytes}]}`. */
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
      };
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
