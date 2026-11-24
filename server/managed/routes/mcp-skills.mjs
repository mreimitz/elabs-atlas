import { json } from "../http.mjs";
import { defineRoutes } from "./table.mjs";
import { invalid, parseQuery } from "./domain.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
} from "./transport.mjs";
import { attachmentDisposition } from "./file-imports.mjs";

/**
 * DG-333 "Served skill": `GET /api/v1/mcp-skills` (`listMcpSkills`) lists the Atlas skills a
 * person installs in an MCP client, with the tool contract version and the build the server
 * runs; `GET /api/v1/mcp-skills/{skill}` (`downloadMcpSkill`) is one skill's zip and
 * `GET /api/v1/mcp-skills-bundle` (`downloadMcpSkillBundle`) every skill in one zip, the
 * settings tab's one download (owner decision 2026-11-24, "One button for all"). Any
 * signed-in person (a skill is the same text for everyone); mounted from `routes/index.mjs`
 * over `dependencies.skills` (mcp/skill-service.mjs), 503 `service-unavailable` without it.
 */

const anonymous = () =>
  new TransportError(
    401,
    "authentication-required",
    "Authentication is required.",
  );
const unavailable = () =>
  new TransportError(
    503,
    "service-unavailable",
    "Managed services are unavailable.",
  );
const unknownSkill = () =>
  new TransportError(404, "not-found", "Resource was not found.");

/** A skill name as the settings tab sends it: lowercase words joined by hyphens. */
const SKILL_NAME = /^[a-z]+(?:-[a-z]+)*$/;

/** Session (401), identity and the skill service (503), an empty query (400). */
async function signedIn({ req, res, dependencies }, method) {
  const cookies = managedCookies(req);
  if (!cookies.session) throw anonymous();
  const { identity, skills } = dependencies ?? {};
  if (
    typeof identity?.authenticate !== "function" ||
    typeof skills?.[method] !== "function"
  )
    throw unavailable();
  try {
    await identity.authenticate({ sessionToken: cookies.session });
  } catch (error) {
    if (publicError(error).status === 401)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    throw error;
  }
  return skills;
}

async function listMcpSkills(context) {
  const skills = await signedIn(context, "list");
  parseQuery(context.req.url);
  json(context.req, context.res, 200, skills.list());
}

async function downloadMcpSkill(context) {
  const skills = await signedIn(context, "archive");
  const name = context.params?.skill ?? "";
  if (!SKILL_NAME.test(name)) throw invalid();
  parseQuery(context.req.url);
  const archive = skills.archive(name);
  if (!archive) throw unknownSkill();
  sendZip(context.res, archive);
}

async function downloadMcpSkillBundle(context) {
  const skills = await signedIn(context, "bundle");
  parseQuery(context.req.url);
  sendZip(context.res, skills.bundle());
}

/** A zip as an attachment the browser neither sniffs nor runs, never cached. */
function sendZip(res, archive) {
  res.writeHead(200, {
    "Content-Type": "application/zip",
    "Content-Length": String(archive.bytes.length),
    "Content-Disposition": attachmentDisposition(archive.fileName),
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cache-Control": "no-store",
  });
  res.end(archive.bytes);
}

/** The skills an MCP client installs (DG-333). */
export const mcpSkillRoutes = defineRoutes([
  {
    name: "mcp-skills-list",
    method: "GET",
    path: "/api/v1/mcp-skills",
    handler: listMcpSkills,
  },
  {
    name: "mcp-skill-download",
    method: "GET",
    path: "/api/v1/mcp-skills/{skill}",
    handler: downloadMcpSkill,
  },
  {
    name: "mcp-skills-bundle",
    method: "GET",
    path: "/api/v1/mcp-skills-bundle",
    handler: downloadMcpSkillBundle,
  },
]);
