import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import Ajv2020 from "ajv/dist/2020.js";
import { parse } from "yaml";
import { protocolConnectionFixtures } from "../fixtures/protocol-connections.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const api = await load("src/server-surface.ts");
const { schemasAt } = await load("src/editor/yaml-schema.ts");
const entry = {
  name: "generic/protocols/web/https",
  legacyName: "generic/https",
  vendor: "generic",
  label: "HTTPS",
  icon: "lucide/lock",
  description: "HTTP protected by TLS.",
  documentation: "## Protocol details",
  docs: "https://example.com/https",
  tags: ["protocol"],
  usableIn: ["architecture", "sequence"],
};
const ref = `catalog/${entry.name}`;
const arch = (fields, version = "1") =>
  `diagram: "${version}"\nnodes: [{ id: a }, { id: b }]\nflows:\n  - a -> b:\n      label: Hub and apps\n      ${fields.replaceAll("\n", "\n      ")}\n`;
const seq = (fields) =>
  `diagram: "2"\nkind: sequence\nmessages:\n  - a -> b:\n      ${fields.replaceAll("\n", "\n      ")}\n`;

for (const [name, document] of [
  ["architecture", arch],
  ["sequence", seq],
]) {
  test(`${name}: protocol identity resolves without replacing explicit protocol text or security`, () => {
    const security = name === "architecture" ? "secure" : "security";
    const r = api.checkDiagram(
      document(`protocol: HTTPS 443\nprotocolRef: ${ref}\n${security}: tls`),
      [entry],
    );
    assert.equal(r.ok, true, JSON.stringify(r.issues));
    const data = r.spec.edges[0].data;
    assert.equal(data.protocol, "HTTPS 443");
    assert.equal(data.protocolRef, ref);
    assert.deepEqual(data.protocolCatalog, entry);
    assert.equal(data[security], "tls");
    assert.deepEqual(api.catalogRefsOf(r.ast), [entry.name]);
  });
  test(`${name}: absent text falls back to catalog label; explicit empty text stays empty`, () => {
    assert.equal(
      api.checkDiagram(document(`protocolRef: ${ref}`), [entry]).spec.edges[0]
        .data.protocol,
      "HTTPS",
    );
    assert.equal(
      api.checkDiagram(document(`protocolRef: ${ref}\nprotocol: ""`), [entry])
        .spec.edges[0].data.protocol,
      "",
    );
    const legacy = api.checkDiagram(document("protocol: HTTPS 443"), [entry]);
    assert.equal(legacy.ok, true);
    assert.equal(legacy.spec.edges[0].data.protocol, "HTTPS 443");
    assert.equal(
      Object.hasOwn(legacy.spec.edges[0].data, "protocolCatalog"),
      false,
    );
    assert.equal(
      Object.hasOwn(legacy.spec.edges[0].data, "protocolRef"),
      false,
    );
  });
  test(`${name}: a catalog item without the protocol tag resolves`, () => {
    const lambda = {
      ...entry,
      name: "aws/lambda",
      vendor: "aws",
      label: "AWS Lambda",
      kind: "service",
      tags: ["compute"],
      usableIn: undefined,
    };
    const r = api.checkDiagram(document("protocolRef: catalog/aws/lambda"), [
      lambda,
    ]);
    assert.equal(r.ok, true, JSON.stringify(r.issues));
    assert.equal(r.spec.edges[0].data.protocolCatalog.label, "AWS Lambda");
  });
  test(`${name}: a workspace component reference is accepted and listed as a diagram reference`, () => {
    const r = api.checkDiagram(
      document("protocol: HTTPS 443\nprotocolRef: ws/components/protocol"),
      [entry],
    );
    assert.equal(r.ok, true, JSON.stringify(r.issues));
    assert.equal(r.spec.edges[0].data.protocol, "HTTPS 443");
    assert.equal(r.spec.edges[0].data.protocolRef, "ws/components/protocol");
    assert.deepEqual(api.diagramRefsOf(r.ast), ["components/protocol.yaml"]);
    assert.deepEqual(api.catalogRefsOf(r.ast), []);
  });
  test(`${name}: invalid, unavailable and incompatible references have positioned diagnostics`, () => {
    for (const [value, entries, code] of [
      ["lucide/lock", [entry], "bad-ref"],
      ["generic/https", [entry], "bad-ref"],
      ["catalog/generic/protocols/web/htps", [entry], "ref-missing"],
      [ref, [], "ref-missing"],
    ]) {
      const r = api.checkDiagram(
        document(`protocol: HTTPS 443\nprotocolRef: ${value}`),
        entries,
      );
      assert.equal(r.ok, false, value);
      const issue = r.issues.find((issue) => issue.code === code);
      assert.ok(issue, JSON.stringify(r.issues));
      assert.ok(issue.path.endsWith(".protocolRef"));
      assert.ok(issue.range.start.line > 1);
      assert.equal(
        r.issues.some((issue) => issue.code === "unknown-prop"),
        false,
      );
    }
  });
}

test("protocol refs resolve exact supplied snapshot metadata and legacy aliases, never mutable head metadata", () => {
  const pinned = {
    ...entry,
    label: "HTTPS historical",
    description: "Pinned details",
    icon: "lucide/shield",
  };
  const r = api.checkDiagram(arch("protocolRef: catalog/generic/https"), [
    pinned,
  ]);
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  assert.deepEqual(r.spec.edges[0].data.protocolCatalog, pinned);
  assert.equal(r.spec.edges[0].data.protocol, pinned.label);
  assert.deepEqual(api.catalogRefsOf(r.ast), ["generic/https"]);
});

test("generated schemas and editor definitions expose catalog and workspace protocol references", async () => {
  for (const version of ["1", "2"]) {
    const schema = JSON.parse(
      await readFile(
        `${root}schema/arch-diagram.v${version}.schema.json`,
        "utf8",
      ),
    );
    const valid = new Ajv2020({ strict: false }).compile(schema);
    assert.equal(
      valid(parse(arch(`protocolRef: ${ref}`, version))),
      true,
      JSON.stringify(valid.errors),
    );
    assert.equal(valid(parse(arch("protocolRef: ws/other", version))), true);
    assert.equal(
      valid(parse(arch("protocolRef: lucide/lock", version))),
      false,
    );
    if (version === "2") {
      assert.equal(
        valid(parse(seq(`protocolRef: ${ref}`))),
        true,
        JSON.stringify(valid.errors),
      );
      assert.equal(valid(parse(seq("protocolRef: ws/other"))), true);
      assert.equal(valid(parse(seq("protocolRef: lucide/lock"))), false);
    }
  }
  for (const [document, path] of [
    [arch("protocol: HTTPS"), ["flows", 0, "a -> b"]],
    [seq("protocol: HTTPS"), ["messages", 0, "a -> b"]],
  ]) {
    assert.ok(
      schemasAt(path, document).some(
        (schema) => schema.properties?.protocolRef,
      ),
    );
  }
});

test("adding a protocol reference preserves unrelated YAML, comments, endpoints and protocol text", () => {
  const text =
    arch("protocol: HTTPS 443 # port stays\nsecure: tls\nschedule: hourly") +
    "# final comment\n";
  const before = api.checkDiagram(text, [entry]);
  const updated = api.setFlowKeys(text, before.ast.flows[0], {
    protocolRef: ref,
  });
  assert.ok(updated);
  assert.equal(updated.replace(/^ {6}protocolRef:.*\n/m, ""), text);
  const after = api.checkDiagram(updated, [entry]);
  assert.equal(after.ok, true, JSON.stringify(after.issues));
  assert.equal(after.spec.edges[0].data.protocol, "HTTPS 443");
});

for (const fixture of protocolConnectionFixtures(ref)) {
  test(`${fixture.kind}: all connection forms resolve protocol identity independently of node usableIn`, () => {
    const r = api.checkDiagram(fixture.text, [entry]);
    assert.equal(r.ok, true, JSON.stringify(r.issues));
    assert.equal(r.spec.edges.length, fixture.edges);
    for (const edge of r.spec.edges) {
      assert.equal(edge.data.protocol, "HTTPS 443");
      assert.equal(edge.data.protocolRef, ref);
      assert.deepEqual(edge.data.protocolCatalog, entry);
      assert.equal(
        edge.data[fixture.kind === "sequence" ? "security" : "secure"],
        "tls",
      );
    }
    assert.deepEqual(api.catalogRefsOf(r.ast), [entry.name]);
    const fallback = api.checkDiagram(
      fixture.text.replaceAll('protocol: "HTTPS 443", ', ""),
      [entry],
    );
    assert.equal(fallback.ok, true, JSON.stringify(fallback.issues));
    assert.ok(
      fallback.spec.edges.every((edge) => edge.data.protocol === "HTTPS"),
    );
    const missing = api.checkDiagram(fixture.text, []);
    assert.ok(
      missing.issues.some(
        (issue) =>
          issue.code === "ref-missing" && issue.path.endsWith(".protocolRef"),
      ),
    );
    const untagged = api.checkDiagram(fixture.text, [
      { ...entry, tags: ["compute"] },
    ]);
    assert.equal(untagged.ok, true, JSON.stringify(untagged.issues));
  });
}

test("incoming protocol fields require a tree parent and annotation fields require annotation type", () => {
  for (const key of ["protocol", "protocolRef", "secure"]) {
    const value =
      key === "protocolRef" ? ref : key === "secure" ? "tls" : "HTTPS";
    const root = api.checkDiagram(
      `diagram: "2"\nkind: tree\nnodes: [{id: a, ${key}: ${value}}]\n`,
      [entry],
    );
    assert.ok(
      root.issues.some(
        (issue) =>
          issue.code === "bad-node" && issue.path === `nodes[0].${key}`,
      ),
    );
    const task = api.checkDiagram(
      `diagram: "2"\nkind: process\nsteps: [{id: a, ${key}: ${value}}]\n`,
      [entry],
    );
    assert.ok(
      task.issues.some(
        (issue) =>
          issue.code === "bad-step" && issue.path === `steps[0].${key}`,
      ),
    );
  }
});

test("all connection schemas accept protocol metadata and reject non-catalog references", async () => {
  const schema = JSON.parse(
    await readFile(`${root}schema/arch-diagram.v2.schema.json`, "utf8"),
  );
  const validate = new Ajv2020({ strict: false }).compile(schema);
  assert.equal(
    validate(
      parse(
        `diagram: "2"\nkind: tree\nnodes: [{id: root, protocolRef: ${ref}}]`,
      ),
    ),
    false,
  );
  const treeText = protocolConnectionFixtures(ref).find(
    (item) => item.kind === "tree",
  ).text;
  assert.ok(
    schemasAt(["nodes", 0], treeText).every(
      (schema) => !schema.properties?.protocolRef,
    ),
  );
  assert.ok(
    schemasAt(["nodes", 0, "children", 0], treeText).some(
      (schema) => schema.properties?.protocolRef,
    ),
  );
  for (const fixture of protocolConnectionFixtures(ref).filter(
    (item) => item.kind !== "architecture",
  )) {
    assert.equal(
      validate(parse(fixture.text)),
      true,
      `${fixture.kind}: ${JSON.stringify(validate.errors)}`,
    );
    assert.equal(
      validate(parse(fixture.text.replaceAll(ref, "ws/other"))),
      true,
      `${fixture.kind}: ${JSON.stringify(validate.errors)}`,
    );
    assert.equal(
      validate(parse(fixture.text.replaceAll(ref, "lucide/lock"))),
      false,
      fixture.kind,
    );
  }
});

const { checkText } = await load("src/spec/check-text.ts");
const ftpEntry = {
  ...entry,
  name: "generic/protocols/file-transfer/ftp",
  label: "FTP",
  icon: "lucide/folder",
};
const processChild = (exits) =>
  `diagram: "2"\nkind: process\nsteps: [{id: work}, {id: end, type: end, title: Done}]\nnext:\n${exits.map((fields) => `  - work -> end: {label: Exit, ${fields}}`).join("\n")}\n`;
const expandedProcess = (child, hostFields = "") =>
  checkText(
    `diagram: "2"\nkind: process\nsteps: [{id: sub, type: subprocess, ref: ws/child, expand: true}, {id: done}]\nnext:\n  - sub -> done: {${hostFields}}\n`,
    api.ICON_NAMES,
    {
      catalog: api.catalogLookupOf([entry, ftpEntry]),
      files: new Map([["child.yaml", { text: child, mtime: 1 }]]),
    },
  );

test("expanded subprocess exits retain child protocol identity, text and security", () => {
  const r = expandedProcess(
    processChild([`protocolRef: ${ref}, protocol: HTTPS 443, secure: tls`]),
  );
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  const exit = r.spec.edges.find(
    (edge) => edge.source === "sub.work" && edge.target === "done",
  );
  assert.equal(exit.data.label, "Exit");
  assert.equal(exit.data.protocol, "HTTPS 443");
  assert.equal(exit.data.protocolRef, ref);
  assert.deepEqual(exit.data.protocolCatalog, entry);
  assert.equal(exit.data.secure, "tls");
});

test("expanded exits with identical relationship labels retain distinct protocol identities and security", () => {
  const variants = [
    `protocolRef: ${ref}, protocol: Transfer, secure: tls`,
    `protocolRef: catalog/${ftpEntry.name}, protocol: Transfer, secure: tls`,
    `protocolRef: ${ref}, protocol: Transfer, secure: none`,
    `protocolRef: ${ref}, protocol: Transfer, secure: tls`,
  ];
  const r = expandedProcess(processChild(variants));
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  const exits = r.spec.edges.filter((edge) => edge.target === "done");
  assert.equal(
    exits.length,
    3,
    "only the semantically identical repeated exit is deduplicated",
  );
  assert.equal(new Set(exits.map((edge) => edge.id)).size, 3);
  assert.deepEqual(
    exits.map((edge) => [edge.data.protocolCatalog.name, edge.data.secure]),
    [
      [entry.name, "tls"],
      [ftpEntry.name, "tls"],
      [entry.name, "none"],
    ],
  );
});

test("host protocol overrides replace identity coherently and preserve named-end label precedence", () => {
  const child = processChild([
    `protocolRef: ${ref}, protocol: HTTPS 443, secure: tls`,
  ]);
  for (const label of ["Unmatched", "Done"]) {
    const r = expandedProcess(
      child,
      `label: ${label}, protocolRef: catalog/${ftpEntry.name}, secure: none`,
    );
    assert.equal(r.ok, true, JSON.stringify(r.issues));
    const edge = r.spec.edges.find((edge) => edge.target === "done");
    assert.equal(edge.data.protocolRef, `catalog/${ftpEntry.name}`);
    assert.deepEqual(edge.data.protocolCatalog, ftpEntry);
    assert.equal(
      edge.data.protocol,
      "FTP",
      "host reference fallback cannot inherit child protocol text",
    );
    assert.equal(edge.data.secure, "none");
    assert.equal(edge.data.label, label === "Done" ? "Done" : "Exit");
  }
  const explicit = expandedProcess(
    child,
    'protocol: "HTTPS 8443", secure: none',
  );
  const edge = explicit.spec.edges.find((item) => item.target === "done");
  assert.equal(edge.data.protocol, "HTTPS 8443");
  assert.equal(edge.data.protocolRef, ref);
  assert.deepEqual(edge.data.protocolCatalog, entry);
  assert.equal(edge.data.secure, "none");
});

test("hidden tree endpoints do not resolve or pin cross-link protocols, while drawn links and malformed fields are checked", () => {
  const tree = (cross) =>
    `diagram: "2"\nkind: tree\nnodes:\n  - {id: root, children: [{id: visible}]}\n  - {id: root, children: [{id: hidden}]}\ncross:\n${cross.map((line) => `  - ${line}`).join("\n")}\n`;
  const missing = "catalog/generic/protocols/web/missing";
  const r = api.checkDiagram(
    tree([
      `hidden -> visible: {protocolRef: ${missing}}`,
      `visible -> hidden: {protocolRef: ${missing}}`,
      `root -> visible: {protocolRef: ${ref}}`,
    ]),
    [entry],
  );
  assert.deepEqual(
    r.issues
      .filter((issue) => issue.code.startsWith("ref-"))
      .map((issue) => issue.code),
    [],
  );
  assert.deepEqual(api.catalogRefsOf(r.ast), [entry.name]);
  assert.equal(
    r.spec.edges.filter((edge) => edge.type === "tree/cross").length,
    1,
  );
  assert.deepEqual(
    r.spec.edges.find((edge) => edge.type === "tree/cross").data
      .protocolCatalog,
    entry,
  );
  const drawnMissing = api.checkDiagram(
    tree([`root -> visible: {protocolRef: ${missing}}`]),
    [entry],
  );
  assert.ok(
    drawnMissing.issues.some(
      (issue) =>
        issue.code === "ref-missing" && issue.path === "cross[0].protocolRef",
    ),
  );
  assert.deepEqual(api.catalogRefsOf(drawnMissing.ast), [
    missing.slice("catalog/".length),
  ]);
  const malformed = api.checkDiagram(
    tree([
      "hidden -> visible: {protocolRef: lucide/lock}",
      "visible -> hidden: {protocol: 123}",
    ]),
    [entry],
  );
  assert.ok(
    malformed.issues.some(
      (issue) =>
        issue.code === "bad-ref" && issue.path === "cross[0].protocolRef",
    ),
  );
  assert.ok(
    malformed.issues.some(
      (issue) =>
        issue.code === "wrong-type" && issue.path === "cross[1].protocol",
    ),
  );
});
