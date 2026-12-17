// DG-547: a resolution decides `publication.read` only for the versions its answer rests on
// (server/managed/design-decisions.mjs), because one decision reads that version's whole chain of
// revisions: deciding every version made a design released about twenty times unreadable for
// everyone. These tests hold the answers to the rule before it, every reachable version decided
// first, over generated histories, and the number of decisions to the number of links.
import assert from "node:assert/strict";
import { test } from "node:test";
import YAML from "yaml";
import { createDecisions } from "../../server/managed/design-decisions.mjs";
import { packageText } from "../../server/managed/design-packages.mjs";
import {
  effectivePair,
  followerIndex,
  resolveSubject,
  withProposedDesigns,
} from "../../server/managed/design-resolution.mjs";
import {
  approvedVersionFor,
  resolveTemplate,
} from "../../server/managed/story-templates.mjs";
import {
  createDesignIndex,
  effectiveManifest,
  selectPackageVersion,
  selectPublication,
} from "../../src/spec/theme-resolution.mjs";
import {
  decidedFirst,
  generatedWorld,
  NAME_KEY,
  nextVersion,
  withFirstMajors,
} from "./helpers/design-worlds.mjs";
import { sampleDesign } from "./helpers/presentation-brand.mjs";

const WORLDS = 500;
/** Fewer where each world parses its designs. */
const PARSED_WORLDS = 150;
const VIEWS = ["live", "as-approved"];

/** A reader of everything but `unreadable`; `decided` lists each decision asked for. */
function reader(unreadable = new Set()) {
  const decided = [];
  const readable = async ({ publicationId }) => {
    decided.push(publicationId);
    return !unreadable.has(publicationId);
  };
  return { readable, decided };
}

/** The manifest of package entry `p` (one theme at most, as a package has). */
function packageManifest(p) {
  const theme = p.members.find((m) => m.kind === "theme");
  const map = (kind) =>
    Object.fromEntries(
      p.members.filter((m) => m.kind === kind).map((m) => [m.name, m.version]),
    );
  return {
    package: p.name,
    version: p.version,
    ...(theme ? { theme: theme.name, "theme-version": theme.version } : {}),
    "story-designs": map("story-template"),
    "document-designs": map("document-design"),
  };
}

/** What a set of results exercised, so a generator that stopped reaching a case is noticed. */
function tally(seen, result) {
  const add = (what) => seen.set(what, (seen.get(what) ?? 0) + 1);
  for (const p of result.problems) add(p.code);
  for (const layer of result.chain) {
    add(`${layer.layer} ${layer.rule}`);
    if (layer.heldBack) add(`${layer.layer} held back`);
  }
  if (result.package) add(`package ${result.package.rule}`);
  if (result.package?.heldBack) add("package held back");
}

test("late decisions answer exactly what deciding every version first answers, and ask for no other version", async () => {
  const seen = new Map();
  let late = 0;
  let first = 0;
  for (let seed = 1; seed <= WORLDS; seed++) {
    const world = generatedWorld(seed);
    const { designs, unreadable } = world;
    // Subjects of one request share its decisions, which can hide one that a subject alone
    // would miss, so every other world resolves each subject by itself.
    const requests =
      seed % 2 ? world.subjects.map((s) => [s]) : [world.subjects];
    for (const [view, subjects] of VIEWS.flatMap((v) =>
      requests.map((r) => [v, r]),
    )) {
      const { readable, decided } = reader(unreadable);
      const loaded = await followerIndex({}, designs, { readable, subjects });
      const before = decidedFirst(designs, subjects, unreadable);
      assert.deepEqual(loaded.defaults, before.defaults, `seed ${seed}`);
      for (const [i, subject] of subjects.entries()) {
        const found = await resolveSubject(subject, loaded, { view });
        assert.deepEqual(
          found,
          await resolveSubject(subject, before, { view }),
          `seed ${seed}, ${view}, subject ${i} ${JSON.stringify(subject)}`,
        );
        tally(seen, found);
        // Nothing the answer names is undecided or unreadable.
        for (const id of [
          ...found.chain
            .filter((l) => l.rule !== "own" && l.publicationId)
            .map((l) => l.publicationId),
          ...(found.package ? [found.package.publicationId] : []),
        ])
          assert.ok(
            decided.includes(id) && !unreadable.has(id),
            `seed ${seed}: ${id}`,
          );
      }
      assert.equal(new Set(decided).size, decided.length, "each decided once");
      assert.deepEqual(
        decided.filter((id) => !before.decided.has(id)),
        [],
        `seed ${seed}: only versions the rule before decided too`,
      );
      late += decided.length;
      first += before.decided.size;
    }
  }
  for (const what of [
    "design pin",
    "design as-approved",
    "design same-major",
    "design latest",
    "design own",
    "design held back",
    "design-not-found",
    "design-version-not-found",
    "theme pin",
    "theme as-approved",
    "theme same-major",
    "theme latest",
    "theme held back",
    "theme-not-found",
    "theme-version-not-found",
    "theme-too-deep",
    "parent same-major",
    "parent held back",
    "package pin",
    "package as-approved",
    "package same-major",
    "package latest",
    "package held back",
    "package-version-not-found",
  ])
    assert.ok((seen.get(what) ?? 0) >= 20, `${what}: ${seen.get(what) ?? 0}`);
  assert.ok(late < first, `${late} decisions, ${first} before`);
});

test("a design approval compares the same two manifests as deciding every version first", async () => {
  let compared = 0;
  for (let seed = 1; seed <= WORLDS; seed++) {
    const { designs, unreadable, random } = generatedWorld(seed);
    const own = random.pick(designs.entries.filter((e) => e.current));
    const manifest = {
      ...own.manifest,
      version: nextVersion(random, own.version),
    };
    // Every other time the package proposes another design with it, and its own next version.
    const other = designs.entries.find(
      (e) => e.current && e.documentId !== own.documentId,
    );
    const release = designs.packages.find((p) => p.current);
    const together = random.chance(0.5) && other && release;
    const proposed = together
      ? [
          {
            kind: other.kind,
            documentId: other.documentId,
            manifest: {
              ...other.manifest,
              version: nextVersion(random, other.version),
            },
          },
        ]
      : [];
    const packageVersion = together
      ? {
          documentId: release.documentId,
          manifest: packageManifest({
            ...release,
            version: nextVersion(random, release.version),
          }),
        }
      : null;
    const subjects = [
      { kind: own.kind, data: own.manifest },
      { kind: own.kind, data: manifest },
    ];
    const { readable, decided } = reader(unreadable);
    const found = await effectivePair(
      {},
      {
        kind: own.kind,
        documentId: own.documentId,
        manifest,
        readable,
        proposed,
        packageVersion,
        designs,
      },
    );
    const loaded = decidedFirst(designs, subjects, unreadable);
    const ahead = together
      ? decidedFirst(
          withProposedDesigns(designs, proposed, packageVersion),
          subjects,
          unreadable,
        )
      : loaded;
    const packaged =
      own.kind !== "theme" &&
      loaded.packages.some(
        (p) =>
          !p.version.includes("-") &&
          p.members.some((m) => m.publicationId === own.publicationId),
      );
    const drawn = async (index, data, view, publicationId) =>
      effectiveManifest(
        own.kind,
        data,
        (
          await resolveSubject(
            { kind: own.kind, data, records: own.records, publicationId },
            index,
            { view },
          )
        ).effective,
      );
    assert.deepEqual(
      [found.previous, found.next],
      [
        await drawn(
          loaded,
          own.manifest,
          packaged ? "live" : "as-approved",
          packaged ? own.publicationId : null,
        ),
        await drawn(ahead, manifest, "live", null),
      ],
      `seed ${seed}`,
    );
    const before = new Set([...loaded.decided, ...ahead.decided]);
    assert.deepEqual(
      decided.filter((id) => !before.has(id)),
      [],
      `seed ${seed}`,
    );
    if (packaged) compared += 1;
  }
  assert.ok(compared >= 50, `${compared} designs their package published`);
});

/** A store of story designs and theme packages; one stored text per name and version. */
const templateTexts = new Map();
const sample = await sampleDesign();
function templateStore(designs) {
  const revisionOf = (entry) => {
    const id = `template ${entry.name} ${entry.version}`;
    if (!templateTexts.has(id))
      templateTexts.set(
        id,
        YAML.stringify({
          ...sample,
          template: entry.name,
          version: entry.version,
        }),
      );
    return id;
  };
  return {
    presentationTemplates: {
      publications: async () =>
        designs.entries
          .filter((e) => e.kind === "story-template")
          .map(({ publicationId, documentId, createdAt, ...e }) => ({
            publicationId,
            documentId,
            createdAt,
            revisionId: revisionOf(e),
          })),
      revisionText: async (id) => ({ text: templateTexts.get(id) }),
    },
    designRecords: {
      packagePublications: async () =>
        designs.packages.map((p) => ({
          ...p,
          text: packageText(packageManifest(p)),
          members: p.members.map((m) => ({
            ...m,
            memberPublicationId: m.publicationId,
            memberDocumentId: m.documentId,
          })),
        })),
    },
  };
}

test("a story's template resolves exactly as when every package version is decided first", async () => {
  let packaged = 0;
  let passedOver = 0;
  for (let seed = 1; seed <= PARSED_WORLDS; seed++) {
    const { designs, subjects, unreadable } = generatedWorld(seed);
    const tx = templateStore(designs);
    for (const { data, records } of subjects.filter(
      (s) => s.kind === "story" && s.data.template,
    )) {
      const name = data.template;
      const version = data["template-version"] ?? null;
      const packageVersion = data["package-version"] ?? null;
      const approved = records?.template
        ? { ...records.template, package: records.package }
        : null;
      const { readable, decided } = reader(unreadable);
      const found = await resolveTemplate(tx, {
        name,
        version,
        packageVersion,
        approved,
        readable,
      });
      // The rule before: the package the newest version names (readable or not), every one of its
      // versions decided, then the template's own versions, best first.
      const may = (e) => !unreadable.has(e.publicationId);
      const pool = designs.entries.filter(
        (e) => e.kind === "story-template" && e.name === name,
      );
      const inPackage = designs.packages
        .filter((p) =>
          p.members.some((m) => m.kind === "story-template" && m.name === name),
        )
        .at(-1)?.name;
      const versions = designs.packages.filter((p) => p.name === inPackage);
      const step = selectPackageVersion(
        createDesignIndex({ packages: versions.filter(may) }),
        {
          kind: "story-template",
          name,
          pin: version,
          packagePin: packageVersion,
        },
        {
          design: approvedVersionFor(approved, name),
          package: approved?.package ?? null,
        },
      );
      const member =
        pool.find(
          (e) => e.publicationId === step?.member?.publicationId && may(e),
        ) ?? null;
      const expected =
        member ??
        selectPublication(pool.filter(may), {
          pin: version,
          approved: approvedVersionFor(approved, name),
        }).publication;
      const at = `seed ${seed} ${JSON.stringify({ data, records })}`;
      assert.equal(
        found?.publicationId ?? null,
        expected?.publicationId ?? null,
        at,
      );
      assert.deepEqual(
        found?.package ?? null,
        member
          ? {
              name: step.name,
              version: step.version,
              publicationId: step.publicationId,
              rule: step.rule,
            }
          : null,
        at,
      );
      assert.equal(new Set(decided).size, decided.length, "each decided once");
      const before = [...versions, ...pool].map((e) => e.publicationId);
      assert.ok(
        decided.every((id) => before.includes(id)),
        at,
      );
      if (found)
        assert.ok(
          decided.includes(found.publicationId) &&
            (!member || decided.includes(step.publicationId)),
          at,
        );
      if (member) packaged += 1;
      if (decided.some((id) => unreadable.has(id))) passedOver += 1;
    }
  }
  assert.ok(packaged >= 50, `${packaged} through a package`);
  assert.ok(passedOver >= 50, `${passedOver} past an unreadable version`);
});

let clock = 0;
const at = () => new Date(Date.UTC(2026, 0, 1, 0, 0, clock++)).toISOString();
/** A design publication written out, each a second after the one before. */
const entry = (kind, name, version, approvedTheme = null) => ({
  publicationId: `${name}-${version}`,
  documentId: name,
  kind,
  createdAt: at(),
  name,
  version,
  manifest: {
    [NAME_KEY[kind]]: name,
    version,
    ...(kind === "theme" ? {} : { theme: "t-a" }),
  },
  records: null,
  approved: approvedTheme ? { theme: approvedTheme } : {},
});

/**
 * The versions an answer does not name but that would change it. The generated histories reach
 * these cases rarely, so each is written out: `hidden` may not be read, and an answer that did not
 * decide it would be another one.
 */
test("an unreadable version that only steers the answer is decided too", async () => {
  const release = (version, members, documentId = "p-a") => ({
    publicationId: `${documentId}-${version}`,
    documentId,
    createdAt: at(),
    name: "p-a",
    version,
    members,
  });
  const theme = (version) => entry("theme", "t-a", version);
  const deck = (version, approvedTheme) =>
    entry("story-template", "s-a", version, approvedTheme);
  const story = (records = null) => ({
    kind: "story",
    data: { template: "s-a" },
    records,
  });
  const own = (e) => ({
    kind: e.kind,
    data: e.manifest,
    records: null,
    publicationId: e.publicationId,
  });
  const themeVersion = (found) => found.theme.version;
  const [t1, t11, t12, t2] = ["1.0.0", "1.1.0", "1.2.0", "2.0.0"].map(theme);
  const [s1, s11] = ["1.0.0", "1.1.0"].map((v) => deck(v));
  const held = deck("1.0.0", "1.0.0");
  const cases = {
    "the first release of a second package of the same name": {
      entries: [t1, t2, held],
      packages: [
        release("1.0.0", [t1, held]),
        release("2.0.0", [t2, held], "p-b"),
      ],
      hidden: "p-a-1.0.0",
      subject: story(),
      // 2.0.0 is then the first major, which keeps a design on its theme's major.
      answer: themeVersion,
      expected: "1.0.0",
    },
    "a later major that is not the newest package version": {
      entries: [t1, s1],
      packages: [
        release("1.0.0", [t1, s1]),
        release("2.0.0", [t1, s1]),
        release("2.1.0-h.1", [t1, s1]),
      ],
      hidden: "p-a-2.0.0",
      subject: story({ package: { name: "p-a", version: "1.0.0" } }),
      answer: (found) => found.package.heldBack,
      expected: null,
    },
    "the highest release that froze a design's older version": {
      entries: [t1, t11, t12, s1, s11],
      packages: [
        release("1.0.0", [t1, s1]),
        release("1.1.0", [t11, s1]),
        release("1.2.0", [t12, s11]),
      ],
      hidden: "p-a-1.1.0",
      subject: own(s1),
      answer: themeVersion,
      expected: "1.0.0",
    },
    "the historic version that alone froze a design's older version": {
      entries: [t1, t11, t12, s1, s11],
      packages: [
        release("1.0.0-pinned.1", [t1, s1]),
        release("1.1.0", [t11, s11]),
      ],
      hidden: "p-a-1.0.0-pinned.1",
      subject: own(s1),
      answer: themeVersion,
      expected: "1.1.0",
    },
  };
  for (const [what, c] of Object.entries(cases)) {
    const designs = {
      entries: c.entries,
      current: new Map(),
      chosen: {},
      packages: withFirstMajors(c.packages),
    };
    const answers = async (unreadable) => {
      const { readable, decided } = reader(unreadable);
      const subjects = [c.subject];
      const loaded = await followerIndex({}, designs, { readable, subjects });
      const found = await resolveSubject(c.subject, loaded);
      assert.deepEqual(
        found,
        await resolveSubject(
          c.subject,
          decidedFirst(designs, subjects, unreadable),
        ),
        what,
      );
      return { value: c.answer(found), decided };
    };
    const { value, decided } = await answers(new Set([c.hidden]));
    assert.equal(value, c.expected, what);
    assert.ok(decided.includes(c.hidden), what);
    const open = await answers(new Set());
    assert.notEqual(open.value, c.expected, `${what}: it changes the answer`);
  }
});

test("a subject resolves the same alone and after another that uses a tied version", async () => {
  // Equal in value, spelled differently: which one is followed depends on the order of the list.
  const tied = ["1.0.0-1", "1.0.0-01"];
  const versions = tied.map((version) =>
    entry("story-template", "s-a", version),
  );
  const follower = { kind: "story", data: { template: "s-a" }, records: null };
  const pins = tied.map((version) => ({
    ...follower,
    data: { template: "s-a", "template-version": version },
  }));
  for (const entries of [versions, [...versions].reverse()]) {
    const designs = { entries, current: new Map(), chosen: {}, packages: [] };
    /** The version each of `subjects` uses, resolved in that order over one shared index. */
    const used = async (unreadable, ...subjects) => {
      const { readable } = reader(new Set(unreadable));
      const loaded = await followerIndex({}, designs, { readable, subjects });
      const out = [];
      for (const subject of subjects)
        out.push((await resolveSubject(subject, loaded)).design?.version);
      return out;
    };
    const [alone] = await used([], follower);
    assert.ok(tied.includes(alone));
    for (const order of [pins, [...pins].reverse(), [pins[0]], [pins[1]]]) {
      const wanted = order.map((pin) => pin.data["template-version"]);
      assert.deepEqual(await used([], ...order, follower), [...wanted, alone]);
    }
    // Without the one it follows, the other, whatever was resolved before.
    const other = tied.find((version) => version !== alone);
    for (const order of [[], pins, [...pins].reverse()])
      assert.equal(
        (await used([`s-a-${alone}`], ...order, follower)).at(-1),
        other,
      );
  }
});

/** `releases` minor releases of one package: each a new theme and, every third, new designs. */
function releasedWorld(releases) {
  const entries = [];
  const packages = [];
  const current = new Map();
  let clock = 0;
  const at = () => new Date(Date.UTC(2026, 0, 1, 0, 0, clock++)).toISOString();
  const publish = (kind, name, version, extra, approvedTheme) => {
    const entry = {
      publicationId: `${name}-${version}`,
      documentId: name,
      kind,
      revisionId: `${name}-${version}-text`,
      createdAt: at(),
      current: true,
      name,
      version,
      manifest: { [NAME_KEY[kind]]: name, version, ...extra },
      records: approvedTheme
        ? { theme: { name: "t-a", version: approvedTheme } }
        : null,
      approved: approvedTheme ? { theme: approvedTheme } : {},
    };
    if (current.has(name)) current.get(name).current = false;
    current.set(name, entry);
    entries.push(entry);
    return entry;
  };
  let deck;
  let paper;
  for (let n = 0; n < releases; n++) {
    const version = `1.${n}.0`;
    const theme = publish("theme", "t-a", version, {});
    if (n === 0 || n % 3 === 1) {
      deck = publish(
        "story-template",
        "s-a",
        version,
        { theme: "t-a" },
        version,
      );
      paper = publish(
        "document-design",
        "d-a",
        version,
        { theme: "t-a" },
        version,
      );
    }
    for (const p of packages) p.current = false;
    packages.push({
      publicationId: `p-a-${version}`,
      documentId: "p-a",
      createdAt: at(),
      number: n + 1,
      current: true,
      name: "p-a",
      version,
      manifest: { package: "p-a", version },
      members: [theme, deck, paper].map((e) => ({
        kind: e.kind,
        name: e.name,
        version: e.version,
        publicationId: e.publicationId,
        documentId: e.documentId,
      })),
    });
  }
  return {
    entries,
    current,
    chosen: { theme: "t-a", "story-template": "s-a", "document-design": "d-a" },
    packages: withFirstMajors(packages),
  };
}

/** The decisions each question asks for after `releases` releases. */
async function decisionsAfter(releases) {
  const designs = releasedWorld(releases);
  const out = {};
  const count = async (what, ask) => {
    const { readable, decided } = reader();
    await ask(readable);
    out[what] = decided.length;
  };
  const approved = {
    template: { name: "s-a", version: "1.0.0" },
    theme: { name: "t-a", version: "1.0.0" },
    package: { name: "p-a", version: "1.0.0" },
  };
  const subjects = {
    "a story never approved": { kind: "story", data: { template: "s-a" } },
    "a story approved on the first release": {
      kind: "story",
      data: { template: "s-a" },
      records: approved,
    },
    "a story pinned to the first release": {
      kind: "story",
      data: { template: "s-a", "package-version": "1.0.0" },
    },
    "a document on the default design": { kind: "doc", data: {} },
    "a diagram approved on the first theme": {
      kind: "diagram",
      data: { theme: "t-a" },
      records: { theme: approved.theme },
    },
  };
  for (const [what, subject] of Object.entries(subjects))
    for (const view of VIEWS)
      await count(`${what}, ${view}`, async (readable) => {
        const loaded = await followerIndex({}, designs, {
          readable,
          subjects: [subject],
        });
        const { problems } = await resolveSubject(subject, loaded, { view });
        assert.deepEqual(problems, []);
      });
  await count("a story's template", async (readable) => {
    const found = await resolveTemplate(templateStore(designs), {
      name: "s-a",
      approved: { ...approved.template, package: approved.package },
      readable,
    });
    assert.equal(found.package.version, `1.${releases - 1}.0`);
  });
  const deck = designs.current.get("s-a");
  await count("a design approval", (readable) =>
    effectivePair(
      {},
      {
        kind: deck.kind,
        documentId: deck.documentId,
        manifest: { ...deck.manifest, version: "1.99.0" },
        readable,
        designs,
      },
    ),
  );
  return out;
}

test("30 releases of a theme and its package need no more decisions than 3", async () => {
  const few = await decisionsAfter(3);
  const many = await decisionsAfter(30);
  const grown = Object.keys(few)
    .filter((what) => many[what] > few[what])
    .map((what) => `${what}: ${few[what]} after 3, ${many[what]} after 30`);
  assert.deepEqual(grown, []);
});

test("an index that ignores what was excluded is refused, not asked for ever", async () => {
  const { readable } = reader(new Set(["hidden"]));
  await assert.rejects(
    createDecisions({}, readable).settle((used) => used.add("hidden")),
    { code: "unavailable" },
  );
});
