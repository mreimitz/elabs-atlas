/**
 * DG-569: a `design/<slug>` picture resolves through the theme chain of the design that names it
 * first, then the tenant default theme, then the release's file; a piece retired on the way
 * draws nothing. Theme B is the content's own design's theme, theme A the tenant default. The
 * pure parts: the client resolver (`design-overrides.ts`) every drawing surface goes through,
 * the decoration markers the paged view and the PDF place from, the editor's decoration
 * problems, and the server's contract form of a story's theme (`presentResolution`). The routes
 * run against PostgreSQL in `scripts/integration/hosted-theme-artwork.test.mjs`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import YAML from "yaml";
import {
  artworkOverDefault,
  presentResolution,
} from "../../server/managed/design-resolution.mjs";
import { designSrc } from "../../server/managed/design-files.mjs";
import {
  createDesignIndex,
  resolveTheme,
} from "../../src/spec/theme-resolution.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const M = (
  await runnerImport(
    `${root}/scripts/tests/helpers/design-own-theme-entry.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
    },
  )
).module;

const A = "a".repeat(64);
const A_MARK = "c".repeat(64);
const B = "b".repeat(64);
const B_MARK = "d".repeat(64);

/** Theme B's artwork, as its effective theme carries it. */
const THEME_B_ART = Object.freeze({
  "streak-light": { image: `sha256:${B}`, format: "svg", label: "Streak" },
  "b-mark": { image: `sha256:${B_MARK}`, format: "svg", label: "B mark" },
  "streak-left": null,
});

/** Installs the design state of default theme A: streak-light replaced, a-mark added. */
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
    added: [
      {
        slug: "a-mark",
        label: "A mark",
        description: "",
        family: "background",
        anchor: "top-right",
        bleed: false,
        size: 0.4,
        tone: "light",
        revision: A_MARK,
        mediaType: "image/svg+xml",
        changedAt: null,
        canUndo: false,
      },
    ],
    retired: [],
    editable: false,
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) =>
    new Response(
      JSON.stringify(
        String(url).endsWith("/api/auth/csrf") ? { token: "t" } : body,
      ),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  M.setCatalogSession(true);
  try {
    await M.designOverrides.refresh();
    assert.ok(M.designOverrides.state.pieces.has("streak-light"));
    await run();
  } finally {
    globalThis.fetch = realFetch;
    M.setCatalogSession(false);
  }
}

test("R1: a piece theme B sets draws theme B's picture while the default is theme A", async () => {
  await withDefaultThemeA(() => {
    // Without the content's artwork the default theme A answers (the state before DG-569).
    assert.match(M.designArtUrl("streak-light"), new RegExp(A));
    // With it, theme B's picture, on every path a surface takes.
    for (const url of [
      M.designArtUrl("streak-light", THEME_B_ART),
      M.designPictureUrl("streak-light", THEME_B_ART),
      M.resolveArtSource("design/streak-light", THEME_B_ART),
      M.artUrl("design/streak-light", THEME_B_ART),
    ]) {
      assert.match(url, new RegExp(B), `theme B's picture: ${url}`);
      assert.doesNotMatch(url, new RegExp(A));
    }
    // A piece only theme B adds is a piece of the content, drawn from theme B.
    assert.match(M.designArtUrl("b-mark", THEME_B_ART), new RegExp(B_MARK));
    assert.ok(
      M.contentDesignPieces(THEME_B_ART).some((p) => p.slug === "b-mark"),
    );
  });
});

test("R1: the paged view's and the PDF's decoration markers place theme B's own piece", async () => {
  await withDefaultThemeA(() => {
    const text = "# Report\n\n::decoration{ref=design/b-mark}\n";
    const build = M.createBodyExtensions();
    const draw = (artwork) =>
      renderToStaticMarkup(
        createElement(
          M.ContentArtworkContext.Provider,
          { value: artwork },
          createElement(M.DocumentationMarkdown, {
            text,
            extensions: build(
              text,
              null,
              null,
              M.designOverrides.state.version,
            ),
          }),
        ),
      );
    assert.doesNotMatch(draw(null), /data-src="design\/b-mark"/);
    assert.match(draw(THEME_B_ART), /data-src="design\/b-mark"/);
    // And the editor does not flag it as naming no piece.
    assert.equal(M.decorationIssues(text).length, 1);
    assert.deepEqual(M.decorationIssues(text, THEME_B_ART), []);
  });
});

test("R2: a piece theme B lacks falls back to default theme A, then to the release", async () => {
  await withDefaultThemeA(() => {
    assert.match(M.designArtUrl("a-mark", THEME_B_ART), new RegExp(A_MARK));
    assert.equal(M.designArtUrl("swoosh", THEME_B_ART), designSrc("swoosh"));
    assert.equal(
      M.resolveArtSource("design/swoosh", THEME_B_ART),
      designSrc("swoosh"),
    );
  });
});

test("R2: a story's contract artwork is theme B's, then the default theme's", () => {
  const corporate = YAML.parse(
    readFileSync(
      new URL(
        "../../tests/fixtures/design/corporate.theme.yaml",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const themeB = {
    ...corporate,
    theme: "theme-b",
    label: "Theme B",
    artwork: {
      "streak-light": { image: `sha256:${B}`, format: "svg" },
      "b-mark": { image: `sha256:${B_MARK}`, format: "svg", label: "B mark" },
    },
  };
  // The server's resolution (`resolveSubject`) is the shared resolver's with the layers it
  // filled from defaults.
  const theirs = resolveTheme(
    { kind: "document-design", data: { theme: "theme-b" } },
    createDesignIndex({
      themes: [
        {
          publicationId: "p-theme-b",
          createdAt: "2026-12-01T00:00:00.000Z",
          manifest: themeB,
        },
      ],
    }),
  );
  const resolved = { ...theirs, defaults: [] };
  assert.equal(resolved.theme.name, "theme-b");
  const defaultA = {
    "streak-light": { image: `sha256:${A}`, format: "svg" },
    "a-mark": { image: `sha256:${A_MARK}`, format: "svg", label: "A mark" },
  };
  const shown = presentResolution(resolved, { artworkFallback: defaultA });
  const artwork = shown.effective.artwork;
  assert.equal(artwork["streak-light"].image, `sha256:${B}`, "theme B first");
  assert.equal(artwork["b-mark"].image, `sha256:${B_MARK}`);
  assert.equal(artwork["a-mark"].image, `sha256:${A_MARK}`, "then theme A");
  // Without a fallback the contract form is the resolution's own, as before.
  assert.equal(
    Object.hasOwn(presentResolution(resolved).effective.artwork, "a-mark"),
    false,
  );
  // A slug the own chain retires stays retired; the cap keeps the contract's 200.
  const kept = artworkOverDefault(
    { swoosh: null },
    { swoosh: defaultA["a-mark"] },
  );
  assert.equal(kept.swoosh, null);
  const many = Object.fromEntries(
    Array.from({ length: 250 }, (_, i) => [`p-${i}`, { image: "x" }]),
  );
  assert.equal(Object.keys(artworkOverDefault({}, many, 200)).length, 200);
});

test("R4: a piece theme B retires draws nothing, though default theme A has it live", async () => {
  await withDefaultThemeA(() => {
    assert.equal(M.designPieceRetired("streak-left"), false);
    assert.notEqual(M.designArtUrl("streak-left"), null);
    assert.equal(M.designArtUrl("streak-left", THEME_B_ART), null);
    assert.equal(M.resolveArtSource("design/streak-left", THEME_B_ART), null);
    assert.equal(M.artUrl("design/streak-left", THEME_B_ART), null);
    assert.equal(M.designPieceRetired("streak-left", THEME_B_ART), true);
    assert.ok(M.retiredSlugs(THEME_B_ART).has("streak-left"));
    assert.equal(
      M.contentDesignPieces(THEME_B_ART).some((p) => p.slug === "streak-left"),
      false,
    );
    const text = "# Report\n\n::decoration{ref=design/streak-left}\n";
    const build = M.createBodyExtensions();
    const drawn = renderToStaticMarkup(
      createElement(
        M.ContentArtworkContext.Provider,
        { value: THEME_B_ART },
        createElement(M.DocumentationMarkdown, {
          text,
          extensions: build(text, null, null, M.designOverrides.state.version),
        }),
      ),
    );
    assert.doesNotMatch(drawn, /data-src="design\/streak-left"/);
    const issues = M.decorationIssues(text, THEME_B_ART);
    assert.equal(issues.length, 1);
    assert.match(issues[0].message, /retired/);
  });
});
