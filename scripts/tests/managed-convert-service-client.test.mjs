import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { test } from "node:test";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import { servicesReady } from "../../server/managed/readiness.mjs";
import {
  CONVERT_SETUP_MESSAGES,
  CONVERT_SETUP_REASONS,
  CONVERT_UNAVAILABLE_REASONS,
  ConvertError,
  MAX_CONVERT_FILE_BYTES,
  checkedConvertAnswer,
  convertRequestFor,
  convertServiceConfigFrom,
  convertSetupError,
  createConvertService,
  createConvertServiceClient,
} from "../../server/managed/convert-service-client.mjs";
import { configInput, memoryStore } from "./helpers/identity-harness.mjs";
import {
  setRequestId,
  withRequestIdScope,
} from "../../server/managed/request-id.mjs";

// DG-388 convert service client, protocol v1 (docs/convert-protocol.md), against a stub HTTP
// service replaying the shared fixtures in fixtures/convert-protocol-v1/.

const FIXTURES = new URL("./fixtures/convert-protocol-v1/", import.meta.url);
const fixture = async (name) =>
  JSON.parse(await readFile(new URL(name, FIXTURES), "utf8"));
const SAMPLE = await readFile(new URL("sample.pdf", FIXTURES));
const REQUEST = await fixture("request.json");
const ANSWER = await fixture("answer.json");
const TOKEN = "c".repeat(24) + "-convert-token-0123456789";

const sampleFile = (extra = {}) => ({
  fileName: REQUEST.fileName,
  mediaType: REQUEST.mediaType,
  bytes: SAMPLE,
  jobId: REQUEST.jobId,
  deadlineMs: REQUEST.deadlineMs,
  ...extra,
});

async function stub(t, handler) {
  const seen = [];
  const server = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      seen.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body,
      });
      handler(req, res, body);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  );
  return { url: `http://127.0.0.1:${server.address().port}`, seen };
}

const send = (res, status, body, headers = {}) => {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(text);
};

function client(url, options = {}) {
  const logs = [];
  return {
    logs,
    client: createConvertServiceClient({
      config: convertServiceConfigFrom({ url, token: TOKEN }),
      logger: (entry) => logs.push(entry),
      ...options,
    }),
  };
}

const failsWith = (code, status, retryable, reason) => (error) => {
  assert.ok(error instanceof ConvertError, String(error));
  assert.equal(error.code, code);
  assert.equal(error.status, status);
  assert.equal(error.retryable, retryable);
  assert.equal(error.reason, reason);
  return true;
};

/** `value` with `path` set to `next` (or removed with `remove`). */
function changed(value, path, next, remove) {
  const copy = structuredClone(value);
  let at = copy;
  for (const key of path.slice(0, -1)) at = at[key];
  if (remove) delete at[path.at(-1)];
  else at[path.at(-1)] = next;
  return copy;
}

test("configuration: both or neither, validated, the token never serialized", () => {
  assert.equal(loadManagedConfig({}).services.convertService, null);
  assert.deepEqual(
    loadManagedConfig({
      ATLAS_CONVERT_SERVICE_URL: "http://convert.internal:8091",
      ATLAS_CONVERT_SERVICE_TOKEN: TOKEN,
    }).services.convertService,
    { url: "http://convert.internal:8091", token: TOKEN },
  );
  // One of the two is still a setting, so it is refused rather than ignored.
  for (const env of [
    { ATLAS_CONVERT_SERVICE_URL: "http://convert.internal" },
    { ATLAS_CONVERT_SERVICE_TOKEN: TOKEN },
  ]) {
    const input = loadManagedConfig(env).services.convertService;
    assert.notEqual(input, null);
    assert.equal(convertServiceConfigFrom(input).status, "invalid");
  }
  assert.equal(convertServiceConfigFrom(null).status, "unconfigured");
  for (const bad of [
    { url: "http://convert.internal", token: "" },
    { url: "http://convert.internal", token: "short" },
    { url: "http://convert.internal", token: `${TOKEN} space` },
    { url: "http://convert.internal", token: `${TOKEN}\n` },
    { url: "ftp://convert.internal", token: TOKEN },
    { url: "http://convert.internal/v1", token: TOKEN },
    { url: "http://user:pw@convert.internal", token: TOKEN },
    { url: "", token: TOKEN },
  ])
    assert.equal(convertServiceConfigFrom(bad).status, "invalid", bad.url);
  const config = convertServiceConfigFrom({
    url: "http://convert.internal:8091/",
    token: TOKEN,
  });
  assert.equal(config.status, "configured");
  assert.equal(config.url, "http://convert.internal:8091");
  assert.equal(config.token, TOKEN);
  assert.ok(!JSON.stringify(config).includes(TOKEN));
  assert.ok(!Object.keys(config).includes("token"));
  assert.throws(() =>
    createConvertServiceClient({ config: { status: "invalid" } }),
  );
});

test("the request fixture: one file posted as protocol v1 with the bearer token", async (t) => {
  assert.deepEqual(convertRequestFor(sampleFile()), REQUEST);
  const service = await stub(t, (req, res) => send(res, 200, ANSWER));
  const { client: convert, logs } = client(service.url);
  const result = await convert.convert(sampleFile());
  const [call] = service.seen;
  assert.equal(service.seen.length, 1);
  assert.equal(call.method, "POST");
  assert.equal(call.url, "/v1/conversions");
  assert.equal(call.headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(call.headers["content-type"], "application/json");
  assert.deepEqual(JSON.parse(call.body), REQUEST);
  // The answer fixture, checked: Markdown, the picture's bytes, the report and the engine.
  assert.equal(result.contractVersion, 1);
  assert.equal(result.jobId, REQUEST.jobId);
  assert.equal(result.sourceSha256, REQUEST.sha256);
  assert.equal(result.markdown, ANSWER.markdown);
  assert.deepEqual(result.engine, ANSWER.engine);
  assert.deepEqual(result.report, ANSWER.report);
  assert.deepEqual(result.timings, ANSWER.timings);
  assert.equal(result.pictures.length, 1);
  const [picture] = result.pictures;
  assert.equal(picture.id, "figure-1");
  assert.equal(picture.mediaType, "image/png");
  assert.ok(
    picture.bytes.equals(
      Buffer.from(ANSWER.pictures[0].contentBase64, "base64"),
    ),
  );
  assert.deepEqual([picture.width, picture.height], [2, 2]);
  // The log names the job, media type, size, status and outcome; never the token, the file
  // name or the file's content.
  const entry = logs.find((log) => log.event === "convert-service-call");
  assert.deepEqual(
    {
      jobId: entry.jobId,
      mediaType: entry.mediaType,
      bytes: entry.bytes,
      status: entry.status,
      outcome: entry.outcome,
    },
    {
      jobId: REQUEST.jobId,
      mediaType: "application/pdf",
      bytes: SAMPLE.length,
      status: 200,
      outcome: "ok",
    },
  );
  const logged = JSON.stringify(logs);
  for (const secret of [TOKEN, REQUEST.fileName, REQUEST.contentBase64])
    assert.ok(!logged.includes(secret));
});

test("DG-81: a conversion carries the current request's validated ID as X-Request-Id, never another value", async (t) => {
  const service = await stub(t, (req, res) => send(res, 200, ANSWER));
  const { client: convert } = client(service.url);
  await withRequestIdScope(async () => {
    setRequestId("req-81.convert_1");
    await convert.convert(sampleFile());
  });
  await withRequestIdScope(async () => {
    setRequestId("bad id\r\nInjected: yes");
    await convert.convert(sampleFile());
  });
  await convert.convert(sampleFile());
  assert.deepEqual(
    service.seen.map((call) => call.headers["x-request-id"]),
    ["req-81.convert_1", undefined, undefined],
  );
});

test("every refused-answer fixture is a defect: convert-failed 500, not retryable", async (t) => {
  const refused = await fixture("refused-answers.json");
  assert.ok(refused.length >= 20);
  // The answer fixture itself passes the shared checker.
  assert.equal(checkedConvertAnswer(ANSWER, REQUEST).markdown, ANSWER.markdown);
  let answer = ANSWER;
  const service = await stub(t, (req, res) => send(res, 200, answer));
  const { client: convert } = client(service.url);
  for (const entry of refused) {
    answer = changed(ANSWER, entry.path, entry.value, entry.delete);
    if (entry.also) answer = changed(answer, entry.also.path, entry.also.value);
    assert.throws(
      () => checkedConvertAnswer(answer, REQUEST),
      failsWith("convert-failed", 500, false),
      entry.name,
    );
    await assert.rejects(
      convert.convert(sampleFile()),
      failsWith("convert-failed", 500, false),
      entry.name,
    );
  }
  // Not JSON at all, and an answer past the read limit.
  answer = "<html>proxy</html>";
  await assert.rejects(
    convert.convert(sampleFile()),
    failsWith("convert-failed", 500, false),
  );
  answer = ANSWER;
  const { client: small } = client(service.url, { maxResponseBytes: 256 });
  await assert.rejects(
    small.convert(sampleFile()),
    failsWith("convert-failed", 500, false),
  );
});

test("every error fixture maps to its code, status, retryability and reason", async (t) => {
  const errors = await fixture("errors.json");
  let current;
  const service = await stub(t, (req, res) =>
    send(
      res,
      current.status,
      current.body,
      current.status >= 300 && current.status < 400
        ? { location: "https://elsewhere.example.test/" }
        : {},
    ),
  );
  const { client: convert } = client(service.url);
  for (current of errors)
    await assert.rejects(
      convert.convert(sampleFile()),
      failsWith(
        current.code,
        current.httpStatus,
        current.retryable,
        current.reason,
      ),
      String(current.status),
    );
  // A redirect is never followed: the token and the file reach the configured service only.
  assert.equal(service.seen.length, errors.length);
});

test("transport: unreachable, our own deadline and the caller's signal", async (t) => {
  const down = createServer();
  await new Promise((resolve) => down.listen(0, "127.0.0.1", resolve));
  const closedUrl = `http://127.0.0.1:${down.address().port}`;
  await new Promise((resolve) => down.close(resolve));
  await assert.rejects(
    client(closedUrl).client.convert(sampleFile()),
    failsWith("convert-unavailable", 503, true, "unreachable"),
  );
  const slow = await stub(t, () => {});
  await assert.rejects(
    client(slow.url, { transferMarginMs: 0 }).client.convert(
      sampleFile({ deadlineMs: 1000 }),
    ),
    failsWith("convert-timeout", 503, true),
  );
  const controller = new AbortController();
  const pending = client(slow.url).client.convert(sampleFile(), {
    signal: controller.signal,
  });
  setTimeout(() => controller.abort(), 50);
  await assert.rejects(
    pending,
    failsWith("convert-cancelled", 503, false, "cancelled"),
  );
});

test("a file outside the contract is refused before any call", async (t) => {
  const service = await stub(t, (req, res) => send(res, 200, ANSWER));
  const { client: convert } = client(service.url);
  for (const [name, file] of [
    ["another media type", sampleFile({ mediaType: "text/html" })],
    [
      "bytes that are not the media type",
      sampleFile({
        mediaType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      }),
    ],
    ["no bytes", sampleFile({ bytes: Buffer.alloc(0) })],
    ["bytes as a string", sampleFile({ bytes: "%PDF-1.4" })],
    [
      "too large",
      sampleFile({
        bytes: Buffer.concat([
          Buffer.from("%PDF-"),
          Buffer.alloc(MAX_CONVERT_FILE_BYTES),
        ]),
      }),
    ],
    ["a path for a name", sampleFile({ fileName: "../secret.pdf" })],
    ["a control character in the name", sampleFile({ fileName: "a\nb.pdf" })],
    ["a name with outer space", sampleFile({ fileName: " sample.pdf" })],
    ["no name", sampleFile({ fileName: "" })],
    ["a job id that is not a UUID", sampleFile({ jobId: "job-1" })],
    ["a deadline below a second", sampleFile({ deadlineMs: 999 })],
    ["a deadline past five minutes", sampleFile({ deadlineMs: 300_001 })],
  ])
    await assert.rejects(
      convert.convert(file),
      failsWith("invalid-request", 400, false),
      name,
    );
  assert.equal(service.seen.length, 0);
  // An Office file passes on its zip signature.
  const docx = Buffer.concat([
    Buffer.from([0x50, 0x4b, 0x03, 0x04]),
    Buffer.alloc(16),
  ]);
  const request = convertRequestFor(
    sampleFile({
      fileName: "design.docx",
      mediaType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      bytes: docx,
    }),
  );
  assert.equal(request.contentBase64, docx.toString("base64"));
});

test("health reads the service's engine; another service's answer is the wrong endpoint", async (t) => {
  let body = { ok: true, ready: true, engine: ANSWER.engine };
  const service = await stub(t, (req, res) => send(res, 200, body));
  const { client: convert } = client(service.url);
  assert.deepEqual(await convert.health(), {
    ok: true,
    ready: true,
    engine: ANSWER.engine,
  });
  assert.equal(service.seen[0].url, "/healthz");
  assert.equal(service.seen[0].headers.authorization, undefined);
  // The render service's health answer is not a convert service's.
  body = { ok: true, ready: true, rendererVersion: "atlas-render/1.0.0" };
  await assert.rejects(
    convert.health(),
    failsWith("convert-unavailable", 503, true, "wrong-endpoint"),
  );
});

test("without a usable convert service every import answers convert-unavailable, not retryable, and readiness never waits for it", async (t) => {
  const identity = {
    identity: configInput,
    cursorKeys: `k1:${"A".repeat(43)}`,
  };
  const composed = (convertService) =>
    composeManagedServices({
      services: { ...identity, convertService },
      seams: { store: memoryStore(Date.now) },
    });
  const file = sampleFile();
  // Neither setting: the import refuses with `not-configured`, and the status is unchanged.
  const none = composed(loadManagedConfig({}).services.convertService);
  t.after(() => none.close());
  assert.equal(none.status.convert, undefined);
  assert.equal(none.dependencies.convertService.configured, false);
  await assert.rejects(
    none.dependencies.convertService.convert(file),
    failsWith("convert-unavailable", 503, false, "not-configured"),
  );
  // One of the two (or an invalid value): `config-invalid`, reported as `invalid`.
  const half = composed(
    loadManagedConfig({ ATLAS_CONVERT_SERVICE_URL: "http://convert.internal" })
      .services.convertService,
  );
  t.after(() => half.close());
  assert.equal(half.status.convert, "invalid");
  await assert.rejects(
    half.dependencies.convertService.convert(file),
    failsWith("convert-unavailable", 503, false, "config-invalid"),
  );
  await assert.rejects(
    half.dependencies.convertService.health(),
    failsWith("convert-unavailable", 503, false, "config-invalid"),
  );
  // Both, valid: the import reaches the service.
  const service = await stub(t, (req, res) => send(res, 200, ANSWER));
  const logs = [];
  const full = composeManagedServices({
    services: {
      ...identity,
      convertService: { url: service.url, token: TOKEN },
    },
    seams: { store: memoryStore(Date.now) },
    logger: (entry) => logs.push(entry),
  });
  t.after(() => full.close());
  assert.equal(full.status.convert, "configured");
  assert.equal(full.dependencies.convertService.configured, true);
  const result = await full.dependencies.convertService.convert(file);
  assert.equal(result.markdown, ANSWER.markdown);
  assert.ok(!JSON.stringify(logs).includes(TOKEN));
  // Readiness probes identity, policy and store only: a convert service that never answers
  // (or is missing) changes nothing, and it is never called.
  const silent = await stub(t, () => {});
  const hanging = composeManagedServices({
    services: {
      ...identity,
      convertService: { url: silent.url, token: TOKEN },
    },
    seams: { store: memoryStore(Date.now) },
  });
  t.after(() => hanging.close());
  const healthy = { health: async () => true };
  for (const convertService of [
    hanging.dependencies.convertService,
    half.dependencies.convertService,
    none.dependencies.convertService,
  ])
    assert.equal(
      await servicesReady(
        {
          identity: healthy,
          policy: healthy,
          store: healthy,
          convertService,
        },
        200,
      ),
      true,
    );
  assert.equal(silent.seen.length, 0);
  // Without identity no signed-in route exists, so no convert dependency is composed.
  assert.equal(
    composeManagedServices({
      services: { convertService: { url: service.url, token: TOKEN } },
    }).dependencies.convertService,
    undefined,
  );
});

test("the setup refusal names its reason and a message that carries no deployment value", () => {
  for (const reason of CONVERT_SETUP_REASONS) {
    const error = convertSetupError(reason);
    assert.equal(error.code, "convert-unavailable");
    assert.equal(error.status, 503);
    assert.equal(error.retryable, false);
    assert.equal(error.reason, reason);
    assert.ok(CONVERT_UNAVAILABLE_REASONS.includes(reason));
    assert.match(CONVERT_SETUP_MESSAGES[reason], /convert service/);
  }
  // An unknown reason falls back to `not-configured`.
  assert.equal(convertSetupError("token-rejected").reason, "not-configured");
  assert.equal(
    createConvertService({ status: "configured" }).configured,
    false,
    "a configured status without a client is still no service",
  );
});
