// HTTP behavior of the hosted catalog routes (DG-108) over a dispatcher with the same rules as
// app.mjs, with a stub identity and stub catalog services: route matching, the order of checks
// (session, CSRF, administrator gate before the body, strict query), error shapes and the image
// route's headers. The PostgreSQL suite (scripts/integration/hosted-catalog-routes.test.mjs)
// covers the real services.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, request } from "node:http";
import { designCatalogOf } from "../../server/managed/design-catalog.mjs";
import {
  failure,
  initializeResponse,
  requestPath,
} from "../../server/managed/http.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import {
  compileRoutes,
  defineRoutes,
} from "../../server/managed/routes/table.mjs";
import {
  catalogRoutes,
  serveCatalogImage,
} from "../../server/managed/routes/catalog.mjs";
import { CatalogError } from "../../server/catalog-core.mjs";
import {
  DESIGN_MOVED_CODE,
  DESIGN_MOVED_MESSAGE,
  DesignMovedError,
} from "../../server/managed/design-change-services.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";
import { releaseDesignText } from "./helpers/release-design.mjs";

const ORIGIN = "https://atlas.example.test";
const actors = {
  admin: { id: "00000000-0000-4000-8000-0000000000a1" },
  employee: { id: "00000000-0000-4000-8000-0000000000a2" },
};
const PNG = Buffer.from("89504e470d0a1a0a00", "hex");

function stub() {
  const calls = [];
  const record = (name, result) => async (input) => {
    calls.push([name, input]);
    return typeof result === "function" ? result(input) : result;
  };
  return {
    calls,
    gate: record("gate", ({ actor }) => {
      if (actor.id !== actors.admin.id) throw new StoreError("forbidden");
      return true;
    }),
    readAll: record("readAll", {
      entries: [],
      problems: [],
      folders: {},
      roots: [],
      labels: {},
      revision: "r",
      images: {},
    }),
    readRevision: record("readRevision", { revision: "7" }),
    readDocumentation: record("readDocumentation", ({ ref }) => ({
      ref,
      documentation: "",
      revision: "r",
    })),
    readImage: record("readImage", ({ file }) =>
      file === "logo.png"
        ? { bytes: PNG, type: "image/png", revision: "ab".repeat(32) }
        : null,
    ),
    writeDocumentation: record("writeDocumentation", ({ input }) => input),
    createFolder: record("createFolder", () => ({ path: "p/x", label: "X" })),
    editEntry: record("editEntry", ({ input }) => ({
      vendor: input.vendor,
      slug: input.slug,
      file: "catalog/quark.yaml",
    })),
    removeEntry: record("removeEntry", () => {
      throw new CatalogError(404, "No entry in catalog/quark.yaml.");
    }),
    createEntry: record("createEntry", ({ input }) => ({
      name: `${input.vendor}/x`,
      folder: input.folder,
      label: input.name,
      icon: "custom/quark-x",
    })),
    addImage: record("addImage", () => {
      throw new CatalogError(
        409,
        'An image named "custom/logo" already exists.',
      );
    }),
  };
}

const identity = {
  csrfFailures: 0,
  async authenticate({ sessionToken }) {
    if (sessionToken === "expired")
      throw new IdentityError("authentication-required");
    const actor = actors[sessionToken];
    if (!actor) throw new IdentityError("authentication-required");
    return actor;
  },
  authenticateUnsafe(input) {
    return unsafeThenAuthenticate(this, input);
  },
  async assertUnsafe({ origin, csrfToken }) {
    if (origin !== ORIGIN || csrfToken !== "csrf") {
      this.csrfFailures++;
      throw new IdentityError("csrf-invalid");
    }
    return true;
  },
};

async function serve(t, dependencies) {
  const match = compileRoutes([catalogRoutes]);
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const fail = (status, code, message) =>
      failure(req, res, status, code, message, requestId);
    const path = requestPath(req.url);
    try {
      if (path.startsWith("/icons/custom/"))
        return await serveCatalogImage({
          req,
          res,
          file: path.slice(14),
          dependencies,
        });
      const route = match(path, req.method);
      if (!route) return fail(401, "authentication-required", "Auth.");
      const length = req.headers["content-length"];
      if (length !== undefined && Number(length) > route.maxBodyBytes)
        return fail(413, "request-too-large", "Request body is too large.");
      await route.handler({
        req,
        res,
        requestId,
        dependencies,
        bodyLimit: route.maxBodyBytes,
      });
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
function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks);
          const text = raw.toString();
          resolve({
            status: res.statusCode,
            headers: res.headers,
            raw,
            json: text && text.startsWith("{") ? JSON.parse(text) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}
const cookie = (who) => ({ Cookie: `__Host-atlas_session=${who}` });
const unsafe = (who, extra = {}) => ({
  ...cookie(who),
  Origin: ORIGIN,
  "X-CSRF-Token": "csrf",
  ...extra,
});
const body = (value) => {
  const text = JSON.stringify(value);
  return {
    body: text,
    headers: {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(text),
    },
  };
};
const signed = (who, value) => ({
  body: body(value).body,
  headers: unsafe(who, body(value).headers),
});
const deps = (catalog) => ({ identity, catalog });

test("the catalog routes keep the removed local mode's paths and methods, and only the catalog DELETE takes a body", () => {
  assert.deepEqual(catalogRoutes.map((r) => `${r.method} ${r.path}`).sort(), [
    "DELETE /api/catalog/entry",
    "GET /api/catalog/all",
    "GET /api/catalog/design",
    "GET /api/catalog/design-art/{slug}/{file}",
    "GET /api/catalog/design-font/{file}",
    "GET /api/catalog/documentation",
    "GET /api/catalog/revision",
    "POST /api/catalog/design/piece",
    "POST /api/catalog/design/retire",
    "POST /api/catalog/design/undo",
    "POST /api/catalog/entry",
    "POST /api/catalog/folders",
    "POST /api/catalog/image",
    "PUT /api/catalog/design/art",
    "PUT /api/catalog/design/layout",
    "PUT /api/catalog/documentation",
    "PUT /api/catalog/entry",
  ]);
  const match = compileRoutes([catalogRoutes]);
  assert.ok(match("/api/catalog/entry", "DELETE").maxBodyBytes > 0);
  assert.equal(match("/api/catalog/all", "GET").maxBodyBytes, undefined);
  assert.equal(match("/api/catalog/all", "POST"), undefined);
  assert.equal(match("/api/catalog/entry/extra", "PUT"), undefined);
  const delegate = () => {};
  assert.throws(() =>
    defineRoutes([
      {
        name: "x",
        method: "DELETE",
        path: "/api/x",
        maxBodyBytes: 10,
        handler: delegate,
      },
    ]),
  );
});

test("DG-168: /api/catalog/all returns the Design family as its design field, in every scope", async (t) => {
  const design = designCatalogOf({
    DESIGN_CATALOG_TEXT: releaseDesignText(),
  });
  const services = stub();
  services.readAll = async ({ scope }) => ({
    entries: [],
    problems: [],
    folders: {},
    roots: [],
    labels: {},
    revision: `r-${scope}`,
    images: {},
    design,
  });
  const port = await serve(t, deps(services));
  for (const path of ["/api/catalog/all", "/api/catalog/all?scope=mine"]) {
    const read = await call(port, path, { headers: cookie("employee") });
    assert.equal(read.status, 200, path);
    assert.deepEqual(read.json.design.problems, []);
    assert.deepEqual(
      read.json.design.entries.map((e) => e.name),
      design.entries.map((e) => e.name),
    );
    const streak = read.json.design.entries.find(
      (e) => e.name === "design/streak-light",
    );
    assert.equal(streak.src, "/icons/design/streak-light.svg");
    assert.equal(streak.family, "streak");
  }
});

test("reads need only a session; without one, or without the services, nothing runs", async (t) => {
  const services = stub();
  const port = await serve(t, deps(services));
  const anonymous = await call(port, "/api/catalog/all");
  assert.equal(anonymous.status, 401);
  assert.deepEqual(Object.keys(anonymous.json), ["error", "code", "requestId"]);
  const expired = await call(port, "/api/catalog/all", {
    headers: cookie("expired"),
  });
  assert.equal(expired.status, 401);
  assert.match(String(expired.headers["set-cookie"]), /Max-Age=0|Expires=/i);
  assert.deepEqual(services.calls, []);
  for (const who of ["employee", "admin"]) {
    const read = await call(port, "/api/catalog/all", { headers: cookie(who) });
    assert.equal(read.status, 200);
    assert.deepEqual(Object.keys(read.json), [
      "entries",
      "problems",
      "folders",
      "roots",
      "labels",
      "revision",
      "images",
    ]);
  }
  // The cheap change probe: same auth as /all, `{ revision }` only, no query.
  assert.equal((await call(port, "/api/catalog/revision")).status, 401);
  for (const who of ["employee", "admin"]) {
    const probe = await call(port, "/api/catalog/revision", {
      headers: cookie(who),
    });
    assert.equal(probe.status, 200);
    assert.deepEqual(probe.json, { revision: "7" });
  }
  assert.equal(
    (
      await call(port, "/api/catalog/revision?x=1", {
        headers: cookie("employee"),
      })
    ).status,
    400,
  );
  const doc = await call(
    port,
    "/api/catalog/documentation?ref=catalog/quark/x",
    {
      headers: cookie("employee"),
    },
  );
  assert.equal(doc.status, 200);
  assert.equal(
    (
      await call(port, "/api/catalog/documentation?x=1", {
        headers: cookie("employee"),
      })
    ).status,
    400,
  );
  const down = await serve(t, { identity });
  assert.equal(
    (await call(down, "/api/catalog/all", { headers: cookie("admin") })).status,
    503,
  );
});

test("a write is checked in order: CSRF, administrator, then the body; a non-administrator is 403", async (t) => {
  const services = stub();
  const port = await serve(t, deps(services));
  const entry = { vendor: "quark", slug: "x", fields: { description: "d" } };
  // Wrong Origin or token: 403 csrf-invalid before anything else.
  const csrf = await call(port, "/api/catalog/entry", {
    method: "PUT",
    ...body(entry),
    headers: { ...cookie("admin"), ...body(entry).headers },
  });
  assert.equal(csrf.status, 403);
  assert.equal(csrf.json.code, "csrf-invalid");
  assert.deepEqual(services.calls, []);
  // A non-administrator: 403 forbidden, decided before the body, headers or content type.
  for (const [method, path] of [
    ["PUT", "/api/catalog/entry"],
    ["DELETE", "/api/catalog/entry"],
    ["POST", "/api/catalog/folders"],
    ["POST", "/api/catalog/image"],
    ["POST", "/api/catalog/entry"],
    ["PUT", "/api/catalog/documentation"],
  ]) {
    const refused = await call(port, path, {
      method,
      headers: unsafe("employee", {
        "Content-Type": "text/plain",
        "Content-Length": 8,
      }),
      body: "not json",
    });
    assert.equal(refused.status, 403, `${method} ${path}`);
    assert.equal(refused.json.code, "forbidden");
  }
  assert.ok(services.calls.every(([name]) => name === "gate"));
  services.calls.length = 0;
  // An administrator: strict content type, then the service gets the parsed body.
  const wrongType = await call(port, "/api/catalog/entry", {
    method: "PUT",
    headers: unsafe("admin", {
      "Content-Type": "text/plain",
      "Content-Length": Buffer.byteLength(JSON.stringify(entry)),
    }),
    body: JSON.stringify(entry),
  });
  assert.equal(wrongType.status, 400);
  const ok = await call(port, "/api/catalog/entry", {
    method: "PUT",
    ...signed("admin", entry),
  });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.json, {
    vendor: "quark",
    slug: "x",
    file: "catalog/quark.yaml",
  });
  const sent = services.calls.find(([name]) => name === "editEntry")[1];
  assert.deepEqual(sent.input, entry);
  assert.equal(sent.actor.id, actors.admin.id);
  const folder = await call(port, "/api/catalog/folders", {
    method: "POST",
    ...signed("admin", { parent: "quark", name: "X", revision: "r" }),
  });
  assert.equal(folder.status, 201);
  const created = { vendor: "quark", folder: "quark/a", name: "X", data: "d" };
  const item = await call(port, "/api/catalog/entry", {
    method: "POST",
    ...signed("admin", created),
  });
  assert.equal(item.status, 201);
  assert.equal(item.json.name, "quark/x");
  assert.deepEqual(
    services.calls.find(([name]) => name === "createEntry")[1].input,
    created,
  );
  const scoped = await call(port, "/api/catalog/entry?scope=mine", {
    method: "POST",
    ...signed("admin", created),
  });
  assert.equal(scoped.status, 400);
  const strict = await call(port, "/api/catalog/entry?x=1", {
    method: "PUT",
    ...signed("admin", entry),
  });
  assert.equal(strict.status, 400);
  const keyed = await call(port, "/api/catalog/entry", {
    method: "PUT",
    body: body(entry).body,
    headers: unsafe("admin", { ...body(entry).headers, "If-Match": '"x"' }),
  });
  assert.equal(keyed.status, 400);
});

test("an adapter without the new-item operation answers 503 for it alone", async (t) => {
  const services = stub();
  delete services.createEntry;
  const port = await serve(t, deps(services));
  const refused = await call(port, "/api/catalog/entry", {
    method: "POST",
    ...signed("admin", {
      vendor: "quark",
      folder: "quark",
      name: "X",
      data: "d",
    }),
  });
  assert.equal(refused.status, 503);
  const edit = await call(port, "/api/catalog/entry", {
    method: "PUT",
    ...signed("admin", { vendor: "quark", slug: "x" }),
  });
  assert.equal(edit.status, 200);
});

test("core refusals keep their status and message, in the managed error shape", async (t) => {
  const port = await serve(t, deps(stub()));
  const gone = await call(port, "/api/catalog/entry", {
    method: "DELETE",
    ...signed("admin", { vendor: "quark", slug: "x" }),
  });
  assert.equal(gone.status, 404);
  assert.deepEqual(Object.keys(gone.json), ["error", "code", "requestId"]);
  assert.equal(gone.json.error, "No entry in catalog/quark.yaml.");
  const taken = await call(port, "/api/catalog/image", {
    method: "POST",
    ...signed("admin", { name: "logo", data: "x" }),
  });
  assert.equal(taken.status, 409);
  assert.equal(taken.json.code, "conflict");
  const huge = await call(port, "/api/catalog/folders", {
    method: "POST",
    headers: unsafe("admin", {
      "Content-Type": "application/json",
      "Content-Length": 9 * 1024,
    }),
  });
  assert.equal(huge.status, 413);
});

test("uploaded images are served to a session as inert images with revalidation", async (t) => {
  const services = stub();
  const port = await serve(t, deps(services));
  assert.equal((await call(port, "/icons/custom/logo.png")).status, 401);
  const missing = await call(port, "/icons/custom/other.png", {
    headers: cookie("employee"),
  });
  assert.equal(missing.status, 404);
  const image = await call(port, "/icons/custom/logo.png", {
    headers: cookie("employee"),
  });
  assert.equal(image.status, 200);
  assert.equal(image.headers["content-type"], "image/png");
  assert.equal(image.headers["x-content-type-options"], "nosniff");
  assert.match(image.headers["content-security-policy"], /default-src 'none'/);
  assert.deepEqual(image.raw, PNG);
  const again = await call(port, "/icons/custom/logo.png", {
    headers: { ...cookie("employee"), "If-None-Match": image.headers.etag },
  });
  assert.equal(again.status, 304);
});

test("DG-279: the design state carries an ETag and answers 304 while it is unchanged", async (t) => {
  const services = stub();
  let design = {
    pieces: [],
    layouts: {},
    added: [],
    retired: [],
    editable: false,
  };
  for (const name of [
    "readDesignArt",
    "writeDesignArt",
    "writeDesignLayout",
    "undoDesign",
    "addDesignPiece",
    "retireDesignPiece",
  ])
    services[name] = async () => design;
  // DG-338: the service returns its own tag (the SHA-256 of the state's JSON) and may leave
  // the state out only when the caller's If-None-Match names that tag.
  const tagOf = (value) =>
    `"${createHash("sha256").update(JSON.stringify(value)).digest("hex")}"`;
  const asked = [];
  let skip = true;
  services.readDesign = async ({ ifNoneMatch }) => {
    asked.push(ifNoneMatch);
    const etag = tagOf(design);
    return { etag, state: skip && ifNoneMatch === etag ? null : design };
  };
  const port = await serve(t, deps(services));
  assert.equal((await call(port, "/api/catalog/design")).status, 401);
  assert.deepEqual(asked, [], "no session: the service is never asked");
  const first = await call(port, "/api/catalog/design", {
    headers: cookie("employee"),
  });
  assert.equal(first.status, 200);
  assert.deepEqual(first.json, design);
  assert.match(first.headers.etag, /^"[a-f0-9]{64}"$/);
  // Unchanged: 304, the same ETag, no body.
  const same = await call(port, "/api/catalog/design", {
    headers: { ...cookie("employee"), "If-None-Match": first.headers.etag },
  });
  assert.equal(same.status, 304);
  assert.equal(same.headers.etag, first.headers.etag);
  assert.equal(same.raw.length, 0);
  assert.equal(same.headers["cache-control"], "no-store");
  assert.deepEqual(asked, [undefined, first.headers.etag]);
  // A service that built the state anyway still answers 304 for the same tag.
  skip = false;
  const built = await call(port, "/api/catalog/design", {
    headers: { ...cookie("employee"), "If-None-Match": first.headers.etag },
  });
  assert.equal(built.status, 304);
  assert.equal(built.raw.length, 0);
  skip = true;
  // An administrator's change: the full new state under a new ETag.
  design = {
    ...design,
    pieces: [
      {
        slug: "swoosh",
        revision: "c".repeat(64),
        mediaType: "image/svg+xml",
        changedAt: "2026-10-29T10:00:00.000Z",
        canUndo: true,
      },
    ],
  };
  const changed = await call(port, "/api/catalog/design", {
    headers: { ...cookie("employee"), "If-None-Match": first.headers.etag },
  });
  assert.equal(changed.status, 200);
  assert.deepEqual(changed.json, design);
  assert.notEqual(changed.headers.etag, first.headers.etag);
  // A session that ended is 401 whatever the validator.
  const ended = await call(port, "/api/catalog/design", {
    headers: { ...cookie("expired"), "If-None-Match": changed.headers.etag },
  });
  assert.equal(ended.status, 401);
  // A tag without a state that the caller did not name is a broken service: 503, never 304.
  services.readDesign = async () => ({ etag: tagOf(design), state: null });
  const broken = await call(port, "/api/catalog/design", {
    headers: { ...cookie("employee"), "If-None-Match": '"other"' },
  });
  assert.equal(broken.status, 503);
});

test("DG-323: every design change write is refused 409 design-moved, its message in the error field", async (t) => {
  const services = stub();
  let reached = 0;
  for (const name of [
    "readDesign",
    "readDesignArt",
    "writeDesignArt",
    "writeDesignLayout",
    "undoDesign",
    "addDesignPiece",
    "retireDesignPiece",
  ])
    services[name] = async () => {
      reached++;
      throw new DesignMovedError();
    };
  let consulted = 0;
  const port = await serve(t, {
    catalog: services,
    identity: {
      csrfFailures: 0,
      authenticate(input) {
        consulted++;
        return identity.authenticate(input);
      },
      authenticateUnsafe(input) {
        return unsafeThenAuthenticate(this, input);
      },
      assertUnsafe(input) {
        consulted++;
        return identity.assertUnsafe(input);
      },
    },
  });
  for (const who of ["employee", "admin"])
    for (const [method, path, value] of [
      ["PUT", "/api/catalog/design/art", { slug: "swoosh", data: null }],
      [
        "PUT",
        "/api/catalog/design/layout",
        { design: "whitepaper", placements: null },
      ],
      ["POST", "/api/catalog/design/piece", { name: "Moon", data: null }],
      ["POST", "/api/catalog/design/retire", { slug: "swoosh" }],
      ["POST", "/api/catalog/design/undo", { target: "art", key: "swoosh" }],
    ]) {
      const refused = await call(port, path, {
        method,
        ...signed(who, value),
      });
      assert.equal(refused.status, 409, `${who} ${path}`);
      assert.deepEqual(Object.keys(refused.json), [
        "error",
        "code",
        "requestId",
      ]);
      assert.equal(refused.json.code, DESIGN_MOVED_CODE, path);
      assert.equal(refused.json.error, DESIGN_MOVED_MESSAGE, path);

      // These routes skip the curator gate, not the session or CSRF: neither reaches the service.
      const before = reached;
      const noToken = signed(who, value);
      delete noToken.headers["X-CSRF-Token"];
      const missingCsrf = await call(port, path, { method, ...noToken });
      assert.equal(missingCsrf.status, 403, `${who} ${path}`);
      assert.equal(missingCsrf.json.code, "csrf-invalid", path);
      const noCookie = signed(who, value);
      delete noCookie.headers.Cookie;
      const consultedBefore = consulted;
      const noSession = await call(port, path, { method, ...noCookie });
      assert.equal(noSession.status, 401, `${who} ${path}`);
      assert.equal(noSession.json.code, "authentication-required", path);
      // No cookie is refused by the route itself, before identity is asked anything.
      assert.equal(consulted, consultedBefore, `${who} ${path} asked identity`);
      const ended = await call(port, path, {
        method,
        ...signed("expired", value),
      });
      assert.equal(ended.status, 401, `${who} ${path}`);
      assert.equal(ended.json.code, "authentication-required", path);
      assert.equal(reached, before, `${who} ${path} reached the service`);
    }
  assert.equal(reached, 10, "each person's five writes reached the refusal");
});
