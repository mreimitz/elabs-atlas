/**
 * DG-326: what the impact report's screens decide, without a browser: the gate on a design's
 * Approve (loaded and opened), what a capped count may say, the words of a report, a look's
 * variables, what a refused read means, and the client's parsing of the answers. The screens
 * themselves: scripts/tests/design-review-browser.mjs and the walk's `designReviewWalk`.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { managedValidator } from "./helpers/managed-ui-fixtures.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
globalThis.window = dom.window;
globalThis.document = dom.window.document;
const server = await ssrTestServer(root);
after(() => server.close());
const model = await server.ssrLoadModule("/src/reviews/design-impact-model.ts");
const guards = await server.ssrLoadModule("/src/managed/guards.ts");
const source = await server.ssrLoadModule("/src/design/design-source.ts");
const decision = await server.ssrLoadModule("/src/reviews/decision-block.tsx");
const hook = await server.ssrLoadModule("/src/reviews/use-design-impact.ts");
const client = await server.ssrLoadModule("/src/managed/client.ts");

const uuid = (n) =>
  `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const person = { id: uuid(1), displayName: "Erin Admin" };
const group = (count, extra = {}) => ({
  count,
  stays: 0,
  pinned: 0,
  complete: true,
  samples: [],
  ...extra,
});
const impactOf = (extra = {}) => {
  const body = {
    proposalId: uuid(2),
    kind: "theme",
    name: "corporate",
    currentVersion: "1.0.0",
    proposedVersion: "1.1.0",
    step: "minor",
    viewer: { author: false, reviewer: true, mayApprove: true },
    followers: {
      designs: group(2),
      stories: group(41, { pinned: 2 }),
      documents: group(17),
      diagrams: group(128),
      illustrations: group(9),
    },
    looks: [],
    contrastDrops: [],
    staysOnOldMajor: { total: 0, complete: true, items: [] },
    manifests: null,
    package: null,
    members: [],
    ...extra,
  };
  const validate = managedValidator("DesignImpact");
  assert.ok(validate(body), JSON.stringify(validate.errors));
  return guards.parseDesignImpact(body);
};
const gateOf = (impact, opened) =>
  model.designApprovalGate(
    model.impactProgress({ status: "ready", impact }, opened),
  );

test("a moved base hides Approve without blaming who the reader is", () => {
  const refused = impactOf({
    viewer: { author: false, reviewer: true, mayApprove: false },
  });
  const progress = model.impactProgress(
    { status: "ready", impact: refused },
    true,
  );
  const stale = model.designApprovalGate(progress, { stale: true });
  assert.equal(stale.hidden, true);
  assert.equal(stale.note, null);
  const notOwner = model.designApprovalGate(progress);
  assert.equal(notOwner.hidden, true);
  assert.equal(notOwner.note, model.DESIGN_IMPACT_LABELS.ownersOnly);
});

test("the gate holds Approve while the report loads", () => {
  const gate = model.designApprovalGate(
    model.impactProgress({ status: "loading" }, false),
  );
  assert.equal(gate.reason, model.DESIGN_IMPACT_LABELS.gateLoading);
  assert.equal(gate.needsOpening, false);
  assert.equal(gate.hidden, false);
});

test("loaded is not enough: the report must also have been opened", () => {
  const unopened = gateOf(impactOf(), false);
  assert.equal(unopened.reason, model.DESIGN_IMPACT_LABELS.gateUnopened);
  assert.equal(unopened.needsOpening, true);
  const opened = gateOf(impactOf(), true);
  assert.equal(opened.reason, null);
  assert.equal(opened.action, "Approve and publish version 1.1.0…");
  assert.equal(opened.confirm, "Publish version 1.1.0");
});

test("a report that did not load keeps Approve held, in words that fit where it stands", () => {
  const reason = (status, opened) => {
    const gate = model.designApprovalGate(
      model.impactProgress({ status }, opened),
    );
    assert.equal(gate.needsOpening, !opened, status);
    return gate.reason;
  };
  assert.equal(
    reason("failed", false),
    "Approve needs the impact report, which did not load. Open it to see why.",
  );
  assert.equal(reason("failed", true), "Approve waits for the impact report.");
  assert.equal(
    reason("capacity", false),
    "Approve needs the impact report, which cannot be worked out right now. Open it to see why.",
  );
  assert.equal(
    reason("capacity", true),
    "Approve waits for the impact report. Try it again in a few minutes.",
  );
  assert.equal(
    reason("unreadable", false),
    "Approve needs the impact report, which cannot be worked out for this draft. Open it to see why.",
  );
  assert.equal(
    reason("unreadable", true),
    "Approve waits until the author fixes this draft.",
  );
  assert.equal(
    reason("restricted", false),
    "Approve needs the impact report, which you cannot see. Open it to see why.",
  );
  assert.equal(
    reason("restricted", true),
    "You cannot approve without this report.",
  );
  // Once it is open, nothing tells a person to open it or says it did not load when it answered.
  for (const status of ["failed", "capacity", "unreadable", "restricted"])
    assert.doesNotMatch(reason(status, true), /Open it/, status);
  for (const status of ["capacity", "unreadable", "restricted"])
    for (const opened of [false, true])
      assert.doesNotMatch(reason(status, opened), /did not load/, status);
});

test("the server's hint hides Approve; a design owner's own proposal says so", () => {
  const refused = gateOf(
    impactOf({ viewer: { author: true, reviewer: false, mayApprove: false } }),
    true,
  );
  assert.equal(refused.hidden, true);
  assert.equal(refused.note, model.DESIGN_IMPACT_LABELS.ownersOnly);
  const own = gateOf(
    impactOf({ viewer: { author: true, reviewer: true, mayApprove: true } }),
    true,
  );
  assert.equal(own.hidden, false);
  assert.equal(own.reason, null);
  assert.equal(
    own.note,
    "As a design owner you may approve your own proposal.",
    "once read, nothing still says to read it",
  );
  const unread = gateOf(
    impactOf({ viewer: { author: true, reviewer: true, mayApprove: true } }),
    false,
  );
  assert.equal(
    unread.note,
    "You wrote this proposal. As a design owner you may approve it yourself once you have read the report.",
  );
  const stuck = gateOf(
    impactOf({
      viewer: { author: true, reviewer: true, mayApprove: true },
      currentVersion: "1.2.0",
      proposedVersion: "1.1.0",
      step: null,
    }),
    true,
  );
  assert.equal(
    stuck.note,
    null,
    "nothing says it may be approved when it cannot",
  );
});

test("DG-547: a package names who may approve it: whoever may approve every design in it", () => {
  const viewer = { author: false, reviewer: true, mayApprove: false };
  const refused = gateOf(impactOf({ kind: "design-package", viewer }), true);
  assert.equal(refused.hidden, true);
  assert.equal(refused.note, model.DESIGN_IMPACT_LABELS.packageOwnersOnly);
  const unopened = gateOf(impactOf({ kind: "design-package" }), false);
  assert.equal(unopened.needsOpening, true, "a package waits for its report");
});

test("DG-547: a package's report has one part per changed design, under that design's versions", async () => {
  const report = await server.ssrLoadModule(
    "/src/reviews/design-impact-report.tsx",
  );
  const followers = (stories) => ({
    designs: group(0),
    stories: group(stories),
    documents: group(0),
    diagrams: group(0),
    illustrations: group(0),
  });
  const part = (kind, name, stories) => ({
    kind,
    name,
    title: null,
    currentVersion: "1.0.0",
    proposedVersion: "1.1.0",
    step: "minor",
    followers: followers(stories),
    staysOnOldMajor: { total: 0, complete: true, items: [] },
    manifests: null,
  });
  const packaged = impactOf({
    kind: "design-package",
    name: "north-star",
    followers: followers(2),
    // DG-326: a part names its design by its document's title, as the Design area does; it words
    // the design's name only when the document is gone.
    members: [
      { ...part("theme", "north", 2), title: "House look" },
      part("document-design", "report", 0),
    ],
  });
  const view = new JSDOM(
    renderToStaticMarkup(
      createElement(report.default, {
        load: { status: "ready", impact: packaged },
        onRetry: () => {},
      }),
    ),
  ).window.document;
  const parts = [...view.querySelectorAll("[data-impact-member]")];
  assert.deepEqual(
    parts.map((section) => [
      section.dataset.impactMember,
      section.querySelector("h3").textContent,
    ]),
    [
      ["theme:north", "House look"],
      ["document-design:report", "Report"],
    ],
  );
  for (const title of ["", 1, "x".repeat(513)])
    assert.throws(
      () =>
        guards.parseDesignImpact({
          ...packaged,
          members: [{ ...packaged.members[1], title }],
        }),
      guards.ManagedResponseError,
      JSON.stringify(title),
    );
  assert.match(parts[0].textContent, /Theme · 1\.0 to 1\.1/);
  assert.ok(
    parts[0].querySelector('[data-slot="design-impact-group-stories"]'),
  );
  assert.match(
    parts[1].textContent,
    new RegExp(model.DESIGN_IMPACT_LABELS.nothingFollows("document-design")),
  );
});

test("a version not past the current one cannot be approved, opened or not", () => {
  const gate = gateOf(
    impactOf({ currentVersion: "1.2.0", proposedVersion: "1.1.0", step: null }),
    true,
  );
  // The report's Alert says why at length; beside it the decision panel only says what it waits for.
  assert.equal(gate.reason, "Approve waits for a higher version number.");
  assert.match(
    model.DESIGN_IMPACT_LABELS.notPastCurrent("1.1.0", "1.2.0", false),
    /does not go past the current 1\.2\.0/,
  );
  const first = gateOf(impactOf({ currentVersion: null, step: null }), true);
  assert.equal(first.reason, null, "a first version has nothing to pass");
});

test("a capped count is never read as a total", () => {
  assert.equal(model.impactCount(group(500, { complete: false })), "500+");
  assert.equal(model.impactCount(group(500)), "500");
  const capped = impactOf({
    followers: {
      designs: group(0),
      stories: group(0),
      documents: group(0),
      diagrams: group(500, { complete: false }),
      illustrations: group(0),
    },
    step: "major",
    proposedVersion: "2.0.0",
    staysOnOldMajor: { total: 3, complete: true, items: [] },
  });
  assert.equal(model.isCapped(capped), true);
  assert.equal(model.stayingTotal(capped), "3+");
  assert.match(model.approveOutcome(capped), /500\+ diagrams take it/);
  assert.match(model.approveOutcome(capped), /3\+ stay on 1\.x/);
});

test("a minor's tile counts what changes and notes what stays and what is pinned", () => {
  const minor = { step: "minor", proposedVersion: "1.1.0" };
  assert.equal(model.impactTileValue(group(41, { pinned: 2 }), minor), "41");
  assert.equal(
    model.impactTileValue(group(500, { complete: false }), minor),
    "500+",
  );
  assert.equal(model.impactTileNote(group(1), minor), null);
  assert.deepEqual(
    model.impactTileNote(group(1, { stays: 2, pinned: 1 }), minor),
    ["2 stay", "1 pinned"],
  );
  assert.deepEqual(model.impactTileNote(group(0, { stays: 1 }), minor), [
    "1 stays",
  ]);
});

test("a major's tile counts all of the kind, and its note holds only the split", () => {
  const major = { step: "major", proposedVersion: "2.0.0" };
  const tile = (g) => [
    model.impactTileValue(g, major),
    model.impactTileNote(g, major)?.join(", ") ?? null,
  ];
  // Mixed, all stay, all take, one of each, and nothing.
  assert.deepEqual(tile(group(3, { stays: 38 })), [
    "41",
    "3 take 2.0.0, 38 stay",
  ]);
  assert.deepEqual(tile(group(0, { stays: 17 })), ["17", "All stay"]);
  // "All" is only for what is known to be all of it.
  assert.deepEqual(tile(group(0, { stays: 17, pinned: 2 })), [
    "19",
    "17 stay, 2 pinned",
  ]);
  assert.deepEqual(tile(group(0, { stays: 17, complete: false })), [
    "17+",
    "17+ stay",
  ]);
  assert.deepEqual(tile(group(128)), ["128", "All take 2.0.0"]);
  assert.deepEqual(tile(group(1)), ["1", "1 takes 2.0.0"]);
  assert.deepEqual(tile(group(0, { stays: 1 })), ["1", "1 stays"]);
  assert.deepEqual(tile(group(1, { stays: 1 })), [
    "2",
    "1 takes 2.0.0, 1 stays",
  ]);
  assert.deepEqual(tile(group(0)), ["0", null]);
  // What is pinned is part of the kind and of the split.
  assert.deepEqual(tile(group(2, { stays: 1, pinned: 1 })), [
    "4",
    "2 take 2.0.0, 1 stays, 1 pinned",
  ]);
  assert.deepEqual(tile(group(0, { pinned: 2 })), ["2", "2 pinned"]);
  // A scan stopped at its cap reads the same "+" as "of N", and never says "all".
  assert.deepEqual(tile(group(500, { complete: false })), [
    "500+",
    "500+ take 2.0.0",
  ]);
  assert.deepEqual(tile(group(3, { stays: 497, complete: false })), [
    "500+",
    "3+ take 2.0.0, 497+ stay",
  ]);
  // The value is what "of N" says under the group's heading.
  for (const g of [group(3, { stays: 38 }), group(0, { stays: 1, pinned: 2 })])
    assert.equal(model.impactTileValue(g, major), model.impactGroupTotal(g));
  // The label agrees with the number the tile draws, not with its takers.
  const stories = model.IMPACT_GROUPS[0];
  const label = (g) => model.impactTileLabel({ ...stories, group: g }, major);
  assert.equal(label(group(0, { stays: 1 })), "Story");
  assert.equal(label(group(1, { stays: 2 })), "Stories");
  assert.equal(label(group(0)), "Stories");
});

test("every kind's label and every count read right at 0, 1 and 2", () => {
  const minor = { step: "minor" };
  const expected = {
    stories: ["Stories", "Story", "Stories"],
    documents: ["Documents", "Document", "Documents"],
    diagrams: ["Diagrams", "Diagram", "Diagrams"],
    illustrations: ["Illustrations", "Illustration", "Illustrations"],
    designs: ["Designs", "Design", "Designs"],
  };
  for (const entry of model.IMPACT_GROUPS)
    [0, 1, 2].forEach((count, at) =>
      assert.equal(
        model.impactTileLabel({ ...entry, group: group(count) }, minor),
        expected[entry.name][at],
        `${count} ${entry.name}`,
      ),
    );
  const capped = model.IMPACT_GROUPS[0];
  assert.equal(
    model.impactTileLabel(
      { ...capped, group: group(1, { complete: false }) },
      minor,
    ),
    "Stories",
    "1+ is not one",
  );
  const labels = model.DESIGN_IMPACT_LABELS;
  assert.equal(labels.stayingTitle("0", "1.x"), "0 stay on 1.x");
  assert.equal(labels.stayingTitle("1", "1.x"), "1 stays on 1.x");
  assert.equal(labels.stayingTitle("2", "1.x"), "2 stay on 1.x");
  assert.equal(
    labels.stayingBody("1"),
    "It keeps its current look. Its owner is told when this version is approved.",
  );
  assert.equal(
    labels.stayingBody("57"),
    "They keep their current look. Their owners are told when this version is approved.",
  );
  assert.equal(
    labels.staysNote("2.0.0", "1.0.0"),
    "Drawn under 2.0.0 for comparison. It stays on 1.0.0.",
  );
  assert.equal(
    labels.staysNote("2.0.0", null),
    "Drawn under 2.0.0 for comparison. It stays where it is.",
  );
  const major = (total) =>
    model.approveOutcome(
      impactOf({
        proposedVersion: "2.0.0",
        step: "major",
        followers: { diagrams: group(0, { stays: total }) },
        staysOnOldMajor: { total, complete: true, items: [] },
      }),
    );
  assert.match(major(1), /1 stays on 1\.x\./);
  assert.match(major(2), /2 stay on 1\.x\./);
});

test("a major names what stays and what takes it, from what the server counted", () => {
  const major = (takes, stays, extra = {}) =>
    model.impactMeaning(
      impactOf({
        proposedVersion: "2.0.0",
        step: "major",
        followers: { stories: group(takes, { stays }), ...extra },
        staysOnOldMajor: { total: stays, complete: true, items: [] },
      }),
    );
  assert.equal(
    major(3, 38),
    "3 were never approved, so they take 2.0.0 at once. 38 stay on 1.x. As-approved views do not change.",
  );
  assert.equal(major(0, 2), "2 stay on 1.x. As-approved views do not change.");
  assert.equal(
    major(2, 0),
    "2 were never approved, so they take 2.0.0 at once. As-approved views do not change.",
  );
  assert.equal(
    major(1, 1),
    "1 was never approved, so it takes 2.0.0 at once. 1 stays on 1.x. As-approved views do not change.",
  );
  assert.match(
    model.impactMeaning(
      impactOf({
        proposedVersion: "2.0.0",
        step: "major",
        followers: { diagrams: group(500, { complete: false }) },
      }),
    ),
    /^500\+ were never approved, so they take 2\.0\.0 at once/,
  );
});

test("a minor counts the live views it changes; nothing following says so", () => {
  const minor = (followers) => model.impactMeaning(impactOf({ followers }));
  assert.equal(
    minor({ stories: group(41), diagrams: group(128) }),
    "Approving changes the live view of 169 items. As-approved views stay as they were.",
  );
  assert.equal(
    minor({ stories: group(1) }),
    "Approving changes the live view of 1 item. As-approved views stay as they were.",
  );
  assert.equal(
    minor({ stories: group(0, { pinned: 2 }) }),
    "What follows this theme is pinned to an earlier version, so approving changes no other work.",
  );
  assert.equal(
    minor({ stories: group(0) }),
    "Nothing follows this theme yet. Approving publishes this version, and no other work changes.",
  );
  assert.equal(
    model.impactMeaning(impactOf({ currentVersion: null, step: null })),
    "Approving publishes it, and other work can then choose to use it.",
  );
});

test("what a published version reached leaves out what did not happen", () => {
  const body = (follows, stays, pinned, complete = true) =>
    model.migrationBody({ follows, stays, pinned, complete });
  assert.equal(
    body(3, 2, 1),
    "3 took it, 2 stayed where they were and 1 is pinned to an earlier version.",
  );
  assert.equal(body(3, 0, 0), "3 took it.");
  assert.equal(body(1, 1, 0), "1 took it and 1 stayed where it was.");
  assert.equal(body(0, 0, 2), "2 are pinned to an earlier version.");
  assert.equal(body(0, 0, 0), "Nothing followed it, so no other work changed.");
  assert.equal(
    body(5, 2, 0, false),
    "5+ took it and 2+ stayed where they were.",
  );
  assert.equal(body(5, 0, 0, false), "5+ took it.");
});

test("a published notice says why it draws fewer rows than it counts", () => {
  const rows = (count) => Array.from({ length: count }, () => ({}));
  const note = (follows, stays, listed, listStopped = false) =>
    model.migrationListNote({
      follows,
      stays,
      listStopped,
      followers: rows(listed),
    });
  assert.equal(note(2, 4, 6), null, "a whole list says nothing");
  assert.equal(note(197, 0, 2), "195 more are private work you cannot open.");
  assert.equal(note(2, 1, 2), "1 more is private work you cannot open.");
  assert.equal(note(197, 4, 0), "All 201 are private work you cannot open.");
  assert.equal(note(1, 0, 0), "It is private work you cannot open.");
  assert.equal(
    note(131, 57, 100, true),
    "The list stops at the first 100 you can open.",
  );
  assert.equal(
    note(131, 57, 0, true),
    "Atlas stopped before it could check which of these you can open.",
  );
  assert.equal(note(0, 0, 0), null, "pinned followers never have rows");
});

test("a report that cannot be approved does not say what approving does", () => {
  const notPast = (followers, staysOnOldMajor) =>
    impactOf({
      currentVersion: "1.2.0",
      proposedVersion: "1.1.0",
      step: null,
      ...(followers ? { followers } : {}),
      ...(staysOnOldMajor ? { staysOnOldMajor } : {}),
    });
  assert.equal(
    model.impactMeaning(notPast()),
    `This version would change the live view of ${model.impactGroups(notPast()).reduce((sum, { group: g }) => sum + g.count, 0)} items.`,
  );
  assert.equal(
    model.impactMeaning(notPast({})),
    "Nothing follows this theme yet.",
  );
  assert.equal(
    model.impactMeaning(notPast({ diagrams: group(0, { pinned: 2 }) })),
    "What follows this theme is pinned to an earlier version, so this version would change no other work.",
  );
});

test("the author is told to act, not to ask the author", () => {
  const words = model.DESIGN_IMPACT_LABELS;
  assert.equal(
    words.notPastCurrent("1.1.0", "1.2.0", true),
    "Version 1.1.0 does not go past the current 1.2.0, so it cannot be approved. Raise the version in the draft and send it again.",
  );
  assert.match(
    words.notPastCurrent("1.1.0", "1.2.0", false),
    /Ask the author to raise/,
  );
  assert.equal(
    words.unreadableBody(true),
    "Atlas cannot work out what it would change. Fix the draft and send it again.",
  );
  assert.match(words.unreadableBody(false), /Ask the author to fix/);
  const failed = { status: "failed", why: "unreadable", opened: true };
  assert.equal(
    model.designApprovalGate(failed, { author: true }).reason,
    "Approve waits until you fix this draft.",
  );
  assert.equal(
    model.designApprovalGate(failed).reason,
    "Approve waits until the author fixes this draft.",
  );
});

test("a capped number may be higher: it is not claimed to be", () => {
  assert.equal(
    model.DESIGN_IMPACT_LABELS.capped,
    "A number with a + stopped counting at the newest 500 of that kind, so the real number may be higher.",
  );
});

test("the report's words follow the step", () => {
  const minor = impactOf();
  // The badge beside it says which step; the sentence does not say it again.
  assert.equal(model.impactHeadline(minor), "Version 1.1.0, after 1.0.0.");
  assert.match(model.impactMeaning(minor), /As-approved views stay/);
  const major = impactOf({ proposedVersion: "2.0.0", step: "major" });
  assert.match(model.impactMeaning(major), /take 2\.0\.0 at once/);
  assert.doesNotMatch(model.impactMeaning(major), /no approval holds/);
  const first = impactOf({ currentVersion: null, step: null });
  assert.match(model.impactHeadline(first), /the first version of this theme/);
  assert.equal(model.goesPastCurrent(first), true);
  assert.equal(model.stepLabel(minor), "Minor update");
});

test("approving says what takes it, and when nothing follows", () => {
  const taking = model.approveOutcome(
    impactOf({
      followers: { documents: group(1) },
      kind: "document-design",
      manifests: { current: null, proposed: {} },
    }),
  );
  assert.match(taking, /1 document takes it at once/);
  const empty = model.approveOutcome(
    impactOf({ followers: { documents: group(0) } }),
  );
  assert.match(empty, /Nothing else changes/);
});

test("a contrast drop is put in words", () => {
  const words = model.contrastDropWords({
    scheme: "light",
    role: "brand.accent",
    on: "surface-alt",
    kind: "text",
    threshold: 4.5,
    currentRatio: 5.1,
    proposedRatio: 3.2,
  });
  assert.equal(words.scheme, "Light");
  assert.equal(words.pair, "accent on surface alt");
  assert.equal(words.ratios, "5.10:1 to 3.20:1");
  assert.equal(words.needs, "text needs 4.5:1");
  const fresh = model.contrastDropWords({
    scheme: "dark",
    role: "ink",
    on: "surface",
    kind: "graphic",
    threshold: 3,
    currentRatio: null,
    proposedRatio: 2.4,
  });
  assert.equal(fresh.ratios, "now 2.40:1");
  assert.equal(fresh.needs, "graphics need 3:1");
  assert.equal(
    model.contrastDropWords({
      scheme: "dark",
      role: "ink",
      on: "surface",
      kind: "large",
      threshold: 3,
      currentRatio: null,
      proposedRatio: 2.4,
    }).needs,
    "large text needs 3:1",
  );
});

test("a look gives custom properties only, under the names a preview reads", () => {
  assert.deepEqual(
    model.lookVariables(
      "--atlas-brand-brand-accent: #009845; color: red; --x: ; --y: 1px; nonsense",
    ),
    {
      "--atlas-brand-brand-accent": "#009845",
      "--atlas-brand-accent": "#009845",
      "--y": "1px",
    },
  );
});

test("a follower opens where it lives", () => {
  assert.deepEqual(model.followerRoute("theme", uuid(3)), {
    kind: "managed",
    view: "design",
    section: "themes",
    id: uuid(3),
  });
  assert.deepEqual(model.followerRoute("story", uuid(3)), {
    kind: "managed",
    view: "document",
    id: uuid(3),
  });
});

test("the gate applied to the choices: gone, waiting, or under the outcome's words", () => {
  const choices = [
    { value: "approve", label: "Approve", action: "Approve" },
    { value: "reject", label: "Reject", action: "Reject" },
  ];
  assert.deepEqual(
    decision
      .applyApprovalGate(
        choices,
        gateOf(
          impactOf({
            viewer: { author: false, reviewer: false, mayApprove: false },
          }),
          true,
        ),
      )
      .map((choice) => choice.value),
    ["reject"],
  );
  const waiting = decision.applyApprovalGate(
    choices,
    gateOf(impactOf(), false),
  )[0];
  assert.equal(waiting.waiting, model.DESIGN_IMPACT_LABELS.gateUnopened);
  const open = decision.applyApprovalGate(choices, gateOf(impactOf(), true))[0];
  assert.equal(open.waiting, null);
  assert.equal(open.action, "Approve and publish version 1.1.0…");
  assert.deepEqual(decision.applyApprovalGate(choices, null), choices);
});

test("the confirmation takes the gate's words, open threads still named", () => {
  const gate = gateOf(impactOf(), true);
  const text = decision.proposalDecisionText(
    "approve",
    { targetFolderPath: null },
    2,
    gate,
  );
  assert.equal(text.confirm, "Publish version 1.1.0");
  assert.match(text.description, /This publishes version 1\.1\.0/);
  assert.match(text.description, /2/);
});

test("a refused read becomes the screen that says why", () => {
  const error = (status) => new client.ManagedApiError(status, "x", "x", "t");
  assert.equal(hook.impactLoadOfError(error(404)).status, "restricted");
  assert.equal(hook.impactLoadOfError(error(422)).status, "unreadable");
  assert.equal(hook.impactLoadOfError(error(503)).status, "capacity");
  assert.equal(hook.impactLoadOfError(error(500)).status, "failed");
  assert.equal(hook.impactLoadOfError(new Error("boom")).status, "failed");
});

test("an approve answer may carry either report (a story design's major among them)", () => {
  const base = {
    id: uuid(4),
    documentId: uuid(5),
    number: 2,
    revisionId: uuid(6),
    author: person,
    approver: person,
    createdAt: "2026-11-09T09:00:00.000Z",
    rendererVersion: "atlas-1",
    title: "Corporate",
    kind: "story-template",
    displayMetadataStatus: "recorded",
  };
  const design = {
    ...base,
    designMigrationReport: {
      kind: "theme",
      name: "corporate",
      version: "2.0.0",
      previousVersion: "1.0.0",
      complete: true,
      follows: 1,
      stays: 2,
      pinned: 0,
      followers: [],
    },
  };
  const validate = managedValidator("PublicPublication");
  assert.ok(validate(design), JSON.stringify(validate.errors));
  assert.equal(guards.parsePublication(design).designMigrationReport.stays, 2);
  const story = {
    ...base,
    migrationReport: { version: "2.0.0", complete: true, stories: [] },
  };
  const parsed = guards.parsePublication(story);
  assert.equal(parsed.id, story.id, "a story design's major answer parses");
});

test("DG-547: a publication carries what a theme package holds", () => {
  const release = {
    documentId: uuid(20),
    name: "corporate",
    version: "1.0.1",
    publicationId: uuid(21),
  };
  const member = {
    documentId: uuid(22),
    kind: "story-template",
    name: "house",
    version: "2.1.1",
    publicationId: uuid(23),
    changed: true,
  };
  const base = {
    id: uuid(4),
    documentId: uuid(5),
    number: 2,
    revisionId: uuid(6),
    author: person,
    approver: person,
    createdAt: "2026-12-07T09:00:00.000Z",
    rendererVersion: "atlas-1",
    title: "Corporate",
    displayMetadataStatus: "recorded",
  };
  const valid = managedValidator("PublicPublication");
  for (const body of [
    { ...base, kind: "design-package", members: [member] },
    { ...base, kind: "story-template", package: release },
  ]) {
    assert.ok(valid(body), JSON.stringify(valid.errors));
    const parsed = guards.parsePublication(body);
    assert.deepEqual(parsed.members, body.members);
    assert.deepEqual(parsed.package, body.package);
  }
  for (const bad of [
    { members: [{ ...member, kind: "doc" }] },
    { members: [{ ...member, changed: "yes" }] },
    { package: { ...release, version: "new" } },
    { package: { ...release, extra: 1 } },
  ])
    assert.throws(
      () => guards.parsePublication({ ...base, kind: "theme", ...bad }),
      guards.ManagedResponseError,
    );
});

test("the versions a draft can start from read newest first; a stored version names itself", async () => {
  const pub = (number) => ({
    id: uuid(0x10 + number),
    number,
    createdAt: `2026-11-0${number}T09:00:00.000Z`,
  });
  const versions = await source.loadDesignVersions(
    {
      listPublications: async () => ({
        items: [pub(1), pub(3), pub(2)],
        nextCursor: null,
      }),
      getPublicationSnapshot: async (id) => {
        if (id === uuid(0x12)) throw new Error("unreadable");
        return {
          snapshot: {
            root: {
              yaml: `theme: t\nversion: ${id === uuid(0x13) ? "3.1.0" : "1.2.0"}\n`,
            },
          },
        };
      },
    },
    uuid(9),
  );
  assert.deepEqual(
    versions.map((v) => [v.version, v.latest]),
    [
      ["3.1.0", true],
      ["2.0.0", false],
      ["1.2.0", false],
    ],
  );
});

test("the overview's waiting list holds design proposals that are still waiting", async () => {
  const row = (id, kind) => ({
    id: uuid(id),
    kind,
    status: "submitted",
    submittedTitle: "A",
    summary: "",
    author: person,
    createdAt: "2026-11-09T09:00:00.000Z",
    baseStatus: "current",
  });
  let asked;
  const rows = await source.loadWaitingDesignProposals({
    listProposals: async (query) => {
      asked = query;
      return {
        items: [
          row(1, "theme"),
          row(2, "diagram"),
          row(3, "story-template"),
          row(4, "document-design"),
        ],
        nextCursor: null,
      };
    },
  });
  assert.equal(asked.view, "reviewable");
  assert.equal(asked.status, "submitted");
  assert.deepEqual(
    rows.map((r) => r.id),
    [uuid(1), uuid(3), uuid(4)],
  );
});

test("a real look gives every role the sample drawings read", async () => {
  const { emitThemeRoot } = await import("../../src/spec/theme-css.mjs");
  const { SHIPPED_BASE, designLayer, mergeThemeLayers } =
    await import("../../src/spec/theme-resolution.mjs");
  const emitted = emitThemeRoot(
    mergeThemeLayers(
      [
        {
          origin: "theme:corporate",
          layer: designLayer("theme", {
            theme: "corporate",
            version: "1.0.0",
            extends: "base",
          }),
        },
      ],
      SHIPPED_BASE,
      { name: "corporate", version: "1.0.0" },
    ),
  );
  const named = new Set();
  for (const file of [
    "src/design/theme-preview.tsx",
    "src/design/document-look.tsx",
    "src/design/story-design-editor.tsx",
  ]) {
    const text = readFileSync(`${root}${file}`, "utf8");
    for (const [, name] of text.matchAll(/var\(--atlas-brand-([a-z0-9-]+)\)/g))
      named.add(name);
    for (const [, name] of text.matchAll(
      /\b(?:fill|stroke|v)\("([a-z0-9-]+)"/g,
    ))
      named.add(name);
  }
  assert.ok(named.has("slide-background"), "the scan finds the samples' roles");
  for (const scheme of ["light", "dark"]) {
    const variables = model.lookVariables(emitted[scheme].style);
    const missing = [...named].filter(
      (name) => !variables[`--atlas-brand-${name}`],
    );
    assert.deepEqual(missing, [], `${scheme}: samples would draw these black`);
  }
});

test("the roles each sample is said to read are the ones its drawing reads", async () => {
  const text = readFileSync(`${root}src/design/theme-preview.tsx`, "utf8");
  const { SAMPLE_ROLES_READ } = await server.ssrLoadModule(
    "/src/design/theme-preview.tsx",
  );
  for (const [sample, drawing] of [
    ["slide", "SlideSample"],
    ["page", "PageSample"],
    ["diagram", "DiagramSample"],
    ["illustration", "IllustrationSample"],
  ]) {
    const from = text.indexOf(`function ${drawing}()`);
    assert.ok(from >= 0, drawing);
    const end = text.indexOf("\n}\n", from);
    const read = new Set(
      [
        ...text
          .slice(from, end)
          .matchAll(/\b(?:v|fill|stroke)\("([a-z0-9-]+)"/g),
      ].map((match) => match[1]),
    );
    read.delete("fonts-body");
    assert.deepEqual(
      [...read].sort(),
      [...SAMPLE_ROLES_READ[sample]].sort(),
      drawing,
    );
  }
});
