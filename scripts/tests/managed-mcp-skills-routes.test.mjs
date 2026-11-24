// DG-333 "Served skill": GET /api/v1/mcp-skills lists the Atlas skills a signed-in person
// installs in an MCP client; GET /api/v1/mcp-skills/{skill} is one skill as a zip. Session
// first, then the service, then the name and the query; the zip is an attachment the browser
// cannot sniff or run. The skill texts and their packing are tested in
// mcp-skill-package.test.mjs; the composed service in managed-composition-routes.test.mjs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer, request } from "node:http";
import { randomUUID } from "node:crypto";
import {
  failure,
  initializeResponse,
  requestPath,
} from "../../server/managed/http.mjs";
import {
  COOKIE_NAMES,
  publicError,
} from "../../server/managed/routes/transport.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import { managedRoute } from "../../server/managed/routes/index.mjs";
import { mcpSkillRoutes } from "../../server/managed/routes/mcp-skills.mjs";
import {
  createSkillService,
  skillBundleFileName,
  skillFileName,
} from "../../server/managed/mcp/skill-service.mjs";
import { MCP_CONTRACT_VERSION } from "../../server/managed/mcp/authoring-capabilities.mjs";
import { SKILL_NAMES } from "../../server/managed/mcp/skill-package.mjs";

const SESSION = "S".repeat(43);
const actor = Object.freeze({ id: randomUUID(), sessionId: randomUUID() });
const service = createSkillService({ build: "2026.11.24-test" });

/** A service that records each call, over the real one. */
function recording(events) {
  return {
    list: () => (events.push("list"), service.list()),
    archive: (name) => (events.push(`archive:${name}`), service.archive(name)),
    bundle: () => (events.push("bundle"), service.bundle()),
  };
}

function identity(events) {
  return {
    authenticate: async ({ sessionToken }) => {
      events.push("authenticate");
      if (sessionToken !== SESSION)
        throw new IdentityError("authentication-required");
      return actor;
    },
  };
}

/** The skills fragment with app.mjs's dispatch rules. */
async function running(t, dependencies) {
  const match = compileRoutes([mcpSkillRoutes]);
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const fail = (status, code, message) =>
      failure(req, res, status, code, message, requestId);
    const path = requestPath(req.url);
    if (path === null) return fail(400, "invalid-request", "Invalid target.");
    const route = match(path, req.method);
    if (!route) return fail(418, "unmatched", "No route.");
    try {
      await route.handler({ req, res, requestId, dependencies });
    } catch (error) {
      if (res.headersSent) return res.destroy();
      const mapped = publicError(error);
      fail(mapped.status, mapped.code, mapped.message);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return server.address().port;
}

function call(port, path, cookie = `${COOKIE_NAMES.session}=${SESSION}`) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method: "GET",
        headers: cookie ? { cookie } : {},
        agent: false,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}

const code = (response) => JSON.parse(response.body.toString()).code;

async function app(t) {
  const events = [];
  const port = await running(t, {
    identity: identity(events),
    skills: recording(events),
  });
  return { port, events };
}

test("both routes are mounted in the managed route table", () => {
  assert.equal(
    managedRoute("/api/v1/mcp-skills", "GET")?.name,
    "mcp-skills-list",
  );
  assert.equal(
    managedRoute("/api/v1/mcp-skills/atlas", "GET")?.name,
    "mcp-skill-download",
  );
  assert.equal(managedRoute("/api/v1/mcp-skills", "POST"), undefined);
  // Owner decision 2026-11-24 ("One button for all"): every skill in one zip.
  assert.equal(
    managedRoute("/api/v1/mcp-skills-bundle", "GET")?.name,
    "mcp-skills-bundle",
  );
});

test("the list names every skill with the contract version and the build", async (t) => {
  const { port, events } = await app(t);
  const response = await call(port, "/api/v1/mcp-skills");
  assert.equal(response.status, 200);
  assert.match(response.headers["content-type"], /^application\/json/);
  assert.equal(response.headers["cache-control"], "no-store");
  const body = JSON.parse(response.body.toString());
  assert.equal(body.version, MCP_CONTRACT_VERSION);
  assert.equal(body.build, "2026.11.24-test");
  assert.deepEqual(
    body.skills.map((skill) => skill.name),
    SKILL_NAMES,
  );
  for (const skill of body.skills) {
    assert.deepEqual(Object.keys(skill).sort(), [
      "bytes",
      "description",
      "fileName",
      "name",
    ]);
    assert.equal(skill.fileName, skillFileName(skill.name, body.version));
    assert.equal(skill.bytes, service.archive(skill.name).bytes.length);
  }
  assert.deepEqual(body.bundle, {
    fileName: skillBundleFileName(body.version),
    bytes: service.bundle().bytes.length,
  });
  assert.equal(
    body.bundle.fileName,
    `atlas-skills-${MCP_CONTRACT_VERSION}.zip`,
  );
  assert.deepEqual(events, ["authenticate", "list"]);
});

test("one skill downloads as a zip attachment the browser cannot sniff or run", async (t) => {
  const { port, events } = await app(t);
  const response = await call(port, "/api/v1/mcp-skills/atlas-diagrams");
  assert.equal(response.status, 200);
  const fileName = skillFileName("atlas-diagrams", MCP_CONTRACT_VERSION);
  assert.equal(response.headers["content-type"], "application/zip");
  assert.equal(
    response.headers["content-disposition"],
    `attachment; filename="${fileName}"; filename*=UTF-8''${fileName}`,
  );
  assert.equal(response.headers["x-content-type-options"], "nosniff");
  assert.equal(
    response.headers["content-security-policy"],
    "default-src 'none'; sandbox",
  );
  assert.equal(response.headers["cross-origin-resource-policy"], "same-origin");
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(
    Number(response.headers["content-length"]),
    response.body.length,
  );
  assert.ok(
    response.body.equals(service.archive("atlas-diagrams").bytes),
    "the service's bytes",
  );
  assert.equal(response.body.readUInt32LE(0), 0x04034b50, "a zip");
  assert.deepEqual(events, ["authenticate", "archive:atlas-diagrams"]);
});

test("every skill downloads at once as one zip attachment", async (t) => {
  const { port, events } = await app(t);
  const response = await call(port, "/api/v1/mcp-skills-bundle");
  assert.equal(response.status, 200);
  const fileName = skillBundleFileName(MCP_CONTRACT_VERSION);
  assert.equal(response.headers["content-type"], "application/zip");
  assert.equal(
    response.headers["content-disposition"],
    `attachment; filename="${fileName}"; filename*=UTF-8''${fileName}`,
  );
  assert.equal(response.headers["x-content-type-options"], "nosniff");
  assert.equal(
    response.headers["content-security-policy"],
    "default-src 'none'; sandbox",
  );
  assert.equal(response.headers["cross-origin-resource-policy"], "same-origin");
  assert.equal(response.headers["cache-control"], "no-store");
  assert.ok(
    response.body.equals(service.bundle().bytes),
    "the service's bytes",
  );
  assert.deepEqual(events, ["authenticate", "bundle"]);
  const query = await call(port, "/api/v1/mcp-skills-bundle?skill=atlas");
  assert.equal(query.status, 400);
  assert.deepEqual(events, ["authenticate", "bundle", "authenticate"]);
});

test("without a session the routes answer 401 before identity or the service", async (t) => {
  const { port, events } = await app(t);
  for (const path of [
    "/api/v1/mcp-skills",
    "/api/v1/mcp-skills/atlas",
    "/api/v1/mcp-skills-bundle",
  ]) {
    const response = await call(port, path, null);
    assert.equal(response.status, 401, path);
    assert.equal(code(response), "authentication-required");
  }
  assert.deepEqual(events, []);
});

test("a rejected session is 401, clears the cookie and reaches no service", async (t) => {
  const { port, events } = await app(t);
  const response = await call(
    port,
    "/api/v1/mcp-skills/atlas",
    `${COOKIE_NAMES.session}=${"X".repeat(43)}`,
  );
  assert.equal(response.status, 401);
  assert.ok(
    response.headers["set-cookie"].some((cookie) =>
      cookie.startsWith(`${COOKIE_NAMES.session}=;`),
    ),
  );
  assert.deepEqual(events, ["authenticate"]);
});

test("a bad name or any query is 400 and an unknown skill 404, the zip never built", async (t) => {
  const { port, events } = await app(t);
  for (const name of ["Atlas", "atlas_diagrams", "-atlas", "atlas-", "a1"]) {
    const response = await call(port, `/api/v1/mcp-skills/${name}`);
    assert.equal(response.status, 400, name);
    assert.equal(code(response), "invalid-request", name);
  }
  for (const path of [
    "/api/v1/mcp-skills?format=zip",
    "/api/v1/mcp-skills/atlas?download=1",
  ]) {
    const response = await call(port, path);
    assert.equal(response.status, 400, path);
  }
  assert.ok(!events.some((event) => event.startsWith("archive")), events);
  assert.ok(!events.includes("list"), events);
  const unknown = await call(port, "/api/v1/mcp-skills/atlas-unknown");
  assert.equal(unknown.status, 404);
  assert.equal(code(unknown), "not-found");
});

test("without identity or the skill service the routes answer 503", async (t) => {
  for (const dependencies of [
    { skills: service },
    { identity: identity([]) },
    { identity: identity([]), skills: { list: service.list } },
  ]) {
    const port = await running(t, dependencies);
    for (const path of [
      "/api/v1/mcp-skills/atlas",
      "/api/v1/mcp-skills-bundle",
    ]) {
      const response = await call(port, path);
      assert.equal(response.status, 503, path);
      assert.equal(code(response), "service-unavailable", path);
    }
  }
});
