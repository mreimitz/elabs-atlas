/**
 * DG-262: the Project page's People tab, Follow and Releases as drawn (RS-23 board 04 and 05),
 * rendered without a browser: what the owner, a contributor, an administrator and someone else
 * are offered; the apply form's words; Follow / Following on the page and on a card (none on a
 * draft or when the server did not say); and a releases document read as the changelog
 * timeline. The server decides every write; these tests pin what the UI offers.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  managedSession,
  SUBJECT,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const {
  CardFollow,
  cardMember,
  formatReleaseDay,
  GateSessionProvider,
  PEOPLE_LABELS,
  ProjectApplyForm,
  ProjectCardView,
  ProjectFollowButton,
  ProjectPeople,
  ReleaseTimeline,
  releasesFromDocument,
  timelineReleases,
  TooltipProvider,
} = (
  await runnerImport(`${root}scripts/tests/helpers/project-people-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const OWNER = uuid(7001);
const JANA = uuid(7002);
const PIERRE = uuid(7003);
const DOC = uuid(7004);
const FOLDER = uuid(7005);

const text = (html) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ");

function render(element, session = managedSession()) {
  // The shell's tooltip provider: Transfer… and the × carry tooltips.
  return renderToStaticMarkup(
    h(
      TooltipProvider,
      null,
      h(GateSessionProvider, { value: session }, element),
    ),
  );
}

function as(subjectId, deploymentRole = "employee") {
  const session = managedSession();
  return {
    ...session,
    deploymentRole,
    subject: { ...session.subject, id: subjectId },
  };
}

const application = {
  id: uuid(7010),
  projectDocumentId: DOC,
  applicant: { id: PIERRE, displayName: "Pierre Lambert" },
  note: "I can take the French customer-story template.",
  createdAt: "2026-10-25T10:00:00Z",
  status: "open",
  decidedBy: null,
  decidedAt: null,
  comment: null,
};

function people(overrides = {}) {
  return h(ProjectPeople, {
    documentId: DOC,
    folderId: FOLDER,
    owner: { id: OWNER, displayName: "Manuel Reimitz" },
    contributors: [
      { id: JANA, displayName: "Jana Sørensen", since: "2026-09-12" },
    ],
    applications: [],
    followerCount: 14,
    etag: '"doc-1"',
    open: false,
    onResolved() {},
    onChanged() {},
    ...overrides,
  });
}

test("the owner sees open applications, Transfer…, Add person, × remove, the followers and the hint", () => {
  const html = render(people({ applications: [application] }), as(OWNER));
  const words = text(html);
  assert.match(words, /Open applications/);
  assert.match(html, new RegExp(`data-application="${application.id}"`));
  assert.match(words, /Pierre Lambert/);
  assert.match(words, /“I can take the French customer-story template\.”/);
  assert.match(html, /aria-label="Approve Pierre Lambert&#x27;s application"/);
  assert.match(words, /Approve/);
  assert.match(words, /Decline…/);
  assert.match(html, /data-slot="project-transfer"/);
  assert.match(words, /Transfer…/);
  assert.match(html, /data-slot="project-add-person"/);
  assert.match(html, new RegExp(`data-remove-contributor="${JANA}"`));
  assert.match(html, /aria-label="Remove Jana Sørensen"/);
  // The note only: the Follow button carries the count.
  assert.match(words, /Contributors follow automatically\./);
  assert.doesNotMatch(words, /14 · contributors/);
  // The owners' note is gone; the remove button's tooltip says what removing does.
  assert.doesNotMatch(words, /Removing a contributor/);
  // The day as the releases write theirs, never the raw ISO string or the byline's long day.
  assert.match(words, new RegExp(`since ${formatReleaseDay("2026-09-12")}`));
  assert.doesNotMatch(words, /2026-09-12/);
  assert.doesNotMatch(words, /12 September 2026/);
  // One of the project's people does not apply.
  assert.doesNotMatch(html, /data-slot="project-apply"/);
});

test("a contributor adds and removes people but does not transfer ownership", () => {
  const html = render(people(), as(JANA));
  assert.match(html, /data-slot="project-add-person"/);
  assert.match(html, /data-remove-contributor=/);
  assert.doesNotMatch(html, /data-slot="project-transfer"/);
});

test("an administrator transfers ownership without being one of the people", () => {
  const html = render(people(), as(uuid(7020), "platform-administrator"));
  assert.match(html, /data-slot="project-transfer"/);
  assert.doesNotMatch(html, /data-slot="project-add-person"/);
  assert.doesNotMatch(html, /data-remove-contributor=/);
  assert.doesNotMatch(text(html), /administrators may set anyone/);
});

test("someone else sees the people and the followers only; no applications are drawn", () => {
  const html = render(people({ applications: [] }), as(PIERRE));
  assert.doesNotMatch(html, /data-slot="project-transfer"/);
  assert.doesNotMatch(html, /data-slot="project-add-person"/);
  assert.doesNotMatch(html, /data-remove-contributor=/);
  assert.doesNotMatch(html, /data-slot="project-applications"/);
  assert.doesNotMatch(text(html), /Removing a contributor/);
  assert.match(text(html), /Contributors follow automatically\./);
  // The followers row waits for the server's count.
  assert.doesNotMatch(
    render(people({ followerCount: null }), as(PIERRE)),
    /data-slot="project-followers"/,
  );
});

test("the apply form has the board's placeholder, buttons and hint", () => {
  const html = render(
    h(ProjectApplyForm, { documentId: DOC, onSent() {}, onCancel() {} }),
  );
  assert.match(html, /placeholder="Tell the owner what you would work on…"/);
  assert.match(html, /maxLength="1000"/);
  const words = text(html);
  assert.match(words, /Cancel/);
  assert.match(words, /Send application/);
  assert.match(
    words,
    /One open application per person and project; the applicant is notified when it is decided\./,
  );
});

test("Follow on the page: Follow, Following · N, and a member's disabled Following", () => {
  const button = (props) =>
    render(
      h(ProjectFollowButton, {
        documentId: DOC,
        name: "Atlas",
        followerCount: 3,
        member: false,
        following: false,
        showCount: true,
        ...props,
      }),
    );
  const off = button();
  assert.match(text(off), /Follow/);
  assert.doesNotMatch(off, /data-following/);
  assert.doesNotMatch(off, / disabled=""/);
  const on = button({ following: true });
  assert.match(text(on), /Following · 3/);
  assert.match(on, /data-following/);
  const member = button({ member: true });
  assert.match(text(member), /Following · 3/);
  assert.match(member, / disabled=""/);
  assert.match(member, /title="You follow Atlas as one of its people/);
});

function card(overrides = {}) {
  return {
    folderId: FOLDER,
    documentId: DOC,
    name: "Atlas",
    slug: "atlas",
    type: "software",
    stage: "building",
    summary: null,
    iconDocumentId: null,
    coverDocumentId: null,
    owner: { id: OWNER, displayName: "Manuel Reimitz" },
    contributorCount: 1,
    followerCount: 3,
    tags: [],
    products: [],
    lastRelease: null,
    lastActivityAt: "2026-10-25T10:00:00Z",
    draft: false,
    publicationId: uuid(7030),
    etag: '"doc-1"',
    permissions: { setStage: false },
    following: false,
    ...overrides,
  };
}

const drawnCard = (one, session = managedSession()) =>
  render(
    h(ProjectCardView, { card: one, follow: h(CardFollow, { card: one }) }),
    session,
  );

test("a card shows Follow beside Open, Following once followed, and none on a draft or without the server's word", () => {
  const html = drawnCard(card());
  assert.match(html, /data-slot="project-follow"/);
  assert.match(html, /data-slot="project-card-open"/);
  assert.match(text(html), /Follow/);
  assert.match(text(drawnCard(card({ following: true }))), /Following/);
  assert.doesNotMatch(
    drawnCard(card({ draft: true })),
    /data-slot="project-follow"/,
  );
  assert.doesNotMatch(
    drawnCard(card({ following: null })),
    /data-slot="project-follow"/,
  );
  // The Explorer grid's embed has no Open, but keeps Follow.
  const grid = render(
    h(ProjectCardView, {
      card: card(),
      embed: true,
      linked: false,
      follow: h(CardFollow, { card: card() }),
    }),
  );
  assert.match(grid, /data-slot="project-follow"/);
  assert.doesNotMatch(grid, /data-slot="project-card-open"/);
});

test("a member's card hides its disabled Following until hover, like a reader's Follow", () => {
  // The owner's own card: Following is disabled. The hiding sits on a wrapper, because the
  // button's disabled fade on the same element would win and leave a pale pill over the name.
  const html = drawnCard(
    card({
      owner: { id: SUBJECT, displayName: "Manuel Reimitz" },
      following: true,
    }),
  );
  const button =
    html.match(/<button[^>]*data-slot="project-follow"[^>]*>/)?.[0] ?? "";
  assert.match(button, /\bdisabled\b/);
  assert.doesNotMatch(button, /(^|\s|")opacity-0(\s|")/);
  assert.match(
    html,
    /<span data-slot="project-card-follow" class="[^"]*(^|\s|")opacity-0(\s|")[^"]*group-hover\/project:opacity-100/,
  );
});

test("cardMember: the owner, or a co-owner the stage permission stands for, but not an administrator", () => {
  assert.equal(cardMember(card(), OWNER, false), true);
  assert.equal(cardMember(card(), SUBJECT, false), false);
  assert.equal(
    cardMember(card({ permissions: { setStage: true } }), SUBJECT, false),
    true,
  );
  assert.equal(
    cardMember(card({ permissions: { setStage: true } }), SUBJECT, true),
    false,
  );
  assert.equal(cardMember(card(), null, false), false);
  // The owner's own card shows a disabled Following.
  const own = drawnCard(card(), as(OWNER));
  assert.match(own, / disabled=""/);
  assert.match(text(own), /Following/);
});

test("a releases document reads as the changelog timeline, newest first, a dateless heading kept", async () => {
  const markdown = await readFile(
    `${root}scripts/tests/fixtures/release-notes/02-irregular.md`,
    "utf8",
  );
  const releases = releasesFromDocument(markdown);
  const entries = timelineReleases(releases);
  assert.equal(entries.length, releases.length);
  assert.equal(entries[0].current, true);
  assert.ok(entries.slice(1).every((entry) => !entry.current));
  for (const [index, release] of releases.entries()) {
    assert.equal(entries[index].badge, release.version);
    assert.equal(entries[index].date, release.date);
    assert.equal(
      entries[index].title,
      release.version === null ? (release.heading ?? null) : null,
    );
  }
  const html = renderToStaticMarkup(
    h(ReleaseTimeline, {
      label: "Releases of Atlas",
      releases: entries,
      idPrefix: "t",
    }),
  );
  assert.match(html, /aria-label="Releases of Atlas"/);
  assert.equal(html.match(/data-release=/g)?.length ?? 0, releases.length);
});

test("DG-664: every row of the People tab shows the 32 px face", () => {
  const html = render(people({ applications: [application] }), as(OWNER));
  const sizes = [...html.matchAll(/data-face-size="(\w+)"/g)].map((m) => m[1]);
  // The applicant, the owner and the contributor.
  assert.deepEqual(sizes, ["md", "md", "md"]);
});
