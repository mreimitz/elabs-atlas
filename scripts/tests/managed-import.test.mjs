import { test } from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  normalizeImportPath,
  kindForPath,
  decodeImportBytes,
  contentHashOf,
  proposeTitle,
  planItem,
  planDigest,
  validateGitCommit,
  validateOwnerMapping,
  IMPORT_LIMITS,
} from "../../server/managed/import-services.mjs";
import {
  parseImportArgs,
  loadImportEnvironment,
  resolveImportPaths,
  readBoundedFile,
  runImportCli,
  formatReport,
} from "../import-managed.mjs";

const folder = "11111111-1111-4111-8111-111111111111",
  actor = "22222222-2222-4222-8222-222222222222",
  tenant = "33333333-3333-4333-8333-333333333333";
const code = (c) => (e) => e.code === c;

test("import paths are exact relative POSIX document paths", () => {
  for (const ok of [
    "examples/a.yaml",
    "components/Acme/part.yml",
    "Ω/ünïcode name.yaml",
  ])
    assert.deepEqual(normalizeImportPath(ok), { ok: true, path: ok });
  for (const [bad, reason] of [
    ["../a.yaml", "invalid-path"],
    ["/etc/a.yaml", "invalid-path"],
    ["a/./b.yaml", "invalid-path"],
    ["a//b.yaml", "invalid-path"],
    ["a\\b.yaml", "invalid-path"],
    ["C:/a.yaml", "invalid-path"],
    ["a\u0000.yaml", "invalid-path"],
    ["a\nb.yaml", "invalid-path"],
    ["\ud800.yaml", "invalid-path"],
    ["", "invalid-path"],
    [`${"a".repeat(1100)}.yaml`, "invalid-path"],
    ["notes.md", "not-yaml"],
    ["atlas.config.yaml", "not-a-document"],
    ["sub/atlas.config.yml", "not-a-document"],
  ])
    assert.equal(normalizeImportPath(bad).reason, reason, bad);
  assert.equal(normalizeImportPath(42).ok, false);
  assert.equal(kindForPath("components/x.yaml"), "component");
  assert.equal(kindForPath("examples/components/x.yaml"), "diagram");
});

test("import bytes are decoded exactly and hashed over raw bytes", () => {
  const text = "\ufeff# c\r\nx: Ω\u0000  \r\n";
  const bytes = new Uint8Array(Buffer.from(text, "utf8"));
  assert.deepEqual(decodeImportBytes(bytes), { ok: true, text });
  assert.equal(
    contentHashOf(Buffer.from(bytes)),
    `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
  );
  assert.equal(decodeImportBytes(new Uint8Array([0xff])).reason, "not-utf8");
  assert.equal(
    decodeImportBytes(new Uint8Array([0xed, 0xa0, 0x80])).reason,
    "not-utf8",
  );
  assert.equal(decodeImportBytes("text").reason, "invalid-bytes");
  assert.equal(
    decodeImportBytes(new Uint8Array(IMPORT_LIMITS.maxItemBytes + 1)).reason,
    "too-large",
  );
  assert.equal(
    decodeImportBytes(new Uint8Array(IMPORT_LIMITS.maxItemBytes)).ok,
    true,
  );
});

test("titles come from the document, else the file stem, within bounds", () => {
  assert.equal(
    proposeTitle("  Retail flow \u0007 ", "a/b.yaml"),
    "Retail flow",
  );
  assert.equal(
    proposeTitle(undefined, "a/lakehouse-aws.yaml"),
    "lakehouse-aws",
  );
  assert.equal(proposeTitle(42, "a/x.yml"), "x");
  assert.equal(proposeTitle("\u0001", ".yaml"), "Imported document");
  const long = proposeTitle("€".repeat(600), "a.yaml");
  assert.equal([...long].length, 512);
  assert.ok(Buffer.byteLength(long) <= 2048);
  assert.ok(
    Buffer.byteLength(proposeTitle("😀".repeat(600), "a.yaml")) <= 2048,
  );
});

test("plan decisions never overwrite, publish or silently remap", () => {
  const local = { ok: true, contentHash: `sha256:${"a".repeat(64)}` };
  const valid = { valid: true },
    invalid = { valid: false };
  const owner = { type: "user", tenantId: tenant, objectId: actor };
  assert.deepEqual(planItem({ local: { ok: false, reason: "not-utf8" } }), {
    action: "rejected",
    reason: "not-utf8",
  });
  assert.deepEqual(
    planItem({
      local,
      inspection: valid,
      receipt: null,
      canCreate: true,
    }),
    { action: "create", disposition: "shared", owner: "operator" },
  );
  assert.equal(
    planItem({
      local,
      inspection: valid,
      receipt: null,
      canCreate: true,
      owner,
    }).owner,
    "mapping",
  );
  assert.deepEqual(
    planItem({
      local,
      inspection: valid,
      receipt: null,
      canCreate: false,
    }),
    { action: "denied", reason: "create-not-authorized" },
  );
  assert.deepEqual(
    planItem({
      local,
      inspection: invalid,
      receipt: null,
      canCreate: true,
    }),
    { action: "create", disposition: "private-draft", owner: "operator" },
  );
  // A folder reader may not plant private drafts either.
  assert.deepEqual(
    planItem({
      local,
      inspection: invalid,
      receipt: null,
      canCreate: false,
    }),
    { action: "denied", reason: "create-not-authorized" },
  );
  // A readable document whose recorded revision is not readable is an opaque
  // conflict: no hash comparison, even for identical bytes.
  assert.deepEqual(
    planItem({
      local,
      inspection: valid,
      receipt: { documentId: folder, opaque: true },
      canCreate: true,
    }),
    { action: "conflict", reason: "imported-revision-not-readable" },
  );
  assert.equal(
    planItem({
      local,
      inspection: invalid,
      receipt: null,
      canCreate: true,
      owner,
    }).reason,
    "owner-mapping-requires-valid-content",
  );
  const receipt = { sourceContentHash: local.contentHash, deletedAt: null };
  assert.equal(
    planItem({ local, inspection: valid, receipt, canCreate: true }).action,
    "skip-identical",
  );
  assert.equal(
    planItem({
      local,
      inspection: valid,
      receipt: { ...receipt, sourceContentHash: `sha256:${"b".repeat(64)}` },
      canCreate: true,
    }).reason,
    "source-changed-since-import",
  );
  assert.equal(
    planItem({
      local,
      inspection: valid,
      receipt: { ...receipt, deletedAt: "2026-10-03T00:00:00.000Z" },
      canCreate: true,
    }).reason,
    "imported-document-deleted",
  );
  const items = [
    {
      importKey: "a.yaml",
      contentHash: local.contentHash,
      kind: "diagram",
      title: "A",
      action: "create",
      disposition: "shared",
    },
  ];
  const digest = planDigest({ folderId: folder, gitCommit: null, items });
  assert.match(digest, /^sha256:[a-f0-9]{64}$/);
  assert.equal(
    planDigest({ folderId: folder, gitCommit: null, items }),
    digest,
  );
  assert.notEqual(
    planDigest({
      folderId: folder,
      gitCommit: null,
      items: [{ ...items[0], action: "skip-identical" }],
    }),
    digest,
  );
  assert.notEqual(
    planDigest({ folderId: folder, gitCommit: "a".repeat(40), items }),
    digest,
  );
});

test("git commit and owner mapping inputs are strict", () => {
  assert.equal(validateGitCommit(undefined), null);
  assert.equal(validateGitCommit("a".repeat(40)), "a".repeat(40));
  assert.equal(validateGitCommit("b".repeat(64)), "b".repeat(64));
  for (const bad of ["A".repeat(40), "abc", 1, "a".repeat(41)])
    assert.throws(() => validateGitCommit(bad), code("invalid-input"));
  assert.equal(validateOwnerMapping(undefined, []).size, 0);
  const owner = { type: "user", tenantId: tenant, objectId: actor };
  assert.deepEqual(
    [
      ...validateOwnerMapping({ version: 1, owners: { "a.yaml": owner } }, [
        "a.yaml",
      ]),
    ],
    [["a.yaml", owner]],
  );
  for (const bad of [
    { version: 2, owners: {} },
    { version: 1, owners: { "b.yaml": owner } },
    { version: 1, owners: { "a.yaml": { ...owner, type: "group" } } },
    { version: 1, owners: { "a.yaml": owner }, default: owner },
  ])
    assert.throws(
      () => validateOwnerMapping(bad, ["a.yaml"]),
      code("invalid-input"),
    );
});

test("CLI arguments are explicit and preview is the default", () => {
  const base = ["--folder", folder, "--actor", actor, "--root", "ws"];
  const digest = `sha256:${"0".repeat(64)}`;
  const parsed = parseImportArgs([...base, "a.yaml", "--", "--b.yaml"]);
  assert.equal(parsed.apply, false);
  assert.equal(parsed.root, "ws");
  assert.deepEqual(parsed.paths, ["a.yaml", "--b.yaml"]);
  assert.equal(
    parseImportArgs([...base, "--apply", "--expect-plan", digest, "a.yaml"])
      .apply,
    true,
  );
  for (const bad of [
    ["a.yaml"],
    [...base],
    // --root is mandatory so keys never depend on the working directory.
    ["--folder", folder, "--actor", actor, "a.yaml"],
    // --apply alone would run an unreviewed plan.
    [...base, "--apply", "a.yaml"],
    [...base, "--folder", folder, "a.yaml"],
    ["--folder", "nope", "--actor", actor, "a.yaml"],
    [...base, "--force", "a.yaml"],
    [...base, "--expect-plan", `sha256:${"0".repeat(64)}`, "a.yaml"],
    [...base, "--apply", "--expect-plan", "abc", "a.yaml"],
    [...base, "--root"],
  ])
    assert.throws(() => parseImportArgs(bad), code("usage"), bad.join(" "));
});

test("CLI refuses to run without explicit database and identity configuration", async () => {
  assert.throws(
    () => loadImportEnvironment({}),
    code("database-config-required"),
  );
  assert.throws(
    () =>
      loadImportEnvironment({
        PGHOST: "localhost",
        DATABASE_URL: "postgresql://u@h/d",
      }),
    code("database-config-required"),
  );
  assert.throws(
    () =>
      loadImportEnvironment({
        ATLAS_IMPORT_DATABASE_URL: "postgresql://u@h/d",
        ATLAS_IMPORT_DATABASE_TLS: "off",
      }),
    code("database-config-required"),
  );
  assert.throws(
    () =>
      loadImportEnvironment({
        ATLAS_IMPORT_DATABASE_URL: "postgresql://u@h/d",
      }),
    code("identity-required"),
  );
  let constructed = false;
  const deps = {
    createStore() {
      constructed = true;
      throw new Error("must not connect");
    },
  };
  await assert.rejects(
    runImportCli({
      argv: ["--folder", folder, "--actor", actor, "--root", ".", "a.yaml"],
      env: {},
      deps,
    }),
    code("database-config-required"),
  );
  await assert.rejects(
    runImportCli({
      argv: [
        "--folder",
        folder,
        "--actor",
        actor,
        "--root",
        ".",
        "--owner-map",
        "m.json",
        "a.yaml",
      ],
      env: {
        ATLAS_IMPORT_DATABASE_URL: "postgresql://u@h/d",
        ATLAS_IMPORT_IDENTITY_CONFIG: "i.json",
        ATLAS_IMPORT_CLIENT_SECRET: "s",
        ATLAS_IMPORT_SESSION_TOKEN: "t",
      },
      deps,
    }),
    code("owner-mapping-unavailable"),
  );
  assert.equal(constructed, false);
});

test("CLI reads only named regular files inside the import root", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atlas-import-"));
  try {
    await mkdir(join(dir, "root", "examples"), { recursive: true });
    await writeFile(join(dir, "root", "examples", "a.yaml"), "x: 1\n");
    await writeFile(join(dir, "outside.yaml"), "x: 2\n");
    await symlink(join(dir, "outside.yaml"), join(dir, "root", "link.yaml"));
    assert.deepEqual(
      (await resolveImportPaths("root", ["root/examples/a.yaml"], dir)).map(
        (f) => f.path,
      ),
      ["examples/a.yaml"],
    );
    for (const bad of [
      ["outside.yaml"],
      ["root/link.yaml"],
      ["root/examples"],
      ["root/missing.yaml"],
      ["root/examples/a.yaml", "root/examples/../examples/a.yaml"],
    ])
      await assert.rejects(
        resolveImportPaths("root", bad, dir),
        code("path-invalid"),
        bad.join(" "),
      );
    await assert.rejects(
      resolveImportPaths(undefined, ["root/examples/a.yaml"], dir),
      code("usage"),
    );
    // Size is checked before reading, and reads never exceed limit + 1 bytes.
    await writeFile(join(dir, "root", "big.yaml"), "x".repeat(65));
    await assert.rejects(
      readBoundedFile(join(dir, "root", "big.yaml"), "big.yaml", 64),
      code("file-too-large"),
    );
    assert.equal(
      (await readBoundedFile(join(dir, "root", "big.yaml"), "big.yaml", 65))
        .byteLength,
      65,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("human report states history and permissions are not imported", () => {
  const text = formatReport({
    mode: "preview",
    folderId: folder,
    planDigest: `sha256:${"0".repeat(64)}`,
    summary: { create: 1 },
    items: [
      {
        action: "create",
        sourcePath: "a.yaml",
        title: "A",
        disposition: "private-draft",
        valid: false,
        diagnosticCount: 2,
      },
    ],
  });
  assert.match(text, /History: not imported/);
  assert.match(text, /Nothing was written/);
  assert.match(text, /2 diagnostics/);
  assert.doesNotMatch(text, /x: 1/);
});

test("CLI authenticates a real session, previews by default and applies only on request", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atlas-import-cli-"));
  try {
    await mkdir(join(dir, "ws", "examples"), { recursive: true });
    const yaml = "﻿# keep\r\ndiagram: '1'\r\n";
    await writeFile(join(dir, "ws", "examples", "a.yaml"), yaml);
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
      ATLAS_IMPORT_DATABASE_URL: "postgresql://atlas@db.example.test/atlas",
      ATLAS_IMPORT_IDENTITY_CONFIG: "identity.json",
      ATLAS_IMPORT_CLIENT_SECRET: "secret",
      ATLAS_IMPORT_SESSION_TOKEN: "token",
    };
    const calls = [];
    let closed = 0;
    const deps = (who = actor) => ({
      createStore(options) {
        calls.push(["store", options.ssl]);
        return {
          ready: async () => true,
          close: async () => {
            closed++;
          },
        };
      },
      createIdentity({ config }) {
        calls.push(["identity", config.tenantId]);
        return {
          authenticate: async ({ sessionToken }) => {
            calls.push(["authenticate", sessionToken]);
            return { id: who };
          },
        };
      },
      createImportServices({ tenantId }) {
        const record = (mode) => async (request) => {
          calls.push([mode, tenantId, request]);
          return { mode, items: [] };
        };
        return { preview: record("preview"), apply: record("apply") };
      },
    });
    const argv = ["--folder", folder, "--actor", actor, "--root", "ws"];
    const preview = await runImportCli({
      argv: [...argv, "ws/examples/a.yaml"],
      env,
      cwd: dir,
      deps: deps(),
    });
    assert.equal(preview.mode, "preview");
    const call = calls.find((c) => c[0] === "preview");
    assert.equal(call[1], tenant);
    assert.deepEqual(calls[0], ["store", { rejectUnauthorized: true }]);
    assert.deepEqual(calls[2], ["authenticate", "token"]);
    assert.equal(call[2].items[0].path, "examples/a.yaml");
    assert.ok(Buffer.from(call[2].items[0].bytes).equals(Buffer.from(yaml)));
    assert.equal(
      calls.some((c) => c[0] === "apply"),
      false,
    );
    calls.length = 0;
    const digest = `sha256:${"1".repeat(64)}`;
    await runImportCli({
      argv: [...argv, "--apply", "--expect-plan", digest, "ws/examples/a.yaml"],
      env,
      cwd: dir,
      deps: deps(),
    });
    assert.equal(
      calls.find((c) => c[0] === "apply")[2].expectedPlanDigest,
      digest,
    );
    await assert.rejects(
      runImportCli({
        argv: [...argv, "ws/examples/a.yaml"],
        env,
        cwd: dir,
        deps: deps("77777777-7777-4777-8777-777777777777"),
      }),
      code("actor-mismatch"),
    );
    assert.equal(closed, 3);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
