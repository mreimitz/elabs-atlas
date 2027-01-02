/**
 * DG-610: every path that takes a compiled slide to the drawing. The permission to draw a custom
 * colour is the slide object itself, so each path is run from the story's text to its markup: off
 * brand the colour is drawn, on brand it is not.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-colour-paths.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import { parseTemplate } from "../../server/managed/story-template.mjs";
import { sampleDesignFile } from "./helpers/presentation-brand.mjs";
import { storyText } from "./helpers/story-colour-cases.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(
    `${root}scripts/tests/helpers/story-colour-paths-entry.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
    },
  )
).module;

const templateText = readFileSync(sampleDesignFile(), "utf8");
const { manifest } = parseTemplate(templateText);
const COLOUR = /style="color: ?#1f5f32;?"/;
const WORD = '<span style="color: #1f5f32">word</span>';
const text = (brand) =>
  `${storyText(WORD, brand)}\n--- {#s-b layout=title-content hidden=true}\n# Backup\n\n${WORD}\n`;
const OFF = text("brand: off");
const ON = text("");

const markupOf = (deck) => ui.slideMarkup(deck, manifest);

test("the editor's deck draws the colours, on a hidden slide too", () => {
  const template = { manifest, contract, defaulted: false };
  const off = ui.editorDeck(OFF, template);
  assert.deepEqual([...off.hidden], [1]);
  for (const slide of off.deck) assert.match(markupOf(slide), COLOUR, slide.id);
  for (const slide of ui.editorDeck(ON, template).deck)
    assert.doesNotMatch(markupOf(slide), COLOUR, slide.id);
});

test("template compare draws the colours from the text it compiles", () => {
  const version = { manifest, contract };
  const off = ui.drawUnder(OFF, version);
  assert.ok(off.length);
  for (const slide of off) assert.match(slide.markup, COLOUR);
  for (const slide of ui.drawUnder(ON, version))
    assert.doesNotMatch(slide.markup, COLOUR);
});

// The player, the print page (which makes the PDF and the pictures) and a scene another story
// links all load their slide here, from the text of the story that holds it.
const sources = (yaml) =>
  ui.createHostedSceneSources({
    client: {
      getRevision: async () => ({ yaml }),
      getPublicationSnapshot: async () => ({
        publication: { documentId: "design" },
        snapshot: { root: { yaml: templateText } },
      }),
    },
    fetch: async () =>
      new Response(
        JSON.stringify({
          template: "corporate",
          version: "1",
          documentId: "design",
          publicationId: "template-publication",
          contract,
        }),
      ),
  });
const scene = (id) => ({
  id,
  status: "ok",
  type: "slide",
  title: id,
  documentId: "story",
  revisionId: "story-revision",
  revisionKind: "draft",
  capabilities: ["show"],
  beats: 1,
});

test("the player's and the print page's slide draws the colours, a hidden one too", async () => {
  for (const id of ["s-a", "s-b"]) {
    const off = await sources(OFF).slide(scene(id));
    assert.match(markupOf(off.slide), COLOUR, id);
    const on = await sources(ON).slide(scene(id));
    assert.doesNotMatch(markupOf(on.slide), COLOUR, id);
  }
});

test("the waiting screen stays on brand, also in an off-brand story", async () => {
  const waiting = async (line) => {
    const held = OFF.replace(
      "brand: off\n",
      `brand: off\nwaitingScreen:\n  source: |\n    # Back soon\n\n    ${line}\n`,
    );
    return await sources(held).readWaitingScreen({
      story: "story",
      revisionId: "story-revision",
      waitingScreen: {
        origin: "story",
        template: {
          publicationId: "template-publication",
          name: manifest.template,
          version: manifest.version,
        },
      },
    });
  };
  assert.match(markupOf((await waiting("Plain words.")).slide), /Plain words/);
  // A colour in it is an error there, and a waiting screen with an error is not shown.
  assert.equal(await waiting(WORD), null);
});

test("a copy of a compiled slide has no colours", () => {
  const [{ deck }] = ui.drawUnder(OFF, { manifest, contract });
  assert.match(markupOf(deck), COLOUR);
  for (const slide of [{ ...deck.slide }, structuredClone(deck.slide)])
    assert.doesNotMatch(markupOf({ ...deck, slide }), COLOUR);
});

// DG-610 (S4): the colours of a box and of an element, on every path above.
const OWN = 'color="#1f5f32" background-color="#f5f0dc"';
const ownText = (brand) =>
  storyText(
    `:::box{#b-a x=10 y=10 w=40 h=30 animate=slide-up reveal=1 ${OWN}}\nBoxed\n:::\n\n:::callout{${OWN}}\nWords\n:::`,
    brand,
  );
const OWN_COLOURS = /color:#1f5f32;background-color:#f5f0dc/g;

test("the editor, the player, the print page and template compare draw a box's and an element's colours", async () => {
  const draws = async (text) => ({
    editor: ui
      .editorDeck(text, { manifest, contract, defaulted: false })
      .deck.map(markupOf),
    compare: ui
      .drawUnder(text, { manifest, contract })
      .map(({ markup }) => markup),
    "player and print": [
      markupOf((await sources(text).slide(scene("s-a"))).slide),
    ],
  });
  for (const [path, slides] of Object.entries(
    await draws(ownText("brand: off")),
  ))
    assert.equal(slides.join("").match(OWN_COLOURS)?.length, 2, path);
  for (const [path, slides] of Object.entries(await draws(ownText("")))) {
    assert.match(slides.join(""), /Boxed/, path);
    assert.doesNotMatch(slides.join(""), /1f5f32|f5f0dc/, path);
  }
});
