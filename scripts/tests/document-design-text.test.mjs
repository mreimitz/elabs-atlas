/**
 * DG-328: the document design editor's writes into a draft's text (src/design/document-design-text.mjs).
 * Each operation changes only its own span; comments and unrelated keys survive byte for byte;
 * moving cover art changes exactly one line; what the Form cannot write answers a refusal the
 * editor turns into "Open in Source". Written rects are ones the server accepts and the paged
 * view places by their centre.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "yaml";
import {
  clampZoneRect,
  documentOverridesOf,
  documentTextFacts,
  documentValuesOf,
  formatRect,
  parseRect,
  rectAccepted,
  settingPath,
  sourcePlace,
  writeSetting,
} from "../../src/design/document-design-text.mjs";
import { validateDocumentDesign } from "../../server/managed/document-design.mjs";

const TEXT = `# A document design draft (DG-328 test): comments stay where they are.
design: whitepaper
version: 1.0.0
theme: corporate # the theme it extends
theme-version: 1.0.0
family: whitepaper
label: Whitepaper
contents: true
overrides:
  # the band behind headings
  document:
    band: "#0F2D4F"
  brand:
    accent: "#7C3AED" # the draft's accent
  fonts:
    display: Inter
zones:
  cover-art:
    content: { art: streak-light }
    on: cover
    anchor: right-middle # where the art leans
    size: 0.75
    bleed: true
  cover-logo:
    content: { logo: primary }
    on: cover
    rect: { x: 0.08, y: 0.06, w: 0.2, h: 0.05 }
  chapter-art:
    content: { art: data-lines }
    on: chapter
    rect: { x: 0.6, y: 0.7, w: 0.35, h: 0.25 }
  page-number:
    content: { text: page-number }
    on: every
    anchor: bottom-right
# trailing note
`;

const lines = (text) => text.split("\n");
/** The lines of `after` that differ from `before`, by index, when both have the same count. */
function changedLines(before, after) {
  const a = lines(before);
  const b = lines(after);
  const out = [];
  for (let i = 0; i < Math.max(a.length, b.length); i += 1)
    if (a[i] !== b[i]) out.push(i);
  return out;
}
/** `after` equals `before` outside the result's span (the splice touched nothing else). */
function onlySpan(before, result) {
  assert.equal(result.ok, true, JSON.stringify(result));
  const { from, to } = result.span;
  const tail = result.text.length - to;
  assert.equal(result.text.slice(0, from), before.slice(0, from));
  assert.equal(result.text.slice(to), before.slice(before.length - tail));
  return result.text;
}
const comments = (text) =>
  lines(text).filter((line) => line.includes("#") && /#\s/.test(line));
/** The server accepts the text as a document design (no problems). */
const assertValid = (text) =>
  assert.deepEqual(validateDocumentDesign(parse(text)), []);

test("reads the flat map the editor draws", () => {
  const facts = documentTextFacts(TEXT);
  assert.ok(facts);
  assert.deepEqual(facts.values, {
    family: "whitepaper",
    "colour:document.band": "#0F2D4F",
    "colour:brand.accent": "#7C3AED",
    "font:display": "Inter",
    "zone:cover-logo": "0.08,0.06,0.2,0.05",
    "zone:chapter-art": "0.6,0.7,0.35,0.25",
  });
  assert.deepEqual(documentOverridesOf(facts.plain), {
    colours: { "document.band": "#0F2D4F", "brand.accent": "#7C3AED" },
    fonts: { display: "Inter" },
  });
  assert.equal(documentTextFacts("design: [unclosed\n"), null);
  assert.equal(documentTextFacts("- a list\n"), null);
  assert.deepEqual(
    documentValuesOf({
      overrides: { brand: { accent: { light: "#111111", dark: "#EEEEEE" } } },
    }),
    { "colour:brand.accent": "#111111" },
  );
  assertValid(TEXT);
});

test("family changes one value and nothing else", () => {
  const out = onlySpan(
    TEXT,
    writeSetting(TEXT, { key: "family", value: "plain", read: "whitepaper" }),
  );
  assert.deepEqual(changedLines(TEXT, out), [5]);
  assert.equal(lines(out)[5], "family: plain");
  assert.deepEqual(comments(out), comments(TEXT));
  assert.equal(
    writeSetting(TEXT, { key: "family", value: "fancy", read: "whitepaper" })
      .reason,
    "invalid",
  );
  assert.equal(
    writeSetting(TEXT, { key: "family", value: null, read: "whitepaper" })
      .reason,
    "invalid",
  );
});

test("colour override set, change and clear touch only that role", () => {
  const changed = onlySpan(
    TEXT,
    writeSetting(TEXT, {
      key: "colour:brand.accent",
      value: "#0057B8",
      read: "#7C3AED",
    }),
  );
  assert.deepEqual(changedLines(TEXT, changed), [13]);
  assert.equal(
    lines(changed)[13],
    '    accent: "#0057B8" # the draft\'s accent',
  );

  const added = writeSetting(TEXT, {
    key: "colour:brand.ink",
    value: "#111827",
    read: undefined,
  });
  onlySpan(TEXT, added);
  assert.equal(parse(added.text).overrides.brand.ink, "#111827");
  assert.equal(parse(added.text).overrides.brand.accent, "#7C3AED");
  assert.deepEqual(comments(added.text), comments(TEXT));

  const cleared = onlySpan(
    TEXT,
    writeSetting(TEXT, {
      key: "colour:brand.accent",
      value: null,
      read: "#7C3AED",
    }),
  );
  assert.equal(parse(cleared).overrides.brand, undefined);
  assert.equal(parse(cleared).overrides.document.band, "#0F2D4F");
  assert.equal(lines(TEXT).length - lines(cleared).length, 2);
  assertValid(changed);
  assertValid(cleared);

  assert.equal(
    writeSetting(TEXT, {
      key: "colour:brand.accent",
      value: "red; x",
      read: "#7C3AED",
    }).reason,
    "invalid",
  );
});

test("font override set and clear", () => {
  const body = writeSetting(TEXT, {
    key: "font:body",
    value: "Source Serif 4",
    read: undefined,
  });
  onlySpan(TEXT, body);
  assert.equal(parse(body.text).overrides.fonts.body, "Source Serif 4");
  assert.equal(parse(body.text).overrides.fonts.display, "Inter");
  assert.deepEqual(comments(body.text), comments(TEXT));
  const cleared = onlySpan(
    TEXT,
    writeSetting(TEXT, { key: "font:display", value: null, read: "Inter" }),
  );
  assert.equal(parse(cleared).overrides.fonts, undefined);
  assert.equal(
    writeSetting(TEXT, { key: "font:body", value: "Bad;Font", read: undefined })
      .reason,
    "invalid",
  );
});

test("logo sets overrides.logos.primary", () => {
  const set = writeSetting(TEXT, {
    key: "logo:primary",
    value: "acme-mark",
    read: undefined,
  });
  onlySpan(TEXT, set);
  assert.equal(parse(set.text).overrides.logos.primary, "acme-mark");
  assert.deepEqual(comments(set.text), comments(TEXT));
  const back = writeSetting(set.text, {
    key: "logo:primary",
    value: null,
    read: "acme-mark",
  });
  assert.equal(back.ok, true);
  assert.equal(back.text, TEXT);
  assert.equal(
    writeSetting(TEXT, {
      key: "logo:primary",
      value: "Bad Name",
      read: undefined,
    }).reason,
    "invalid",
  );
});

test("moving cover art changes exactly one line", () => {
  // The logo on the cover: a one-line rect, a move writes x and y on that line.
  const logo = writeSetting(TEXT, {
    key: "zone:cover-logo",
    value: "0.12,0.1,0.2,0.05",
    read: "0.08,0.06,0.2,0.05",
  });
  const out = onlySpan(TEXT, logo);
  assert.deepEqual(changedLines(TEXT, out), [26]);
  assert.equal(
    lines(out)[26],
    "    rect: { x: 0.12, y: 0.1, w: 0.2, h: 0.05 }",
  );

  // Cover art placed by an anchor: its first move adds one rect line, all else byte for byte.
  const art = writeSetting(TEXT, {
    key: "zone:cover-art",
    value: "0.3,0.2,0.6,0.5",
    read: undefined,
  });
  assert.equal(art.ok, true, JSON.stringify(art));
  const a = lines(TEXT);
  const b = lines(art.text);
  assert.equal(b.length, a.length + 1);
  const added = b.findIndex((line, i) => line !== a[i]);
  assert.equal(b[added], "    rect: { x: 0.3, y: 0.2, w: 0.6, h: 0.5 }");
  assert.deepEqual([...b.slice(0, added), ...b.slice(added + 1)], a);
  assert.equal(added, 23, "after the zone's last entry, bleed: true");
  assert.equal(parse(art.text).zones["cover-art"].anchor, "right-middle");

  // A second move of the same art changes that one line only.
  const again = onlySpan(
    art.text,
    writeSetting(art.text, {
      key: "zone:cover-art",
      value: "0.25,0.2,0.6,0.5",
      read: "0.3,0.2,0.6,0.5",
    }),
  );
  assert.deepEqual(changedLines(art.text, again), [added]);
  assertValid(art.text);
  assertValid(again);
});

test("resizing page art writes w and h of its own rect only", () => {
  const out = onlySpan(
    TEXT,
    writeSetting(TEXT, {
      key: "zone:chapter-art",
      value: "0.55,0.65,0.4,0.3",
      read: "0.6,0.7,0.35,0.25",
    }),
  );
  assert.deepEqual(changedLines(TEXT, out), [30]);
  assert.equal(
    lines(out)[30],
    "    rect: { x: 0.55, y: 0.65, w: 0.4, h: 0.3 }",
  );
  assert.deepEqual(
    parse(out).zones["cover-logo"],
    parse(TEXT).zones["cover-logo"],
  );
});

test("a block rect and a flow zone keep their style", () => {
  const block = TEXT.replace(
    "    rect: { x: 0.6, y: 0.7, w: 0.35, h: 0.25 }",
    "    rect:\n      x: 0.6\n      y: 0.7 # low on the page\n      w: 0.35\n      h: 0.25",
  );
  const out = onlySpan(
    block,
    writeSetting(block, {
      key: "zone:chapter-art",
      value: "0.6,0.5,0.35,0.25",
      read: "0.6,0.7,0.35,0.25",
    }),
  );
  assert.deepEqual(changedLines(block, out), [32]);
  assert.equal(lines(out)[32], "      y: 0.5 # low on the page");

  const flow = TEXT.replace(
    / {2}page-number:\n[\s\S]*?anchor: bottom-right\n/,
    "  page-number: { content: { art: data-lines }, on: chapter, anchor: bottom-right }\n",
  );
  const added = writeSetting(flow, {
    key: "zone:page-number",
    value: "0.7,0.8,0.2,0.1",
    read: undefined,
  });
  assert.equal(added.ok, true, JSON.stringify(added));
  assert.deepEqual(changedLines(flow, added.text).length, 1);
  assert.match(
    added.text,
    /anchor: bottom-right, rect: \{ x: 0\.7, y: 0\.8, w: 0\.2, h: 0\.1 \} \}/,
  );
});

test("a reset removes a rect only where an anchor places the zone", () => {
  const art = writeSetting(TEXT, {
    key: "zone:cover-art",
    value: "0.3,0.2,0.6,0.5",
    read: undefined,
  });
  const back = writeSetting(art.text, {
    key: "zone:cover-art",
    value: null,
    read: "0.3,0.2,0.6,0.5",
  });
  assert.equal(back.ok, true);
  assert.equal(back.text, TEXT);
  assert.equal(
    writeSetting(TEXT, {
      key: "zone:cover-logo",
      value: null,
      read: "0.08,0.06,0.2,0.05",
    }).reason,
    "invalid",
  );
});

test("rects follow the widened contract", () => {
  // x and y down to -1, the centre between -0.5 and 1.5, w and h at most 1.
  assert.equal(rectAccepted({ x: -0.9, y: -0.3, w: 0.8, h: 0.4 }), true);
  assert.equal(rectAccepted({ x: -1.1, y: 0, w: 1, h: 0.4 }), false);
  assert.equal(
    rectAccepted({ x: -0.9, y: 0, w: 0.2, h: 0.4 }),
    false,
    "centre -0.8",
  );
  assert.equal(
    rectAccepted({ x: 1.4, y: 0, w: 0.4, h: 0.4 }),
    false,
    "centre 1.6",
  );
  assert.equal(rectAccepted({ x: 0, y: 0, w: 1.2, h: 0.4 }), false);
  for (const rect of [
    { x: -3, y: 4, w: 0.3, h: 0.3 },
    { x: 2, y: -2, w: 2, h: 0.01 },
    { x: 0.5, y: 0.5, w: 0.5, h: 0.5 },
  ])
    assert.equal(
      rectAccepted(clampZoneRect(rect)),
      true,
      JSON.stringify(clampZoneRect(rect)),
    );
  assert.deepEqual(clampZoneRect({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 }), {
    x: 0.1,
    y: 0.2,
    w: 0.3,
    h: 0.4,
  });

  const off = writeSetting(TEXT, {
    key: "zone:cover-art",
    value: "-0.4,0.1,0.8,0.6",
    read: undefined,
  });
  assert.equal(off.ok, true);
  assertValid(off.text);
  assert.equal(
    writeSetting(TEXT, {
      key: "zone:cover-art",
      value: "-1.2,0.1,0.8,0.6",
      read: undefined,
    }).reason,
    "invalid",
  );
  assert.equal(
    formatRect({ x: 1 / 3, y: 0.123456, w: 0.5, h: 0.25 }),
    "0.3333,0.1235,0.5,0.25",
  );
  assert.deepEqual(parseRect("0.1,0.2,0.3,0.4"), {
    x: 0.1,
    y: 0.2,
    w: 0.3,
    h: 0.4,
  });
  assert.equal(parseRect("0.1,0.2,x,0.4"), null);
});

test("a rect clamped to a far bound is still accepted once written to 4 decimals", () => {
  // Review fix round 1: plain rounding after the clamp put x 1.33335 at 1.3334 for w 0.3333,
  // a centre of 1.50005 that `rectAccepted` refuses, so the editor called the draft wrong.
  const accepted = (rect) => rectAccepted(parseRect(formatRect(rect)));
  // Review fix round 2: the server's own validator, not only the editor's mirror of it, takes
  // the draft text a swept rect writes, at the low and the high bound on both axes. A text write
  // per width of the sweep takes minutes, so the server sees every 250th width, the thirds
  // (the round-1 bug) and the full width; `rectAccepted` above still sees every width.
  const serverWidths = new Set([0.3333, 0.6667, 1]);
  for (let n = 500; n <= 10000; n += 250) serverWidths.add(n / 10000);
  const serverTakes = (rect) => {
    const written = writeSetting(TEXT, {
      key: "zone:chapter-art",
      value: formatRect(rect),
      read: "0.6,0.7,0.35,0.25",
    });
    assert.equal(written.ok, true, JSON.stringify({ rect, written }));
    assert.deepEqual(
      validateDocumentDesign(parse(written.text)),
      [],
      JSON.stringify(rect),
    );
  };
  const widths = [];
  for (let n = 500; n <= 10000; n += 1) widths.push(n / 10000);
  for (const size of widths)
    for (const start of [-5, 5]) {
      const across = clampZoneRect({ x: start, y: 0.2, w: size, h: 0.3 });
      assert.equal(accepted(across), true, `x ${JSON.stringify(across)}`);
      if (serverWidths.has(size)) serverTakes(across);
      const down = clampZoneRect({ x: 0.2, y: start, w: 0.3, h: size });
      assert.equal(accepted(down), true, `y ${JSON.stringify(down)}`);
      if (serverWidths.has(size)) serverTakes(down);
    }
  assert.deepEqual(clampZoneRect({ x: 5, y: 0.2, w: 0.3333, h: 0.3333 }), {
    x: 1.3333,
    y: 0.2,
    w: 0.3333,
    h: 0.3333,
  });
  // The clamp's values are already what formatRect writes.
  const far = clampZoneRect({ x: -5, y: 5, w: 0.3333, h: 0.1235 });
  assert.deepEqual(parseRect(formatRect(far)), far);

  // One move to the far bound through the draft's text succeeds and the server takes it.
  const odd = TEXT.replace(
    "rect: { x: 0.6, y: 0.7, w: 0.35, h: 0.25 }",
    "rect: { x: 0.1, y: 0.2, w: 0.3333, h: 0.3333 }",
  );
  const moved = writeSetting(odd, {
    key: "zone:chapter-art",
    value: formatRect(clampZoneRect({ x: 9, y: 0.2, w: 0.3333, h: 0.3333 })),
    read: "0.1,0.2,0.3333,0.3333",
  });
  assert.equal(moved.ok, true, JSON.stringify(moved));
  assertValid(moved.text);
  assert.equal(
    documentTextFacts(moved.text).values["zone:chapter-art"],
    "1.3333,0.2,0.3333,0.3333",
  );
});

test("the editor keeps a piece at least as wide as the page draws it", () => {
  // The paged view widens anything under 5% of the page (zones.ts `clampSize`).
  assert.deepEqual(clampZoneRect({ x: 0.1, y: 0.1, w: 0.01, h: 0.01 }), {
    x: 0.1,
    y: 0.1,
    w: 0.05,
    h: 0.02,
  });
});

test("what the Form cannot write answers a refusal the editor turns into Source", () => {
  assert.equal(
    writeSetting("design: [x\n", {
      key: "family",
      value: "plain",
      read: "whitepaper",
    }).reason,
    "invalid",
  );

  const aliased = TEXT.replace(
    "  cover-logo:\n    content: { logo: primary }",
    "  cover-logo: &logo\n    content: { logo: primary }",
  ).replace("# trailing note", "  copy: *logo\n# trailing note");
  const viaAlias = writeSetting(aliased, {
    key: "zone:copy",
    value: "0.2,0.2,0.2,0.05",
    read: "0.08,0.06,0.2,0.05",
  });
  assert.equal(viaAlias.ok, false);
  assert.equal(viaAlias.reason, "source-only");

  const anchoredOverrides = TEXT.replace("overrides:\n", "overrides: &o\n");
  const viaAnchor = writeSetting(anchoredOverrides, {
    key: "font:display",
    value: "Lora",
    read: "Inter",
  });
  assert.equal(viaAnchor.reason, "source-only");

  const pair = TEXT.replace(
    'accent: "#7C3AED" # the draft\'s accent',
    'accent: { light: "#7C3AED", dark: "#A78BFA" }',
  );
  assert.equal(
    writeSetting(pair, {
      key: "colour:brand.accent",
      value: "#0057B8",
      read: "#7C3AED",
    }).reason,
    "source-only",
  );

  assert.equal(
    writeSetting(TEXT, { key: "family", value: "plain", read: "plain" }).reason,
    "changed",
  );
  assert.equal(
    writeSetting(TEXT, {
      key: "zone:nope",
      value: "0.1,0.1,0.2,0.2",
      read: undefined,
    }).reason,
    "invalid",
  );
  assert.equal(
    writeSetting(TEXT, { key: "family", value: "plain" }).reason,
    "invalid",
  );

  // Source opens at the setting's line.
  const place = sourcePlace(TEXT, settingPath("zone:cover-logo"));
  assert.ok(place);
  assert.deepEqual(settingPath("colour:brand.accent"), [
    "overrides",
    "brand",
    "accent",
  ]);
  assert.equal(settingPath("colour:slide.x"), null);
});

test("a write of the value already there changes nothing", () => {
  const same = writeSetting(TEXT, {
    key: "font:display",
    value: "Inter",
    read: "Inter",
  });
  assert.equal(same.ok, true);
  assert.equal(same.text, TEXT);
});
