/**
 * DG-460: an organization pack adds whole release entries to Settings → About Atlas.
 * `product.releaseNotes` may be `{ "entries": [ReleaseNote, ...], "texts": { version: { field:
 * text } } }` beside the older texts-only object. The pack's entries merge into
 * `RELEASE_NOTES` newest first, a pack entry replacing the core entry of its version; they are
 * held to the core's shape (refused at load) and wording rules (the Settings test's checks), and
 * the first start of a release marks a pack entry's `fixedFeedback` fixed (DG-309).
 *
 * Each sandbox is a temporary root with one pack (`acme`, a copy of the neutral pack); the app
 * sources load through Vite with that pack's plugin, as the content engine and app builds do.
 *
 * node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/pack-release-entries.test.mjs
 */
import assert from "node:assert/strict";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  OrganizationPackError,
  loadOrganizationPack,
} from "../../server/organization-pack.mjs";
import {
  atlasPack,
  packTexts,
} from "../../server/organization-pack-plugin.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import { configInput } from "./helpers/identity-harness.mjs";
import { assertReleaseNotes } from "./helpers/release-note-checks.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

/**
 * The core's newest named release, read once from the core history under the neutral pack.
 * The pack's own release below is dated the day after it, so it stays the newest named entry
 * whatever releases the core history gains.
 */
const CORE_NEWEST = await (async () => {
  const cleanups = [];
  try {
    const { RELEASE_NOTES } = await sandbox(
      { after: (fn) => cleanups.push(fn) },
      {},
    ).import("src/settings/release-notes.ts");
    return RELEASE_NOTES.find((note) => note.version);
  } finally {
    for (const fn of cleanups) fn();
  }
})();
const OWN_DAY = new Date(Date.parse(`${CORE_NEWEST.date}T00:00:00Z`) + 864e5)
  .toISOString()
  .slice(0, 10);

/** The release this pack shipped on its own, with the feedback it fixed. */
const OWN_RELEASE = {
  date: OWN_DAY,
  version: `1.${OWN_DAY.slice(2).replaceAll("-", "")}.223246`,
  title: "Stories and a faster Atlas",
  summary: "Stories get their own page, and pages open faster.",
  changes: [
    { type: "new", text: "Stories have a page of their own with a cover." },
    { type: "improved", text: "Product pages open faster." },
  ],
  fixedFeedback: [
    {
      feedbackId: "80e554f0-7cc5-4194-b030-30b28cfb6944",
      issue: 25,
      kind: "bug",
      title: "Project icon",
    },
    {
      feedbackId: "8f42bb9b-9b0e-4293-8050-1214c9038bc9",
      issue: 28,
      kind: "feature",
      title: "Expand and collapse in navigation",
    },
  ],
};
/** Released on a day the core history has three releases: it sorts between two of them. */
const SAME_DAY = {
  date: "2026-10-20",
  version: "1.261020.210000",
  title: "An evening fix",
  changes: [{ type: "fixed", text: "Saving a large diagram works again." }],
};
/** The pack's own entry for a release the core history has too: it replaces the core's. */
const OVERRIDE = {
  date: "2026-11-07",
  version: "1.261107.173410",
  title: "Our own words for this release",
  changes: [{ type: "improved", text: "Public opens faster for everyone." }],
};
const ENTRIES_FILE = {
  entries: [SAME_DAY, OWN_RELEASE, OVERRIDE],
  texts: { "1.261106.82040": { title: "Reworded by the pack" } },
};

/** A temporary root whose only pack, `acme`, has `releaseNotes` (any JSON value) as its file. */
function sandbox(t, releaseNotes) {
  const dir = mkdtempSync(join(tmpdir(), "atlas-pack-release-entries-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const pack = join(dir, "pack/acme");
  cpSync(join(root, "pack/neutral"), pack, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(pack, "pack.json"), "utf8"));
  delete manifest.$schema;
  delete manifest.guard;
  manifest.id = "acme";
  manifest.product.releaseNotes = "release-notes.json";
  writeFileSync(join(pack, "pack.json"), JSON.stringify(manifest));
  writeFileSync(
    join(pack, "release-notes.json"),
    typeof releaseNotes === "string"
      ? releaseNotes
      : JSON.stringify(releaseNotes),
  );
  const env = { ATLAS_PACK: "acme" };
  return {
    dir,
    load: () => loadOrganizationPack({ root: dir, env, log: () => {} }),
    /** An app source loaded through Vite with the sandbox pack's plugin. */
    import: async (source) =>
      (
        await runnerImport(join(root, source), {
          root,
          configFile: false,
          logLevel: "error",
          plugins: [atlasPack({ root: dir, env })],
        })
      ).module,
  };
}

/** The core history alone: the release notes under the neutral pack (no pack entries). */
const core = async (t) =>
  (await sandbox(t, {}).import("src/settings/release-notes.ts")).RELEASE_NOTES;

test("a pack's entries and texts are read from the entries form; the texts-only form still works", (t) => {
  const texts = packTexts(sandbox(t, ENTRIES_FILE).load());
  assert.deepEqual(texts.releaseEntries, ENTRIES_FILE.entries);
  assert.deepEqual(texts.releaseNotes, ENTRIES_FILE.texts);
  // Either part may be left out.
  assert.deepEqual(
    packTexts(sandbox(t, { entries: [OWN_RELEASE] }).load()).releaseNotes,
    {},
  );
  assert.deepEqual(
    packTexts(sandbox(t, { texts: ENTRIES_FILE.texts }).load()).releaseEntries,
    [],
  );
  // The older form: release version to fields, no entries.
  const older = packTexts(
    sandbox(t, {
      "1.0.0": { "changes.0": "Sign in with your Acme account." },
    }).load(),
  );
  assert.deepEqual(older.releaseNotes, {
    "1.0.0": { "changes.0": "Sign in with your Acme account." },
  });
  assert.deepEqual(older.releaseEntries, []);
});

test("RELEASE_NOTES merges a pack's entries newest first; a pack entry replaces the core's of its version", async (t) => {
  const base = await core(t);
  const merged = (
    await sandbox(t, ENTRIES_FILE).import("src/settings/release-notes.ts")
  ).RELEASE_NOTES;
  const at = (version) => merged.find((note) => note.version === version);
  // Two entries added; the overriding one takes its core entry's place.
  assert.equal(merged.length, base.length + 2);
  const drafts = base.filter((note) => !note.version);
  assert.deepEqual(merged.slice(0, drafts.length), drafts);
  assert.deepEqual(merged[drafts.length], OWN_RELEASE);
  assert.deepEqual(at(OVERRIDE.version), OVERRIDE);
  assert.equal(
    merged.filter((note) => note.version === OVERRIDE.version).length,
    1,
  );
  // On a day with core releases, by release name: after the later, before the earlier.
  const versions = merged.map((note) => note.version);
  const same = versions.indexOf(SAME_DAY.version);
  assert.deepEqual(versions.slice(same - 1, same + 2), [
    "1.261020.232533",
    SAME_DAY.version,
    "1.261020.200852",
  ]);
  // The core's other entries keep their order, and the pack's texts still reword them.
  const added = new Set(
    [OWN_RELEASE, SAME_DAY, OVERRIDE].map((e) => e.version),
  );
  assert.deepEqual(
    versions.filter((version) => !added.has(version)),
    base.map((note) => note.version).filter((v) => v !== OVERRIDE.version),
  );
  assert.equal(at("1.261106.82040").title, "Reworded by the pack");
  // The merged history meets the rules the core's entries meet.
  assertReleaseNotes(
    merged,
    (await sandbox(t, {}).import("src/settings/release-notes.ts")).releaseTime,
  );
});

test("a draft entry without a release name comes first and replaces the core's draft", async (t) => {
  const { withPackReleaseEntries } = await sandbox(t, {}).import(
    "src/settings/release-notes.ts",
  );
  const note = (date, version, title = "x") => ({
    date,
    ...(version ? { version } : {}),
    title,
    changes: [{ type: "new", text: "y" }],
  });
  const history = [
    note("2026-11-20", null, "core draft"),
    note("2026-11-20", "1.261120.90148"),
    note("2026-11-19", "1.261119.223246"),
  ];
  assert.deepEqual(
    withPackReleaseEntries(history, [
      note("2026-11-20", null, "pack draft"),
      note("2026-11-20", "1.261120.120000"),
    ]).map((n) => n.version ?? n.title),
    ["pack draft", "1.261120.120000", "1.261120.90148", "1.261119.223246"],
  );
  // No pack entries: the core's list as it is.
  assert.equal(withPackReleaseEntries(history, []), history);
});

test("a core draft dated before a pack's newest named entry still comes first and meets the rules", async (t) => {
  const { RELEASE_NOTES, releaseTime, withPackReleaseEntries } = await sandbox(
    t,
    {},
  ).import("src/settings/release-notes.ts");
  // Upstream's draft for its next release, open while a fork merges it; the fork's newest
  // release went live after the draft's day.
  const draft = {
    date: "2026-11-15",
    title: "Coming next",
    changes: [{ type: "improved", text: "Pages open faster." }],
  };
  const merged = withPackReleaseEntries(
    [draft, ...RELEASE_NOTES.filter((note) => note.version)],
    [OWN_RELEASE],
  );
  assert.equal(merged[0], draft);
  assert.equal(merged[1].version, OWN_RELEASE.version);
  assertReleaseNotes(merged, releaseTime);
});

test("a malformed pack entry is refused at load, naming the entry and what is wrong", (t) => {
  const bad = (change) => ({ entries: [{ ...OWN_RELEASE, ...change }] });
  for (const [file, problem] of [
    [
      bad({ changes: [] }),
      new RegExp(
        `entries\\[0\\] \\(${OWN_RELEASE.version.replaceAll(".", "\\.")}\\) has no changes`,
      ),
    ],
    [
      bad({ changes: [{ type: "added", text: "A thing." }] }),
      /entries\[0\] .*has a change that is not/,
    ],
    [bad({ date: "2026-02-30" }), /entries\[0\] .*has no release day/],
    [bad({ title: " " }), /entries\[0\] .*has no title/],
    [
      bad({ version: "next" }),
      /entries\[0\] .*has a version that is not a release version/,
    ],
    [bad({ important: { title: "Act now" } }), /has an important note without/],
    [
      bad({ fixedFeedbacks: [] }),
      /has "fixedFeedbacks", not a release note field/,
    ],
    [
      bad({
        fixedFeedback: [{ ...OWN_RELEASE.fixedFeedback[0], feedbackId: "25" }],
      }),
      /has a fixedFeedback item that is not/,
    ],
    [
      bad({
        fixedFeedback: [
          OWN_RELEASE.fixedFeedback[0],
          OWN_RELEASE.fixedFeedback[0],
        ],
      }),
      /names the submission 80e554f0-7cc5-4194-b030-30b28cfb6944 twice/,
    ],
    [
      { entries: [OWN_RELEASE, OWN_RELEASE] },
      /entries\[1\] .*repeats a release/,
    ],
    [
      {
        entries: [
          { ...OWN_RELEASE, version: undefined },
          { ...SAME_DAY, version: undefined },
        ],
      },
      /entries\[1\] is a second entry without a version/,
    ],
    [
      {
        entries: [
          OWN_RELEASE,
          { ...SAME_DAY, fixedFeedback: OWN_RELEASE.fixedFeedback.slice(0, 1) },
        ],
      },
      /entries\[1\] .*fixed twice/,
    ],
    [{ entries: {} }, /entries is not a list of release entries/],
    [
      { entries: [], history: [] },
      /has "history" beside "entries" and "texts"/,
    ],
    [
      { texts: { "1.0.0": { heading: "x" } } },
      /1\.0\.0: "heading" is not a release note field/,
    ],
  ])
    assert.throws(
      () => packTexts(sandbox(t, file).load()),
      (error) =>
        error instanceof OrganizationPackError &&
        error.field === "product.releaseNotes" &&
        problem.test(error.message),
      problem.source,
    );
});

test("a pack entry worded with internals fails the core's release note rules", async (t) => {
  const { RELEASE_NOTES, releaseTime } = await sandbox(t, {
    entries: [
      {
        ...OWN_RELEASE,
        changes: [{ type: "fixed", text: "Fixed DG-460 in release-notes.ts." }],
      },
    ],
  }).import("src/settings/release-notes.ts");
  // The loader takes it (its shape is right); the Settings test's rules flag it.
  assert.equal(
    RELEASE_NOTES.find((note) => note.version)?.version,
    OWN_RELEASE.version,
  );
  assert.throws(
    () => assertReleaseNotes(RELEASE_NOTES, releaseTime),
    new RegExp(OWN_RELEASE.version.replaceAll(".", "\\.")),
  );
  // A release name whose day is not the entry's date: flagged.
  const late = await sandbox(t, {
    entries: [{ ...SAME_DAY, version: "1.261119.10000" }],
  }).import("src/settings/release-notes.ts");
  assert.throws(() => assertReleaseNotes(late.RELEASE_NOTES, late.releaseTime));
});

test("the first start of a release marks its pack entry's fixed feedback fixed (DG-309)", async (t) => {
  const engine = await sandbox(t, ENTRIES_FILE).import(
    "src/settings/release-notes.ts",
  );
  const announced = [];
  const composed = composeManagedServices({
    services: { identity: configInput, cursorKeys: `k1:${"A".repeat(43)}` },
    releaseVersion: OWN_RELEASE.version,
    logger: () => {},
    seams: {
      store: {
        ready: async () => true,
        read: async () => {
          throw new Error("not used");
        },
        transaction: async () => {
          throw new Error("not used");
        },
        close: async () => {},
      },
      // The content engine's release notes, built with the pack (DG-460).
      loadEngine: async () => engine,
      // The feedback services, recording what the first start marks fixed; the routes'
      // methods are never called here.
      createFeedbackServices: () => ({
        ...Object.fromEntries(
          [
            "submit",
            "mine",
            "screenshot",
            "adminList",
            "resend",
            "getSettings",
            "saveSettings",
            "testSettings",
            "fixNotices",
            "sendFixNotices",
          ].map((name) => [
            name,
            async () => {
              throw new Error("not used");
            },
          ]),
        ),
        announceRelease: async (input) => {
          announced.push(input);
          return { marked: input.ids.length, notified: input.ids.length };
        },
      }),
    },
  });
  t.after(() => composed.close());
  assert.deepEqual(await composed.announceFeedbackFixes(), {
    marked: 2,
    notified: 2,
  });
  assert.deepEqual(announced, [
    {
      version: OWN_RELEASE.version,
      ids: OWN_RELEASE.fixedFeedback.map((item) => item.feedbackId),
    },
  ]);
});

test("Settings → About Atlas lists a pack entry, marks it current and folds its fixed feedback", async (t) => {
  const storage = new Map();
  globalThis.localStorage ??= {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  globalThis.window ??= {
    location: {
      hash: "#settings",
      pathname: "/",
      search: "",
      origin: configInput.origin,
    },
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }),
    localStorage: globalThis.localStorage,
  };
  const { AboutTab } = await sandbox(t, ENTRIES_FILE).import(
    "src/settings/about-tab.tsx",
  );
  const html = renderToStaticMarkup(
    h(AboutTab, { release: { version: OWN_RELEASE.version, commit: null } }),
  );
  const entries = [...html.matchAll(/<li[^>]*data-release="([^"]+)"[^>]*>/g)];
  const drafts = (await core(t)).filter((note) => !note.version);
  assert.deepEqual(
    entries.slice(0, drafts.length).map((entry) => entry[1]),
    drafts.map(() => "next"),
  );
  const current = entries.filter((entry) =>
    /aria-current="step"/.test(entry[0]),
  );
  assert.equal(current.length, 1);
  assert.equal(current[0][1], OWN_RELEASE.version);
  assert.equal(entries[drafts.length]?.[1], OWN_RELEASE.version);
  assert.match(html, />Stories and a faster Atlas</);
  assert.match(html, />Our own words for this release</);
  assert.match(html, /Fixed from your feedback \(2\)<\/button>/);
});
