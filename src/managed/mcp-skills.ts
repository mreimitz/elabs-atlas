/**
 * DG-333 "Served skill": the Atlas skills a person installs in an MCP client, as
 * `GET /api/v1/mcp-skills` lists them (the tool contract version, the build the server runs and
 * one zip per skill). The strict guard of the answer, the download address and the words the
 * settings MCP tab shows. The zip itself is `GET /api/v1/mcp-skills/{skill}`, a same-origin
 * attachment the browser saves with the session cookie.
 */
import { array, integer, shape, string } from "./guards";

export interface McpSkill {
  name: string;
  description: string;
  fileName: string;
  bytes: number;
}

export interface McpSkills {
  version: string;
  build: string;
  skills: McpSkill[];
}

const SKILL_NAME = /^[a-z]+(?:-[a-z]+)*$/;
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+$/;
const FILE_NAME = /^[a-z-]+-[0-9]+\.[0-9]+\.[0-9]+\.zip$/;

/** The strict guard of `McpSkills`: exact keys and the contract's bounds. */
export function parseMcpSkills(value: unknown, where = "McpSkills"): McpSkills {
  const v = shape(value, where, ["version", "build", "skills"]);
  const skills = array(v.skills, `${where}.skills`, 32, (item, at) => {
    const s = shape(item, at, ["name", "description", "fileName", "bytes"]);
    return {
      name: string(s.name, `${at}.name`, { min: 1, pattern: SKILL_NAME }),
      description: string(s.description, `${at}.description`, { min: 1 }),
      fileName: string(s.fileName, `${at}.fileName`, { pattern: FILE_NAME }),
      bytes: integer(s.bytes, `${at}.bytes`, 1, Number.MAX_SAFE_INTEGER),
    };
  });
  return {
    version: string(v.version, `${where}.version`, { pattern: VERSION }),
    build: string(v.build, `${where}.build`, { min: 1 }),
    skills,
  };
}

/** Where one skill's zip downloads from (same origin, the session cookie goes with it). */
export const mcpSkillDownloadUrl = (name: string): string =>
  `/api/v1/mcp-skills/${encodeURIComponent(name)}`;

export const MCP_SKILL_LABELS = {
  title: "Atlas skills",
  description:
    "Skills teach your assistant how to work in Atlas. Download one, unpack it, and add its folder to your client’s skills (for Claude Code: ~/.claude/skills/).",
  version: (version: string, build: string) =>
    `Version ${version}, build ${build}`,
  download: (name: string) => `Download the ${name} skill`,
  loading: "Loading the skills…",
  failed: "The skills could not be loaded. Reopen Settings to try again.",
} as const;
