/**
 * DG-619: an Artwork tile whose picture will not load shows the piece's name on a plain tile
 * (`PieceImage` in src/design/document-look.tsx). That tile read its colours from a document
 * page's brand variables, which no Artwork tile has: its name took the app's text colour and,
 * in the dark app scheme, stood light on the light ground at 1.15:1 (design-area-browser, the
 * filled screens in dark). The tile now takes the ink of the ground it is drawn on.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { measureContrast } from "../../src/spec/colour-contrast.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: Overview } = await runnerImport(
  `${root}/src/design/design-overview.tsx`,
  { root, configFile: false, logLevel: "error" },
);

/** The drawn tile's ground and its fallback's text colour, as the browser would read them. */
function drawn(piece) {
  const html = renderToStaticMarkup(h(Overview.ArtworkPicture, { piece }));
  const { document } = new JSDOM(`<!doctype html><body>${html}</body>`).window;
  const tile = document.querySelector("[data-artwork-ground]");
  const fallback = tile.querySelector("[data-picture-fallback]");
  assert.ok(fallback, "a piece with no picture draws its name tile");
  assert.equal(fallback.textContent, piece.label);
  return { ground: tile.style.background, ink: fallback.style.color };
}

for (const ground of ["light", "dark"])
  test(`a ${ground}-ground Artwork tile's name reads at 4.5:1 when its picture is missing`, () => {
    const piece = {
      id: "northwind",
      label: "Northwind",
      src: "",
      kind: "Cover",
      ground,
    };
    const colours = drawn(piece);
    const ratio = measureContrast(colours.ink, colours.ground);
    assert.equal(
      typeof ratio,
      "number",
      `the name's colour is one the tile itself sets, not a page variable: ${colours.ink} on ${colours.ground}`,
    );
    assert.ok(ratio >= 4.5, `${ground}: ${ratio.toFixed(2)}:1`);
  });
