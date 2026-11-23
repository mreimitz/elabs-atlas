// Personal profile (display name and picture): the validation helpers, the service rules over a
// recording store, and the HTTP behavior of the profile routes over a dispatcher with the same
// rules as app.mjs and a stub identity. The PostgreSQL suite (scripts/integration/profile.test.mjs)
// covers the real repository and the composed server.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import {
  failure,
  initializeResponse,
  requestPath,
} from "../../server/managed/http.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  decodeAvatarBody,
  profileRoutes,
} from "../../server/managed/routes/profile.mjs";
import {
  createProfileServices,
  normalizeDisplayName,
  sniffAvatarType,
} from "../../server/managed/profile-services.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

const ORIGIN = "https://atlas.example.test";
const TENANT = "00000000-0000-4000-8000-000000000001";
const PERSON = "00000000-0000-4000-8000-0000000000a1";
const PNG = Buffer.concat([
  Buffer.from("89504e470d0a1a0a", "hex"),
  Buffer.from("rest"),
]);
const JPEG = Buffer.from("ffd8ffe000104a464946", "hex");
const WEBP = Buffer.concat([
  Buffer.from("RIFF"),
  Buffer.from([1, 0, 0, 0]),
  Buffer.from("WEBPVP8 "),
]);

test("pictures are recognized by their leading bytes only", () => {
  assert.equal(sniffAvatarType(PNG), "image/png");
  assert.equal(sniffAvatarType(JPEG), "image/jpeg");
  assert.equal(sniffAvatarType(WEBP), "image/webp");
  assert.equal(sniffAvatarType(Buffer.from("<svg xmlns='x'/>")), null);
  assert.equal(sniffAvatarType(Buffer.from("GIF89a")), null);
  assert.equal(sniffAvatarType(Buffer.from("RIFF\0\0\0\0WAVE")), null);
  assert.equal(sniffAvatarType(Buffer.alloc(0)), null);
  assert.equal(sniffAvatarType("png"), null);
});

test("names are trimmed, 1-128 characters and plain text", () => {
  assert.equal(normalizeDisplayName("  Ada Lovelace  "), "Ada Lovelace");
  assert.equal(normalizeDisplayName("x".repeat(128)).length, 128);
  for (const bad of [
    "",
    "   ",
    "x".repeat(129),
    "a\nb",
    "<b>x</b>",
    "a\0b",
    7,
    null,
  ])
    assert.throws(
      () => normalizeDisplayName(bad),
      (e) => e.name === "StoreError" && e.code === "invalid-input",
    );
});

test("avatar bodies are strict base64 objects, with or without a data URL prefix", () => {
  assert.deepEqual(decodeAvatarBody({ data: PNG.toString("base64") }), PNG);
  assert.deepEqual(
    decodeAvatarBody({
      data: `data:image/png;base64,${PNG.toString("base64")}`,
    }),
    PNG,
  );
  for (const bad of [
    null,
    [],
    {},
    { data: "" },
    { data: "***" },
    { data: "abc" },
    { data: 1 },
    { data: "QUJD", extra: 1 },
  ])
    assert.throws(
      () => decodeAvatarBody(bad),
      (e) => e.status === 400,
    );
});

// ---- services over a recording store ------------------------------------------------------

function memoryStore({ directoryName = "Directory Name" } = {}) {
  const row = {
    displayName: null,
    hasAvatar: false,
    avatarRevision: "0",
    bytes: null,
  };
  const tx = {
    profiles: {
      async get() {
        return {
          directoryName,
          displayName: row.displayName,
          hasAvatar: row.hasAvatar,
          avatarRevision: row.avatarRevision,
        };
      },
      async getAvatar() {
        return row.bytes
          ? {
              mediaType: sniffAvatarType(row.bytes),
              bytes: row.bytes,
              revision: row.avatarRevision,
            }
          : null;
      },
      async setName({ displayName }) {
        row.displayName = displayName;
      },
      async setAvatar({ bytes }) {
        row.bytes = bytes;
        row.hasAvatar = true;
        row.avatarRevision = String(Number(row.avatarRevision) + 1);
      },
      async clearAvatar() {
        row.bytes = null;
        row.hasAvatar = false;
        row.avatarRevision = String(Number(row.avatarRevision) + 1);
      },
    },
  };
  return {
    row,
    store: { read: (work) => work(tx), transaction: (work) => work(tx) },
  };
}
// A service context that accepts every actor; session authority is covered elsewhere.
function services(nameEditable, options) {
  const { store, row } = memoryStore(options);
  const service = createProfileServices({
    store,
    tenantId: TENANT,
    nameEditable,
  });
  return { service, row };
}

test("the name is editable only when the composition says the provider is the development one", async () => {
  assert.equal(services(true).service.nameEditable, true);
  assert.equal(services(false).service.nameEditable, false);
  assert.equal(
    createProfileServices({ store: memoryStore().store, tenantId: TENANT })
      .nameEditable,
    false,
  );
});

// ---- HTTP -------------------------------------------------------------------------------

function stubProfiles() {
  const calls = [];
  const rec = (name, result) => async (input) => {
    calls.push([name, input]);
    return typeof result === "function" ? result(input) : result;
  };
  return {
    calls,
    read: rec("read", {
      displayName: "Local owner",
      directoryName: "Local owner",
      nameEditable: true,
      avatarUrl: null,
    }),
    setName: rec("setName", ({ displayName }) => {
      if (displayName === "directory") throw new StoreError("forbidden");
      return {
        displayName,
        directoryName: "Local owner",
        nameEditable: true,
        avatarUrl: null,
      };
    }),
    setAvatar: rec("setAvatar", ({ bytes }) => {
      if (!sniffAvatarType(bytes)) throw new StoreError("invalid-input");
      return {
        displayName: "x",
        directoryName: "x",
        nameEditable: false,
        avatarUrl: "/api/avatars/a?v=1",
      };
    }),
    clearAvatar: rec("clearAvatar", {
      displayName: "x",
      directoryName: "x",
      nameEditable: false,
      avatarUrl: null,
    }),
    readAvatar: rec("readAvatar", ({ subjectId }) =>
      subjectId === PERSON
        ? { mediaType: "image/png", bytes: PNG, revision: "3" }
        : null,
    ),
  };
}
const identity = {
  async authenticate({ sessionToken }) {
    if (sessionToken !== "a")
      throw new IdentityError("authentication-required");
    return { id: PERSON };
  },
  authenticateUnsafe(input) {
    return unsafeThenAuthenticate(this, input);
  },
  async assertUnsafe({ origin, csrfToken }) {
    if (origin !== ORIGIN || csrfToken !== "csrf")
      throw new IdentityError("csrf-invalid");
    return true;
  },
};
async function serve(t, dependencies) {
  const match = compileRoutes([profileRoutes]);
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const fail = (status, code, message) =>
      failure(req, res, status, code, message, requestId);
    try {
      const route = match(requestPath(req.url), req.method);
      if (!route) return fail(401, "authentication-required", "Auth.");
      const length = req.headers["content-length"];
      if (length !== undefined && Number(length) > (route.maxBodyBytes ?? 0))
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
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const raw = Buffer.concat(chunks);
          const text = raw.toString();
          resolve({
            status: res.statusCode,
            headers: res.headers,
            raw,
            json: text.startsWith("{") ? JSON.parse(text) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}
const cookie = { Cookie: "__Host-atlas_session=a" };
const signed = (value, extra = {}) => {
  const text = JSON.stringify(value);
  return {
    body: text,
    headers: {
      ...cookie,
      Origin: ORIGIN,
      "X-CSRF-Token": "csrf",
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(text),
      ...extra,
    },
  };
};

test("the profile family is an enumerated set of routes", () => {
  assert.deepEqual(profileRoutes.map((r) => `${r.method} ${r.path}`).sort(), [
    "DELETE /api/me/avatar",
    "GET /api/avatars/{subjectId}",
    "GET /api/me/profile",
    "PUT /api/me/avatar",
    "PUT /api/me/profile",
  ]);
});

test("reads need a session; writes need Origin and CSRF before anything is read", async (t) => {
  const profiles = stubProfiles();
  const port = await serve(t, { identity, profiles });
  assert.equal((await call(port, "/api/me/profile")).status, 401);
  const ok = await call(port, "/api/me/profile", { headers: cookie });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.nameEditable, true);
  const noCsrf = await call(port, "/api/me/profile", {
    method: "PUT",
    ...signed({ displayName: "A" }, { "X-CSRF-Token": "bad" }),
  });
  assert.equal(noCsrf.status, 403);
  assert.equal(noCsrf.json.code, "csrf-invalid");
  assert.ok(!profiles.calls.some(([name]) => name === "setName"));
  assert.equal(
    (
      await call(port, "/api/me/avatar", {
        method: "DELETE",
        headers: { Cookie: cookie.Cookie },
      })
    ).status,
    403,
  );
});

test("a name change is refused with 403 where the directory owns the name; bodies are strict", async (t) => {
  const profiles = stubProfiles();
  const port = await serve(t, { identity, profiles });
  const change = await call(port, "/api/me/profile", {
    method: "PUT",
    ...signed({ displayName: "Ada" }),
  });
  assert.equal(change.status, 200);
  assert.equal(change.json.displayName, "Ada");
  const refused = await call(port, "/api/me/profile", {
    method: "PUT",
    ...signed({ displayName: "directory" }),
  });
  assert.equal(refused.status, 403);
  assert.equal(refused.json.code, "forbidden");
  for (const bad of [{}, { displayName: "A", extra: 1 }, [], null])
    assert.equal(
      (await call(port, "/api/me/profile", { method: "PUT", ...signed(bad) }))
        .status,
      400,
    );
});

test("pictures: magic bytes decide, bad data is 400, an oversize body 413, removal is a DELETE", async (t) => {
  const profiles = stubProfiles();
  const port = await serve(t, { identity, profiles });
  const good = await call(port, "/api/me/avatar", {
    method: "PUT",
    ...signed({ data: PNG.toString("base64") }),
  });
  assert.equal(good.status, 200);
  assert.equal(good.json.avatarUrl, "/api/avatars/a?v=1");
  const notImage = await call(port, "/api/me/avatar", {
    method: "PUT",
    ...signed({ data: Buffer.from("<svg/>").toString("base64") }),
  });
  assert.equal(notImage.status, 400);
  const notBase64 = await call(port, "/api/me/avatar", {
    method: "PUT",
    ...signed({ data: "!!!" }),
  });
  assert.equal(notBase64.status, 400);
  // The body limit holds a 512 KB picture as base64 and not much more (the server answers 413
  // before reading, which a client may see as a reset, so the limit itself is asserted).
  const limit = compileRoutes([profileRoutes])(
    "/api/me/avatar",
    "PUT",
  ).maxBodyBytes;
  assert.ok(limit >= Math.ceil((512 * 1024 * 4) / 3) && limit < 1024 * 1024);
  const gone = await call(port, "/api/me/avatar", {
    method: "DELETE",
    headers: { ...cookie, Origin: ORIGIN, "X-CSRF-Token": "csrf" },
  });
  assert.equal(gone.status, 200);
  assert.equal(gone.json.avatarUrl, null);
});

test("the avatar is served inert, cached by revision, to any signed-in session", async (t) => {
  const profiles = stubProfiles();
  const port = await serve(t, { identity, profiles });
  assert.equal((await call(port, `/api/avatars/${PERSON}`)).status, 401);
  const plain = await call(port, `/api/avatars/${PERSON}`, { headers: cookie });
  assert.equal(plain.status, 200);
  assert.equal(plain.headers["content-type"], "image/png");
  assert.equal(plain.headers["x-content-type-options"], "nosniff");
  assert.equal(plain.headers["cache-control"], "private, no-cache");
  assert.equal(plain.headers.etag, '"3"');
  assert.deepEqual(plain.raw, PNG);
  const versioned = await call(port, `/api/avatars/${PERSON}?v=3`, {
    headers: cookie,
  });
  assert.match(versioned.headers["cache-control"], /immutable/);
  const revalidated = await call(port, `/api/avatars/${PERSON}`, {
    headers: { ...cookie, "If-None-Match": '"3"' },
  });
  assert.equal(revalidated.status, 304);
  assert.equal(
    (
      await call(port, "/api/avatars/00000000-0000-4000-8000-0000000000ff", {
        headers: cookie,
      })
    ).status,
    404,
  );
  assert.equal(
    (await call(port, `/api/avatars/${PERSON}?x=1`, { headers: cookie }))
      .status,
    400,
  );
  // DG-64: a non-canonical id names no one; 404 before the service.
  const before = profiles.calls.length;
  for (const id of ["abc", PERSON.toUpperCase()])
    assert.equal(
      (await call(port, `/api/avatars/${id}`, { headers: cookie })).status,
      404,
      id,
    );
  assert.equal(profiles.calls.length, before, "no service read");
});
