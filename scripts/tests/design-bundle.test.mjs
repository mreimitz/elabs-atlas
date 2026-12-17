/**
 * DG-551: the bundle a theme package travels in, and the link routes that carry its files, both
 * without a database. Rights, storage and the whole trip run against PostgreSQL in
 * scripts/integration/managed-design-bundles.test.mjs.
 */
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { test } from "node:test";
import {
  bundleLeftBehind,
  bundlePictures,
  designBundleText,
  MAX_BUNDLE_PICTURES,
  MAX_DESIGN_BUNDLE_BYTES,
  parseDesignBundle,
  statedIdentity,
} from "../../server/managed/design-bundle.mjs";
import { newPackageTexts } from "../../server/managed/design-start.mjs";
import {
  designTransferRoutes,
  designTransfersAdapter,
} from "../../server/managed/routes/design-transfers.mjs";
import { copyError } from "../../server/managed/routes/copies.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

const HASH = "a".repeat(64);
const OTHER = "b".repeat(64);
const { text: PACKAGE, members } = newPackageTexts({
  name: "acme",
  label: "Acme",
});
const DESIGNS = members.map(({ kind, text }) => ({ kind, name: "acme", text }));
const THEME = DESIGNS.find((d) => d.kind === "theme").text;
const FILES = [
  { hash: OTHER, mediaType: "image/webp", bytes: 4 },
  { hash: HASH, mediaType: "image/png", bytes: 9 },
];
const bundle = (over = {}) => ({
  format: "atlas-design-bundle",
  version: 1,
  package: PACKAGE,
  designs: DESIGNS,
  files: FILES,
  ...over,
});
const refused = (value, message, status = 422) =>
  assert.throws(
    () => parseDesignBundle(value),
    (error) => {
      assert.equal(error.upload?.status, status, error.message);
      assert.match(error.upload.message, message);
      return true;
    },
  );

test("a bundle reads back in its package's order and writes the same bytes from any order", () => {
  const read = parseDesignBundle(
    JSON.stringify(bundle({ designs: [...DESIGNS].reverse() })),
  );
  assert.deepEqual(
    read.designs.map((d) => [d.kind, d.name, d.version]),
    DESIGNS.map((d) => [d.kind, "acme", "1.0.0"]),
  );
  assert.equal(read.package.text, PACKAGE);
  const text = designBundleText({
    packageText: PACKAGE,
    designs: DESIGNS,
    files: FILES,
  });
  assert.equal(
    text,
    designBundleText({
      packageText: PACKAGE,
      designs: [...DESIGNS].reverse(),
      files: [...FILES].reverse(),
    }),
  );
  assert.deepEqual(
    JSON.parse(text).files.map((f) => f.hash),
    [HASH, OTHER],
  );
});

test("a bundle that does not fit together is refused with the reason", () => {
  refused("{", /not valid JSON/);
  refused(" ".repeat(MAX_DESIGN_BUNDLE_BYTES + 1), /larger than 4 MB/, 413);
  refused(null, /is a map of keys/);
  refused({ ...bundle(), extra: 1 }, /no key extra/);
  refused(bundle({ format: "zip" }), /format is atlas-design-bundle/);
  refused(bundle({ version: 2 }), /version 1/);
  refused(bundle({ package: "label: Acme\n" }), /package is not valid/);
  refused(bundle({ designs: {} }), /at most 200 designs/);
  refused(
    bundle({ designs: [{ ...DESIGNS[0], path: "x" }] }),
    /A design of the bundle has no key path/,
  );
  refused(
    bundle({ designs: [{ ...DESIGNS[0], kind: "diagram" }] }),
    /kind is one of/,
  );
  refused(
    bundle({ designs: [{ ...DESIGNS[0], name: "other" }] }),
    /package does not name it/,
  );
  refused(bundle({ designs: [DESIGNS[0], DESIGNS[0]] }), /twice/);
  refused(
    bundle({
      designs: [{ ...DESIGNS[0], text: THEME.replace("acme", "else") }],
    }),
    /must say theme: acme and a version/,
  );
  refused(bundle({ files: [FILES[0], FILES[0]] }), /twice/);
  refused(bundle({ files: [{ hash: "../etc" }] }), /SHA-256/);
  refused(
    bundle({
      files: Array.from({ length: MAX_BUNDLE_PICTURES + 1 }, (_, at) => ({
        hash: at.toString(16).padStart(64, "0"),
      })),
    }),
    /at most 600 pictures/,
  );
});

test("a design with an error keeps its name, so its own checks answer", () => {
  assert.deepEqual(
    statedIdentity("theme", "theme: acme\nversion: 1.2.0\nx: 1\n"),
    {
      name: "acme",
      version: "1.2.0",
    },
  );
  assert.equal(statedIdentity("theme", "version: 1.2.0\n"), null);
  assert.equal(statedIdentity("theme", "- a list\n"), null);
  assert.equal(statedIdentity("theme", `${THEME}\n  : [`), null);
  assert.equal(
    parseDesignBundle(
      bundle({
        designs: [
          { ...DESIGNS[0], text: "theme: acme\nversion: 1.0.0\nx: 1\n" },
        ],
      }),
    ).designs[0].version,
    "1.0.0",
  );
});

test("the pictures a bundle needs come from its themes, not from its file list", () => {
  const text = (hash) =>
    `theme: acme\nversion: 1.0.0\nartwork:\n  one: { image: "sha256:${hash}", format: png }\n  two: { image: "sha256:${HASH}", format: png }\n`;
  assert.deepEqual(
    bundlePictures([
      { kind: "theme", text: text(OTHER) },
      { kind: "document-design", text: text("c".repeat(64)) },
    ]),
    [HASH, OTHER],
  );
  assert.deepEqual(
    bundleLeftBehind([
      {
        kind: "story-template",
        name: "deck",
        text: "a: asset:p-1\nb: asset:p-1",
      },
    ]),
    [{ kind: "story-template", name: "deck", reference: "asset:p-1" }],
  );
});

const route = (method) =>
  designTransferRoutes.find((entry) => entry.method === method);
const PUT_URL = `/api/v1/design-transfers/${"t".repeat(43)}/bundle`;
function request(body) {
  return Object.assign(Readable.from([Buffer.from(body)]), {
    url: PUT_URL,
    method: "PUT",
    headers: { "content-length": String(Buffer.byteLength(body)) },
  });
}
function response() {
  const out = { status: null, headers: {}, body: null };
  return {
    out,
    setHeader(name, value) {
      out.headers[name] = value;
    },
    writeHead(status, headers) {
      out.status = status;
      Object.assign(out.headers, headers);
      return this;
    },
    end(bytes) {
      out.body = bytes;
    },
  };
}
const put = (over, { logger, body = "{}", req = request(body) } = {}) => {
  const res = response();
  const calls = [];
  const transfers = {
    authorizeReceive: async (input) => void calls.push(["authorize", input]),
    receive: async (input) => {
      calls.push(["receive", input]);
      return { file: "bundle", missing: [] };
    },
    give: async () => ({ mediaType: "image/webp", bytes: Buffer.from("RIFF") }),
    ...over,
  };
  return {
    res,
    calls,
    done: route("PUT").handler({
      req,
      res,
      params: { token: "t".repeat(43), file: "bundle" },
      dependencies: {
        designTransfers: designTransfersAdapter({ transfers }),
      },
      requestId: "request-1",
      logger,
    }),
  };
};

test("a file is taken only after its link was accepted, and the log never holds the link", async () => {
  const logged = [];
  const sent = put({}, { logger: (entry) => logged.push(entry) });
  await sent.done;
  assert.equal(sent.res.out.status, 200);
  assert.deepEqual(
    sent.calls.map(([name]) => name),
    ["authorize", "receive"],
  );
  assert.equal(sent.calls[1][1].bytes.toString(), "{}");
  assert.deepEqual(
    logged.map((entry) => entry.event),
    ["command-audited"],
  );
  assert.ok(!JSON.stringify(logged).includes("t".repeat(43)));

  let received = false;
  const closed = put({
    authorizeReceive: async () => {
      throw new StoreError("not-found");
    },
    receive: async () => (received = true),
  });
  await assert.rejects(closed.done, (error) => {
    assert.equal(error.status, 404);
    assert.match(error.message, /not valid or has expired/);
    return true;
  });
  assert.equal(received, false);
});

test("an unknown, expired or used link is refused while the body is still outstanding", async () => {
  // Unknown, expired and withdrawn links are all `not-found`, a used one is `conflict`
  // (design-transfer-services.mjs `opened`; the database suite managed-design-bundles B3, B5).
  for (const [code, status] of [
    ["not-found", 404],
    ["conflict", 409],
  ]) {
    // A body that never ends: a handler that read it first would never answer.
    const req = Object.assign(new Readable({ read() {} }), {
      url: PUT_URL,
      method: "PUT",
      headers: { "content-length": "1000" },
    });
    const refused = put(
      {
        authorizeReceive: async (input) => {
          assert.deepEqual(input, { token: "t".repeat(43), file: "bundle" });
          assert.equal(req.readableFlowing, null, "nothing reads the body yet");
          throw new StoreError(code);
        },
      },
      { req },
    );
    await assert.rejects(refused.done, (error) => error.status === status);
    assert.deepEqual(refused.calls, []);
    req.destroy();
  }
});

test("a file sent or fetched twice is named as such; a given file is a download", async () => {
  const again = put({
    receive: async () => {
      throw new StoreError("conflict");
    },
  });
  await assert.rejects(again.done, (error) => {
    assert.equal(error.status, 409);
    assert.match(error.message, /already transferred/);
    return true;
  });
  const res = response();
  await route("GET").handler({
    req: { url: PUT_URL },
    res,
    params: { token: "t".repeat(43), file: HASH },
    dependencies: {
      designTransfers: designTransfersAdapter({
        transfers: {
          authorizeReceive() {},
          receive() {},
          give: async () => ({
            mediaType: "image/webp",
            bytes: Buffer.from("RIFF"),
          }),
        },
      }),
    },
  });
  assert.equal(res.out.status, 200);
  assert.equal(res.out.headers["Content-Disposition"], "attachment");
  assert.equal(res.out.headers["X-Content-Type-Options"], "nosniff");
  assert.throws(() => designTransfersAdapter({}), /require the transfer/);
});

test("a refused import or new design says what did not happen, not that nothing was published", () => {
  const refusal = (extra) =>
    copyError(
      Object.assign(new StoreError("template-version-refused"), {
        reasons: ["This theme package has errors."],
        ...extra,
      }),
    );
  const led = refusal({ lead: "Nothing was imported." });
  assert.equal(led.status, 422);
  assert.equal(led.code, "validation-failed");
  assert.equal(
    led.message,
    "Nothing was imported. This theme package has errors.",
  );
  // An approval names no lead and keeps its sentence.
  assert.match(refusal().message, /^This version cannot be published\. /);
});
