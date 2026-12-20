// DG-606 (phase A): the pure `slides` part of one design system.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import { parse } from "yaml";
import { CORPORATE_1_1_2 } from "../../tests/fixtures/presentation-contract/corporate-sample-1.1.2.mjs";
import {
  designOf,
  FALLBACK_LAYOUT,
  MAX_COUNTED_SLIDES,
  MAX_DESCRIPTION,
  MAX_ID,
  MAX_LABEL,
  MAX_LAYOUTS,
  MAX_LIST,
  MAX_MASTER_ZONES,
  MAX_SLOTS,
  MAX_USAGE_STORIES,
  MAX_USAGE_TITLE,
  slideLayoutsOf,
  slidesByLayout,
  slidesPart,
} from "../../server/managed/design-system-slides.mjs";
import {
  systemDetail,
  usageSummary,
} from "../../server/managed/design-systems.mjs";
import { mergeThemeLayers } from "../../src/spec/theme-resolution.mjs";

const manifest = parse(CORPORATE_1_1_2);
const member = {
  documentId: "d-1",
  name: "corporate",
  label: "Corporate",
  version: "1.1.2",
};

test("every stored layout is listed with its slots, surface and place", () => {
  const design = designOf(member, manifest);
  assert.equal(design.layoutCount, Object.keys(manifest.layouts).length);
  const cover = design.layouts.find((l) => l.id === "cover");
  assert.equal(cover.title, "Cover");
  assert.equal(cover.surface, "dark");
  assert.deepEqual(
    cover.slots.map((s) => s.id),
    ["title", "subtitle", "presenter", "date", "customer-logo"],
  );
  const title = cover.slots[0];
  assert.equal(title.required, true);
  assert.equal(title.max, 70);
  assert.deepEqual(title.rect, { x: 71, y: 285, w: 889, h: 364 });
  const agenda = design.layouts.find((l) => l.id === "agenda");
  assert.equal(agenda.surface, "light");
});

test("type lists sized text slots only, never an image", () => {
  const design = designOf(member, manifest);
  const cover = design.layouts.find((l) => l.id === "cover");
  assert.ok(cover.type.every((t) => t.slot !== "customer-logo"));
  const title = cover.type.find((t) => t.slot === "title");
  assert.ok(Number.isFinite(title.size) && Number.isFinite(title.leading));
});

test("usage is unknown (null) without counts and a count when given", () => {
  const unknown = designOf(member, manifest).layouts[0];
  assert.equal(unknown.usage, null);
  assert.equal(unknown.stories, null);
  const counted = designOf(member, manifest, { cover: 7 });
  const cover = counted.layouts.find((l) => l.id === "cover");
  assert.equal(cover.usage, 7);
  assert.equal(cover.stories, null, "a bare count names no stories");
  const section = counted.layouts.find((l) => l.id === "section");
  assert.equal(section.usage, 0);
  assert.deepEqual(section.stories, { count: 0, assets: [] });
});

// DG-623: the slides a story draws with each layout.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const story = (...headers) =>
  [
    "---",
    "title: A story",
    "---",
    ...headers.flatMap((h) => [h, "# Slide", ""]),
  ].join("\n");

test("a story's slides count by their layout=, the rest as unset", () => {
  const layouts = slideLayoutsOf(
    story(
      "--- {#a layout=cover}",
      "--- {#b layout=agenda}",
      "--- {#c layout=agenda}",
      "--- {#d}",
    ),
  );
  assert.equal(layouts.over, false);
  assert.deepEqual(Object.fromEntries(layouts.named), { cover: 1, agenda: 2 });
  assert.equal(layouts.unset, 1);
  assert.deepEqual(slideLayoutsOf(42), {
    named: new Map(),
    unset: 0,
    over: false,
  });
});

test("a story over the counted bound is marked over, never undercounted", () => {
  const headers = Array.from(
    { length: MAX_COUNTED_SLIDES + 1 },
    (_, i) => `--- {#s${i} layout=cover}`,
  );
  const over = slideLayoutsOf(story(...headers));
  assert.equal(over.over, true);
  assert.equal(over.named.size, 0);
  const at = slideLayoutsOf(story(...headers.slice(1)));
  assert.equal(at.over, false);
  assert.equal(at.named.get("cover"), MAX_COUNTED_SLIDES);
});

test("unset slides draw the story kind's default layout, else the fallback", () => {
  const layouts = { named: new Map([["cover", 1]]), unset: 3, over: false };
  const kinds = { kinds: { pitch: { defaultLayout: "agenda" } } };
  assert.deepEqual(
    Object.fromEntries(slidesByLayout(layouts, kinds, "pitch")),
    {
      cover: 1,
      agenda: 3,
    },
  );
  assert.deepEqual(
    Object.fromEntries(slidesByLayout(layouts, kinds, "other")),
    {
      cover: 1,
      [FALLBACK_LAYOUT]: 3,
    },
  );
  assert.deepEqual(
    Object.fromEntries(slidesByLayout(layouts, kinds, "toString")),
    { cover: 1, [FALLBACK_LAYOUT]: 3 },
    "an inherited key is no kind",
  );
  assert.deepEqual(
    Object.fromEntries(slidesByLayout(layouts, null, undefined)),
    {
      cover: 1,
      [FALLBACK_LAYOUT]: 3,
    },
  );
});

test("a layout names five stories, most slides first, then by title", () => {
  const stories = [
    { id: id(1), title: "Beta", slides: 2 },
    { id: id(2), title: "Alpha", slides: 2 },
    { id: id(3), title: "Gamma", slides: 9 },
    { id: id(4), title: "", slides: 1 },
    { id: id(5), title: "x".repeat(MAX_USAGE_TITLE + 5), slides: 3 },
    { id: id(6), title: "Delta", slides: 1 },
    { id: id(1), title: "Beta again", slides: 4 },
    { id: "not-an-id", title: "Hostile", slides: 50 },
  ];
  const design = designOf(member, manifest, {
    cover: { slides: 18, stories },
  });
  const cover = design.layouts.find((l) => l.id === "cover");
  assert.equal(cover.usage, 18);
  assert.equal(
    cover.stories.count,
    6,
    "each story once, a hostile id left out",
  );
  assert.equal(cover.stories.assets.length, MAX_USAGE_STORIES);
  assert.deepEqual(
    cover.stories.assets.map((s) => s.title),
    ["Gamma", "x".repeat(MAX_USAGE_TITLE), "Alpha", "Beta", "Delta"],
  );
  assert.equal(cover.stories.assets[0].slides, 9);
});

test("a design carries its theme link, or null when it names none", () => {
  assert.equal(
    designOf(member, { ...manifest, theme: "house" }).theme,
    "house",
  );
  assert.equal(designOf(member, { ...manifest, theme: undefined }).theme, null);
});

test("master, presenting and waiting screen settings are read", () => {
  const design = designOf(member, manifest);
  assert.deepEqual(
    design.master.map((z) => z.id),
    Object.keys(manifest.fixed),
  );
  assert.equal(design.presenting.transition, "fade");
  assert.deepEqual(design.presenting.transitions, [
    "none",
    "fade",
    "slide",
    "zoom",
  ]);
  assert.equal(design.waitingScreen.present, false);
  const waiting = designOf(member, {
    ...manifest,
    waitingScreen: { source: "# Back soon" },
  });
  assert.deepEqual(waiting.waitingScreen, { present: true });
});

test("the part totals layouts across designs and drops an unreadable one", () => {
  const part = slidesPart([
    { member, manifest },
    { member: { ...member, documentId: "d-2" }, manifest: null },
    { member: { ...member, documentId: "d-3" }, manifest },
  ]);
  assert.equal(part.designs.length, 2);
  assert.equal(part.layoutCount, 2 * Object.keys(manifest.layouts).length);
  assert.deepEqual(slidesPart([]), { layoutCount: 0, designs: [] });
});

test("a manifest with no usable layouts or hostile values stays bounded", () => {
  assert.equal(designOf(member, {}).layoutCount, 0);
  const many = Object.fromEntries(
    Array.from({ length: MAX_LAYOUTS + 5 }, (_, i) => [`l-${i}`, {}]),
  );
  assert.equal(designOf(member, { layouts: many }).layoutCount, MAX_LAYOUTS);
  const odd = designOf(member, {
    layouts: { a: { regions: { t: { type: 5, at: { x: "1" } } } } },
  });
  assert.equal(odd.layouts[0].slots[0].rect, null);
  assert.equal(odd.layouts[0].slots[0].type, "inline");
});

/** The contract's `DesignSystem`, compiled as the DG-606 contract test does. */
async function designSystemSchema() {
  const contract = JSON.parse(
    await readFile(
      new URL("../../schema/managed-api.v1.json", import.meta.url),
      "utf8",
    ),
  );
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  return ajv.compile({
    $ref: "#/components/schemas/DesignSystem",
    components: contract.components,
  });
}

test("the caps hold on a hostile manifest: text clipped, lists and zones bounded, long keys left out; the read meets the contract", async () => {
  const long = (length, letter = "a") => letter.repeat(length);
  const rect = { x: 0, y: 0, w: 10, h: 10 };
  // 25 words, the first one 81 characters long.
  const list = [
    long(MAX_LABEL + 1, "w"),
    ...Array.from({ length: 24 }, (_, i) => `w${i + 1}`),
  ];
  const hostile = {
    ...manifest,
    layouts: {
      ...manifest.layouts,
      [long(MAX_ID + 1, "l")]: {
        regions: { t: { type: "inline", at: rect } },
      },
      [long(MAX_ID, "h")]: {
        description: long(300, "d"),
        main: long(MAX_LABEL + 1, "m"),
        surfaces: list,
        density: list,
        artwork: list,
        regions: Object.fromEntries([
          [long(MAX_ID + 1, "s"), { type: "inline", at: rect }],
          [long(MAX_ID, "k"), { type: long(MAX_LABEL + 1, "t"), at: rect }],
          ...Array.from({ length: MAX_SLOTS + 1 }, (_, i) => [
            `slot-${i}`,
            { type: "inline", at: rect },
          ]),
        ]),
      },
    },
    fixed: Object.fromEntries([
      [long(MAX_ID + 1, "z"), rect],
      ...Array.from({ length: MAX_MASTER_ZONES + 1 }, (_, i) => [
        `zone-${i}`,
        { ...rect, x: i },
      ]),
    ]),
    motion: {
      ...manifest.motion,
      transitions: list,
      meaning: Object.fromEntries(
        Array.from({ length: 25 }, (_, i) => [
          `m${i}`,
          long(MAX_LABEL + 1, "v"),
        ]),
      ),
    },
  };
  const story = {
    kind: "story-template",
    documentId: "33333333-3333-4333-8333-333333333333",
    name: "house-story",
    label: long(MAX_LABEL + 1, "L"),
    version: "1.1.2",
    publicationId: "22222222-2222-4222-8222-222222222222",
  };

  const design = designOf(story, hostile);
  assert.equal(design.label, long(MAX_LABEL, "L"));
  assert.equal(
    design.layouts.some((layout) => layout.id.length > MAX_ID),
    false,
    "a layout key over 128 characters is left out, never cut",
  );
  const odd = design.layouts.find((layout) => layout.id === long(MAX_ID, "h"));
  assert.ok(odd, "a 128-character layout key is kept");
  assert.equal(odd.title.length, MAX_LABEL);
  assert.equal(odd.description, long(MAX_DESCRIPTION, "d"));
  assert.equal(odd.main, long(MAX_LABEL, "m"));
  for (const words of [odd.surfaces, odd.density, odd.artwork]) {
    assert.equal(words.length, MAX_LIST);
    assert.equal(words[0], long(MAX_LABEL, "w"));
    assert.equal(words[MAX_LIST - 1], `w${MAX_LIST - 1}`);
  }
  assert.equal(odd.slots.length, MAX_SLOTS);
  assert.equal(odd.slots[0].id, long(MAX_ID, "k"));
  assert.equal(odd.slots[0].type, long(MAX_LABEL, "t"));
  assert.equal(
    odd.slots.some((slot) => slot.id.length > MAX_ID),
    false,
    "a slot key over 128 characters is left out, never cut",
  );
  assert.deepEqual(
    design.master.map((zone) => zone.id),
    Array.from({ length: MAX_MASTER_ZONES }, (_, i) => `zone-${i}`),
  );
  assert.equal(design.presenting.transitions.length, MAX_LIST);
  assert.equal(design.presenting.transitions[0], long(MAX_LABEL, "w"));
  const meaning = Object.entries(design.presenting.meaning);
  assert.equal(meaning.length, MAX_LIST);
  assert.ok(meaning.every(([, value]) => value === long(MAX_LABEL, "v")));

  // The same manifest through the read: the detail meets `DesignSystem`.
  const validate = await designSystemSchema();
  const detail = systemDetail(
    {
      id: "11111111-1111-4111-8111-111111111111",
      name: "house",
      label: "House",
      official: true,
      lives: { area: "design", folderId: null, path: [] },
      isDefault: false,
      members: [story],
    },
    mergeThemeLayers([]),
    { ...usageSummary([], "1.0.0"), complete: true },
    {},
    new Map([[story.documentId, hostile]]),
  );
  assert.deepEqual(detail.slides.designs[0], design);
  assert.ok(validate(detail), JSON.stringify(validate.errors?.slice(0, 3)));
});
