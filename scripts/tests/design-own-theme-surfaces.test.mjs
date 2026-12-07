/**
 * DG-569: the surfaces beyond the resolver itself draw a `design/<slug>` picture through the
 * theme chain of the design that names it first (`ContentArtworkContext`), then the tenant
 * default theme, then the release's file; a piece retired on the way draws nothing. Theme B is the
 * content's own design's theme, theme A the tenant default. The surfaces: the Insert menu's piece
 * list and its previews, the cover logo (the paged view and the PDF), the art an illustration
 * figure loads, and the revision previews. The resolver is `design-own-theme-art.test.mjs`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const M = (
  await runnerImport(
    `${root}/scripts/tests/helpers/design-own-theme-surfaces-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;

const A = "a".repeat(64);
const B = "b".repeat(64);
const B_MARK = "d".repeat(64);

/** Theme B's artwork, as its effective theme carries it. */
const THEME_B_ART = Object.freeze({
  "streak-light": { image: `sha256:${B}`, format: "svg", label: "Streak" },
  "b-mark": { image: `sha256:${B_MARK}`, format: "svg", label: "B mark" },
  "streak-left": null,
});

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#123456"/></svg>';

/**
 * Installs the design state of default theme A (streak-light replaced) and records every other
 * URL fetched, answered with a small SVG.
 */
async function withDefaultThemeA(run) {
  const body = {
    pieces: [
      {
        slug: "streak-light",
        revision: A,
        mediaType: "image/svg+xml",
        changedAt: null,
        canUndo: false,
      },
    ],
    layouts: {},
    added: [],
    retired: [],
    editable: false,
  };
  const fetched = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const href = String(url);
    if (href.endsWith("/api/auth/csrf"))
      return Response.json({ token: "t" }, { status: 200 });
    if (href.includes("/api/catalog/design")) {
      if (!href.includes("/design-art/"))
        return Response.json(body, { status: 200 });
    }
    fetched.push(href);
    return new Response(SVG, {
      status: 200,
      headers: { "Content-Type": "image/svg+xml" },
    });
  };
  M.setCatalogSession(true);
  try {
    await M.designOverrides.refresh();
    assert.ok(M.designOverrides.state.pieces.has("streak-light"));
    await run(fetched);
  } finally {
    globalThis.fetch = realFetch;
    M.setCatalogSession(false);
  }
}

/** Every choice of every tool in `groups`. */
function choicesOf(groups) {
  return groups.flatMap((group) =>
    group.tools.flatMap((tool) => tool.choices ?? []),
  );
}

const within = (artwork, element) =>
  renderToStaticMarkup(
    createElement(
      M.ContentArtworkContext.Provider,
      { value: artwork },
      element,
    ),
  );

test("Insert menu: a document on theme B lists theme B's pieces and previews theme B's pictures", async () => {
  await withDefaultThemeA(() => {
    const ids = (own) =>
      choicesOf(M.documentToolGroups(own))
        .map((choice) => choice.id)
        .filter((id) => id.startsWith("design-"));
    // Control: the default theme's list, as before DG-569.
    assert.ok(ids(null).includes("design-streak-left"));
    assert.ok(!ids(null).includes("design-b-mark"));
    // Theme B's: its added piece in, its retired piece out.
    const own = ids(THEME_B_ART);
    assert.ok(own.includes("design-b-mark"), own.join(", "));
    assert.ok(!own.includes("design-streak-left"), own.join(", "));

    const streak = choicesOf(M.documentToolGroups(THEME_B_ART)).find(
      (choice) => choice.id === "design-streak-light",
    );
    assert.ok(streak?.preview && streak.icon);
    for (const Tile of [streak.preview, streak.icon]) {
      // The default theme's picture outside a document, theme B's inside one on theme B.
      assert.match(within(null, createElement(Tile)), new RegExp(A));
      const html = within(THEME_B_ART, createElement(Tile));
      assert.match(html, new RegExp(B), html);
      assert.doesNotMatch(html, new RegExp(A));
    }
  });
});

test("cover logo: the paged view and the PDF place theme B's logo piece, and none it retires", async () => {
  await withDefaultThemeA(() => {
    const rect = { x: 0.1, y: 0.1, w: 0.2, h: 0.1 };
    // A logo piece only theme B adds is placed on a document on theme B.
    assert.equal(
      M.coverLogoMarker("b-mark", rect, false, THEME_B_ART)?.["data-src"],
      "design/b-mark",
    );
    // A piece theme B retires paints nothing there, though the default theme has it.
    assert.ok(M.coverLogoMarker("streak-left", rect));
    assert.equal(
      M.coverLogoMarker("streak-left", rect, false, THEME_B_ART),
      null,
    );
    // The component reads the document's artwork: the placed marker, and the picture drawn
    // without a zone rect.
    assert.match(
      within(THEME_B_ART, createElement(M.CoverLogo, { logo: "b-mark", rect })),
      /data-src="design\/b-mark"/,
    );
    const html = within(
      THEME_B_ART,
      createElement(M.CoverLogo, { logo: "streak-light" }),
    );
    assert.match(html, new RegExp(B), html);
    assert.doesNotMatch(html, new RegExp(A));
  });
});

test("figure loads: an illustration's design art is fetched from theme B's picture", async () => {
  await withDefaultThemeA(async (fetched) => {
    const marks = await M.loadFigureMarks(
      [],
      ["design/streak-light", "design/b-mark"],
      THEME_B_ART,
    );
    const art = fetched.filter((url) => url.includes("design"));
    assert.ok(
      art.some((url) => url.includes(B)),
      `theme B's streak: ${art.join(", ")}`,
    );
    assert.ok(
      art.some((url) => url.includes(B_MARK)),
      `theme B's mark: ${art.join(", ")}`,
    );
    assert.ok(!art.some((url) => url.includes(A)), art.join(", "));
    assert.ok(marks.arts.has("design/b-mark"));
  });
});

test("revision previews: a revision draws with its own design's artwork, never the view's", () => {
  function Probe() {
    return createElement(
      "output",
      null,
      JSON.stringify(M.useContentArtwork() ?? "unset"),
    );
  }
  const text = "---\nkind: note\n---\n# T\n\n::decoration{ref=design/b-mark}\n";
  // Control: the artwork of the view around it reaches a picture that reads none of its own.
  assert.match(within(THEME_B_ART, createElement(Probe)), /b-mark/);
  // The revision's own design read decides (nothing read yet here: the default theme answers);
  // the artwork of the document open around the history does not leak in.
  assert.equal(
    within(
      THEME_B_ART,
      createElement(M.RevisionFrameDefault, { text }, createElement(Probe)),
    ),
    "<output>&quot;unset&quot;</output>",
  );
});
