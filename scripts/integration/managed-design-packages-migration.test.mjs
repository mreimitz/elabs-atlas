import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import YAML from "yaml";
import {
  appendStored,
  packageWorld,
  publishStored,
  stored,
  themeText as worldTheme,
} from "./design-packages-fixture.mjs";
import { NAME, templateWorld } from "./template-versions-fixture.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import {
  clearDesignResolutionCache,
  presentResolution,
  resolvePublications,
} from "../../server/managed/design-resolution.mjs";
import {
  backfillDesignPackages,
  designPackagesWaiting,
} from "../../server/managed/design-package-backfill.mjs";
import { presentationStylesheet } from "../../server/managed/story-render.mjs";

/**
 * DG-547 P5 (RS-41 theme package build plan, commit 1) on PostgreSQL: the theme package
 * migration (138) and its backfill change nothing anyone sees.
 *
 * A tenant at the current schema holds a theme (1.0.0, then a 1.1.0 minor), a story design
 * that names it (1.0.0, then a 2.0.0 major), a document design that pins the theme's 1.0.0, and
 * content on each: a story following the design and held back on 1.x by its approval, one
 * pinning `template-version: 1.0.0`, one pinning it published without approval records (as
 * older code left it: as approved it shows the design's own approved theme), one approved on
 * 2.0.0, and a document following the document design. No package exists yet, so the resolver takes its legacy path: that is what
 * this content resolved to before migration 138 (the migration only adds tables, rollback mark
 * `add-only`, and with no package rows the resolver reads nothing new).
 *
 * For every content publication, in the live and as-approved views, the resolved design and
 * theme (name, version, publication), the effective theme and the problems, and the SHA-256 of
 * the rendered page per scheme (the content root's `data-atlas-theme` and inline custom
 * properties for light and dark, `emitThemeRoot`, plus the design's own stylesheet for a story
 * and its manifest for a document) are recorded, the backfill runs, and everything is compared:
 * identical. Then:
 * - a second backfill publishes nothing and nothing waits;
 * - an orphan (a story design version published without a package version, as older code during
 *   a rollback window would) makes the backfill wait again and is appended as the
 *   package's next version; content following the design reaches it, pinned and held content
 *   keeps what it had;
 * - a member is no longer proposed on its own, and a story approved after the backfill records
 *   the package version it resolved through (content_package_publications).
 *
 * The second test is the migrated pair the backfill must not change (lead decision 2026-12-07):
 * designs approved on theme 1.x beside a theme whose current publication is already 2.x.
 */
const THEME = YAML.parse(
  readFileSync(
    new URL(
      "../../tests/fixtures/design/corporate.theme.yaml",
      import.meta.url,
    ),
    "utf8",
  ),
);
const PAPER = readFileSync(
  new URL(
    "../../tests/fixtures/design/whitepaper.document-design.yaml",
    import.meta.url,
  ),
  "utf8",
);
const themeText = (version, accent) =>
  YAML.stringify({ ...THEME, version, brand: { ...THEME.brand, accent } });
const everyone = async () => true;
const sha = (value) => createHash("sha256").update(value).digest("hex");
/** The rendered page of a resolution in `scheme`: the content root, then the design's look. */
function page(resolution, scheme) {
  const root = presentResolution(resolution).root;
  const manifest = resolution.design?.manifest ?? null;
  const look =
    resolution.design?.kind === "story-template" && manifest
      ? presentationStylesheet(manifest)
      : JSON.stringify(manifest);
  return `<div data-atlas-theme="${root.attributes["data-atlas-theme"]}" style="${root[scheme].style}">\n<style>${look}</style></div>`;
}

/** What a reader sees of a resolution: the layers, the effective theme and both pages. */
function seen(resolution) {
  const layer = (l) =>
    l
      ? { name: l.name, version: l.version, publicationId: l.publicationId }
      : null;
  return {
    design: layer(resolution.design),
    theme: layer(resolution.theme),
    effective: resolution.effective,
    problems: resolution.problems.map((p) => p.code),
    light: sha(page(resolution, "light")),
    dark: sha(page(resolution, "dark")),
  };
}

test("P5: the theme package backfill changes no resolution and no rendered page, light and dark, live and as approved", async (t) => {
  const w = await templateWorld(t);
  const { owner, author, brand, store, db } = w;
  const admin = await w.employee("Admin", [w.adminGroup]);

  // The theme, 1.0.0.
  const theme = await store.transaction((tx) =>
    stored(
      tx,
      owner.actor,
      brand.id,
      "theme",
      "Corporate",
      themeText("1.0.0", "#009845"),
    ),
  );
  await store.transaction((tx) => publishStored(tx, owner.actor, theme.id));
  // The document design (pins the theme's 1.0.0) and a document following it.
  const paper = await store.transaction((tx) =>
    stored(tx, owner.actor, brand.id, "document-design", "Whitepaper", PAPER),
  );
  await store.transaction((tx) => publishStored(tx, owner.actor, paper.id));
  const doc = await store.transaction((tx) =>
    stored(
      tx,
      owner.actor,
      brand.id,
      "doc",
      "Paper",
      "---\ntitle: Paper\ndesign: whitepaper\n---\n\n# Paper\n",
    ),
  );
  const docPublication = await store.transaction((tx) =>
    publishStored(tx, owner.actor, doc.id),
  );

  // The story design 1.0.0, a following story and a pinned one, approved.
  const template = await w.createTemplate(
    author,
    "House brand",
    w.manifest("1.0.0", (m) => {
      m.theme = "corporate";
    }),
  );
  assert.equal((await w.publish(template.id)).status, 201);
  const approveStory = async (title, options) => {
    const story = await w.presentation(
      author,
      brand.id,
      title,
      w.deck(title, options),
    );
    const approved = await w.approve(owner, await w.propose(author, story.id));
    assert.equal(approved.status, 201, approved.body);
    return story;
  };
  const held = await approveStory("Held");
  const pinned = await approveStory("Pinned", { pin: "1.0.0" });
  // A pinned story published without any approval record.
  const unrecorded = await w.presentation(
    author,
    brand.id,
    "Unrecorded",
    w.deck("Unrecorded", { pin: "1.0.0" }),
  );
  // (A publication's author is its revision's author: check_publication_content.)
  const unrecordedPublication = await store.transaction((tx) =>
    publishStored(tx, author.actor, unrecorded.id),
  );

  // The theme minor (accent changed) and the story design major.
  await store.transaction((tx) =>
    appendStored(tx, owner.actor, theme.id, themeText("1.1.0", "#123456")),
  );
  await store.transaction((tx) => publishStored(tx, owner.actor, theme.id));
  const major = await w.publish(
    template.id,
    w.manifest("2.0.0", (m) => {
      m.theme = "corporate";
    }),
  );
  assert.equal(major.status, 201, major.body);
  const current = await approveStory("Current");

  const subjects = {
    held: (await w.record(held.id)).publicationId,
    pinned: (await w.record(pinned.id)).publicationId,
    unrecorded: unrecordedPublication.id,
    current: (await w.record(current.id)).publicationId,
    document: docPublication.id,
  };
  const snapshot = async () => {
    const out = {};
    for (const view of ["live", "as-approved"]) {
      clearDesignResolutionCache();
      const resolved = await store.read((tx) =>
        resolvePublications(tx, {
          publicationIds: Object.values(subjects),
          view,
          readable: everyone,
          tenantId,
        }),
      );
      for (const [key, id] of Object.entries(subjects)) {
        const r = resolved.get(id);
        assert.ok(r, `${key} resolves in the ${view} view`);
        out[`${key} ${view}`] = seen(r);
      }
    }
    return out;
  };
  const before = await snapshot();
  // The fixture reaches every case the package must keep: held back, pinned, current, a
  // design that pins its theme, and the theme minor reaching what follows it.
  assert.equal(before["held live"].design.version, "1.0.0");
  assert.equal(before["pinned live"].design.version, "1.0.0");
  assert.equal(before["current live"].design.version, "2.0.0");
  assert.equal(before["current live"].theme.version, "1.1.0");
  assert.equal(before["held as-approved"].theme.version, "1.0.0");
  // Pinned with no approval record: as approved, the design's own approved theme (1.0.0);
  // live, the theme it follows (1.1.0), which the backfill freezes into its package version.
  assert.equal(before["unrecorded as-approved"].design.version, "1.0.0");
  assert.equal(before["unrecorded as-approved"].theme.version, "1.0.0");
  assert.equal(before["unrecorded live"].theme.version, "1.1.0");
  assert.equal(before["document live"].design.version, "1.0.0");
  assert.equal(before["document live"].theme.version, "1.0.0");
  assert.notEqual(before["current live"].light, before["current live"].dark);
  // The theme minor changes the page: held content as approved (theme 1.0.0) and current
  // content live (theme 1.1.0) differ. (Held and current live both follow theme 1.1.0, and the
  // story design major changes no stylesheet, so those two pages agree.)
  assert.notEqual(
    before["held as-approved"].light,
    before["current live"].light,
  );
  for (const [key, value] of Object.entries(before))
    assert.deepEqual(value.problems, [], key);

  // No package yet: the backfill waits, then publishes the history and 1.0.0.
  assert.equal(await store.read((tx) => designPackagesWaiting(tx)), true);
  const logged = [];
  const backfill = () =>
    backfillDesignPackages({
      store,
      tenantId,
      directory: w.directory,
      administratorEvidence: w.administratorEvidence,
      actor: admin.actor,
      logger: (entry) => logged.push(entry),
    });
  const first = await backfill();
  assert.equal(first.complete, true, JSON.stringify(logged));
  const versions = async () =>
    (
      await db.query(
        "SELECT convert_from(r.source_bytes,'UTF8') AS text FROM publications p JOIN documents d ON d.id=p.document_id JOIN revisions r ON r.id=p.revision_id WHERE d.kind='design-package' ORDER BY p.created_at,p.id",
      )
    ).rows.map((row) => YAML.parse(row.text).version);
  const afterFirst = await versions();
  assert.equal(first.published, afterFirst.length);
  assert.equal(afterFirst.at(-1), "1.0.0");
  assert.ok(afterFirst.length >= 2, `history and a release: ${afterFirst}`);
  for (const v of afterFirst.slice(0, -1))
    assert.match(v, /^1\.0\.0-pinned\.\d+$/);
  const packageDocs = (
    await db.query(
      "SELECT d.id,f.slot FROM documents d JOIN folders f ON f.id=d.folder_id WHERE d.kind='design-package'",
    )
  ).rows;
  assert.deepEqual(
    packageDocs.map((row) => row.slot),
    ["design-themes"],
  );
  const members = (
    await db.query(
      "SELECT kind,name FROM design_package_memberships ORDER BY kind,name",
    )
  ).rows.map((row) => `${row.kind}:${row.name}`);
  assert.deepEqual(members, [
    "document-design:whitepaper",
    `story-template:${NAME}`,
    "theme:corporate",
  ]);

  // P5: identical, live and as approved, light and dark.
  assert.deepEqual(await snapshot(), before);

  // A second pass has nothing to do.
  assert.equal(await store.read((tx) => designPackagesWaiting(tx)), false);
  const second = await backfill();
  assert.equal(second.published, 0);
  assert.deepEqual(await versions(), afterFirst);
  assert.deepEqual(await snapshot(), before);

  // An orphan: the story design's 2.1.0 published without a package version.
  await w.save(
    author,
    template.id,
    w.manifest("2.1.0", (m) => {
      m.theme = "corporate";
    }),
  );
  await store.transaction((tx) => publishStored(tx, author.actor, template.id));
  assert.equal(await store.read((tx) => designPackagesWaiting(tx)), true);
  const third = await backfill();
  assert.equal(third.published, 1);
  assert.deepEqual(await versions(), [...afterFirst, "1.1.0"]);
  assert.equal(await store.read((tx) => designPackagesWaiting(tx)), false);
  const orphaned = await snapshot();
  assert.equal(orphaned["current live"].design.version, "2.1.0");
  assert.equal(orphaned["current as-approved"].design.version, "2.0.0");
  for (const key of [
    "held live",
    "held as-approved",
    "pinned live",
    "pinned as-approved",
    "unrecorded live",
    "unrecorded as-approved",
    "document live",
    "document as-approved",
  ])
    assert.deepEqual(orphaned[key], before[key], key);

  // The design is not proposed on its own any more; a second orphan is the next version.
  await w.save(
    author,
    template.id,
    w.manifest("2.2.0", (m) => {
      m.theme = "corporate";
    }),
  );
  await assert.rejects(w.propose(author, template.id), (error) => {
    assert.equal(error.code, "conflict");
    assert.equal(error.rule, "design-package-member");
    return true;
  });
  await store.transaction((tx) => publishStored(tx, author.actor, template.id));
  assert.equal((await backfill()).published, 1);
  assert.deepEqual(await versions(), [...afterFirst, "1.1.0", "1.2.0"]);
  assert.equal(await store.read((tx) => designPackagesWaiting(tx)), false);

  // A story approved now records the package version it resolved through.
  const late = await approveStory("Late");
  const latePublication = (await w.record(late.id)).publicationId;
  const recorded = (
    await db.query(
      "SELECT name,version,pinned FROM content_package_publications WHERE publication_id=$1",
      [latePublication],
    )
  ).rows;
  assert.deepEqual(
    recorded.map((r) => [r.name, r.version, r.pinned]),
    [["corporate", "1.2.0", false]],
  );
  const lateView = (
    await store.read((tx) =>
      resolvePublications(tx, {
        publicationIds: [latePublication],
        view: "as-approved",
        readable: everyone,
        tenantId,
      }),
    )
  ).get(latePublication);
  assert.equal(lateView.design.version, "2.2.0");
  assert.equal(lateView.theme.version, "1.1.0");
});

test("P5: designs approved on theme 1.x beside a theme 2.x keep drawing 1.x through the backfill and a patch", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, paula, ids } = d;
  const approved = await d.story("Approved");
  const paper = await d.paper("Paper");
  // The theme's major, published while every design was approved on 1.4.0.
  await w.store.transaction(async (tx) => {
    await appendStored(
      tx,
      paula.actor,
      ids.theme,
      worldTheme("2.0.0", "#123456"),
    );
    await publishStored(tx, paula.actor, ids.theme);
  });
  // A story no approval ever recorded.
  const unrecorded = await w.store.transaction(async (tx) => {
    const doc = await stored(
      tx,
      w.author.actor,
      w.brand.id,
      "story",
      "Unrecorded",
      d.storyText("Unrecorded"),
    );
    await publishStored(tx, w.author.actor, doc.id);
    return doc.id;
  });
  const snapshot = async () => {
    const out = {};
    for (const [key, id] of Object.entries({ approved, paper, unrecorded }))
      for (const view of ["live", "as-approved"])
        out[`${key} ${view}`] = seen(await d.view(id, view));
    return out;
  };
  const before = await snapshot();
  for (const [key, value] of Object.entries(before))
    assert.equal(value.theme.version, "1.4.0", key);

  assert.equal((await d.backfill()).complete, true, JSON.stringify(d.logged));
  const texts = (await d.packageTexts()).map((source) => YAML.parse(source));
  assert.deepEqual(
    [texts.at(-1).version, texts.at(-1)["theme-version"]],
    ["1.0.0", "2.0.0"],
    "the release pairs the current publications",
  );
  clearDesignResolutionCache();
  assert.deepEqual(await snapshot(), before);

  // Approved after the backfill: the package is recorded, the theme stays the design's.
  const later = await d.story("Later");
  assert.deepEqual(await d.versions(later), ["1.0.0", "2.1.0", "1.4.0"]);
  // A patch of the design in the same package major does not bring the theme major either.
  const { p } = await d.propose(
    paula,
    {
      house: d.houseText("2.1.0", (m) => {
        m.description = "Clearer words.";
      }),
    },
    "1.0.1",
  );
  d.published(await w.approve(erin, p));
  for (const id of [approved, unrecorded, later])
    assert.deepEqual(await d.versions(id), ["1.0.1", "2.1.1", "1.4.0"]);
  const after = await snapshot();
  for (const key of ["approved as-approved", "paper as-approved"])
    assert.deepEqual(after[key], before[key], key);
  assert.deepEqual(after["paper live"], before["paper live"]);
});
