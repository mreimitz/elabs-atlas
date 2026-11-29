// DG-354 (open-source split, hosted vocabulary): the hosted API contract names no organization.
// The stored colour scheme names come from the active organization pack (`x-atlas-pack-values`,
// resolved by server/managed/managed-contract.mjs), and the reserved theme names besides `base`
// from the pack's `theme.reservedNames` (server/managed/theme.mjs). The neutral pack is checked
// in a child process: the pack is chosen once per process.
//
// Only what the tree before DG-354 already has is imported statically; each export DG-354 adds
// is imported inside the test that needs it, so without the change every test fails on its own
// assertion rather than the whole file on a missing import.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { pack } from "virtual:atlas-pack";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import {
  RESERVED_THEME_NAMES,
  checkThemeChain,
} from "../../server/managed/theme.mjs";
import {
  NEUTRAL_PACK,
  OrganizationPackError,
  loadOrganizationPack,
  validatePackManifest,
} from "../../server/organization-pack.mjs";
import { readGuard } from "../check-organization-words.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const run = promisify(execFile);
const contractText = readFileSync(
  join(root, "schema/managed-api.v1.json"),
  "utf8",
);
/**
 * The words that name an organization: the id and the organization's names of every pack
 * under pack/ other than the neutral one, plus the guard words of every pack
 * (scripts/check-organization-words.mjs). The neutral pack's output may contain none of them.
 */
function readOrganizationWords(base) {
  const words = new Set(
    readGuard(base).words.map((word) => word.toLowerCase()),
  );
  for (const id of readdirSync(join(base, "pack"))) {
    const file = join(base, "pack", id, "pack.json");
    if (id === NEUTRAL_PACK || !existsSync(file)) continue;
    const manifest = JSON.parse(readFileSync(file, "utf8"));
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
const ORGANIZATION_WORDS = organizationWordList.length
  ? new RegExp(
      organizationWordList
        .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("|"),
      "i",
    )
  : /(?!)/;
/** The scheme names of every pack besides the neutral one. */
const OTHER_PACK_SCHEMES = readdirSync(join(root, "pack"))
  .filter(
    (id) =>
      id !== NEUTRAL_PACK && existsSync(join(root, "pack", id, "pack.json")),
  )
  .flatMap((id) =>
    Object.values(
      loadOrganizationPack({ root, id, log: null }).manifest.theme.schemes,
    ),
  );
const PACK_VALUES_KEYWORD = "x-atlas-pack-values";
const packSchemes = [pack.theme.schemes.light, pack.theme.schemes.dark];
const contractModule = () =>
  import("../../server/managed/managed-contract.mjs");

const exportRequest = (theme) => ({
  scope: {
    type: "publication",
    publicationId: "00000000-0000-4000-8000-000000000005",
  },
  format: "svg",
  options: { lens: "technical", theme, transparent: false },
  acknowledgeUngoverned: true,
});
const accepts = (name, value) => {
  try {
    validateManagedModel(name, value);
    return true;
  } catch (error) {
    if (error?.name !== "ProjectionValidationError") throw error;
    return false;
  }
};

/** Every value of `key` in `value`, with its JSON path. */
function* find(value, key, path = "") {
  if (Array.isArray(value))
    for (const [index, item] of value.entries())
      yield* find(item, key, `${path}/${index}`);
  else if (value && typeof value === "object")
    for (const [name, item] of Object.entries(value)) {
      if (name === key) yield [path, item];
      yield* find(item, key, `${path}/${name}`);
    }
}

test("the contract file names no organization; the scheme names are the pack's vocabulary", () => {
  assert.doesNotMatch(contractText, ORGANIZATION_WORDS);
  const raw = JSON.parse(contractText);
  const markers = [...find(raw, PACK_VALUES_KEYWORD)];
  // The theme of the three exports (svg, png, html) of ExportRequest, Export and
  // ExportMaterialization, and the viewer snapshot's theme.
  const named = (vocabulary) =>
    markers.filter(([, name]) => name === vocabulary).map(([path]) => path);
  assert.equal(named("theme.schemes").length, 10);
  // The style profile of StyleProfile and of the two provenance entries; the workspace's visual
  // style choice.
  assert.equal(named("style.profiles").length, 3);
  assert.ok(
    named("style.profiles").some((path) =>
      path.endsWith("/StyleProfile/properties/profile"),
    ),
  );
  assert.equal(named("style.visualChoices").length, 1);
  assert.equal(markers.length, 14);
  assert.ok(
    markers.some(([path]) => path.endsWith("/ViewerSnapshot/properties/theme")),
  );
});

test("the server's contract holds the active pack's schemes in place of each marker", async () => {
  const { default: managedContract } = await contractModule();
  const { themeSchemes } =
    await import("../../server/managed/organization.mjs");
  assert.deepEqual(themeSchemes, packSchemes);
  assert.equal([...find(managedContract, PACK_VALUES_KEYWORD)].length, 0);
  const raw = JSON.parse(contractText);
  const { PACK_VOCABULARIES } = await contractModule();
  const markers = [...find(raw, PACK_VALUES_KEYWORD)];
  const resolved = new Map(
    [...find(managedContract, "enum")].map(([path, values]) => [path, values]),
  );
  for (const [path, vocabulary] of markers)
    assert.deepEqual(
      resolved.get(path),
      [...PACK_VOCABULARIES[vocabulary]],
      path,
    );
  assert.deepEqual(PACK_VOCABULARIES["theme.schemes"], themeSchemes);
  // The style profiles in the pack's spelling: the canonical id unless the pack's
  // `dialect.aliases.styles` spells it another way.
  const visual =
    Object.entries(pack.dialect?.aliases?.styles ?? {}).find(
      ([alias, canonical]) =>
        canonical === "marketecture" && alias !== canonical,
    )?.[0] ?? "marketecture";
  assert.deepEqual(PACK_VOCABULARIES["style.profiles"], [
    "atlas-clean",
    visual,
  ]);
  assert.deepEqual(PACK_VOCABULARIES["style.visualChoices"], [
    "inherit",
    visual,
  ]);
  assert.deepEqual(
    managedContract.components.schemas.StyleProfile.properties.profile,
    { type: "string", enum: ["atlas-clean", visual], maxLength: 4096 },
  );
  // Key order is kept: `enum` takes the marker's place, so tool schemas read as before.
  const theme =
    managedContract.components.schemas.ExportRequest.oneOf[1].properties.options
      .properties.theme;
  assert.deepEqual(Object.keys(theme), ["type", "enum", "maxLength"]);
});

// A guard, not a change: with the default pack the stored scheme names were already the only
// ones accepted, so this test passes before DG-354 too and holds that behaviour unchanged.
test("the server accepts the pack's scheme names and refuses any other (unchanged with the default pack)", () => {
  const themeSchemes = packSchemes;
  for (const scheme of themeSchemes)
    assert.equal(accepts("ExportRequest", exportRequest(scheme)), true, scheme);
  for (const other of [
    "acme-dark",
    `${themeSchemes[0]}-x`,
    themeSchemes[0].toUpperCase(),
    "",
    ...["light", "dark", ...OTHER_PACK_SCHEMES].filter(
      (name) => !themeSchemes.includes(name),
    ),
  ])
    assert.equal(
      accepts("ExportRequest", exportRequest(other)),
      false,
      JSON.stringify(other),
    );
});

test("a marker naming a vocabulary the server does not supply stops the contract", async () => {
  const { resolvePackValues } = await contractModule();
  const value = {
    a: [{ type: "string", [PACK_VALUES_KEYWORD]: "acme.colours", x: 1 }],
  };
  assert.throws(
    () => resolvePackValues(value),
    /names the pack vocabulary "acme\.colours", which the server does not supply/,
  );
  assert.throws(
    () => resolvePackValues(value, { "acme.colours": [] }),
    /which the server does not supply/,
  );
  assert.throws(
    () => resolvePackValues(value, { toString: ["x"] }),
    /which the server does not supply/,
  );
  assert.deepEqual(resolvePackValues(value, { "acme.colours": ["red"] }), {
    a: [{ type: "string", enum: ["red"], x: 1 }],
  });
  // The input is not changed.
  assert.equal(value.a[0][PACK_VALUES_KEYWORD], "acme.colours");
});

test("the reserved theme names are base and the pack's theme.reservedNames", async () => {
  assert.deepEqual(
    Object.keys(RESERVED_THEME_NAMES).sort(),
    [...new Set(["base", ...(pack.theme.reservedNames ?? [])])].sort(),
  );
  const { packReservedThemeNames } =
    await import("../../server/managed/organization.mjs");
  assert.deepEqual(packReservedThemeNames, [
    ...(pack.theme.reservedNames ?? []),
  ]);
  for (const name of packReservedThemeNames)
    assert.deepEqual(checkThemeChain({ theme: name, extends: "base" }), [
      {
        code: "theme-schema",
        severity: "error",
        keyword: "reserved",
        path: "/theme",
        message: RESERVED_THEME_NAMES[name],
      },
    ]);

  const { reservedThemeNames } = await import("../../server/managed/theme.mjs");
  assert.equal(typeof reservedThemeNames, "function");
  const acme = reservedThemeNames(["acme", "base"]);
  assert.deepEqual(Object.keys(acme), ["base", "acme"]);
  assert.equal(
    acme.base,
    "base is the shipped theme's name; a stored theme needs another name.",
  );
  assert.match(
    acme.acme,
    /^acme is the name of the shipped .+ theme; a stored theme needs another name\.$/,
  );
  assert.doesNotMatch(acme.acme, /\{organization\}/);
  assert.deepEqual(Object.keys(reservedThemeNames([])), ["base"]);
});

test("theme.reservedNames is an optional list of theme names in the pack manifest", () => {
  const manifest = (theme) => ({
    contract: 2,
    atlas: ">=0.1.0 <1.0.0",
    id: "acme",
    organization: { name: "Acme Corp", shortName: "Acme" },
    product: { name: "Atlas", wording: {} },
    theme: {
      schemes: { light: "acme-light", dark: "acme-dark" },
      storagePrefix: "acme",
      ...theme,
    },
  });
  const valid = (value) => {
    try {
      validatePackManifest(value, { pack: "acme" });
      return true;
    } catch (error) {
      if (!(error instanceof OrganizationPackError)) throw error;
      return false;
    }
  };
  assert.equal(valid(manifest({})), true);
  assert.equal(valid(manifest({ reservedNames: [] })), true);
  assert.equal(valid(manifest({ reservedNames: ["acme", "acme-2"] })), true);
  for (const bad of [["Acme"], ["acme", "acme"], "acme", [""], ["1acme"]])
    assert.equal(
      valid(manifest({ reservedNames: bad })),
      false,
      JSON.stringify(bad),
    );
});

const probe = `const root = ${JSON.stringify(root)};
const others = ${JSON.stringify(OTHER_PACK_SCHEMES)};
const { themeSchemes, packReservedThemeNames } = await import(root + "/server/managed/organization.mjs");
const { validateManagedModel } = await import(root + "/server/managed/projections.mjs");
const { RESERVED_THEME_NAMES } = await import(root + "/server/managed/theme.mjs");
const body = (theme) => ({ scope: { type: "publication", publicationId: "00000000-0000-4000-8000-000000000005" }, format: "svg", options: { lens: "technical", theme, transparent: false }, acknowledgeUngoverned: true });
const accepts = (theme) => { try { validateManagedModel("ExportRequest", body(theme)); return true; } catch { return false; } };
process.stdout.write(JSON.stringify({
  themeSchemes, packReservedThemeNames,
  reserved: Object.keys(RESERVED_THEME_NAMES),
  light: accepts("light"), dark: accepts("dark"), others: others.map(accepts),
}));
`;

test("with the neutral pack the server takes light and dark and reserves base only", async () => {
  const { stdout } = await run(
    process.execPath,
    [
      "--import",
      join(root, "scripts/register-css-test-loader.mjs"),
      "--input-type=module",
      "--eval",
      probe,
    ],
    {
      cwd: root,
      env: { ...process.env, ATLAS_PACK: "neutral" },
      maxBuffer: 1 << 24,
    },
  );
  assert.deepEqual(JSON.parse(stdout), {
    themeSchemes: ["light", "dark"],
    packReservedThemeNames: [],
    reserved: ["base"],
    light: true,
    dark: true,
    others: OTHER_PACK_SCHEMES.map(() => false),
  });
});
