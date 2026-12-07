import { test } from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  sanitizeSegment,
  allocateExportPaths,
  collisionKey,
  operatorExportPlanDigest,
  buildOperatorExportManifest,
  createOperatorExportServices,
  OPERATOR_EXPORT_LIMITS,
  OPERATOR_EXPORT_MANIFEST_NAME,
} from "../../server/managed/operator-export-services.mjs";
import {
  parseExportArgs,
  loadExportEnvironment,
  checkOutputDirectory,
  safeRelativePath,
  writeExportFiles,
  runExportCli,
  formatExportReport,
  unsafeParentReason,
} from "../export-managed.mjs";

const actor = "22222222-2222-4222-8222-222222222222",
  folder = "11111111-1111-4111-8111-111111111111",
  tenant = "33333333-3333-4333-8333-333333333333";
const code = (c) => (e) => e.code === c;
const id = (n) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
const sha = (b) => `sha256:${createHash("sha256").update(b).digest("hex")}`;
const item = (n, title, folderPath = [], kind = "diagram") => ({
  documentId: id(n),
  revisionId: id(n + 500),
  contentHash: sha(String(n)),
  byteLength: 1,
  kind,
  visibility: "shared",
  title,
  folderPath,
});

test("export segments are safe file names without traversal", () => {
  for (const [raw, expected] of [
    ["Plain title", "Plain title"],
    ["Ünïcode Ω 図", "Ünïcode Ω 図"],
    ["../../etc/passwd", "etc-passwd"],
    ["a/b\\c", "a-b-c"],
    ["..", "untitled"],
    [".hidden", "hidden"],
    ["-rf", "rf"],
    ["tab\there\nnewline\u0000nul", "tab-here-newline-nul"],
    ["trailing dots...", "trailing dots"],
    ["con", "_con"],
    ["LPT1.txt", "_LPT1.txt"],
    ["atlas.config", "_atlas.config"],
    ["\ud800broken", "untitled"],
    ["", "untitled"],
    ["?*:<>|", "untitled"],
  ])
    assert.equal(sanitizeSegment(raw, "untitled").segment, expected, raw);
  // NFD input is normalized to NFC.
  assert.equal(sanitizeSegment("é", "x").segment, "é");
  assert.equal(sanitizeSegment("Plain", "x").changed, false);
  assert.equal(sanitizeSegment("a/b", "x").changed, true);
  const long = sanitizeSegment("界".repeat(500), "x").segment;
  assert.ok([...long].length <= OPERATOR_EXPORT_LIMITS.maxSegmentCodepoints);
  assert.ok(Buffer.byteLength(long) <= OPERATOR_EXPORT_LIMITS.maxSegmentBytes);
});

test("export paths are deterministic, collision-free and reported", () => {
  const team = { id: id(900), name: "Team" },
    other = { id: id(901), name: "team" },
    items = [
      item(1, "Overview", [team]),
      item(2, "overview", [team]),
      item(3, "R\u00e9sum\u00e9", [team]),
      item(11, "Re\u0301sume\u0301", [team]),
      item(4, "Overview", [other]),
      item(5, "Overview", [team], "component"),
      item(6, "x/y", []),
      item(7, "Overview.yaml", []),
      // A folder may not claim the reserved fallback directory.
      item(8, "X", [{ id: id(960), name: "_long-paths" }]),
      item(
        9,
        "Deep",
        Array.from({ length: 30 }, (_, i) => ({
          id: id(1000 + i),
          name: "f".repeat(60),
        })),
      ),
      item(10, "Entry", [], "catalog-entry"),
    ];
  const first = allocateExportPaths(items),
    second = allocateExportPaths([...items].reverse());
  assert.deepEqual(
    first.map((i) => [i.documentId, i.path]).sort(),
    second.map((i) => [i.documentId, i.path]).sort(),
  );
  const byId = Object.fromEntries(first.map((i) => [i.documentId, i]));
  const keys = first.map((i) => collisionKey(i.path));
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(byId[id(1)].path, "diagrams/Team/Overview.yaml");
  assert.deepEqual(byId[id(1)].pathAdjustments, []);
  assert.equal(
    byId[id(2)].path,
    `diagrams/Team/overview-${id(2).slice(0, 8)}.yaml`,
  );
  assert.deepEqual(byId[id(2)].pathAdjustments, ["collision"]);
  // NFC and NFD spellings of one title collide; the NFD one is normalized too.
  assert.equal(byId[id(3)].path, "diagrams/Team/R\u00e9sum\u00e9.yaml");
  assert.equal(
    byId[id(11)].path,
    `diagrams/Team/R\u00e9sum\u00e9-${id(11).slice(0, 8)}.yaml`,
  );
  assert.deepEqual(byId[id(11)].pathAdjustments, ["collision", "sanitized"]);
  assert.equal(
    byId[id(4)].path,
    `diagrams/team-${id(901).slice(0, 8)}/Overview.yaml`,
  );
  assert.deepEqual(byId[id(4)].pathAdjustments, ["folder-name"]);
  assert.equal(byId[id(5)].path, "components/Team/Overview.yaml");
  assert.equal(byId[id(6)].path, "diagrams/x-y.yaml");
  assert.deepEqual(byId[id(6)].pathAdjustments, ["sanitized"]);
  assert.equal(
    byId[id(8)].path,
    `diagrams/_long-paths-${id(960).slice(0, 8)}/X.yaml`,
  );
  assert.equal(byId[id(9)].path, `diagrams/_long-paths/${id(9)}.yaml`);
  assert.deepEqual(byId[id(9)].pathAdjustments, ["too-long"]);
  assert.equal(byId[id(10)].path, "catalog/Entry.yaml");
  for (const i of first) {
    assert.doesNotThrow(() => safeRelativePath(i.path));
    assert.ok(
      Buffer.byteLength(i.path) <= OPERATOR_EXPORT_LIMITS.maxRelativePathBytes,
    );
    assert.notEqual(i.path, OPERATOR_EXPORT_MANIFEST_NAME);
  }
  // A folder name that equals an already allocated file name is suffixed.
  const clash = allocateExportPaths([
    item(20, "Plan", []),
    item(21, "Inside", [{ id: id(950), name: "Plan.yaml" }]),
  ]);
  assert.equal(
    clash.find((i) => i.documentId === id(21)).path,
    `diagrams/Plan.yaml-${id(950).slice(0, 8)}/Inside.yaml`,
  );
  assert.throws(
    () => allocateExportPaths([item(30, "X", [], "other")]),
    code("invalid-input"),
  );
});

test("adversarial sibling folder names never merge two folders", () => {
  // Leading spaces sort first and are stripped, so these siblings claim every
  // suffixed name the second "Team" folder would try before it is allocated.
  const x = { id: id(700), name: "Team" },
    y = { id: id(701), name: "Team" },
    adversaries = [
      { id: id(800), name: ` Team-${y.id.slice(0, 8)}` },
      { id: id(801), name: ` Team-${y.id}` },
    ];
  const placed = allocateExportPaths([
    item(40, "Doc", [x]),
    item(41, "Doc", [y]),
    item(42, "Doc", [adversaries[0]]),
    item(43, "Doc", [adversaries[1]]),
  ]);
  const dirOf = (n) =>
    placed
      .find((i) => i.documentId === id(n))
      .path.split("/")
      .slice(0, -1)
      .join("/");
  assert.equal(dirOf(42), `diagrams/Team-${y.id.slice(0, 8)}`);
  assert.equal(dirOf(43), `diagrams/Team-${y.id}`);
  assert.equal(dirOf(40), "diagrams/Team");
  assert.equal(dirOf(41), `diagrams/_${y.id}`);
  const dirs = [40, 41, 42, 43].map((n) => collisionKey(dirOf(n)));
  assert.equal(new Set(dirs).size, 4);
  assert.deepEqual(
    placed.find((i) => i.documentId === id(41)).pathAdjustments,
    ["folder-name"],
  );
  // When even the ID-only name is taken, allocation refuses instead of merging.
  assert.throws(
    () =>
      allocateExportPaths([
        item(40, "Doc", [x]),
        item(41, "Doc", [y]),
        item(42, "Doc", [adversaries[0]]),
        item(43, "Doc", [adversaries[1]]),
        item(44, "Doc", [{ id: id(802), name: ` _${y.id}` }]),
      ]),
    code("conflict"),
  );
});

test("plan digest covers identity, bytes and paths but not export time", () => {
  const [a] = allocateExportPaths([item(1, "A", [])]),
    base = { actorId: actor, folderId: null, items: [a] },
    digest = operatorExportPlanDigest(base);
  assert.match(digest, /^sha256:[a-f0-9]{64}$/);
  assert.equal(operatorExportPlanDigest(base), digest);
  for (const changed of [
    { ...base, actorId: id(77) },
    { ...base, folderId: folder },
    { ...base, items: [{ ...a, revisionId: id(78) }] },
    { ...base, items: [{ ...a, contentHash: sha("other") }] },
    { ...base, items: [{ ...a, path: "diagrams/B.yaml" }] },
    { ...base, items: [{ ...a, parentDocumentId: id(79) }] },
    { ...base, items: [] },
  ])
    assert.notEqual(operatorExportPlanDigest(changed), digest);
  // A chart of the library and every other document keep their digest.
  assert.equal(
    operatorExportPlanDigest({
      ...base,
      items: [{ ...a, parentDocumentId: null }],
    }),
    digest,
  );
  const manifest = buildOperatorExportManifest({
    exportId: id(5),
    exportedAt: "2026-10-03T00:00:00.000Z",
    actorId: actor,
    tenantId: tenant,
    folderId: null,
    planDigest: digest,
    items: [{ ...a, bytes: Buffer.from("secret yaml") }],
  });
  assert.equal(manifest.documentCount, 1);
  assert.equal(manifest.items[0].revisionId, a.revisionId);
  assert.equal(manifest.items[0].contentHash, a.contentHash);
  assert.equal(manifest.scope.history, "not-exported");
  assert.equal(manifest.scope.privateDraftsOfOthers, "never");
  assert.equal(JSON.stringify(manifest).includes("secret yaml"), false);
  assert.equal(Object.hasOwn(manifest.items[0], "parentDocumentId"), false);
  const owned = buildOperatorExportManifest({
    exportId: id(5),
    exportedAt: "2026-10-03T00:00:00.000Z",
    actorId: actor,
    tenantId: tenant,
    folderId: null,
    planDigest: digest,
    items: [{ ...a, kind: "chart", parentDocumentId: id(79) }],
  });
  assert.equal(owned.items[0].parentDocumentId, id(79));
});

test("apply requires a reviewed plan digest before touching the store", async () => {
  let touched = false;
  const store = {
    read: async () => {
      touched = true;
      throw new Error("must not read");
    },
    transaction: async () => {
      touched = true;
      throw new Error("must not write");
    },
  };
  const services = createOperatorExportServices({ store, tenantId: tenant });
  for (const expectedPlanDigest of [undefined, "", "sha256:abc", 42])
    await assert.rejects(
      services.apply({
        actor: { id: actor, tenantId: tenant },
        requestId: "r",
        ...(expectedPlanDigest === undefined ? {} : { expectedPlanDigest }),
      }),
      code("invalid-input"),
    );
  await assert.rejects(
    services.preview({ actor: { id: actor }, requestId: "r", extra: 1 }),
    code("invalid-input"),
  );
  await assert.rejects(
    services.preview({ actor: { id: actor }, requestId: "r", folderId: "x" }),
    code("invalid-input"),
  );
  assert.equal(touched, false);
});

test("export CLI arguments and environment are explicit", () => {
  const ok = parseExportArgs(["--actor", actor, "--out", "out"]);
  assert.equal(ok.apply, false);
  assert.equal(ok.folderId, null);
  const digest = `sha256:${"a".repeat(64)}`;
  assert.equal(
    parseExportArgs([
      "--actor",
      actor,
      "--out",
      "o",
      "--folder",
      folder,
      "--apply",
      "--expect-plan",
      digest,
    ]).expectPlan,
    digest,
  );
  for (const argv of [
    [],
    ["--actor", actor],
    ["--actor", "nope", "--out", "o"],
    ["--actor", actor, "--out", "o", "--folder", "x"],
    ["--actor", actor, "--out", "o", "--apply"],
    ["--actor", actor, "--out", "o", "--expect-plan", digest],
    ["--actor", actor, "--out", "o", "--apply", "--expect-plan", "abc"],
    ["--actor", actor, "--out", "o", "--out", "p"],
    ["--actor", actor, "--out", "o", "--overwrite"],
    ["--actor", actor, "--out", "o", "stray.yaml"],
    ["--actor", actor, "--out"],
  ])
    assert.throws(() => parseExportArgs(argv), code("usage"), argv.join(" "));
  assert.throws(
    () => loadExportEnvironment({}),
    code("database-config-required"),
  );
  assert.throws(
    () =>
      loadExportEnvironment({
        ATLAS_EXPORT_DATABASE_URL: "postgresql://u@h/d",
        PGPASSWORD: "x",
      }),
    code("identity-required"),
  );
  assert.throws(
    () =>
      loadExportEnvironment({
        ATLAS_EXPORT_DATABASE_URL: "postgresql://u@h/d",
        ATLAS_EXPORT_DATABASE_TLS: "off",
      }),
    code("database-config-required"),
  );
  for (const bad of [
    "",
    "/abs",
    "a/../b",
    "a//b",
    "a\\b",
    "a/./b",
    "a\nb",
    "\ud800",
  ])
    assert.throws(() => safeRelativePath(bad), code("path-invalid"), bad);
});

test("output directory must not exist and its parent must be safe", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atlas-export-out-"));
  try {
    const real = await realpath(dir);
    const fresh = await checkOutputDirectory("fresh", dir);
    assert.equal(fresh.absolute, join(real, "fresh"));
    // Any existing entry is refused, even an empty directory or a symlink.
    await mkdir(join(dir, "empty"));
    await writeFile(join(dir, "file"), "x");
    await symlink(join(dir, "missing-target"), join(dir, "dangling"));
    await symlink(join(dir, "empty"), join(dir, "link"));
    for (const name of ["empty", "file", "dangling", "link"])
      await assert.rejects(
        checkOutputDirectory(name, dir),
        code("out-exists"),
        name,
      );
    await assert.rejects(
      checkOutputDirectory("missing/child", dir),
      code("out-invalid"),
    );
    await assert.rejects(checkOutputDirectory("/", dir), code("out-invalid"));
    // Without POSIX ownership the export refuses rather than guessing.
    await assert.rejects(
      checkOutputDirectory("fresh", dir, null),
      code("out-invalid"),
    );
    await assert.rejects(
      checkOutputDirectory("fresh", dir, 4242424),
      code("out-invalid"),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("parent safety requires owner and sticky bit for shared directories", () => {
  const info = (uid, mode, directory = true) => ({
    uid,
    mode,
    isDirectory: () => directory,
  });
  assert.equal(unsafeParentReason(info(501, 0o40700), 501), null);
  assert.equal(unsafeParentReason(info(0, 0o40755), 501), null);
  // /tmp style: world-writable with the sticky bit.
  assert.equal(unsafeParentReason(info(0, 0o41777), 501), null);
  for (const [stats, uid] of [
    [info(502, 0o40700), 501],
    [info(501, 0o40777), 501],
    [info(501, 0o40770), 501],
    [info(501, 0o40722), 501],
    [info(501, 0o40700, false), 501],
    [null, 501],
    [info(501, 0o40700), null],
  ])
    assert.match(unsafeParentReason(stats, uid), /parent|Ownership/);
});

test("writer creates exact bytes exclusively and the manifest last", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atlas-export-write-"));
  try {
    const exact = Buffer.from(
      "\ufeff# keep\r\ndiagram: '1'  \r\nx: \u03a9\u0000\n",
      "utf8",
    );
    const files = [
      { path: "diagrams/Team/A.yaml", bytes: exact, contentHash: sha(exact) },
      {
        path: "components/B.yaml",
        bytes: Buffer.from("b"),
        contentHash: sha("b"),
      },
    ];
    const manifest = { manifestVersion: 1, items: [] };
    const target = await checkOutputDirectory("out", dir);
    await writeExportFiles(target, { files, manifest });
    assert.ok(
      (await readFile(join(dir, "out", "diagrams", "Team", "A.yaml"))).equals(
        exact,
      ),
    );
    assert.equal((await stat(join(dir, "out"))).mode & 0o777, 0o700);
    assert.equal(
      (await stat(join(dir, "out", "diagrams", "Team", "A.yaml"))).mode & 0o777,
      0o600,
    );
    assert.deepEqual(
      JSON.parse(
        await readFile(join(dir, "out", OPERATOR_EXPORT_MANIFEST_NAME), "utf8"),
      ),
      manifest,
    );
    // The same target cannot be written twice.
    await assert.rejects(
      writeExportFiles(target, { files, manifest }),
      code("out-exists"),
    );
    // A directory or symlink that appears between the check and the write is refused.
    const raced = await checkOutputDirectory("raced", dir);
    await mkdir(join(dir, "raced"));
    await assert.rejects(
      writeExportFiles(raced, { files, manifest }),
      code("out-exists"),
    );
    const linked = await checkOutputDirectory("linked", dir);
    await mkdir(join(dir, "elsewhere"));
    await symlink(join(dir, "elsewhere"), join(dir, "linked"));
    await assert.rejects(
      writeExportFiles(linked, { files, manifest }),
      code("out-exists"),
    );
    assert.deepEqual(await readdir(join(dir, "elsewhere")), []);
    // A path from the service that tries to escape is refused before writing.
    const one = (path, data = "x", hash = sha(data)) => ({
      files: [{ path, bytes: Buffer.from(data), contentHash: hash }],
      manifest,
    });
    for (const [name, payload] of [
      ["evil1", one("../escape.yaml")],
      ["evil2", one(OPERATOR_EXPORT_MANIFEST_NAME)],
    ]) {
      await assert.rejects(
        writeExportFiles(await checkOutputDirectory(name, dir), payload),
        code("path-invalid"),
      );
      assert.deepEqual(await readdir(join(dir, name)), []);
    }
    await assert.rejects(readFile(join(dir, "escape.yaml")), code("ENOENT"));
    // Changed bytes are refused rather than written.
    await assert.rejects(
      writeExportFiles(
        await checkOutputDirectory("evil3", dir),
        one("diagrams/C.yaml", "x", sha("y")),
      ),
      code("hash-mismatch"),
    );
    // Duplicate paths fail exclusively instead of overwriting.
    await assert.rejects(
      writeExportFiles(await checkOutputDirectory("dup", dir), {
        files: [
          {
            path: "diagrams/D.yaml",
            bytes: Buffer.from("1"),
            contentHash: sha("1"),
          },
          {
            path: "diagrams/D.yaml",
            bytes: Buffer.from("2"),
            contentHash: sha("2"),
          },
        ],
        manifest,
      }),
      code("file-exists"),
    );
    assert.equal(
      await readFile(join(dir, "dup", "diagrams", "D.yaml"), "utf8"),
      "1",
    );
    await assert.rejects(
      readFile(join(dir, "dup", OPERATOR_EXPORT_MANIFEST_NAME)),
      code("ENOENT"),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("export CLI previews without writing and applies only the reviewed plan", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atlas-export-cli-"));
  try {
    await writeFile(
      join(dir, "identity.json"),
      JSON.stringify({
        tenantId: tenant,
        clientId: "44444444-4444-4444-8444-444444444444",
        origin: "https://atlas.example.test",
        callbackUrl: "https://atlas.example.test/api/auth/callback",
        eligibilityGroupIds: ["55555555-5555-4555-8555-555555555555"],
        membershipMode: "direct",
        readinessObjectId: "66666666-6666-4666-8666-666666666666",
        absoluteSessionMs: 3600000,
        idleSessionMs: 1800000,
        evidenceMaxAgeMs: 300000,
        attemptTtlMs: 600000,
        networkTimeoutMs: 5000,
        maxGraphPages: 10,
        maxGraphResults: 1000,
        maxGraphResponseBytes: 1048576,
      }),
    );
    const env = {
      ATLAS_EXPORT_DATABASE_URL: "postgresql://atlas@db.example.test/atlas",
      ATLAS_EXPORT_IDENTITY_CONFIG: "identity.json",
      ATLAS_EXPORT_CLIENT_SECRET: "secret",
      ATLAS_EXPORT_SESSION_TOKEN: "token",
    };
    const bytes = Buffer.from("# exact\r\n", "utf8"),
      digest = `sha256:${"1".repeat(64)}`,
      report = {
        version: 1,
        mode: "preview",
        actorId: actor,
        scope: { folderId: null },
        planDigest: digest,
        summary: { documents: 1, bytes: bytes.length, adjustedPaths: 0 },
        items: [
          {
            action: "export",
            path: "diagrams/A.yaml",
            visibility: "shared",
            documentId: id(1),
            revisionId: id(2),
            byteLength: bytes.length,
            pathAdjustments: [],
          },
        ],
      };
    const calls = [];
    let closed = 0;
    const deps = (who = actor) => ({
      createStore(options) {
        calls.push(["store", options.ssl]);
        return { ready: async () => true, close: async () => void closed++ };
      },
      createIdentity() {
        return {
          authenticate: async ({ sessionToken }) => (
            calls.push(["authenticate", sessionToken]),
            { id: who }
          ),
        };
      },
      createOperatorExportServices({ tenantId }) {
        return {
          preview: async (request) => (
            calls.push(["preview", tenantId, request]),
            report
          ),
          apply: async (request) => {
            calls.push(["apply", tenantId, request]);
            return {
              report: {
                ...report,
                mode: "apply",
                exportId: id(3),
                exportedAt: "2026-10-03T00:00:00.000Z",
              },
              manifest: { manifestVersion: 1 },
              files: [
                { path: "diagrams/A.yaml", bytes, contentHash: sha(bytes) },
              ],
            };
          },
        };
      },
    });
    const argv = ["--actor", actor, "--out", "out"];
    const preview = await runExportCli({ argv, env, cwd: dir, deps: deps() });
    assert.equal(preview.mode, "preview");
    assert.deepEqual(calls[0], ["store", { rejectUnauthorized: true }]);
    assert.equal(calls.find((c) => c[0] === "preview")[2].folderId, null);
    assert.equal(
      calls.some((c) => c[0] === "apply"),
      false,
    );
    await assert.rejects(readdir(join(dir, "out")), code("ENOENT"));
    assert.match(formatExportReport(preview), /Nothing was written/);
    const applied = await runExportCli({
      argv: [...argv, "--apply", "--expect-plan", digest],
      env,
      cwd: dir,
      deps: deps(),
    });
    assert.equal(
      calls.find((c) => c[0] === "apply")[2].expectedPlanDigest,
      digest,
    );
    assert.equal(applied.exportId, id(3));
    assert.ok(
      (await readFile(join(dir, "out", "diagrams", "A.yaml"))).equals(bytes),
    );
    // A second apply into the now existing directory, or a preview into an
    // existing empty directory, is refused before any database work.
    calls.length = 0;
    await assert.rejects(
      runExportCli({
        argv: [...argv, "--apply", "--expect-plan", digest],
        env,
        cwd: dir,
        deps: deps(),
      }),
      code("out-exists"),
    );
    await mkdir(join(dir, "empty"));
    await assert.rejects(
      runExportCli({
        argv: ["--actor", actor, "--out", "empty"],
        env,
        cwd: dir,
        deps: deps(),
      }),
      code("out-exists"),
    );
    assert.deepEqual(calls, []);
    await assert.rejects(
      runExportCli({
        argv: ["--actor", actor, "--out", "other"],
        env,
        cwd: dir,
        deps: deps(id(9)),
      }),
      code("actor-mismatch"),
    );
    assert.equal(closed, 3);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
