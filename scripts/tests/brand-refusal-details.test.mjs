import test from "node:test";
import assert from "node:assert/strict";
import {
  BRAND_RULE_SETTING,
  brandRefusalDetails,
  failure,
} from "../../server/managed/http.mjs";
import { RULE_HINTS, toolError } from "../../server/managed/mcp/errors.mjs";
import { RULE_SETTING } from "../../server/managed/brand-mode.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

/**
 * DG-610: a Public refusal for a brand rule tells the browser and an assistant what can be done,
 * in exactly five fields; nothing else a service puts on its error leaves the server.
 */
const DOCUMENT = "0b6f2f5e-6f0a-4a53-9d5e-0c1a2b3c4d5e";
const SYSTEM = "1b6f2f5e-6f0a-4a53-9d5e-0c1a2b3c4d5e";
const RULE = "off-brand-public";
const details = (over = {}) => ({
  documentId: DOCUMENT,
  designSystem: { id: SYSTEM, name: "Team colours" },
  setting: "offBrandPublic",
  redraw: false,
  colourValues: ["#ff0000", "rgb("],
  ...over,
});
const refusal = (rule, brandRefusal) =>
  Object.assign(new StoreError("invalid-input"), { rule, brandRefusal });

function httpBody(rule, brandRefusal) {
  let written;
  failure(
    { method: "POST" },
    { writeHead() {}, end: (body) => (written = JSON.parse(body)) },
    400,
    "invalid-request",
    "Refused.",
    "r-1",
    undefined,
    rule,
    brandRefusal,
  );
  return written;
}
const toolBody = (error, extra) =>
  JSON.parse(toolError(error, { requestId: "r-1", extra }).content[0].text);

test("the browser and an assistant get the same five fields for both brand rules", () => {
  assert.deepEqual({ ...BRAND_RULE_SETTING }, { ...RULE_SETTING });
  for (const [rule, setting] of Object.entries(RULE_SETTING)) {
    const expected = details({ setting });
    const given = {
      ...expected,
      designSystem: { ...expected.designSystem, folderId: "private" },
      ownerEmail: "private",
    };
    assert.deepEqual(httpBody(rule, given).brandRefusal, expected);
    const tool = toolBody(refusal(rule, given));
    assert.deepEqual(tool.brandRefusal, expected);
    assert.equal(tool.code, "invalid-request");
    assert.equal(tool.rule, rule);
  }
});

test("another rule, and a refusal without details, carries none", () => {
  for (const rule of ["title-too-long", "public-move-refused", "toString"])
    assert.equal("brandRefusal" in httpBody(rule, details()), false, rule);
  assert.equal("brandRefusal" in httpBody(undefined, details()), false);
  assert.equal("brandRefusal" in httpBody(RULE, undefined), false);
  assert.equal(
    "brandRefusal" in toolBody(refusal("title-too-long", details())),
    false,
  );
  // A tool's own extra never stands in for the service's details.
  assert.equal(
    "brandRefusal" in toolBody(refusal(RULE), { brandRefusal: details() }),
    false,
  );
});

test("a move refused for a document in the Trash names it, for either setting", () => {
  const rule = "public-move-trashed";
  for (const setting of Object.values(RULE_SETTING)) {
    const given = details({ setting, colourValues: [] });
    assert.deepEqual(httpBody(rule, given).brandRefusal, given);
    assert.deepEqual(toolBody(refusal(rule, given)).brandRefusal, given);
  }
  assert.match(RULE_HINTS[rule], /brandRefusal\.documentId \(when present\)/);
  assert.equal(
    brandRefusalDetails(rule, details({ setting: "other" })),
    undefined,
  );
});

test("the design system's name is shown without its invisible characters", () => {
  const named = (name) =>
    brandRefusalDetails(RULE, details({ designSystem: { id: SYSTEM, name } }))
      .designSystem;
  assert.deepEqual(named("Team\u202e colours\u200b"), {
    id: SYSTEM,
    name: "Team colours",
  });
  assert.equal(named("\u202e\u200b "), null);
});

test("malformed values are dropped", () => {
  for (const bad of [
    details({ documentId: "../x" }),
    details({ documentId: 7 }),
    details({ setting: "folderSystemsPublic" }),
    "text",
  ])
    assert.equal(brandRefusalDetails(RULE, bad), undefined);
  for (const designSystem of [
    undefined,
    "Team",
    { id: "x", name: "Team" },
    { id: SYSTEM },
    { id: SYSTEM, name: "a\u0000b" },
    { id: SYSTEM, name: "x".repeat(513) },
  ])
    assert.equal(
      brandRefusalDetails(RULE, details({ designSystem })).designSystem,
      null,
    );
  const colourValues = [
    "#ff0000",
    "#ff0000",
    "secret text",
    7,
    "#12345",
    `rgb(${"1".repeat(117)}`,
    "rgb(1) and more (text",
    "#fff; more",
    "rgb(1, 2, 3)",
  ];
  assert.deepEqual(
    brandRefusalDetails(RULE, details({ colourValues })).colourValues,
    ["#ff0000", "rgb(1, 2, 3)"],
  );
  const many = Array.from(
    { length: 30 },
    (_, i) => `#0000${String(i).padStart(2, "0")}`,
  );
  assert.deepEqual(
    brandRefusalDetails(RULE, details({ colourValues: many })).colourValues,
    many.slice(0, 20),
  );
});

test("every colour value the check can send is shown", () => {
  const shown = (colourValues) =>
    brandRefusalDetails(RULE, details({ colourValues })).colourValues;
  const cut = `rgb(${"1".repeat(116)}`;
  const nested = [
    "rgb(calc(1 * 2) 0 0)",
    "color(display-p3 1 0 0 / var(--a))",
    "rgb(var(--r, 1), var(--g, 2), var(--b, 3))",
    'color(from "x" srgb r g b)',
  ];
  assert.deepEqual(shown(nested), nested);
  // Cut at 120 characters, in its arguments or in a nested bracket.
  const ends = [cut, `rgb(calc(1) ${"2".repeat(108)}`, "rgb(1, calc(2", "rgb("];
  assert.equal(cut.length, 120);
  assert.deepEqual(shown(ends), ends);
  assert.deepEqual(shown(["rgb(1 \ud83d"]), ["rgb(1"]);
  // Distinct without case, as first written.
  assert.deepEqual(shown(["#FF00aa", "#ff00AA", "RGB(1 2 3)", "rgb(1 2 3)"]), [
    "#FF00aa",
    "RGB(1 2 3)",
  ]);
  assert.deepEqual(shown(["red", " RebeccaPurple\n", "redder", "red;"]), [
    "red",
    "RebeccaPurple",
  ]);
  assert.deepEqual(shown(["\n#ff0000 ", "\u200b#00f"]), ["#ff0000", "#00f"]);
  // One line, whatever line breaks the text has.
  assert.deepEqual(shown(["rgb(\n  1,\r\n\t2, 3\n)"]), ["rgb( 1, 2, 3 )"]);
  // A control character, or one that turns the reading direction, is never sent on.
  assert.deepEqual(shown(["rgb(1\u000b2)", "rgb(3\u202e4)", "rgb(5\u00856)"]), [
    "rgb(1 2)",
    "rgb(3 4)",
    "rgb(5 6)",
  ]);
});

test("a redraw is offered only when no colour value stands in the text", () => {
  const redraw = (over) =>
    brandRefusalDetails(RULE, details({ redraw: true, ...over })).redraw;
  assert.equal(redraw({ colourValues: [] }), true);
  // A list that cannot be read may stand for anything.
  for (const colourValues of [undefined, null, "#fff", { 0: "#fff" }])
    assert.equal(redraw({ colourValues }), false);
  assert.equal(redraw({ colourValues: ["#fff"] }), false);
  // A value too odd to show is still a value in the text.
  assert.equal(redraw({ colourValues: ["odd"] }), false);
  assert.equal(redraw({ colourValues: [`rgb(${"1".repeat(200)})`] }), false);
  assert.equal(redraw({ colourValues: [], redraw: "yes" }), false);
});

test("an assistant's hint says what can be done", () => {
  for (const rule of Object.keys(RULE_SETTING)) {
    const { hint } = toolBody(refusal(rule, details()));
    assert.equal(hint, RULE_HINTS[rule]);
    assert.match(hint, /replace each colour value/);
    // The redraw only where it was offered, and by the person's choice.
    assert.match(
      hint,
      /When brandRefusal\.redraw is true, proposal_submit with redraw: true .*ask the person first/,
    );
    assert.match(hint, /share it with people instead/);
  }
});
