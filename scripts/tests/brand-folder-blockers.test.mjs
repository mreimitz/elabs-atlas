/**
 * DG-610: the browser reads the two brand blockers of a folder publication's preview and says
 * what is wrong and what the person can do. No network.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { BRAND_BROKEN } from "../../server/managed/store-errors.mjs";
import { brandAnswer } from "../../server/managed/http.mjs";
import { managedValidator, uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/src/managed/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const fp = await load("folder-publications.ts");
const { parseErrorBody } = await load("guards.ts");
const { ManagedApiError, MANAGED_RULE_MESSAGES, managedErrorMessage } =
  await load("client.ts");

const documentId = uuid();
const system = { id: uuid(), name: "Northwind" };
const CODES = [
  ["off-brand-public", "offBrandPublic"],
  ["folder-design-system-public", "folderSystemsPublic"],
];

const refusal = (setting, more = {}) => ({
  documentId,
  designSystem: system,
  setting,
  redraw: true,
  colourValues: [],
  ...more,
});
const blocker = (code, brandRefusal) => ({
  code,
  documentId,
  title: "Payments",
  ...(brandRefusal ? { brandRefusal } : {}),
});
const preview = (blockers, items = []) => ({
  sourceFolderId: uuid(),
  destinationFolderId: uuid(),
  publicFolderId: null,
  republish: false,
  mode: "direct",
  access: "everyone",
  people: [],
  accessChoice: true,
  folders: [],
  items,
  removed: [],
  blockers,
});
const parse = (entry) =>
  fp.parseFolderPublicationPreview(preview([entry])).blockers[0];

test("the parser reads both brand blockers, with and without brandRefusal", () => {
  const validate = managedValidator("FolderPublicationPreview");
  const full = {
    redraw: false,
    colourValues: Array.from({ length: 20 }, (_, i) =>
      `#${i}`.padEnd(120, "0"),
    ),
  };
  for (const [code, setting] of CODES)
    for (const entry of [
      blocker(code),
      blocker(code, refusal(setting)),
      blocker(code, refusal(setting, { designSystem: null })),
      blocker(code, refusal(setting, full)),
    ]) {
      assert.equal(
        validate(preview([entry])),
        true,
        JSON.stringify(validate.errors),
      );
      assert.deepEqual(parse(entry), entry);
    }
});

test("the parser refuses a malformed brandRefusal", () => {
  for (const [code, setting] of CODES) {
    const good = refusal(setting);
    // Read as it stands, so each refusal below is for what is wrong with it.
    assert.deepEqual(parse(blocker(code, good)), blocker(code, good));
    const other = CODES.find(([c]) => c !== code)[1];
    const without = (key) => {
      const copy = { ...good };
      delete copy[key];
      return copy;
    };
    const bad = {
      "an unknown key": { ...good, extra: 1 },
      "an unknown setting": { ...good, setting: "anything" },
      "the other rule's setting": { ...good, setting: other },
      "too many colour values": {
        ...good,
        colourValues: Array(21).fill("#fff"),
      },
      "a colour value too long": { ...good, colourValues: ["a".repeat(121)] },
      "an empty colour value": { ...good, colourValues: [""] },
      "a colour value that is no text": { ...good, colourValues: [7] },
      "a wrong document": { ...good, documentId: "x" },
      "redraw that is no boolean": { ...good, redraw: "yes" },
      "a system without a name": {
        ...good,
        designSystem: { id: system.id },
      },
      "a system with an unknown key": {
        ...good,
        designSystem: { ...system, extra: 1 },
      },
      "a system name too long": {
        ...good,
        designSystem: { ...system, name: "a".repeat(513) },
      },
      "not an object": null,
      ...Object.fromEntries(
        Object.keys(good).map((key) => [`no ${key}`, without(key)]),
      ),
    };
    for (const [what, brandRefusal] of Object.entries(bad))
      assert.throws(
        () => parse({ ...blocker(code), brandRefusal }),
        { name: "ManagedResponseError" },
        `${code}: ${what}`,
      );
  }
  // Only the two brand blockers carry one.
  assert.throws(
    () => parse(blocker("draft-errors", refusal("offBrandPublic"))),
    { name: "ManagedResponseError" },
  );
});

test("off brand: the texts say what to do and name at most three colours", () => {
  const texts = (colourValues) => {
    const entry = blocker(
      "off-brand-public",
      refusal("offBrandPublic", { colourValues }),
    );
    return [fp.blockerText(entry), fp.blockerFix(entry), fp.fileProblem(entry)];
  };
  const text =
    "“Payments” is off brand, and this workspace keeps off-brand files out of Public.";
  const cases = [
    [[], "Open it and switch it back to its design system."],
    [
      ["#ff0000"],
      "Open it, replace the colour values in the file (#ff0000), then switch it back to its design system.",
    ],
    [
      ["#111", "#222", "#333"],
      "Open it, replace the colour values in the file (#111, #222, #333), then switch it back to its design system.",
    ],
    [
      ["#111", "#222", "#333", "rgb(0, 0, 0)", "#555"],
      "Open it, replace the colour values in the file (#111, #222, #333 and 2 more), then switch it back to its design system.",
    ],
    // The server sends the first 20: there may be more than it says.
    [
      ["#111", "#222", "#333", ...Array(17).fill("#444")],
      "Open it, replace the colour values in the file (#111, #222, #333 and others), then switch it back to its design system.",
    ],
  ];
  for (const [colours, fix] of cases)
    assert.deepEqual(texts(colours), [
      text,
      fix,
      {
        label: "Off brand",
        why: `This workspace keeps off-brand files out of Public. ${fix}`,
      },
    ]);
  assert.equal(
    fp.blockerFix(blocker("off-brand-public")),
    "Open it and switch it back to its design system.",
  );
});

test("a wrong brand line: no text says off brand, and each says to correct the line", () => {
  const entry = blocker(
    "off-brand-public",
    refusal("offBrandPublic", { designSystem: null, redraw: false }),
  );
  const why =
    "The brand line is wrong, so Atlas cannot tell whether it is on brand.";
  const fix =
    "Open it and, in its source, remove or correct the line that starts with “brand”.";
  assert.equal(
    fp.blockerText(entry),
    "The brand line is wrong, so Atlas cannot tell whether “Payments” is on brand. It stays out of Public.",
  );
  assert.equal(fp.blockerFix(entry), fix);
  assert.deepEqual(fp.fileProblem(entry), {
    label: "Brand line is wrong",
    why: `${why} ${fix}`,
  });
  assert.equal(fp.fixInFile(entry), true);
});

test("one refused file with a wrong brand line: the sentence follows the server's own", () => {
  const rule = "off-brand-public";
  const said = (value) => {
    const body = {
      error: "This workspace does not allow off-brand assets in Public.",
      ...brandAnswer(rule, value),
    };
    return managedErrorMessage(
      new ManagedApiError(400, "invalid-request", body.error, uuid(), [], rule),
    );
  };
  const broken = (state) =>
    said({
      ...refusal("offBrandPublic", { redraw: false }),
      [BRAND_BROKEN]: state,
    });
  for (const [state, todo] of [
    ["invalid", /remove the line that starts with “brand”, or correct it/],
    ["unreadable", /fix the errors, then try again/],
  ]) {
    assert.match(broken(state), todo);
    assert.match(broken(state), /cannot tell whether the file is on brand/);
    assert.doesNotMatch(broken(state), /off[- ]brand/);
  }
  assert.equal(said(refusal("offBrandPublic")), MANAGED_RULE_MESSAGES[rule]);
});

test("folder design system: the texts name it only when the server does", () => {
  const code = "folder-design-system-public";
  const fix = "Open it and choose one of the workspace's official designs.";
  const cases = [
    [refusal("folderSystemsPublic"), "“Northwind”, a folder's design system,"],
    [
      refusal("folderSystemsPublic", { designSystem: null }),
      "a folder's design system,",
    ],
    [undefined, "a folder's design system,"],
  ];
  for (const [brandRefusal, named] of cases) {
    const entry = blocker(code, brandRefusal);
    assert.equal(
      fp.blockerText(entry),
      `“Payments” would use ${named} which this workspace keeps out of Public.`,
    );
    assert.equal(fp.blockerFix(entry), fix);
    assert.deepEqual(fp.fileProblem(entry), {
      label: "Folder design system",
      why: `It would use ${named} which this workspace keeps out of Public. ${fix}`,
    });
  }
});

test("the Review step leaves such a file out and counts it as one to fix", () => {
  for (const [code, setting] of CODES) {
    const entry = blocker(code, refusal(setting));
    const plan = fp.reviewPlan(preview([entry]));
    assert.deepEqual([...plan.leftOut.keys()], [documentId], code);
    assert.equal(plan.bad, 1, code);
    assert.equal(plan.fix, 1, code);
    assert.deepEqual(plan.folderBlockers, [], code);
    assert.equal(fp.fixInFile(entry), true, code);
  }
});

test("a move refused for something in the Trash keeps its details, for either setting", () => {
  const body = {
    error: "Invalid request.",
    code: "invalid-request",
    requestId: uuid(),
    rule: "public-move-trashed",
  };
  for (const [, setting] of CODES) {
    const brandRefusal = refusal(setting);
    assert.deepEqual(parseErrorBody({ ...body, brandRefusal }), {
      ...body,
      brandRefusal,
    });
  }
  const other = refusal("anotherSetting");
  assert.deepEqual(parseErrorBody({ ...body, brandRefusal: other }), body);
  // The other two rules still take their own setting only.
  for (const [[rule], [, setting]] of [
    [CODES[0], CODES[1]],
    [CODES[1], CODES[0]],
  ])
    assert.deepEqual(
      parseErrorBody({ ...body, rule, brandRefusal: refusal(setting) }),
      { ...body, rule },
    );
});

test("a refused single file keeps its reason, with or without the refusal's details", () => {
  for (const [code, setting] of CODES) {
    const body = {
      error: "Invalid request.",
      code: "invalid-request",
      requestId: uuid(),
      rule: code,
    };
    const details = refusal(setting, { redraw: false, colourValues: ["#fff"] });
    assert.deepEqual(parseErrorBody(body), body);
    assert.deepEqual(parseErrorBody({ ...body, brandRefusal: details }), {
      ...body,
      brandRefusal: details,
    });
    // Details that are wrong, or belong to no such rule, are left out; the refusal stays.
    for (const [what, wrong] of [
      ["an unknown key", { ...body, brandRefusal: { ...details, extra: 1 } }],
      ["no object", { ...body, brandRefusal: "x" }],
      [
        "another rule",
        { ...body, rule: "import-unconfirmed", brandRefusal: details },
      ],
    ]) {
      const { brandRefusal: _dropped, ...kept } = wrong;
      assert.deepEqual(parseErrorBody(wrong), kept, `${code}: ${what}`);
    }
    const { rule: _rule, ...bare } = body;
    assert.deepEqual(parseErrorBody({ ...bare, brandRefusal: details }), bare);
    const error = new ManagedApiError(
      400,
      body.code,
      body.error,
      body.requestId,
      [],
      code,
    );
    assert.equal(managedErrorMessage(error), MANAGED_RULE_MESSAGES[code]);
    assert.match(MANAGED_RULE_MESSAGES[code], /out of Public/);
  }
});

test("a value from a file or a design system stays one short line in its own order", () => {
  const colour = "\u202e#fff\n\u2066" + "a".repeat(110);
  const off = fp.blockerFix(
    blocker(
      "off-brand-public",
      refusal("offBrandPublic", { redraw: false, colourValues: [colour] }),
    ),
  );
  const system = fp.blockerText(
    blocker(
      "folder-design-system-public",
      refusal("folderSystemsPublic", {
        designSystem: {
          id: uuid(),
          name: `\u202eNorth\u200f${"w".repeat(500)}`,
        },
      }),
    ),
  );
  assert.ok(off.includes(`(#fff ${"a".repeat(34)}…)`), off);
  assert.ok(system.includes(`“North ${"w".repeat(73)}…”`), system);
  for (const text of [off, system])
    assert.doesNotMatch(
      text,
      /[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]/u,
    );
});

test("a move refused for something the person may not see says so without a reason", () => {
  const error = new ManagedApiError(
    400,
    "invalid-request",
    "Invalid request.",
    uuid(),
    [],
    "public-move-refused",
  );
  // The whole sentence: it names no item, kind, number, rule or place such as the Trash.
  assert.equal(
    managedErrorMessage(error),
    "Something in what you move may not go to Public in this workspace, so it was not moved. Choose a folder outside Public.",
  );
});

test("a move refused for something in the Trash says where to look", () => {
  const error = new ManagedApiError(
    400,
    "invalid-request",
    "Invalid request.",
    uuid(),
    [],
    "public-move-trashed",
  );
  // Nobody can delete for good in Atlas, and the published version decides, not a saved change.
  assert.equal(
    managedErrorMessage(error),
    "Something in the Trash of what you move may not go to Public in this workspace, so it was not moved. Restore that item. Then move it somewhere else, or correct it and publish it again; for a folder, remove or change its design system. Then try this move again.",
  );
});

test("a title, a reference and a used file's name are cleaned like the other names", () => {
  const dirty = `\u202eA\u200b\u2060${"b".repeat(300)}`;
  const clean = `A ${"b".repeat(117)}…`;
  const entry = (code, more) => ({ code, documentId, title: dirty, ...more });
  const stale = entry("stale-reference", { reference: dirty });
  const uses = entry("uses-left-out", { uses: dirty });
  assert.equal(
    fp.blockerText(stale),
    `“${clean}” shows an older version of ${clean}, which is in this folder.`,
  );
  assert.ok(fp.blockerFix(stale).endsWith(` of ${clean}.`));
  assert.equal(
    fp.blockerText(uses),
    `“${clean}” shows “${clean}”, which cannot go.`,
  );
  assert.equal(
    fp.fileProblem(uses).why,
    `It shows “${clean}”, which cannot go.`,
  );
});

test("a name with nothing to see in it is left out, not quoted empty", () => {
  for (const name of ["\u202e", "\u200b\u2060", "\u200d"]) {
    const text = fp.blockerText({
      ...blocker(
        "folder-design-system-public",
        refusal("folderSystemsPublic", { designSystem: { id: uuid(), name } }),
      ),
      title: name,
    });
    assert.equal(
      text,
      "A document in this folder would use a folder's design system, which this workspace keeps out of Public.",
    );
  }
  // The joiners inside a name stay: some scripts and emoji need them.
  assert.ok(
    fp
      .blockerText({ ...blocker("draft-errors"), title: "👩\u200d💻" })
      .startsWith("“👩\u200d💻”"),
  );
});

test("the parser reads `reads` of holds-tables, and an answer without it", () => {
  const validate = managedValidator("FolderPublicationPreview");
  for (const more of [{}, { reads: true }, { reads: false }]) {
    const entry = { ...blocker("holds-tables"), ...more };
    assert.equal(
      validate(preview([entry])),
      true,
      JSON.stringify(validate.errors),
    );
    assert.equal(parse(entry).reads, more.reads);
  }
  const wrong = { ...blocker("holds-tables"), reads: "yes" };
  assert.equal(validate(preview([wrong])), false);
  assert.throws(() => parse(wrong));
});

/** Every line the browser writes about one blocker. */
const lines = (entry) => [
  fp.blockerText(entry),
  fp.blockerFix(entry),
  fp.fileProblem(entry).label,
  fp.fileProblem(entry).why,
];

test("a file whose rows can go by itself: the lines say how, and are true of an older server's answer for a chart", () => {
  // An older server sends this for a chart that reads a table too, so a refusal is foreseen.
  assert.deepEqual(lines(blocker("holds-tables")), [
    "The rows in “Payments” do not go to Public with a folder.",
    "Open it and publish it on its own. If Atlas refuses, leave it out; the rest of this folder can go without it.",
    "Not with a folder",
    "Its rows do not go to Public with a folder. Open it and publish it on its own. If Atlas refuses, leave it out; the rest of this folder can go without it.",
  ]);
});

test("a chart whose rows are in a table, and what shows it: no line says to publish it on its own", () => {
  const held = { ...blocker("holds-tables"), reads: true };
  assert.deepEqual(lines(held), [
    "The rows that “Payments” shows cannot go to Public yet.",
    "Leave it out; the rest of this folder can go without it.",
    "Cannot go yet",
    "The rows it shows cannot go to Public yet. Leave it out; the rest of this folder can go without it.",
  ]);
  // The same for a file that only comes along, which is in no folder of this publication.
  const outside = { ...held, sourceFolderId: null };
  assert.deepEqual(lines(outside), lines(held));
  for (const entry of [held, outside, { ...held, title: undefined }])
    for (const line of lines(entry)) assert.doesNotMatch(line, /on its own/);
});
