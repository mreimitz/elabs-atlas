/**
 * DG-228 D4: the two template inbox entries join the inbox. A page holding them parses (before
 * D4 one such row refused the whole page), each reads as one plain sentence naming the story,
 * a migration row offers its slides, and the expanded list names each slide by its place and
 * title, the story as a whole first, never by an id. Every fixture is first checked against the
 * contract (`TemplateInboxEntry`, `InboxPage` items). Static rendering, no browser, no server.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  managedValidator,
  page,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "", origin: "http://x" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const guards = await load("src/managed/guards.ts");
const inbox = await load("src/managed/inbox.ts");
const button = await load("src/managed/inbox-button.tsx");
const { parsePresentation } = await load("server/managed/story-source.mjs");
const { slideNames } = await load(
  "src/story-player/compare/template-slide-diff.ts",
);

const STORY = uuid(7301);
const TEMPLATE = uuid(7302);
const PUBLICATION = uuid(7303);
const AT = "2026-11-07T09:30:00.000Z";
const LONG =
  "A quarterly review whose title goes on long enough to wrap twice in the inbox popover";

const published = (over = {}) => ({
  id: uuid(7310),
  event: "template-published",
  createdAt: AT,
  read: false,
  document: { documentId: STORY, title: "Quarterly review" },
  template: {
    kind: "story-template",
    documentId: TEMPLATE,
    title: "House brand",
    name: "house",
    version: "1.1.0",
    step: "minor",
    publicationId: PUBLICATION,
    publicationNumber: 2,
  },
  ...over,
});
const migrated = (over = {}) => ({
  ...published(),
  id: uuid(7311),
  event: "template-migration",
  template: { ...published().template, version: "2.0.0", step: "major" },
  migration: { valid: false, diagnosticTotal: 7, slides: 3 },
  ...over,
});
const part = () => ({
  id: uuid(7312),
  event: "part-republished",
  createdAt: AT,
  read: true,
  document: { documentId: uuid(7313), title: "Payments overview" },
  part: {
    documentId: uuid(7314),
    kind: "component",
    title: "Card gateway",
    publicationId: uuid(7315),
    publicationNumber: 3,
  },
});

function valid(name, body) {
  const validate = managedValidator(name);
  assert.ok(
    validate(body),
    `${name}: ${JSON.stringify(validate.errors, null, 1)}`,
  );
}

const panel = (items) =>
  renderToStaticMarkup(
    h(button.InboxPanel, {
      headingId: "inbox-heading",
      count: { unread: items.length, more: false },
      list: {
        items,
        cursor: null,
        status: "ready",
        error: null,
        emptyContinuation: false,
      },
      onRetry() {},
      onMore() {},
      onMarkRead: async () => true,
      onMarkAllRead: async () => true,
      onNavigate() {},
    }),
  );

test("an inbox page holding both template entries parses, beside the other entries", () => {
  const entries = [published(), migrated(), part()];
  for (const entry of entries.slice(0, 2)) valid("TemplateInboxEntry", entry);
  // The schema's InboxPage takes them beside the other entries (DG-228 D3).
  valid("InboxPage", page(entries));
  const parsed = guards.parseInboxPage(page(entries));
  assert.deepEqual(parsed.items, entries);
  // Not switchable in Settings, like a part notice.
  for (const event of guards.INBOX_TEMPLATE_EVENTS)
    assert.ok(!guards.NOTIFICATION_EVENTS.includes(event), event);
  // Still strict: a migration entry without its summary refuses the page.
  const broken = migrated();
  delete broken.migration;
  assert.throws(() => guards.parseInboxPage(page([broken])));
  // And a published entry carrying a migration summary.
  assert.throws(() =>
    guards.parseInboxPage(
      page([{ ...published(), migration: migrated().migration }]),
    ),
  );
});

test("each template entry leads with the event, and the row (not the line) names and opens the story", () => {
  const [newer, major] = guards.parseInboxPage(
    page([published(), migrated()]),
  ).items;
  assert.equal(inbox.inboxLine(newer), "House brand 1.1.0 is available");
  assert.equal(
    inbox.inboxLine(major),
    "7 problems on 3 slides under House brand 2.0.0",
  );
  const clean = guards.parseInboxPage(
    page([
      migrated({ migration: { valid: true, diagnosticTotal: 0, slides: 0 } }),
    ]),
  ).items[0];
  assert.equal(inbox.inboxLine(clean), "No problems under House brand 2.0.0");
  for (const entry of [newer, major]) {
    const row = inbox.inboxRow(entry);
    assert.equal(row.href, `#m/doc/${STORY}`);
    assert.equal(row.documentTitle, "Quarterly review");
    assert.equal(row.person, null, "no person caused it");
  }
  assert.equal(inbox.inboxRow(newer).migration, null);
  assert.deepEqual(inbox.inboxRow(major).migration, {
    storyId: STORY,
    publicationId: PUBLICATION,
    slides: 3,
    total: 7,
  });
  assert.equal(inbox.inboxRow(clean).migration, null, "nothing to expand");
});

test("a theme or document design's major tells each kind what it does to this document", () => {
  const entry = (kind, title, migration) =>
    guards.parseInboxPage(
      page([
        migrated({
          template: { ...migrated().template, kind, title },
          migration,
        }),
      ]),
    ).items[0];
  const clean = { valid: true, diagnosticTotal: 0, slides: 0 };
  // The line says what the approval did to this document, which is no matter of its kind.
  const stays = { ...clean, outcome: "stays" };
  const follows = { ...clean, outcome: "follows" };
  assert.equal(
    inbox.inboxLine(entry("theme", "Corporate", stays)),
    "Corporate 2.0.0 is a new major version. This stays on the current one.",
  );
  assert.equal(
    inbox.inboxLine(entry("theme", "Corporate", follows)),
    "Corporate 2.0.0 is a new major version. This now uses it.",
  );
  assert.equal(
    inbox.inboxLine(entry("document-design", "Whitepaper", stays)),
    "Whitepaper 2.0.0 is a new major version. This stays on the current one.",
  );
  assert.equal(
    inbox.inboxLine(entry("document-design", "Whitepaper", follows)),
    "Whitepaper 2.0.0 is a new major version. This now uses it.",
  );
  // An entry from before the outcome was kept claims neither.
  assert.equal(
    inbox.inboxLine(entry("theme", "Corporate", clean)),
    "Corporate 2.0.0 is a new major version.",
  );
  assert.throws(() =>
    entry("theme", "Corporate", { ...clean, outcome: "moved" }),
  );
  // A story design's major keeps its own line: a story moves to it when it is approved again.
  assert.equal(
    inbox.inboxLine(entry("story-template", "House brand", clean)),
    "No problems under House brand 2.0.0",
  );
  // A design's problems belong to the whole document: a count, and no slides to open.
  const problems = entry("document-design", "Whitepaper", {
    valid: false,
    diagnosticTotal: 2,
    slides: 0,
  });
  assert.equal(inbox.inboxLine(problems), "2 problems under Whitepaper 2.0.0");
  assert.equal(inbox.inboxRow(problems).migration, null);
  // A minor of a document design is announced like a story design's.
  const newer = guards.parseInboxPage(
    page([
      published({
        template: {
          ...published().template,
          kind: "document-design",
          title: "Whitepaper",
        },
      }),
    ]),
  ).items[0];
  assert.equal(inbox.inboxLine(newer), "Whitepaper 1.1.0 is available");
});

test("the entries of one story group under it; a migration row offers its slides, closed", () => {
  const items = guards.parseInboxPage(
    page([
      published({ document: { documentId: STORY, title: LONG } }),
      migrated({ document: { documentId: STORY, title: LONG } }),
      part(),
    ]),
  ).items;
  const html = panel(items);
  const groups = html.split('data-slot="managed-inbox-group"').slice(1);
  assert.equal(groups.length, 2, "the story's two entries share one group");
  assert.equal(
    (groups[0].match(/data-slot="managed-inbox-entry"/g) ?? []).length,
    2,
  );
  assert.match(groups[0], /data-slot="managed-inbox-slides-toggle"/);
  assert.match(groups[0], /aria-expanded="false"/);
  assert.match(groups[0], />Show the 3 slides</);
  assert.doesNotMatch(html, /data-slot="managed-inbox-slides"/);
  assert.doesNotMatch(groups[1], /managed-inbox-slides-toggle/);
  // Plain words: no ids or template names in what the rows say.
  const text = html.replace(/<[^>]+>/g, " ");
  assert.doesNotMatch(text, /[0-9a-f]{8}-[0-9a-f]{4}-/);
  assert.doesNotMatch(text, /\bhouse\b/);
});

test("the expanded list names each slide by its place and title, the story as a whole first", () => {
  const source = [
    "---",
    "template: house",
    "---",
    "",
    "--- {#s-cover layout=cover}",
    "# Welcome to ==the review==",
    "",
    "--- {#s-plan layout=title-content}",
    "# The plan",
    "",
    "--- {#s-close layout=closing}",
    "",
  ].join("\n");
  const names = slideNames(parsePresentation(source).slides);
  assert.deepEqual(Object.fromEntries(names), {
    "s-cover": { number: 1, title: "Welcome to the review" },
    "s-plan": { number: 2, title: "The plan" },
    "s-close": { number: 3, title: null },
  });
  const d = (message) => ({ severity: "error", message, stage: "template" });
  const slides = button.migrationSlideGroups(
    {
      diagnosticTotal: 9,
      slides: [
        { slide: "s-close", diagnostics: [d("Layout closing was removed.")] },
        { slide: "s-plan", diagnostics: [d("Region body is too long.")] },
        { slide: null, diagnostics: [d("Kind customer-pitch was removed.")] },
        { slide: "s-gone", diagnostics: [d("Layout quote was removed.")] },
      ],
    },
    names,
  );
  assert.deepEqual(
    slides.groups.map((group) => group.label),
    ["The story as a whole", "Slide 2 · The plan", "Slide 3", "A slide"],
  );
  assert.deepEqual(slides.groups[1].messages, ["Region body is too long."]);
  assert.equal(slides.shown, 4);
  assert.equal(slides.total, 9);
  assert.equal(
    inbox.INBOX_LABELS.moreProblems(slides.shown, slides.total),
    "Showing 4 of 9 problems.",
  );
  for (const group of slides.groups) assert.doesNotMatch(group.label, /s-/);
});
