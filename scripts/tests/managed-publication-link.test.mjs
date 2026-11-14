import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { parseRoute, toHash, setManagedRoutes } = await load(
  "src/routes/use-hash.ts",
);
const { publicationLinkProblem, publicationLinkUrl } = await load(
  "src/managed/publication-link.ts",
);
const { ManagedApiError } = await load("src/managed/client.ts");

const ID = "0b8a3c1e-5f2d-4a7b-9c10-1d2e3f405162";

test("#m/pub/<uuid> is a publication route only for a managed session", () => {
  setManagedRoutes(false);
  assert.equal(parseRoute(`#m/pub/${ID}`).kind, "home");
  setManagedRoutes(true);
  assert.deepEqual(parseRoute(`#m/pub/${ID}`), {
    kind: "managed",
    view: "publication",
    id: ID,
  });
  assert.equal(toHash(parseRoute(`#m/pub/${ID}`)), `#m/pub/${ID}`);
  assert.equal(parseRoute("#m/pub/not-a-uuid").kind, "home");
  assert.equal(parseRoute("#m/pub/").kind, "home");
  setManagedRoutes(false);
});

test("a failed publication read maps to its own screen", () => {
  const err = (status, code) => new ManagedApiError(status, code, "x", null);
  assert.equal(
    publicationLinkProblem(err(401, "authentication-required")),
    "expired",
  );
  assert.equal(publicationLinkProblem(err(403, "forbidden")), "denied");
  assert.equal(publicationLinkProblem(err(404, "not-found")), "missing");
  assert.equal(
    publicationLinkProblem(err(502, "invalid-response")),
    "unsupported",
  );
  assert.equal(
    publicationLinkProblem(err(503, "service-unavailable")),
    "unavailable",
  );
  assert.equal(publicationLinkProblem(new Error("boom")), "unavailable");
});

test("the shareable address is origin, path and the stable hash", () => {
  assert.equal(
    publicationLinkUrl(ID, { origin: "https://atlas.example", pathname: "/" }),
    `https://atlas.example/#m/pub/${ID}`,
  );
});
