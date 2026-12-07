/**
 * DG-323 deliverable B (fold and freeze; RS-27 concept §3.3, §3.6 and §7), without a database:
 *
 * - the frozen DG-178 rows fold to theme artwork (a replaced release piece its picture, a
 *   retired one null, an added one its picture and values; restored, undone and retired-added
 *   pieces nothing);
 * - a stored anchor the theme contract refuses cannot make the folded theme invalid;
 * - the fold submits only a draft its actor saved: another administrator saves the text again;
 * - the folded theme text keeps the rest of the text, steps one minor, is a valid theme, and its
 *   publication passes the version check; a theme carrying every override folds to nothing;
 * - theme merging keeps a null (retired) piece, so the slug draws nothing;
 * - every design change write is refused with the stable code and the exact message, mapped by
 *   the catalog routes, and the client shows the same message.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import test from "node:test";
import { parse } from "yaml";
import {
  createDesignIndex,
  designLayer,
  effectiveManifest,
  mergeThemeLayers,
  resolveTheme,
  SHIPPED_BASE,
} from "../../src/spec/theme-resolution.mjs";
import {
  foldedArtwork,
  foldedThemeText,
} from "../../server/managed/design-fold.mjs";
// Through the namespace, so that the file still loads and every other test still runs without it.
import * as designFold from "../../server/managed/design-fold.mjs";
import {
  createDesignChangeOperations,
  DESIGN_MOVED_CODE,
  DESIGN_MOVED_MESSAGE,
  DesignMovedError,
} from "../../server/managed/design-change-services.mjs";
import { DESIGN_SLUGS } from "../../server/managed/design-catalog.mjs";
import { ZONE_ANCHORS } from "../../server/managed/design-zone-schema.mjs";
import { checkDesignPublication } from "../../server/managed/design-versions.mjs";
import { parseTheme } from "../../server/managed/theme.mjs";
import { catalogError } from "../../server/managed/routes/catalog.mjs";

const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const THEME_TEXT = read("tests/fixtures/design/corporate.theme.yaml");
const hex = (digit) => digit.repeat(64);
const [REPLACED, RETIRED, RESTORED] = DESIGN_SLUGS;
let n = 0;
const row = (slug, fields = {}) => ({
  id: `row-${++n}`,
  slug,
  undoes: null,
  createdAt: new Date(Date.UTC(2026, 9, 20, 0, 0, n)).toISOString(),
  ...fields,
});

/** A tenant that replaced, retired, restored, added, and added then retired pieces. */
function frozenRows() {
  const restoreFirst = row(RESTORED, {
    revision: hex("c"),
    mediaType: "image/png",
  });
  const added = row("team-mark", {
    entry: {
      label: "Team mark",
      description: "Added by an administrator.",
      family: "background",
      anchor: "top-right",
      size: 0.4,
      bleed: false,
      tone: "light",
    },
    revision: hex("d"),
    mediaType: "image/svg+xml",
  });
  const gone = row("old-mark", {
    entry: { label: "Old mark" },
    revision: hex("e"),
    mediaType: "image/png",
  });
  return {
    pieceRows: [
      row(RETIRED, { entry: null }),
      added,
      gone,
      row("old-mark", { entry: null }),
    ],
    artRows: [
      row(REPLACED, { revision: hex("a"), mediaType: "image/svg+xml" }),
      row(REPLACED, { revision: hex("b"), mediaType: "image/png" }),
      restoreFirst,
      row(RESTORED, { revision: null, mediaType: null }),
    ],
  };
}

test("DG-323: the frozen rows fold to theme artwork: replaced, retired and added pieces only", () => {
  const folded = foldedArtwork(frozenRows());
  assert.deepEqual(folded, {
    [REPLACED]: { image: `sha256:${hex("b")}`, format: "png" },
    [RETIRED]: null,
    "team-mark": {
      image: `sha256:${hex("d")}`,
      format: "svg",
      label: "Team mark",
      family: "background",
      anchor: "top-right",
      bleed: false,
      size: 0.4,
      tone: "light",
      description: "Added by an administrator.",
    },
  });
  assert.equal(Object.hasOwn(folded, RESTORED), false, "restored: nothing");
  assert.equal(Object.hasOwn(folded, "old-mark"), false, "retired added");
  // An undone retirement is the release's piece again.
  const retire = row(RETIRED, { entry: null });
  assert.deepEqual(
    foldedArtwork({
      pieceRows: [retire, row(RETIRED, { entry: null, undoes: retire.id })],
      artRows: [],
    }),
    {},
  );
  assert.deepEqual(foldedArtwork({ pieceRows: [], artRows: [] }), {});
});

// The theme's text may hold a piece's keys in any order (a person's edit of the manifest): the same
// piece is the same piece, so the fold writes no revision for it; another value still counts.
test("DG-323: a piece the theme already carries with its keys in another order changes nothing", () => {
  const overrides = foldedArtwork(frozenRows());
  const piece = overrides["team-mark"];
  const reordered = {
    "team-mark": Object.fromEntries(Object.entries(piece).reverse()),
  };
  assert.notEqual(
    JSON.stringify(reordered["team-mark"]),
    JSON.stringify(piece),
    "the keys really are in another order",
  );
  const text = foldedThemeText(THEME_TEXT, overrides);
  assert.equal(foldedThemeText(text, reordered), null);
  const other = {
    "team-mark": { ...reordered["team-mark"], label: "Another mark" },
  };
  assert.equal(
    parse(foldedThemeText(text, other)).artwork["team-mark"].label,
    "Another mark",
  );
});

test("DG-323: a stored anchor the theme contract refuses is left out, and the folded theme stays valid", () => {
  const entry = {
    label: "Behind",
    family: "background",
    anchor: "behind-next",
    size: 0.4,
    bleed: false,
    tone: "light",
    description: "Added by an administrator.",
  };
  const added = (fields) =>
    foldedArtwork({
      pieceRows: [
        row("team-behind", {
          entry: { ...entry, ...fields },
          revision: hex("d"),
          mediaType: "image/png",
        }),
      ],
      artRows: [],
    });
  const folded = added({});
  assert.equal(Object.hasOwn(folded["team-behind"], "anchor"), false);
  assert.equal(folded["team-behind"].label, "Behind", "the rest is kept");
  const parsed = parseTheme(foldedThemeText(THEME_TEXT, folded));
  assert.deepEqual(parsed.diagnostics, []);
  // A stored value that is no string at all, too; every contract anchor stays.
  assert.equal(
    Object.hasOwn(added({ anchor: 7 })["team-behind"], "anchor"),
    false,
  );
  for (const anchor of ZONE_ANCHORS)
    assert.equal(added({ anchor })["team-behind"].anchor, anchor);
});

test("DG-323: the fold submits only its own draft; another administrator saves the same text again; a person's draft waits", () => {
  const facts = {
    headRevisionId: "head",
    publishedRevisionId: "published",
    headText: "folded",
    headActorId: "fay",
    text: "folded",
    actorId: "fay",
  };
  // Nothing saved yet: the head is the publication, whoever wrote it.
  assert.equal(
    designFold.foldDraftStep({ ...facts, headRevisionId: "published" }),
    "save",
  );
  // An interrupted fold, resumed by the administrator who saved it.
  assert.equal(designFold.foldDraftStep(facts), "submit");
  // Resumed by another: a proposal's revision must be its proposer's own.
  assert.equal(designFold.foldDraftStep({ ...facts, actorId: "nia" }), "save");
  // A person's draft is never published for them, whoever the fold acts as.
  assert.equal(
    designFold.foldDraftStep({ ...facts, headText: "edited" }),
    "wait",
  );
  assert.equal(
    designFold.foldDraftStep({ ...facts, headText: "edited", actorId: "nia" }),
    "wait",
  );
});

test("DG-323: the folded theme keeps its text, steps one minor and passes the theme checks", () => {
  const overrides = foldedArtwork(frozenRows());
  const text = foldedThemeText(THEME_TEXT, overrides);
  assert.ok(text.startsWith(THEME_TEXT.split("\n")[0]), "comments kept");
  const next = parse(text);
  const previous = parse(THEME_TEXT);
  assert.equal(next.version, "1.1.0");
  assert.deepEqual(next.brand, previous.brand);
  assert.deepEqual(
    next.artwork["logo-colour"],
    previous.artwork["logo-colour"],
  );
  assert.equal(next.artwork[RETIRED], null);
  assert.deepEqual(next.artwork[REPLACED], overrides[REPLACED]);
  const parsed = parseTheme(text);
  assert.deepEqual(parsed.diagnostics, []);
  // The publication step: what the review's version check sees.
  const effective = (manifest) =>
    effectiveManifest(
      "theme",
      manifest,
      resolveTheme(
        { kind: "theme", data: manifest },
        createDesignIndex({ themes: [] }),
        { base: SHIPPED_BASE },
      ).effective,
    );
  const check = checkDesignPublication(
    "theme",
    effective(previous),
    effective(next),
  );
  assert.equal(check.ok, true, JSON.stringify(check.problems));
  // Folding again changes nothing: the theme carries every override.
  assert.equal(foldedThemeText(text, overrides), null);
  assert.equal(foldedThemeText(THEME_TEXT, {}), null);
  assert.throws(
    () => foldedThemeText("not: a theme\n", overrides),
    (error) => error.code === "invalid-content",
  );
});

test("DG-323: theme merging keeps a retired (null) piece, nearest layer first", () => {
  const theme = parse(THEME_TEXT);
  const merged = mergeThemeLayers(
    [
      {
        origin: "theme:corporate",
        layer: designLayer("theme", {
          ...theme,
          artwork: { ...theme.artwork, [RETIRED]: null },
        }),
      },
      {
        origin: "theme:parent",
        layer: designLayer("theme", {
          ...theme,
          artwork: { [RETIRED]: { image: `sha256:${hex("f")}` } },
        }),
      },
    ],
    SHIPPED_BASE,
  );
  assert.equal(merged.artwork[RETIRED], null);
  assert.equal(merged.origin.artwork[RETIRED], "theme:corporate");
  assert.ok(merged.artwork["logo-colour"]);
});

test("DG-323: every design change write is refused with design-moved and the exact message", async () => {
  const authenticated = [];
  const store = {
    read: (step) => step({ marker: true }),
    transaction: () => assert.fail("a refused write opens no transaction"),
  };
  const operations = createDesignChangeOperations({
    store,
    tenantId: "00000000-0000-4000-8000-000000000001",
    context: {
      authenticate: async (tx, actor) => {
        authenticated.push(actor.id);
        return { now: 0 };
      },
    },
  });
  const actor = { id: "admin" };
  for (const write of [
    "writeDesignArt",
    "writeDesignLayout",
    "addDesignPiece",
    "retireDesignPiece",
    "undoDesign",
  ]) {
    await assert.rejects(
      operations[write]({ actor, input: { slug: REPLACED, data: null } }),
      (error) => {
        assert.ok(error instanceof DesignMovedError, write);
        assert.equal(error.status, 409);
        assert.equal(error.code, DESIGN_MOVED_CODE);
        assert.equal(error.message, DESIGN_MOVED_MESSAGE);
        return true;
      },
    );
  }
  assert.equal(authenticated.length, 5, "each write needs a session first");
  assert.equal(DESIGN_MOVED_CODE, "design-moved");
  assert.equal(DESIGN_MOVED_MESSAGE, "Design changes now go through Design");
  const mapped = catalogError(new DesignMovedError());
  assert.equal(mapped.status, 409);
  assert.equal(mapped.code, DESIGN_MOVED_CODE);
  assert.equal(mapped.message, DESIGN_MOVED_MESSAGE);
});

test("DG-323: the edit layer shows the server's refusal message for a design picture", () => {
  const source = read("src/managed/design-edit-layer.tsx");
  assert.ok(
    source.includes(`moved: ${JSON.stringify(DESIGN_MOVED_MESSAGE)}`),
    "the client label is the server's message",
  );
  assert.match(
    source,
    /if \(!inDocument\(picture\)\) setError\(DESIGN_EDIT_LABELS\.moved\);/,
  );
});

test("DG-338: the design state reads its generation first and skips the state only on a known, named tag", async () => {
  const calls = [];
  let generation = "g1";
  // Moves the generation while the state is read (a commit between statements).
  let moveDuringState = null;
  const tx = {
    designChanges: {
      generation: async () => {
        calls.push("generation");
        return generation;
      },
      fold: async () => {
        calls.push("fold");
        return null;
      },
      piecesAndArtRows: async () => {
        calls.push("pieces");
        if (moveDuringState) generation = moveDuringState;
        moveDuringState = null;
        return { pieces: [], art: [] };
      },
      layoutRows: async () => {
        calls.push("layouts");
        return [];
      },
    },
  };
  const operations = createDesignChangeOperations({
    store: { read: (step) => step(tx) },
    tenantId: "00000000-0000-4000-8000-000000000001",
    context: {
      authenticate: async () => {
        calls.push("authenticate");
      },
    },
  });
  const actor = { id: "anyone" };
  const read = async (ifNoneMatch) => {
    calls.length = 0;
    return operations.readDesign({ actor, ifNoneMatch });
  };
  const built = [
    "authenticate",
    "generation",
    "fold",
    "pieces",
    "layouts",
    "generation",
  ];

  const first = await read(undefined);
  assert.deepEqual(calls, built);
  assert.ok(first.state, "the first read builds the state");
  assert.equal(
    first.etag,
    `"${createHash("sha256").update(JSON.stringify(first.state)).digest("hex")}"`,
    "the tag is the SHA-256 of the state's JSON (DG-279)",
  );
  // Same generation, named tag: one statement after the session check, no state.
  assert.deepEqual(await read(first.etag), { etag: first.etag, state: null });
  assert.deepEqual(calls, ["authenticate", "generation"]);
  // Same generation, another tag or none: the full state, without reading it again after.
  for (const other of [undefined, '"other"']) {
    const again = await read(other);
    assert.deepEqual(calls, built.slice(0, -1));
    assert.deepEqual(again, first);
  }
  // A new generation: built again even for the old tag.
  generation = "g2";
  const moved = await read(first.etag);
  assert.deepEqual(calls, built);
  assert.ok(moved.state);
  // The generation moving while the state is read: nothing is remembered for it.
  generation = "g3";
  moveDuringState = "g4";
  const raced = await read(moved.etag);
  assert.ok(raced.state);
  generation = "g3";
  await read(raced.etag);
  assert.deepEqual(
    calls,
    built,
    "g3 was not remembered: the state was read at g4",
  );
  // g3 read whole without a move: now remembered.
  await read(raced.etag);
  assert.deepEqual(calls, ["authenticate", "generation"]);
  // A refused session never reads the generation.
  const refused = createDesignChangeOperations({
    store: { read: (step) => step(tx) },
    tenantId: "00000000-0000-4000-8000-000000000001",
    context: {
      authenticate: async () => {
        throw new Error("session ended");
      },
    },
  });
  calls.length = 0;
  await assert.rejects(refused.readDesign({ actor, ifNoneMatch: first.etag }));
  assert.deepEqual(calls, []);
});

test("DG-569: a design picture is answered only with the bytes its hash names", async () => {
  const bytes = Buffer.from("<svg/>");
  const hash = createHash("sha256").update(bytes).digest("hex");
  const tenantId = "00000000-0000-4000-8000-000000000001";
  const read = async ({ frozen = null, stored = null, logger }) => {
    const tx = {
      designChanges: { artBytes: async () => frozen },
      themeArtwork: { get: async () => stored },
    };
    return createDesignChangeOperations({
      store: { read: (step) => step(tx) },
      tenantId,
      context: { authenticate: async () => ({ now: 0 }) },
      ...(logger ? { logger } : {}),
    }).readDesignArt({ actor: { id: "a" }, slug: REPLACED, revision: hash });
  };
  const logs = [];
  const logger = (entry) => logs.push(entry);
  const good = { mediaType: "image/svg+xml", bytes, revision: hash };
  const wrong = { ...good, bytes: Buffer.from("<svg>other</svg>") };
  assert.deepEqual(await read({ frozen: good, logger }), good);
  assert.deepEqual(logs, []);
  // A frozen row whose bytes are not the hash's: not served, and one line says why.
  assert.equal(await read({ frozen: wrong, logger }), null);
  assert.deepEqual(logs, [
    { event: "design-art-mismatch", slug: REPLACED, expected: hash },
  ]);
  // The theme artwork of that hash still answers; a failing logger changes nothing.
  assert.deepEqual(
    await read({
      frozen: wrong,
      stored: { mediaType: "image/svg+xml", bytes },
      logger: () => {
        throw new Error("log sink down");
      },
    }),
    good,
  );
  assert.equal(await read({ frozen: wrong }), null);
});
