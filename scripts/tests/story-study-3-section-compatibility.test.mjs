import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { partStatus } from "../../server/managed/document-resolution.mjs";
import { DOCUMENT_BUDGETS } from "../../server/managed/document-references.mjs";
import { parsePresentation } from "../../server/managed/story-source.mjs";

// RS-26 study 3 (spike, not product code): what a consuming story does when the
// source of a shared section republishes with its exits changed, or its source
// is trashed or restricted. The prototype below compares the source's own two
// consecutive publications (alternative (a), checked at the source's approval,
// like checkTemplateApproval in story-templates.mjs), resolves a
// consumer's instance against the source's interface (what alternative (b)
// would do at the consumer's compile) and asks the shipped partStatus of
// document-resolution.mjs for the follow-model status of each case. The
// evidence and the decision are in
// planning/Research/RS-26-story-platform-investigations/notes/2026-11-06-study-3-section-compatibility.md.

const fixture = (name) =>
  readFileSync(
    new URL(`../../tests/fixtures/stories/${name}`, import.meta.url),
    "utf8",
  );
const LIBRARY = fixture("linked-section-library.md");
const HOST = fixture("linked-section-host.md");
const CYCLE = fixture("linked-section-cycle.md");
const V2 = {
  additive: fixture("compat/linked-section-library-v2-additive.md"),
  alias: fixture("compat/linked-section-library-v2-alias.md"),
  exitRemoved: fixture("compat/linked-section-library-v2-exit-removed.md"),
  renamed: fixture("compat/linked-section-library-v2-renamed.md"),
};

const storyOf = (text) =>
  parsePresentation(text).frontMatter?.data?.story ?? {};

/** The interface of each owned section: its exits and the aliases it keeps for old exit names. */
function sectionInterfaces(text) {
  const out = new Map();
  for (const section of storyOf(text).sections ?? []) {
    if (section.link) continue;
    out.set(section.id, {
      exits: new Set(section.exits ?? []),
      aliases: new Map(Object.entries(section.exitAliases ?? {})),
    });
  }
  return out;
}

/**
 * Alternative (a): may `next` be published after `previous`? Reads only the source's own two
 * publications, never a consumer, so a refusal reveals nothing about who links the section.
 */
function checkSectionRepublish(previous, next) {
  const problems = [];
  if (previous === null) return { ok: true, problems };
  const before = sectionInterfaces(previous);
  const after = sectionInterfaces(next);
  for (const [id, { exits }] of before) {
    const now = after.get(id);
    if (!now) {
      problems.push({
        code: "section-removed",
        section: id,
        message: `Section ${id} was removed. Keep its id, or publish the change as a new story.`,
      });
      continue;
    }
    for (const exit of exits) {
      if (now.exits.has(exit)) continue;
      if (now.exits.has(now.aliases.get(exit))) continue;
      problems.push({
        code: "exit-removed",
        section: id,
        exit,
        message: `Section ${id}: exit ${exit} was removed. Add an alias from ${exit} to a remaining exit, or publish the change as a new story.`,
      });
    }
  }
  for (const [id, { exits, aliases }] of after)
    for (const [old, target] of aliases)
      if (exits.has(old) || !exits.has(target))
        problems.push({
          code: "alias-invalid",
          section: id,
          exit: old,
          message: `Section ${id}: alias ${old} must name a removed exit and point at a current one.`,
        });
  return { ok: problems.length === 0, problems };
}

/**
 * A consumer's linked instance resolved against the source's current interface (what
 * alternative (b) does at the consumer's next compile, and what the resolver does under (a)
 * for aliases). A missing exit is suspended, never retargeted (authoring §7).
 */
function resolveInstance(instance, source) {
  const exits = {};
  const diagnostics = [];
  for (const [name, target] of Object.entries(instance.exits ?? {})) {
    if (source.exits.has(name)) exits[name] = target;
    else if (source.exits.has(source.aliases.get(name))) {
      exits[name] = target;
      diagnostics.push({
        severity: "warning",
        code: "exit-renamed",
        exit: name,
      });
    } else {
      exits[name] = null;
      diagnostics.push({ severity: "error", code: "exit-missing", exit: name });
    }
  }
  return { exits, diagnostics };
}

const instancesOf = (text) =>
  (storyOf(text).sections ?? []).filter((s) => s.link);

/** A probe set for the shipped partStatus: what the reader may read of one source document. */
const probes = ({
  current = null,
  publications = {},
  withdrawn = null,
} = {}) => ({
  current: async () => current,
  draft: async () => null, // the reader is not an author of the source
  publication: async (id) => publications[id] ?? null,
  withdrawn: async () => withdrawn,
});
const hit = (publicationId, revisionId, status = "published") => ({
  status,
  target: { publicationId, revisionId },
});
const pinOf = (publicationId, revisionId) => ({
  revisionId,
  authority: { type: "publication", publicationId },
});
/** What the consuming story shows for the instance: follows a publication, or a placeholder. */
const consumerState = (resolved) =>
  resolved === null
    ? { state: "placeholder", status: "restricted" }
    : resolved.status === "withdrawn"
      ? { state: "placeholder", status: "withdrawn" }
      : { state: "follows", publicationId: resolved.target.publicationId };

test("study 3: an additive republish (scene added, exit added, text changed) is compatible", () => {
  assert.deepEqual(checkSectionRepublish(LIBRARY, V2.additive), {
    ok: true,
    problems: [],
  });
  const [first] = instancesOf(HOST);
  const resolved = resolveInstance(
    first,
    sectionInterfaces(V2.additive).get("se-gov"),
  );
  assert.deepEqual(resolved, { exits: { done: "s-close" }, diagnostics: [] });
});

test("study 3: renaming an exit with an alias is compatible and the consumer keeps its path", () => {
  assert.deepEqual(checkSectionRepublish(LIBRARY, V2.alias), {
    ok: true,
    problems: [],
  });
  const [first, recap] = instancesOf(HOST);
  const source = sectionInterfaces(V2.alias).get("se-gov");
  for (const instance of [first, recap])
    assert.deepEqual(resolveInstance(instance, source), {
      exits: { done: "s-close" },
      diagnostics: [
        { severity: "warning", code: "exit-renamed", exit: "done" },
      ],
    });
});

test("study 3: removing an exit without an alias is refused at the source's approval under (a)", () => {
  const check = checkSectionRepublish(LIBRARY, V2.exitRemoved);
  assert.equal(check.ok, false);
  assert.deepEqual(
    check.problems.map(({ code, section, exit }) => ({ code, section, exit })),
    [{ code: "exit-removed", section: "se-gov", exit: "done" }],
  );
  // The refusal is computed from the source's two publications alone: it is the same whether
  // zero, one or many stories link the section, so it reveals nothing about consumers.
  assert.deepEqual(checkSectionRepublish(LIBRARY, V2.exitRemoved), check);
});

test("study 3: under (b) the same republish breaks both instances of the host at its next compile", () => {
  const source = sectionInterfaces(V2.exitRemoved).get("se-gov");
  const broken = instancesOf(HOST)
    .filter((instance) => instance.link === "lib#se-gov")
    .map((instance) => resolveInstance(instance, source));
  assert.equal(broken.length, 2);
  for (const resolved of broken)
    assert.deepEqual(resolved, {
      exits: { done: null },
      diagnostics: [{ severity: "error", code: "exit-missing", exit: "done" }],
    });
});

test("study 3: renaming the section id is refused as a removed section", () => {
  const check = checkSectionRepublish(LIBRARY, V2.renamed);
  assert.deepEqual(
    check.problems.map(({ code, section }) => ({ code, section })),
    [{ code: "section-removed", section: "se-gov" }],
  );
});

test("study 3: an alias that shadows a current exit or points nowhere is refused", () => {
  const shadow = V2.alias.replace("done: finished", "deep: finished");
  const nowhere = V2.alias.replace("done: finished", "done: gone");
  assert.deepEqual(
    checkSectionRepublish(LIBRARY, shadow).problems.map((p) => p.code),
    ["exit-removed", "alias-invalid"],
  );
  assert.deepEqual(
    checkSectionRepublish(LIBRARY, nowhere).problems.map((p) => p.code),
    ["exit-removed", "alias-invalid"],
  );
});

test("study 3: follow-model statuses of each case come from the shipped partStatus", async () => {
  const pin = pinOf("pub-1", "rev-1");
  // A compatible republish: revision-live and publication-live follow the new publication.
  const republished = probes({
    current: hit("pub-2", "rev-2"),
    publications: { "pub-1": hit("pub-1", "rev-1") },
  });
  assert.deepEqual(
    consumerState(await partStatus("revision-live", pin, republished)),
    {
      state: "follows",
      publicationId: "pub-2",
    },
  );
  const live = await partStatus("publication-live", pin, republished);
  assert.equal(live.target.changedSinceApproval, true);
  // The approved view and a pinned consumer (alternative (c)) keep the sealed publication.
  for (const view of ["publication-approved", "revision-pinned"])
    assert.deepEqual(consumerState(await partStatus(view, pin, republished)), {
      state: "follows",
      publicationId: "pub-1",
    });
  // The source goes to the Trash (Atlas's only withdrawal; nothing is purged): a reader who
  // could read the pin sees `withdrawn`, one who could not sees `restricted`.
  const trashed = probes({ withdrawn: hit("pub-1", "rev-1", "withdrawn") });
  for (const view of [
    "revision-live",
    "revision-pinned",
    "publication-live",
    "publication-approved",
  ])
    assert.deepEqual(consumerState(await partStatus(view, pin, trashed)), {
      state: "placeholder",
      status: "withdrawn",
    });
  // Restricted: the source moved to, or its folder narrowed to, an audience without this reader.
  for (const view of [
    "revision-live",
    "revision-pinned",
    "publication-live",
    "publication-approved",
  ])
    assert.deepEqual(consumerState(await partStatus(view, pin, probes())), {
      state: "placeholder",
      status: "restricted",
    });
});

test("study 3: repeated instances charge one embed each and the source text once", () => {
  const sources = { lib: LIBRARY, loop: CYCLE };
  const charged = { embeds: 0, sourceBytes: 0, parsed: new Set(), cycles: [] };
  const walk = (text, path) => {
    for (const instance of instancesOf(text)) {
      charged.embeds += 1;
      const [source] = instance.link.split("#");
      if (path.includes(source)) {
        charged.cycles.push(instance.id);
        continue;
      }
      if (!charged.parsed.has(source)) {
        charged.parsed.add(source);
        charged.sourceBytes += Buffer.byteLength(sources[source], "utf8");
        walk(sources[source], [...path, source]);
      }
    }
  };
  walk(HOST, ["host"]);
  // in-first and in-recap (lib, twice), in-loop (loop) and loop's own in-again (cycle).
  assert.equal(charged.embeds, 4);
  assert.deepEqual([...charged.parsed], ["lib", "loop"]);
  assert.equal(
    charged.sourceBytes,
    Buffer.byteLength(LIBRARY, "utf8") + Buffer.byteLength(CYCLE, "utf8"),
  );
  assert.deepEqual(charged.cycles, ["in-again"]);
  assert.ok(charged.embeds <= DOCUMENT_BUDGETS.embeds);
});
