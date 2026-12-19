/**
 * DG-472 milestone 6: the hosted build of a figure model. `illustration_build`,
 * `illustration_validate` and `illustration_preview` take `figure` (an atlas-figure/1 model) and
 * an optional `title` instead of `input`. The still is the one the dialect compile derives for an
 * illustration file with that body and title; the named frames are keyed by `FRAME_NAMES`; both
 * are returned inline only, and nothing is stored. A refused model is `bad-figure` diagnostics
 * at the model's paths; nothing throws. A recipe call reaches the builder as before, and the
 * `input` argument's schema is the one tool contract 4.15.0 had.
 */
import { DOCUMENTED_MCP_VERSION } from "./helpers/contract-versions.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { createServer, request } from "node:http";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { parse, stringify } from "yaml";
import { EventEmitter } from "node:events";
import {
  FIGURE_FRAME_SIZE_REASON,
  ILLUSTRATION_BUILD_LIMITS,
  createIllustrationBuildServices,
} from "../../server/managed/illustration-build-services.mjs";
import { initializeResponse } from "../../server/managed/http.mjs";
import { MCP_CONTRACT_VERSION } from "../../server/managed/mcp/authoring-capabilities.mjs";
import { DIAGNOSTIC_MEANINGS } from "../../server/managed/mcp/dialect-guide.mjs";
import { illustrationTools } from "../../server/managed/mcp/illustration-tools.mjs";
import { compileInput } from "../../server/managed/mcp/schemas.mjs";
import { mcpAdapter, mcpRoutes } from "../../server/managed/routes/mcp.mjs";
import { recheckApiKey } from "../../server/managed/service-context.mjs";
import { checkSvgText } from "../../server/managed/svg-contract.mjs";
import {
  buildFigure,
  figureBuildInput,
} from "../../src/illustration/figure/build.mjs";
import { BUILD_LIMITS } from "../../src/illustration/authoring/contract.mjs";
import {
  ILLUSTRATION_MAX,
  drawingSize,
} from "../../src/illustration/figure/drawing-size.mjs";
import { FRAME_NAMES } from "../../src/illustration/figure/frames.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const M = (
  await runnerImport(
    `${root}scripts/tests/helpers/illustration-kind-entry.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
    },
  )
).module;
const MODELS = `${root}src/illustration/figure/models/`;
const NAMES = readdirSync(MODELS)
  .filter((f) => f.endsWith(".figure.yaml"))
  .sort();
const text = (name) => readFileSync(`${MODELS}${name}`, "utf8");
const CRATE = parse(text("line-crate.figure.yaml"));
const actor = { id: "figure-user", tenantId: "tenant" };
const recipe = {
  schemaVersion: "atlas-illustration-build/1",
  toolkitVersion: "1.0.0",
  themeProfile: "atlas-legacy/1",
  title: "Processor",
  source: "hosted-builder",
  parts: [{ id: "cpu", recipe: "processor", version: 1, at: [0, 0, 0] }],
};
/** The crate with its feet mounted on its lid: a mounting cycle. */
const cycle = () => {
  const figure = structuredClone(CRATE.figure);
  figure.parts[0].mounts = { on: "lid", from: "up" };
  return figure;
};
const tools = (illustrationBuild = {}) =>
  illustrationTools({
    tool: (t) => t,
    envelope: (n) => n,
    illustrationBuild,
  });

test("figure models came with contract 4.17.0 (now 4.32.0, DG-525) and bad-figure is a documented diagnostic code", () => {
  // The documented tool contract, not a pin (DG-597).
  assert.equal(MCP_CONTRACT_VERSION, DOCUMENTED_MCP_VERSION);
  assert.match(DIAGNOSTIC_MEANINGS["bad-figure"], /figure/);
  const api = JSON.parse(
    readFileSync(`${root}schema/managed-api.v1.json`, "utf8"),
  );
  // The documented tool contract, not a pin (DG-597).
  assert.equal(api["x-managed-mcp"].serverInfo.version, DOCUMENTED_MCP_VERSION);
  assert.match(
    readFileSync(`${root}schema/managed-api.v1.json`, "utf8"),
    /"bad-figure",\n {14}"bad-flow",/,
  );
});

test("a figure build's still is the still the dialect compile derives, with the frames keyed by name, the same twice", () => {
  assert.equal(NAMES.length, 6);
  for (const name of NAMES) {
    const doc = parse(text(name));
    const compiled = M.checkText(text(name), M.ICON_NAMES);
    assert.deepEqual(compiled.issues, [], name);
    const built = buildFigure({ figure: doc.figure, title: doc.title });
    assert.equal(built.ok, true, name);
    assert.deepEqual(built.diagnostics, [], name);
    assert.equal(built.svg, compiled.spec.nodes[0].data.svg, name);
    assert.ok(built.sidecar && typeof built.sidecar === "object", name);
    const names = Object.keys(built.frames);
    assert.deepEqual(
      names,
      FRAME_NAMES.filter((n) => names.includes(n)),
      name,
    );
    assert.deepEqual(
      [...names, ...built.omitted.map((o) => o.name)].sort(),
      [...FRAME_NAMES].sort(),
      name,
    );
    for (const n of names) {
      const frame = built.frames[n];
      assert.ok(frame.svg.startsWith("<svg"), `${name} ${n}`);
      assert.ok(Array.isArray(frame.parts), `${name} ${n}`);
      if (n === "click") assert.deepEqual(Object.keys(frame), ["svg", "parts"]);
      else assert.deepEqual(Object.keys(frame), ["svg", "at", "time", "parts"]);
    }
    assert.equal(
      JSON.stringify(buildFigure({ figure: doc.figure, title: doc.title })),
      JSON.stringify(built),
      name,
    );
  }
});

test("the real worker returns the pure build, every drawing within the figure contract; validate is valid and diagnostics only", async () => {
  const s = createIllustrationBuildServices({ authorize: async () => {} });
  try {
    const call = { figure: CRATE.figure, title: CRATE.title };
    const built = await s.build({ actor, ...call });
    assert.deepEqual(built, buildFigure(call));
    for (const svg of [
      built.svg,
      ...Object.values(built.frames).map((f) => f.svg),
    ])
      assert.equal(checkSvgText(svg, { figure: true }).ok, true);
    assert.deepEqual(Object.keys(built.frames), [...FRAME_NAMES]);
    const preview = await s.preview({ actor, ...call });
    assert.deepEqual(preview, {
      ...built,
      preview: { delivery: "inline", retained: false },
    });
    assert.deepEqual(await s.validate({ actor, ...call }), {
      valid: true,
      diagnostics: [],
    });
  } finally {
    s.dispose();
  }
});

test("a refused model is bad-figure diagnostics at the model's paths, and nothing throws", async () => {
  const s = createIllustrationBuildServices({ authorize: async () => {} });
  try {
    const built = await s.build({ actor, figure: cycle(), title: "Crate" });
    assert.equal(built.ok, false);
    assert.equal(built.svg, null);
    assert.equal(built.frames, null);
    assert.ok(built.diagnostics.length > 0);
    for (const d of built.diagnostics) {
      assert.equal(d.code, "bad-figure");
      assert.ok(d.message.startsWith(`${d.path}:`), d.message);
    }
    assert.ok(
      built.diagnostics.some((d) =>
        /^figure\.parts\[\d\]\.mounts\.on$/.test(d.path),
      ),
      JSON.stringify(built.diagnostics),
    );
    assert.deepEqual(await s.validate({ actor, figure: cycle() }), {
      valid: false,
      diagnostics: built.diagnostics,
    });
    const junk = await s.build({ actor, figure: { model: 7, parts: "x" } });
    assert.equal(junk.ok, false);
    assert.ok(junk.diagnostics.every((d) => d.code === "bad-figure"));
    assert.ok(junk.diagnostics.some((d) => d.path === "figure.model"));
  } finally {
    s.dispose();
  }
  for (const figure of [
    {},
    { parts: [null] },
    {
      model: "atlas-figure/1",
      parts: [{ id: "a", solids: [{ rrect: [0, 0, 0, 0], span: [5, 1] }] }],
    },
  ])
    assert.equal(buildFigure({ figure }).ok, false);
});

test("a call that is not plain data, or names both input and figure, is refused before any worker", async () => {
  let workers = 0;
  const s = createIllustrationBuildServices({
    authorize: async () => {},
    workerFactory: () => {
      workers++;
      throw new Error("no worker");
    },
  });
  try {
    const accessor = Object.defineProperty({}, "model", {
      enumerable: true,
      get: () => "atlas-figure/1",
    });
    const deep = {};
    let at = deep;
    for (let i = 0; i < 20; i++) at = at.next = {};
    for (const call of [
      { figure: accessor },
      { figure: deep },
      { figure: [] },
      { figure: "atlas-figure/1" },
      { figure: CRATE.figure, title: "x".repeat(BUILD_LIMITS.inputBytes + 1) },
      { figure: CRATE.figure, input: recipe },
    ])
      await assert.rejects(s.build({ actor, ...call }), {
        code: "invalid-request",
      });
    assert.equal(workers, 0);
  } finally {
    s.dispose();
  }
  assert.equal(figureBuildInput({ figure: CRATE.figure }).title, "");
  assert.deepEqual(figureBuildInput({ figure: CRATE.figure, title: "T" }), {
    ok: true,
    figure: CRATE.figure,
    title: "T",
  });
});

test("the tool schema keeps input as 4.15.0 had it and takes exactly one of input and figure, title only with figure", () => {
  for (const t of tools()) {
    // sha256 of the `input` argument's schema at tool contract 4.15.0 (commit b5e88ee4).
    assert.equal(
      createHash("sha256")
        .update(JSON.stringify(t.inputSchema.properties.input))
        .digest("hex"),
      "1e9be8c3f3bad9d7b5c75402d1a35ce51b8061697afb7f2119488296f94358ed",
      t.name,
    );
    assert.ok(
      t.authoringCapabilities.some(
        (c) => c.category === "schema" && c.id === "atlas-figure",
      ),
    );
    const { validate } = compileInput(t.inputSchema);
    for (const [args, ok] of [
      [{ input: recipe }, true],
      [{ figure: CRATE.figure }, true],
      [{ figure: CRATE.figure, title: "Crate" }, true],
      [{ figure: { anything: 1 } }, true],
      [{ input: recipe, figure: CRATE.figure }, false],
      [{}, false],
      [{ input: recipe, title: "x" }, false],
      [{ title: "x" }, false],
      [{ figure: "x" }, false],
      [
        {
          figure: CRATE.figure,
          title: "x".repeat(BUILD_LIMITS.inputBytes + 1),
        },
        false,
      ],
      // The dialect sets no length on a file's title; the still's name keeps 160 characters.
      [{ figure: CRATE.figure, title: "x".repeat(400) }, true],
      [{ figure: CRATE.figure, extra: 1 }, false],
    ])
      assert.equal(
        validate(args),
        ok,
        `${t.name} ${JSON.stringify(Object.keys(args))}`,
      );
    // A recipe call's first error is the one it was.
    assert.equal(validate({}), false);
    assert.equal(
      validate.errors[0].message,
      "must have required property 'input'",
    );
    assert.equal(validate({ input: { ...recipe, parts: [] } }), false);
    assert.equal(validate.errors[0].instancePath, "/input/parts");
  }
});

test("a recipe call reaches the builder exactly as before; a figure call passes figure and title only", async () => {
  const seen = [];
  const fake = Object.fromEntries(
    ["build", "validate", "preview"].map((m) => [
      m,
      async (call) => {
        seen.push([m, Object.keys(call)]);
        return { ok: true };
      },
    ]),
  );
  const signal = new AbortController().signal;
  for (const t of tools(fake)) {
    await t.run({ actor, args: { input: recipe }, signal });
    await t.run({ actor, args: { figure: CRATE.figure }, signal });
    await t.run({ actor, args: { figure: CRATE.figure, title: "T" }, signal });
  }
  assert.deepEqual(
    seen,
    ["build", "validate", "preview"].flatMap((m) => [
      [m, ["actor", "input", "signal"]],
      [m, ["actor", "figure", "signal"]],
      [m, ["actor", "figure", "title", "signal"]],
    ]),
  );
});

test(
  "an authenticated MCP figure preview returns the still and frames inline and writes nothing",
  { timeout: 20000 },
  async (t) => {
    const now = Date.now();
    const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    const secret = `atlas_${"k".repeat(64)}`;
    const person = {
      id: id(1),
      tenantId: id(2),
      objectId: id(3),
      sessionId: id(4),
      sessionVersion: "1",
      identityVersion: "1",
      credential: "api-key",
      verifiedAt: now - 1,
      expiresAt: now + 60000,
      writableUntil: now + 60000,
      eligible: true,
      complete: true,
      groupIds: [],
    };
    let writes = 0;
    const tx = {
      // The key check's own bookkeeping write is refused here, as in the HTTP fixture.
      canWrite() {
        return false;
      },
      write() {
        throw Object.assign(Error(), { code: "read-only-transaction" });
      },
      apiKeys: {
        getValid: async () => ({
          id: person.sessionId,
          version: "1",
          subjectId: person.id,
          tenantId: person.tenantId,
          createdAt: new Date(now - 1000).toISOString(),
          expiresAt: null,
          eligibilityIdentityVersion: "1",
          eligibilityCheckedAt: new Date(now).toISOString(),
        }),
      },
      subjects: { get: async () => person },
    };
    const authorize = async ({ actor: a }) => recheckApiKey(tx, a);
    const service = createIllustrationBuildServices({ authorize });
    // Every domain adapter is a tripwire (as in managed-illustration-http.test.mjs); a document
    // write is counted.
    const names = {
      reads:
        "listFolders getFolder listDocuments getDocument listRevisions getRevision",
      writes:
        "createFolder setFolderGrants listFolderGrants getAssetGrants setAssetGrants unreadableParts deleteFolder renameFolder renameDocument createDocument saveRevision",
      history: "compareRevisions revisionSnapshot restoreRevision",
      deletions: "softDelete getDeleted listDeleted restoreDeleted",
      personal: "personal listShared",
      proposals:
        "listProposals submitProposal getProposal decideProposal approveProposal getReview listPublications getPublishedDocument getPublicationSnapshot listLibrary",
      moves: "previewMove commitMove",
    };
    const adapters = Object.fromEntries(
      Object.entries(names).map(([group, list]) => [
        group,
        {
          tenantId: person.tenantId,
          pagination: { begin() {}, page() {} },
          ...Object.fromEntries(
            list.split(" ").map((name) => [
              name,
              async () => {
                if (group === "writes") writes++;
                throw Error(`Unexpected ${name}`);
              },
            ]),
          ),
        },
      ]),
    );
    const mcp = mcpAdapter({
      ...adapters,
      illustrationBuild: service,
      authenticateBearer: async () => {
        await authorize({ actor: person });
        return person;
      },
    });
    const server = createServer((req, res) =>
      mcpRoutes[0].handler({
        req,
        res,
        requestId: initializeResponse(req, res),
        dependencies: { mcp },
        logger: () => {},
      }),
    );
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(async () => {
      service.dispose();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    });
    const call = (name, args) =>
      new Promise((resolve, reject) => {
        const body = JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        });
        const req = request(
          {
            hostname: "127.0.0.1",
            port: server.address().port,
            path: "/mcp",
            method: "POST",
            agent: false,
            headers: {
              authorization: `Bearer ${secret}`,
              "content-type": "application/json",
              "content-length": Buffer.byteLength(body),
            },
          },
          (res) => {
            let out = "";
            res.on("data", (d) => (out += d));
            res.on("end", () =>
              resolve({ status: res.statusCode, json: JSON.parse(out) }),
            );
          },
        );
        req.on("error", reject);
        req.end(body);
      });
    const ok = await call("illustration_preview", {
      figure: CRATE.figure,
      title: CRATE.title,
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.result.isError, undefined, JSON.stringify(ok.json));
    const value = JSON.parse(ok.json.result.content[0].text);
    assert.deepEqual(value, {
      ...buildFigure({ figure: CRATE.figure, title: CRATE.title }),
      preview: { delivery: "inline", retained: false },
    });
    const refused = await call("illustration_validate", { figure: cycle() });
    assert.equal(refused.status, 200);
    const verdict = JSON.parse(refused.json.result.content[0].text);
    assert.equal(verdict.valid, false);
    assert.ok(verdict.diagnostics.every((d) => d.code === "bad-figure"));
    const both = await call("illustration_build", {
      input: recipe,
      figure: CRATE.figure,
    });
    assert.equal(both.json.result.isError, true);
    assert.equal(writes, 0);
  },
);

/**
 * The reviewer's figure (fix round 1): `count` studs per row in three rows of 64-point polygons,
 * a body with 30 circle marks and a lid. At 8 the dialect compiles it with no issue and its still
 * is about 191 KB, so the still and its four frames together pass the 768 KiB result; at 24 the
 * still is over the figure contract's 256 KiB.
 */
const big = (count, points = 64, marks = 30) => {
  const poly = (cx, cy, rad, k) =>
    Array.from({ length: k }, (_, i) => [
      Math.round((cx + rad * Math.cos((2 * Math.PI * i) / k)) * 100) / 100,
      Math.round((cy + rad * Math.sin((2 * Math.PI * i) / k)) * 100) / 100,
    ]);
  return {
    model: "atlas-figure/1",
    intro: "stack",
    hero: "lid",
    dense: true,
    parts: [
      {
        id: "body",
        solids: [
          {
            rrect: [-240, -60, 240, 60],
            r: 6,
            span: [0, 20],
            marks: Array.from({ length: marks }, (_, i) => ({
              face: "front",
              circle: 3,
              at: [-220 + i * 15, 10],
            })),
          },
        ],
      },
      {
        id: "studs",
        mounts: { on: "body", from: "up" },
        solids: [0, 1, 2].map((r) => ({
          polygon: poly(-225, -35 + r * 30, 6, points),
          span: [20, 26],
          repeat: { count, step: [19, 0, 0] },
        })),
      },
      {
        id: "lid",
        mounts: { on: "body", from: "up" },
        solids: [{ rrect: [200, 40, 230, 55], r: 2, span: [20, 30] }],
        states: { off: { move: [0, 0, 16] } },
        on: { click: { to: "off", hold: 800 } },
        clock: "tween",
      },
    ],
  };
};
const compileFigure = (figure, title = "Big") =>
  M.checkText(
    stringify({ diagram: "2", kind: "illustration", title, figure }),
    M.ICON_NAMES,
  );

test("a figure the dialect accepts is valid and built: the still always, frames left out from the last to keep the result in its bound", async () => {
  const figure = big(8);
  const compiled = compileFigure(figure);
  assert.deepEqual(compiled.issues, []);
  const s = createIllustrationBuildServices({ authorize: async () => {} });
  try {
    const call = { actor, figure, title: "Big" };
    assert.deepEqual(await s.validate(call), { valid: true, diagnostics: [] });
    const built = await s.build(call);
    assert.equal(built.ok, true);
    assert.equal(built.svg, compiled.spec.nodes[0].data.svg);
    const kept = Object.keys(built.frames);
    assert.deepEqual(kept, FRAME_NAMES.slice(0, kept.length));
    assert.ok(kept.length < FRAME_NAMES.length);
    assert.deepEqual(
      built.omitted,
      FRAME_NAMES.slice(kept.length).map((name) => ({
        name,
        reason: FIGURE_FRAME_SIZE_REASON,
      })),
    );
    assert.ok(
      Buffer.byteLength(JSON.stringify(built)) <=
        ILLUSTRATION_BUILD_LIMITS.resultBytes,
    );
    // The frames kept are the pure build's, in its order.
    const pure = buildFigure({ figure, title: "Big" });
    for (const name of kept)
      assert.deepEqual(built.frames[name], pure.frames[name]);
    const preview = await s.preview(call);
    assert.deepEqual(preview, {
      ...built,
      preview: { delivery: "inline", retained: false },
    });
  } finally {
    s.dispose();
  }
});

test("a still the dialect refuses for its size is bad-figure at figure, as the dialect reports it, and nothing throws", async () => {
  const figure = big(24);
  const compiled = compileFigure(figure);
  assert.equal(compiled.issues.length, 1);
  assert.equal(compiled.issues[0].code, "bad-figure");
  const s = createIllustrationBuildServices({ authorize: async () => {} });
  try {
    const call = { actor, figure, title: "Big" };
    const expected = [
      {
        code: "bad-figure",
        path: "figure",
        message: compiled.issues[0].message,
      },
    ];
    assert.deepEqual(await s.validate(call), {
      valid: false,
      diagnostics: expected,
    });
    assert.deepEqual(await s.build(call), {
      ok: false,
      svg: null,
      sidecar: null,
      frames: null,
      omitted: [],
      diagnostics: expected,
    });
  } finally {
    s.dispose();
  }
});

test("validating a figure asks the builder for diagnostics only; building asks for the drawing", async () => {
  const asked = [];
  const s = createIllustrationBuildServices({
    authorize: async () => {},
    workerFactory: (input, palette, kind) => {
      asked.push({ input, palette, kind });
      const worker = new EventEmitter();
      worker.terminate = async () => {};
      queueMicrotask(() =>
        worker.emit("message", { result: { ok: true, diagnostics: [] } }),
      );
      return worker;
    },
  });
  try {
    await s.validate({ actor, figure: CRATE.figure });
    await s.build({ actor, figure: CRATE.figure });
  } finally {
    s.dispose();
  }
  assert.deepEqual(asked, [
    {
      input: { figure: CRATE.figure, title: "", validate: true },
      palette: null,
      kind: "atlas-figure-build-v1",
    },
    {
      input: { figure: CRATE.figure, title: "" },
      palette: null,
      kind: "atlas-figure-build-v1",
    },
  ]);
});

test("one drawing size for the dialect and the hosted build: none without a size, else its width and height or viewBox", () => {
  const svg = (attributes) =>
    `<svg xmlns="http://www.w3.org/2000/svg"${attributes}><g/></svg>`;
  for (const none of [
    "",
    ' width="10"',
    ' viewBox="0 0 0 10"',
    ' viewBox="0 0 10"',
    ' width="-4" height="4"',
    ' width="4em" height="4"',
  ])
    assert.equal(drawingSize(svg(none)), undefined, none);
  assert.equal(drawingSize("no drawing"), undefined);
  assert.deepEqual(drawingSize(svg(' width="320px" height="240"')), {
    width: 320,
    height: 240,
  });
  assert.deepEqual(drawingSize(svg(' viewBox="0 0 400 200" width="200"')), {
    width: 200,
    height: 100,
  });
  assert.deepEqual(drawingSize(svg(' viewBox="0,0,500,250"')), {
    width: 500,
    height: 250,
  });
  assert.deepEqual(drawingSize(svg(' width="8192" height="4096"')), {
    width: ILLUSTRATION_MAX,
    height: ILLUSTRATION_MAX / 2,
  });
  // The dialect's sheet bound and size are this module's.
  const dialect = readFileSync(
    `${root}src/spec/dialect/normalize-illustration-svg.ts`,
    "utf8",
  );
  assert.match(
    dialect,
    /import \{ drawingSize \} from "\.\.\/\.\.\/illustration\/figure\/drawing-size\.mjs";/,
  );
  assert.doesNotMatch(dialect, /function (drawingSize|rootNumber)\b/);
});

test("a still the dialect accepts is built though its UTF-8 bytes pass the recipe build's SVG bound", async () => {
  // Review round 2: 12 studs per row of 61-point polygons, 24 marks, a title of 160 euro signs.
  // The still is under the figure contract's 262,144 characters but over 262,144 bytes.
  const figure = big(12, 61, 24);
  const title = "\u20ac".repeat(160);
  const compiled = compileFigure(figure, title);
  assert.deepEqual(compiled.issues, []);
  const still = compiled.spec.nodes[0].data.svg;
  assert.ok(
    still.length <= BUILD_LIMITS.svgBytes,
    `${still.length} characters`,
  );
  assert.ok(
    Buffer.byteLength(still) > BUILD_LIMITS.svgBytes,
    `${Buffer.byteLength(still)} bytes`,
  );
  const s = createIllustrationBuildServices({ authorize: async () => {} });
  try {
    const call = { actor, figure, title };
    assert.deepEqual(await s.validate(call), { valid: true, diagnostics: [] });
    const built = await s.build(call);
    assert.equal(built.ok, true, JSON.stringify(built.diagnostics));
    assert.equal(built.svg, still);
    const preview = await s.preview(call);
    assert.equal(preview.ok, true);
    assert.equal(preview.svg, still);
  } finally {
    s.dispose();
  }
});

// DG-476 slice 4 (lead calls 2026-12-19): `style` and `hero` with `figure` on all three tools.
const STYLES = ["line", "accent", "dots", "pencil", "walls"];
const SHADERS = ["dots", "pencil", "walls"];
/** The still the dialect compile derives for the crate file with `display`. */
const compiledStill = (display) => {
  const yaml = stringify({ ...CRATE, ...(display ? { display } : {}) });
  const compiled = M.checkText(yaml, M.ICON_NAMES);
  assert.deepEqual(compiled.issues, [], JSON.stringify(display));
  return compiled.spec.nodes[0].data.svg;
};

test("a figure build with a style draws the still the dialect compile draws for that display, and answers the display to save", () => {
  const plain = buildFigure({ figure: CRATE.figure, title: CRATE.title });
  assert.equal(Object.hasOwn(plain, "display"), false);
  assert.equal(Object.hasOwn(plain, "styleDrawn"), false);
  const asks = [
    ...STYLES.map((style) => ({ style })),
    { hero: "dark-line" },
    { style: "line", hero: "dark-line" },
    { style: "accent", hero: "dark-line" },
    { style: "dots", hero: "dark-line" },
  ];
  for (const ask of asks) {
    const what = JSON.stringify(ask);
    const built = buildFigure({
      figure: CRATE.figure,
      title: CRATE.title,
      ...ask,
    });
    assert.equal(built.ok, true, what);
    const style = ask.style ?? "line";
    // The display to save: the line style keeps its hero; another style draws its own.
    assert.deepEqual(
      built.display,
      style === "line" ? { style, hero: ask.hero ?? "accent-line" } : { style },
      what,
    );
    // Saved as the file's root display, it compiles with no finding to the same still.
    assert.equal(built.svg, compiledStill(built.display), what);
    // A hero given with another style is left out with the dialect's warning.
    assert.deepEqual(
      built.diagnostics.map((d) => [d.code, d.path, d.severity]),
      style !== "line" && ask.hero ? [["bad-figure", "hero", "warning"]] : [],
      what,
    );
    const shader = SHADERS.includes(style);
    assert.equal(built.styleDrawn, !shader, what);
    if (shader) {
      // A shader style's answer is the line still, with the plain line saying so.
      assert.equal(built.svg, plain.svg, what);
      assert.equal(
        built.note,
        `The ${style[0].toUpperCase()}${style.slice(1)} style is drawn by the browser; this is its line still.`,
      );
    } else assert.equal(Object.hasOwn(built, "note"), false, what);
    assert.deepEqual(Object.keys(built.frames), Object.keys(plain.frames));
  }
  // The accent style and the dark-line hero are drawings of their own, not the line still.
  for (const ask of [{ style: "accent" }, { hero: "dark-line" }]) {
    const built = buildFigure({ figure: CRATE.figure, title: "", ...ask });
    assert.notEqual(built.svg, buildFigure({ figure: CRATE.figure }).svg);
    assert.notEqual(
      built.frames.click.svg,
      buildFigure({ figure: CRATE.figure }).frames.click.svg,
    );
  }
});

test("an unknown style or hero is bad-figure at style or hero; validate answers it as it answers a bad model", async () => {
  for (const [ask, paths, says] of [
    [
      { style: "neon" },
      ["style"],
      /style: "neon" is not a figure style; use one of line, accent, dots, pencil, walls\./,
    ],
    [
      { hero: "solid-accent" },
      ["hero"],
      /hero: "solid-accent" is not a hero drawing; use one of accent-line, dark-line\./,
    ],
    [{ style: "Dots", hero: "x" }, ["style", "hero"], /style: "Dots"/],
    [
      { style: 3 },
      ["style"],
      /style: a value of type number is not a figure style/,
    ],
  ]) {
    const input = figureBuildInput({ figure: CRATE.figure, ...ask });
    assert.equal(input.ok, true);
    const built = buildFigure(input);
    assert.equal(built.ok, false);
    assert.equal(built.svg, null);
    assert.deepEqual(
      built.diagnostics.map((d) => [d.code, d.path]),
      paths.map((p) => ["bad-figure", p]),
    );
    assert.match(built.diagnostics[0].message, says);
  }
  const s = createIllustrationBuildServices({ authorize: async () => {} });
  try {
    const call = { actor, figure: CRATE.figure, style: "neon" };
    const valid = await s.validate(call);
    assert.equal(valid.valid, false);
    assert.deepEqual(
      valid.diagnostics.map((d) => [d.code, d.path]),
      [["bad-figure", "style"]],
    );
    const preview = await s.preview(call);
    assert.equal(preview.ok, false);
    assert.equal(preview.svg, null);
  } finally {
    s.dispose();
  }
});

test("the real worker draws the asked display; a shader style answers its line still with styleDrawn false and the note", async () => {
  const s = createIllustrationBuildServices({ authorize: async () => {} });
  try {
    for (const style of ["accent", "pencil"]) {
      const call = { figure: CRATE.figure, title: CRATE.title, style };
      const built = await s.build({ actor, ...call });
      assert.deepEqual(built, buildFigure(call));
      assert.equal(built.display.style, style);
      assert.equal(built.styleDrawn, style === "accent");
      const preview = await s.preview({ actor, ...call });
      assert.deepEqual(preview, {
        ...built,
        preview: { delivery: "inline", retained: false },
      });
      assert.deepEqual(await s.validate({ actor, ...call }), {
        valid: true,
        diagnostics: [],
      });
    }
    const pencil = await s.preview({
      actor,
      figure: CRATE.figure,
      style: "pencil",
    });
    assert.equal(
      pencil.note,
      "The Pencil style is drawn by the browser; this is its line still.",
    );
  } finally {
    s.dispose();
  }
});

test("the tool schema takes style and hero with figure only, as strings the builder checks", async () => {
  const seen = [];
  const fake = Object.fromEntries(
    ["build", "validate", "preview"].map((m) => [
      m,
      async (call) => {
        seen.push([m, Object.keys(call), call.style, call.hero]);
        return { ok: true };
      },
    ]),
  );
  for (const t of tools(fake)) {
    assert.match(
      t.inputSchema.properties.style.description,
      /line, accent, dots, pencil, walls/,
    );
    assert.match(t.arguments, /`style`, `hero` \(only with figure\)/);
    const { validate } = compileInput(t.inputSchema);
    for (const [args, ok] of [
      [{ figure: CRATE.figure, style: "dots" }, true],
      [{ figure: CRATE.figure, style: "line", hero: "dark-line" }, true],
      // An unknown value passes the schema; the builder answers it with bad-figure.
      [{ figure: CRATE.figure, style: "neon" }, true],
      [{ figure: CRATE.figure, style: 3 }, false],
      [{ input: recipe, style: "dots" }, false],
      [{ input: recipe, hero: "dark-line" }, false],
      [{ style: "dots" }, false],
    ])
      assert.equal(
        validate(args),
        ok,
        `${t.name} ${JSON.stringify(args.style ?? args.hero)} ${Object.keys(args)}`,
      );
    await t.run({
      actor,
      args: { figure: CRATE.figure, style: "walls", hero: "dark-line" },
      signal: new AbortController().signal,
    });
  }
  assert.deepEqual(
    seen,
    ["build", "validate", "preview"].map((m) => [
      m,
      ["actor", "figure", "style", "hero", "signal"],
      "walls",
      "dark-line",
    ]),
  );
});
