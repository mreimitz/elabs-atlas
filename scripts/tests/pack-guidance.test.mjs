/**
 * DG-352 — served MCP text takes the organization's wording from the active pack's `guidance`
 * section (docs/organization-pack.md, Guidance). With the neutral pack the served surfaces name
 * no organization; what an organization's pack serves word for word is checked in that pack's
 * checks. The neutral half runs in a child process (`ATLAS_PACK=neutral`) because the
 * pack is read once, when the modules load.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  NEUTRAL_PACK,
  loadOrganizationPack,
} from "../../server/organization-pack.mjs";
import { readGuard } from "../check-organization-words.mjs";
import {
  guidanceTexts,
  packServerData,
} from "../../server/organization-pack-plugin.mjs";
import { packGuidance } from "../../server/authoring-guidance.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

/**
 * The words that name an organization: the id and the organization's names of every pack
 * under pack/ other than the neutral one, plus the guard words of every pack
 * (scripts/check-organization-words.mjs). The neutral pack's output may contain none of them.
 */
function readOrganizationWords(base) {
  const words = new Set(
    readGuard(base).words.map((word) => word.toLowerCase()),
  );
  for (const id of fs.readdirSync(path.join(base, "pack"))) {
    const file = path.join(base, "pack", id, "pack.json");
    if (id === NEUTRAL_PACK || !fs.existsSync(file)) continue;
    const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const word of [
      manifest.id,
      manifest.organization?.name,
      manifest.organization?.shortName,
    ])
      if (word) words.add(word.toLowerCase());
  }
  return [...words];
}
const organizationWordList = readOrganizationWords(root);
const organizationWords = organizationWordList.length
  ? new RegExp(
      organizationWordList
        .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("|"),
      "i",
    )
  : /(?!)/;

// Every served surface with organization wording, as one list of strings.
const SURFACES = `
const at = (rel) => import(new URL(rel, ${JSON.stringify(`file://${root}`)}).href);
const prompts = await at("server/managed/mcp/prompts.mjs");
const hosted = Object.fromEntries(prompts.MANAGED_PROMPTS.map((p) => [p.name, p]));
const { PRODUCT_GUIDE } = await at("server/managed/mcp/product-guide.mjs");
const kindGuide = await at("server/managed/mcp/kind-guide.mjs");
const documentGuide = await at("server/managed/mcp/document-guide.mjs");
const dialect = await at("server/managed/mcp/dialect-guide.mjs");
const { VENDOR } = await at("server/managed/mcp/authoring-tools.mjs");
const erd = await at("server/tables-and-keys-erd.mjs");
const { createPrompts } = await at("server/mcp/prompts.mjs");
const local = createPrompts();
const authorDiagram = await local.get("author-diagram", { description: "d" });
const mapped = erd.erdFromTablesAndKeys(
  { qtr: [{ qName: "t", qFields: [{ qName: "id" }] }] },
  { appId: "a-1" },
);
const surfaces = {
  hostedAuthor: hosted["author-diagram"].body,
  hostedFillVendor: hosted["fill-catalog"].arguments[0].description,
  localAuthor: authorDiagram.messages[0].content.text,
  product: JSON.stringify(PRODUCT_GUIDE),
  kinds: JSON.stringify(kindGuide),
  documents: JSON.stringify(documentGuide),
  dialect: JSON.stringify({ icons: dialect.ICON_PACKS, examples: dialect.EXAMPLE_ICONS }),
  vendor: VENDOR.description,
  modelImport: JSON.stringify(erd.MODEL_IMPORT),
  mapped: mapped.text,
};
process.stdout.write(JSON.stringify(surfaces));
`;

const surfaces = (env = {}) =>
  JSON.parse(
    execFileSync(
      process.execPath,
      [
        "--import",
        "./scripts/register-css-test-loader.mjs",
        "--input-type=module",
        "-e",
        SURFACES,
      ],
      {
        cwd: root,
        env: { ...process.env, ...env },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      },
    ),
  );

test("the neutral pack serves the same surfaces without naming an organization", () => {
  const s = surfaces({ ATLAS_PACK: "neutral" });
  for (const [surface, text] of Object.entries(s))
    assert.doesNotMatch(text, organizationWords, surface);
  for (const text of [s.hostedAuthor, s.localAuthor]) {
    assert.ok(
      text.includes(
        "title: An on-premises ERP and database feeding a SaaS service\n",
      ),
    );
    assert.ok(text.includes("        ref: catalog/aws/lambda\n"));
    assert.ok(text.includes("`rows`, `hints`, `columns`"));
  }
  assert.ok(s.localAuthor.includes("ref: ws/components/saas-tenant # another"));
  assert.ok(
    s.localAuthor.includes(
      'For an app use `diagram_create` with `starter: "tables-and-keys"` and `model`.',
    ),
  );
  assert.ok(!s.localAuthor.includes("{{pack:"));
  assert.equal(
    s.hostedFillVendor,
    "An icon pack: aws, azure, gcp, k8s, snowflake, databricks, clickhouse, salesforce, sap, microsoft or oracle.",
  );
  assert.ok(
    s.product.includes("# AWS Lambda: the product file\\nname: AWS Lambda"),
  );
  assert.equal(s.vendor, 'A catalog vendor, e.g. "aws".');
  assert.equal(JSON.parse(s.modelImport).starter, "tables-and-keys");
  assert.ok(s.mapped.includes("title: Data model\n"));
  assert.ok(s.mapped.includes("    hints:\n      data-island: true\n"));
  assert.ok(s.kinds.includes("Icons are <icon set>/<name>"));
});

test("packGuidance: slot text, fallback, placeholders only from the values given", () => {
  const helpers = packGuidance({
    guidance: { "a.b": "Hello {who}, {kept} and { space }" },
    dialect: { aliases: { keys: { acme: "hints" } } },
    icons: {
      sets: [{ name: "acme" }, { name: "acme-art", illustration: true }],
    },
    catalogVendors: ["acme", "other"],
  });
  assert.equal(
    helpers.guidance("a.b", "fallback", { who: "you" }),
    "Hello you, {kept} and { space }",
  );
  assert.equal(helpers.guidance("missing", "x {who}", { who: "y" }), "x y");
  assert.equal(helpers.dialectKeySpelling("hints"), "acme");
  assert.equal(helpers.dialectKeySpelling("rows"), "rows");
  assert.equal(helpers.illustrationIconSet, "acme-art");
  // DG-356: callouts and features take the illustration set, or the base line icons without one.
  assert.equal(helpers.blockIconSet, "acme-art");
  assert.deepEqual(helpers.packIconPacks, ["acme"]);
  assert.equal(helpers.vendorExamples, '"aws", "acme"');
  assert.deepEqual(helpers.withPackIconPacks(["aws", "k8s", "sap"]), [
    "aws",
    "k8s",
    "acme",
    "sap",
  ]);
  assert.equal(
    helpers.illustrationIconField("x", (icon) => `icon: ${icon}`),
    "icon: acme-art/x",
  );
  const bare = packGuidance({});
  assert.equal(
    bare.illustrationIconField("x", () => "never"),
    "",
  );
  assert.equal(bare.iconSetInText, "<icon set>");
  assert.equal(bare.blockIconSet, "lucide");
  assert.equal(bare.catalogEntryExample, "");
  assert.equal(bare.vendorExamples, '"aws"');
});

/** A copy of the neutral pack as `acme`, with `guidance` set to the given value. */
function packWith(guidance, files = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-pack-guidance-"));
  const directory = path.join(tmp, "pack/acme");
  fs.cpSync(path.join(root, "pack/neutral"), directory, { recursive: true });
  const manifest = JSON.parse(
    fs.readFileSync(path.join(directory, "pack.json"), "utf8"),
  );
  fs.writeFileSync(
    path.join(directory, "pack.json"),
    JSON.stringify({ ...manifest, id: "acme", guidance }),
  );
  for (const [name, text] of Object.entries(files))
    fs.writeFileSync(path.join(directory, name), text);
  return {
    tmp,
    load: () => loadOrganizationPack({ root: tmp, id: "acme", log: () => {} }),
  };
}

test("guidance: text and files slots reach the server data; a slot named twice or badly is refused", () => {
  const ok = packWith(
    {
      text: { "modelImport.starter": "acme-app" },
      files: { "prompts.exampleSaasZone": "zone.yaml" },
    },
    { "zone.yaml": "  - id: acme\n    owner: saas\n" },
  );
  try {
    const loaded = ok.load();
    assert.deepEqual(packServerData(loaded).pack.guidance, {
      "modelImport.starter": "acme-app",
      "prompts.exampleSaasZone": "  - id: acme\n    owner: saas\n",
    });
  } finally {
    fs.rmSync(ok.tmp, { recursive: true, force: true });
  }
  const twice = packWith(
    { text: { "a.b": "x" }, files: { "a.b": "a.txt" } },
    { "a.txt": "y" },
  );
  try {
    assert.throws(() => guidanceTexts(twice.load()), /guidance\.files\.a\.b/);
  } finally {
    fs.rmSync(twice.tmp, { recursive: true, force: true });
  }
  for (const guidance of [
    { text: { "Bad slot": "x" } },
    { text: { "a.b": 1 } },
    { other: {} },
    { files: { "a.b": "../outside.txt" } },
  ]) {
    const bad = packWith(guidance);
    try {
      assert.throws(() => bad.load(), JSON.stringify(guidance));
    } finally {
      fs.rmSync(bad.tmp, { recursive: true, force: true });
    }
  }
});

test("the authoring package names the pack's author: Atlas under neutral", () => {
  // The package writer refuses a symlinked path (macOS /var is one).
  const tmp = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "atlas-pack-author-")),
  );
  try {
    for (const [pack, author] of [["neutral", "Atlas"]]) {
      const file = path.join(tmp, `${pack}.json`);
      const run = (command) =>
        execFileSync(
          process.execPath,
          ["scripts/authoring-package.mjs", command, file],
          {
            cwd: root,
            env: { ...process.env, ATLAS_PACK: pack },
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
          },
        );
      run("build");
      const bundle = JSON.parse(fs.readFileSync(file, "utf8"));
      for (const generated of [
        ".claude-plugin/plugin.json",
        ".codex-plugin/plugin.json",
      ]) {
        const entry = bundle.files.find((f) => f.path === generated);
        if (entry)
          assert.deepEqual(JSON.parse(entry.content).author, { name: author });
      }
      assert.ok(
        bundle.files.some((f) => f.path === ".claude-plugin/plugin.json"),
      );
      run("check");
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("no pack's model-import starter shadows a shipped erd starter file", () => {
  const shipped = fs
    .readdirSync(path.join(root, "workspace/starters/erd"))
    .filter((name) => name.endsWith(".yaml"))
    .map((name) => name.slice(0, -".yaml".length));
  assert.ok(shipped.length > 0);
  const packs = fs
    .readdirSync(path.join(root, "pack"))
    .filter((id) => fs.existsSync(path.join(root, "pack", id, "pack.json")));
  for (const pack of packs) {
    const { starter } = JSON.parse(surfaces({ ATLAS_PACK: pack }).modelImport);
    assert.ok(!shipped.includes(starter), `${pack}: ${starter}`);
  }
});
