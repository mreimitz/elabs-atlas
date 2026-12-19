/**
 * DG-489 step 2: the pure Home model. The person states, the slots of each state wide and
 * narrow, the one reason line of a card for each last action (with and without the flags),
 * the date steps and the cut between Continue and Earlier. No React, no network.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/home-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

// Local times, so the weekday and calendar-day steps do not depend on the machine's zone.
const NOW = new Date(2026, 10, 30, 14, 0, 0); // Monday 30 Nov 2026, 14:00
const ago = (ms) => new Date(NOW.getTime() - ms).toISOString();
const HOUR = 3_600_000;

// ── States ──────────────────────────────────────────────────────────────────────────────

test("a person owning a document is an author, however little they opened", () => {
  assert.equal(
    ui.personState({ ownsDocument: true, recentCount: 0 }),
    "author",
  );
  assert.equal(
    ui.personState({ ownsDocument: true, recentCount: 12 }),
    "author",
  );
});

test("no document and entries in the recent read is a reader; none at all is a new user", () => {
  assert.equal(
    ui.personState({ ownsDocument: false, recentCount: 1 }),
    "reader",
  );
  assert.equal(ui.personState({ ownsDocument: false, recentCount: 0 }), "new");
});

// ── Slots ───────────────────────────────────────────────────────────────────────────────

test("the author's wide page: Continue leads the main column, Needs you the side column", () => {
  assert.deepEqual(ui.slotsFor("author", false), {
    main: ["announcement", "continue", "pinned", "earlier", "newInPublic"],
    side: ["needs", "since", "published", "getSetUp"],
  });
});

test("the author's narrow page is one column in the order of concept section 6", () => {
  const narrow = ui.slotsFor("author", true);
  assert.deepEqual(narrow.side, []);
  assert.deepEqual(narrow.main.slice(0, 8), [
    "announcement",
    "needs",
    "continue",
    "pinned",
    "earlier",
    "since",
    "newInPublic",
    "published",
  ]);
});

test("a reader and a new user have no Continue and no Earlier; New in Public leads a reader's main column", () => {
  for (const state of ["reader", "new"]) {
    for (const narrow of [false, true]) {
      const { main, side } = ui.slotsFor(state, narrow);
      const all = [...main, ...side];
      assert.equal(all.includes("continue"), false, `${state} ${narrow}`);
      assert.equal(all.includes("earlier"), false, `${state} ${narrow}`);
      // DG-491: a new user's main column leads with Start here, not New in Public.
      if (state === "reader")
        assert.equal(
          main.find((slot) => slot !== "announcement"),
          narrow ? "needs" : "newInPublic",
          `${state} ${narrow}`,
        );
      assert.ok(all.includes("needs") && all.includes("since"));
    }
  }
  assert.ok(ui.slotsFor("reader", false).main.includes("continueReading"));
  assert.ok(ui.slotsFor("new", false).main.includes("startHere"));
  assert.equal(ui.slotsFor("new", false).main[1], "startHere");
});

test("a new user's page: Start here leads, then the examples, then New in Public; the setup list is in the side column", () => {
  assert.deepEqual(ui.slotsFor("new", false), {
    main: ["announcement", "startHere", "seeWhatGoodLooksLike", "newInPublic"],
    side: ["needs", "since", "getSetUp", "sharedWithYou", "activeProjects"],
  });
  assert.deepEqual(ui.slotsFor("new", true), {
    main: [
      "announcement",
      "needs",
      "startHere",
      "getSetUp",
      "seeWhatGoodLooksLike",
      "sharedWithYou",
      "activeProjects",
      "since",
      "newInPublic",
    ],
    side: [],
  });
  // The setup list shows for an author and a reader too, until done or hidden (ruling 2).
  for (const state of ["author", "reader"])
    assert.ok(ui.slotsFor(state, false).side.includes("getSetUp"), state);
});

test("a slot is listed once per layout and only from the known set", () => {
  for (const state of ["author", "reader", "new"])
    for (const narrow of [false, true]) {
      const { main, side } = ui.slotsFor(state, narrow);
      const all = [...main, ...side];
      assert.equal(new Set(all).size, all.length);
      for (const slot of all) assert.ok(ui.HOME_SLOTS.includes(slot), slot);
    }
});

// ── Dates ───────────────────────────────────────────────────────────────────────────────

test("a time reads relative up to a week, then as a short date", () => {
  const cases = [
    [0, "just now"],
    [59_000, "just now"],
    [60_000, "1 minute ago"],
    [5 * 60_000, "5 minutes ago"],
    [HOUR, "1 hour ago"],
    [2 * HOUR, "2 hours ago"],
    [13 * HOUR, "13 hours ago"], // 01:00 today
    [15 * HOUR, "15 hours ago"], // 23:00 the day before: still under a day
    [24 * HOUR, "yesterday"],
    [30 * HOUR, "yesterday"],
    [(24 + 14 + 1) * HOUR, "on Saturday"], // Sat 28 Nov, 23:00
    [6 * 24 * HOUR, "on Tuesday"], // Tue 24 Nov
    [7 * 24 * HOUR, "on Nov 23"],
    [40 * 24 * HOUR, "on Oct 21"],
    [-HOUR, "just now"],
  ];
  for (const [ms, label] of cases)
    assert.equal(ui.whenLabel(ago(ms), NOW), label, `${ms} ms`);
});

test("another year adds the year to the short date", () => {
  assert.equal(
    ui.whenLabel(new Date(2025, 11, 24, 9, 0).toISOString(), NOW),
    "on Dec 24, 2025",
  );
});

// ── The line of a card ──────────────────────────────────────────────────────────────────

const entry = (over) => ({
  lastAction: "edited",
  at: ago(2 * HOUR),
  unseen: false,
  unpublishedChanges: false,
  ...over,
});

test("an edit says who and when, and adds unpublished changes after the reason", () => {
  assert.equal(ui.continueLine(entry(), NOW), "You edited it 2 hours ago");
  assert.equal(
    ui.continueLine(entry({ unpublishedChanges: true }), NOW),
    "You edited it 2 hours ago · unpublished changes",
  );
  assert.equal(
    ui.continueLine(entry({ at: ago(3 * 24 * HOUR) }), NOW),
    "You edited it on Friday",
  );
});

test("an assistant edit leads with New for you only while unseen", () => {
  const at = ago(30 * HOUR);
  assert.equal(
    ui.continueLine(
      entry({ lastAction: "assistant-edited", unseen: true, at }),
      NOW,
    ),
    "New for you · your assistant edited it yesterday through MCP",
  );
  assert.equal(
    ui.continueLine(entry({ lastAction: "assistant-edited", at }), NOW),
    "Your assistant edited it yesterday through MCP",
  );
  assert.equal(
    ui.continueLine(
      entry({
        lastAction: "assistant-edited",
        unseen: true,
        unpublishedChanges: true,
        at,
      }),
      NOW,
    ),
    "New for you · your assistant edited it yesterday through MCP · unpublished changes",
  );
});

test("an opened entry says opened; unseen means nothing off an assistant edit", () => {
  assert.equal(
    ui.continueLine(entry({ lastAction: "opened" }), NOW),
    "You opened it 2 hours ago",
  );
  assert.equal(
    ui.continueLine(
      entry({ lastAction: "opened", unpublishedChanges: true }),
      NOW,
    ),
    "You opened it 2 hours ago · unpublished changes",
  );
  assert.equal(
    ui.continueLine(entry({ lastAction: "edited", unseen: true }), NOW),
    "You edited it 2 hours ago",
  );
  assert.equal(
    ui.continueLine(entry({ lastAction: "opened", unseen: true }), NOW),
    "You opened it 2 hours ago",
  );
});

// ── Continue and Earlier ────────────────────────────────────────────────────────────────

test("three cards, the rest is Earlier, order kept", () => {
  const rows = [1, 2, 3, 4, 5, 6, 7];
  assert.deepEqual(ui.splitRecent(rows), {
    cards: [1, 2, 3],
    earlier: [4, 5, 6, 7],
  });
  assert.deepEqual(ui.splitRecent([1, 2, 3]), {
    cards: [1, 2, 3],
    earlier: [],
  });
  assert.deepEqual(ui.splitRecent([1]), { cards: [1], earlier: [] });
  assert.deepEqual(ui.splitRecent([]), { cards: [], earlier: [] });
});

// ── Place line ──────────────────────────────────────────────────────────────────────────

test("a card names a colleague's Personal root as theirs, and reads every other place as the server gives it", () => {
  const alice = { id: "u-alice", displayName: "Alice Example" };
  assert.equal(ui.placeText("Personal"), "Personal");
  assert.equal(ui.placeText("Personal/Documents"), "Personal › Documents");
  assert.equal(ui.placeText("Personal", alice), "Alice Example’s Personal");
  assert.equal(
    ui.placeText("Personal/Sketches", alice),
    "Alice Example’s Personal › Sketches",
  );
  // An organization root, and a shared subfolder whose path starts below the owner's root.
  assert.equal(
    ui.placeText("Team Platform/Designs", alice),
    "Team Platform › Designs",
  );
  assert.equal(ui.placeText("Sketches/Personal", alice), "Sketches › Personal");
  assert.equal(ui.placeText("", alice), "");
  // A colleague's document left in the reader's own Personal root reads as the reader's own.
  assert.equal(
    ui.placeText("Personal/Sketches", alice, true),
    "Personal › Sketches",
  );
});

// ── DG-492: the reader page's order (state image 03) ────────────────────────────────────

test("the reader's page is New in Public, Continue reading, Pinned, Products; Needs you and Since beside", () => {
  const wide = ui.slotsFor("reader", false);
  assert.deepEqual(wide.main, [
    "announcement",
    "newInPublic",
    "continueReading",
    "pinned",
    "products",
  ]);
  assert.deepEqual(wide.side.slice(0, 2), ["needs", "since"]);
  const narrow = ui.slotsFor("reader", true);
  assert.deepEqual(narrow.main.slice(0, 4), [
    "announcement",
    "needs",
    "newInPublic",
    "continueReading",
  ]);
  assert.ok(narrow.main.includes("products"));
});
