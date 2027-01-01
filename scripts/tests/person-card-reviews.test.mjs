/**
 * DG-665: the faces of the publish step, the published versions, the inbox and the feedback lists
 * open into a card that says what the screen already says, and offers nothing to do.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import {
  ME,
  cardOf,
  click,
  faces,
  h,
  key,
  marks,
  settle,
  shown,
  ui,
  window,
} from "./helpers/person-card-surfaces.mjs";
import { folder, uuid } from "./helpers/managed-ui-fixtures.mjs";

after(() => window.close());

const ANN = { id: "subject-ann", displayName: "Ann Lee" };
const BEA = { id: "subject-bea", displayName: "Bea Author" };
const AT = "2026-11-01T10:00:00.000Z";
const other = (name, line) => ({ name, place: "other", line, actions: [] });
/** A sentence beside a face as its card says it: the card is titled with the name. */
const unnamed = (sentence, name) => {
  const rest = sentence.replace(`${name} `, "");
  return rest.charAt(0).toUpperCase() + rest.slice(1);
};

test("the publish steps: the folder's owner beside the first; you and the owner in the review", async () => {
  const personal = folder({ name: "Personal", ownerIds: [ME.id] });
  const open = folder({ name: "Public", slot: "public-root", ownerIds: [] });
  // The draft's folder has its mirror in Public, which the step starts on.
  const child = (parent, name, more = {}) =>
    folder({ parentId: parent.id, name, ownerIds: [], ...more });
  const mine = child(personal, "Diagrams");
  const from = child(mine, "Quark");
  const assets = child(open, "Assets", { slot: "public-assets" });
  const diagrams = child(assets, "Diagrams");
  const to = child(diagrams, "Quark", { ownerIds: [ANN.id], owner: ANN });
  const area = (root, folders) => ({
    status: "ready",
    area: { status: "ready", root, folders, cursor: null },
    error: null,
  });
  ui.configureManaged({
    client: ui.createManagedClient(() => new Promise(() => {})),
  });
  ui.managedNavStore.set({
    personal: area(personal, [mine, from]),
    public: area(open, [assets, diagrams, to]),
    index: { status: "ready", error: null, folders: [] },
  });
  await shown(
    h(ui.SubmitProposalDialog, {
      open: true,
      onOpenChange() {},
      document: {
        id: uuid(),
        title: "Flow",
        folderId: from.id,
        kind: "diagram",
        ownerId: ME.id,
        owner: ME,
        lineage: null,
        publishedAs: null,
      },
      head: {
        id: uuid(),
        reviewBasePublicationId: null,
        createdAt: AT,
        actorId: ME.id,
      },
      toPublic: true,
    }),
    async () => {
      await settle(50);
      const words = (face) =>
        face.parentElement.parentElement.textContent.replace(
          face.textContent,
          "",
        );
      // Where it goes: beside the steps, whose folder it lands in.
      const [side, ...more] = faces(document.body);
      assert.equal(more.length, 0);
      assert.ok(words(side).includes("Ann Lee"));
      assert.deepEqual(
        await cardOf(side),
        other("Ann Lee", unnamed(words(side), "Ann Lee")),
      );
      const atReview = () =>
        document.querySelectorAll('[data-slot="publish-side-co-owner"]')
          .length === 0;
      for (let n = 0; n < 3 && !atReview(); n += 1) {
        await click(
          document.querySelector('[data-slot="dialog-shell-primary"]'),
        );
        await settle(50);
      }
      const all = faces(document.body);
      assert.equal(all.length, 2);
      for (const [face, name] of [
        [all[0], "Mia Self"],
        [all[1], "Ann Lee"],
      ]) {
        // The words beside the face.
        const line = face.parentElement.textContent.replace(
          face.textContent,
          "",
        );
        assert.ok(line.length > 0);
        assert.deepEqual(await cardOf(face), other(name, unnamed(line, name)));
      }
    },
  );
});

test("published versions: who wrote and who approved each", async () => {
  ui.configureManaged({
    client: {
      listPublications: async () => ({
        items: [
          {
            id: "p1",
            number: 1,
            author: BEA,
            approver: ANN,
            createdAt: AT,
          },
        ],
        nextCursor: null,
      }),
    },
  });
  await shown(
    h(ui.PublicationsList, {
      open: true,
      document: { id: "doc-1", kind: "diagram", publicationId: "p1" },
    }),
    async (host) => {
      await settle(50);
      const row = host.querySelector('[data-slot="managed-publication"]');
      const all = faces(row);
      assert.equal(all.length, 2);
      const cards = [await cardOf(all[0]), await cardOf(all[1])];
      assert.deepEqual(
        cards.map((card) => card.name),
        ["Bea Author", "Ann Lee"],
      );
      assert.deepEqual(
        cards.map((card) => card.line),
        ["Proposed this", "Approved this"],
      );
      assert.ok(row.textContent.includes("Proposed by Bea Author"));
      assert.ok(row.textContent.includes("approved by Ann Lee"));
      for (const card of cards) {
        assert.deepEqual([card.place, card.actions], ["other", []]);
      }
    },
  );
});

test("an opened review: who submitted it and who decided it; its row in the list stays a picture", async () => {
  const proposal = {
    id: uuid(),
    targetDocumentId: null,
    targetFolderId: uuid(),
    targetFolderPath: ["Public", "Diagrams"],
    submittedDocumentId: uuid(),
    submittedRevisionId: uuid(),
    submittedTitle: "Flow",
    kind: "diagram",
    summary: "",
    author: BEA,
    status: "approved",
    baseStatus: "current",
    createdAt: AT,
    decisionActor: ANN,
    decisionAt: AT,
    decisionComment: "Well drawn",
    createdDocumentId: null,
  };
  ui.configureManaged({
    client: {
      ...ui.createManagedClient(() => new Promise(() => {})),
      getReview: async () => ({
        value: {
          proposal,
          base: null,
          submitted: {
            root: {
              documentId: proposal.submittedDocumentId,
              id: proposal.submittedRevisionId,
              title: "Flow",
              kind: "diagram",
              yaml: "version: 1\n",
            },
            dependencies: [],
          },
          stalePins: [],
          comparison: {
            exactYamlDiff: "",
            changes: [],
            semanticStatus: "available",
          },
        },
        etag: '"1"',
      }),
    },
  });
  await shown(
    h(ui.ReviewEntry, {
      selection: { kind: "proposal", id: proposal.id },
      subjectId: ME.id,
    }),
    async (host) => {
      await settle(50);
      const all = faces(host);
      assert.equal(all.length, 2, host.textContent);
      for (const [face, name, verb] of [
        [all[0], "Bea Author", "Submitted"],
        [all[1], "Ann Lee", "Approved"],
      ]) {
        const card = await cardOf(face);
        assert.deepEqual(card, other(name, card.line));
        assert.ok(card.line.startsWith(`${verb}, `), card.line);
        const when = card.line.slice(verb.length + 2);
        assert.ok(
          face.parentElement.textContent.includes(
            `${verb} by ${name}, ${when}`,
          ),
        );
      }
    },
  );
  await shown(h(ui.ProposalRow, { proposal, current: false }), async (host) => {
    assert.equal(faces(host).length, 0);
    assert.equal(marks(host).length, 1);
  });
});

test("an inbox entry: the face opens the card, its link still opens the document", async () => {
  let went = 0;
  await shown(
    h(ui.InboxPanel, {
      headingId: "inbox-heading",
      count: { unread: 1, more: false },
      list: {
        items: [
          {
            id: "n1",
            event: "owner-handover",
            read: false,
            actor: ANN,
            count: 1,
            createdAt: AT,
            updatedAt: AT,
            document: { documentId: "doc-1", kind: "diagram", title: "Flow" },
          },
        ],
        cursor: null,
        status: "ready",
        error: null,
        emptyContinuation: false,
      },
      onRetry() {},
      onMore() {},
      onMarkRead: async () => true,
      onMarkAllRead: async () => true,
      onNavigate: () => (went += 1),
    }),
    async (host) => {
      const row = host.querySelector('[data-slot="managed-inbox-entry"]');
      const [face] = faces(row);
      const line = face.nextElementSibling.textContent;
      assert.ok(line.includes("Ann Lee"), line);
      assert.deepEqual(
        await cardOf(face),
        other("Ann Lee", unnamed(line, "Ann Lee")),
      );
      assert.equal(went, 0);
    },
  );
});

test("the inbox opens on itself, not on a face, and Shift+Tab goes back to the bell", async () => {
  const entry = {
    id: "entry-1",
    event: "owner-handover",
    read: true,
    actor: ANN,
    count: 1,
    createdAt: AT,
    updatedAt: AT,
    document: { documentId: "doc-1", kind: "diagram", title: "Flow" },
  };
  const inbox = ui.resetSharedInbox(() => ({
    inbox: async () => ({ items: [entry], nextCursor: null }),
    inboxUnread: async () => ({ unread: 0, more: false }),
  }));
  // Read at an earlier opening, and nothing unread: a face is the first stop in it.
  await inbox.pager.load();
  try {
    await shown(h(ui.InboxButton), async (host) => {
      const bell = host.querySelector('[data-slot="managed-inbox-button"]');
      const opened = [];
      const note = (event) => opened.push(event.target.dataset.slot);
      bell.focus();
      document.addEventListener("focusin", note);
      await click(bell);
      await settle(50);
      document.removeEventListener("focusin", note);
      const content = document.querySelector('[data-slot="managed-inbox"]');
      assert.equal(faces(content).length, 1);
      assert.deepEqual(opened, ["managed-inbox"]);
      assert.ok(document.activeElement.isSameNode(content));
      await key(content, "Tab", { shiftKey: true });
      await settle(50);
      assert.equal(
        document.querySelectorAll('[data-slot="managed-inbox"]').length,
        0,
      );
      assert.ok(document.activeElement.isSameNode(bell));
    });
  } finally {
    ui.resetSharedInbox();
  }
});

const feedback = {
  id: "fb-1",
  kind: "bug",
  title: "Cut-off button",
  status: "filed",
  issueNumber: null,
  issueUrl: null,
  createdAt: AT,
  updatedAt: AT,
  submitter: BEA,
  page: { url: "http://localhost/#home", documentTitle: null },
  marks: [],
  lastError: null,
};

test("feedback: who sent it, in the row and in full, and who changed the settings", async () => {
  const client = {
    settings: async () => ({
      settings: {
        repository: "example-org/atlas-feedback",
        tokenSet: true,
        tokenHint: "…abcd",
        updatedAt: AT,
        updatedBy: ANN,
      },
      etag: '"v1"',
    }),
    adminList: async () => ({ items: [feedback], nextCursor: null }),
  };
  await shown(h(ui.AdminFeedbackTab, { client }), async (host) => {
    await settle(50);
    const when = ui.formatWhen(AT);
    const row = host.querySelector('[data-slot="feedback-row"]');
    const [changed] = faces(host).filter((face) => !row.contains(face));
    assert.deepEqual(
      await cardOf(changed),
      other("Ann Lee", `Changed these settings, ${when}`),
    );
    const sent = other("Bea Author", `Sent this feedback · ${when}`);
    assert.deepEqual(await cardOf(faces(row)[0]), sent);
    // The row's title covers the row; the face lies above it, as the issue link does.
    assert.match(faces(row)[0].parentElement.className, /\brelative\b/);
    const full = () =>
      document.querySelectorAll('[data-slot="feedback-detail"]').length;
    assert.equal(full(), 0, "the submission stays closed");
    await click(row.querySelector('[data-slot="feedback-open"]'));
    assert.equal(full(), 1);
    const detail = document.querySelector('[data-slot="feedback-detail"]');
    assert.deepEqual(await cardOf(faces(detail)[0]), sent);
  });
});

test("sending feedback: your own face beside your name", async () => {
  await shown(
    h(ui.FeedbackOverlay, {
      capture: {
        url: "blob:feedback-test",
        blob: new Blob(),
        viewport: { width: 800, height: 600 },
        devicePixelRatio: 1,
        method: "dom",
      },
      onClose() {},
      returnFocus() {},
    }),
    async () => {
      const all = faces(document.body);
      assert.equal(all.length, 1);
      assert.deepEqual(
        await cardOf(all[0]),
        other("Mia Self", "Sends this feedback"),
      );
    },
  );
});
