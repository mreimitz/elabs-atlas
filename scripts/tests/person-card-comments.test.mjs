/**
 * DG-665: who wrote a comment or a reply opens into their card, with Reply where the thread takes
 * one. The face of a thread's first comment lies beside the card's own button, never in it. A face
 * inside a control, and the writer's own mark on the composer, only show the person.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import {
  ME,
  act,
  cardOf,
  click,
  faces,
  h,
  marks,
  openCard,
  popOpen,
  settle,
  shown,
  ui,
  window,
} from "./helpers/person-card-surfaces.mjs";

const { comments } = ui;
const DOC = "11111111-1111-4111-8111-111111111111";
const ADA = { id: "subject-ada", displayName: "Ada Writer", markerColor: 0 };
const BEN = { id: "subject-ben", displayName: "Ben Reader", markerColor: 1 };
after(() => {
  comments.unbind(DOC);
  window.close();
});

const HOUR = 3_600_000;
const entry = (id, person, extra = {}) => ({
  id,
  threadId: "t1",
  authorId: person.id,
  author: person,
  body: `Words of ${id}`,
  mentions: [],
  mentionGroups: [],
  pictureId: null,
  createdAt: new Date(Date.now() - 2 * HOUR).toISOString(),
  editedAt: null,
  deletedAt: null,
  ...extra,
});
function seed({ status = "open", reply = {}, closed = false } = {}) {
  const first = entry("e1", ADA);
  const thread = {
    id: "t1",
    documentId: DOC,
    anchor: { kind: "element", elementId: "api" },
    anchorLabel: "API",
    revisionId: DOC,
    publicationId: null,
    publicationNumber: null,
    proposalId: null,
    mode: "comment",
    status,
    createdBy: ADA.id,
    author: ADA,
    createdAt: first.createdAt,
    resolvedBy: null,
    resolvedAt: null,
    resolvedNote: null,
    resolvedRevisionId: null,
    orphaned: false,
    orphanedRevisionId: null,
  };
  const read = {
    status: "ready",
    error: null,
    data: {
      thread,
      entries: [first, entry("e2", BEN, reply)],
      truncated: false,
      lastReadAt: null,
      muted: false,
      people: [ADA, BEN],
    },
  };
  comments.store.set({
    ...comments.store.get(),
    host: {
      documentId: DOC,
      subjectId: ME.id,
      moderate: true,
      shownPublication: null,
      assetHash: "#doc/Team/flow.yaml",
    },
    threads: [
      {
        ...thread,
        firstEntry: first,
        entryCount: 2,
        lastReadAt: null,
        muted: false,
      },
    ],
    filter: { ...comments.store.get().filter, status: "all" },
    load: "ready",
    visible: true,
    panelOpen: true,
    openThreadId: closed ? null : "t1",
    view: closed ? null : read,
  });
  return read;
}
const panel = (props = {}) => h(ui.CommentsPanelBody, props);
const FIELD = '[data-slot="comment-composer"] textarea';
const thread = (host) => host.querySelector('li[data-thread="t1"]');
const opener = (host) =>
  thread(host).querySelector('[data-slot="comment-card"]');
/** The face of the thread's first comment; `reply` is the one of the reply under it. */
const author = (host) => {
  const found = [
    ...thread(host).querySelectorAll(
      ':scope > :not([data-slot="comment-thread-body"]) [data-slot="person-button"]',
    ),
  ];
  assert.equal(found.length, 1);
  return found[0];
};
const reply = (host) =>
  host.querySelector('[data-entry="e2"] [data-slot="person-button"]');
/** The panel in each of its looks; only the reader's has the small faces. */
const LOOKS = [
  [{}, "md", "size-8", ["start-3", "top-3"]],
  [{ appearance: "reading" }, "sm", "size-6", ["start-0", "top-1"]],
];

test("a reply's face opens the card; Reply puts the keyboard in the thread's reply field", async () => {
  seed();
  await shown(panel(), async (host) => {
    const card = await openCard(reply(host));
    // The row's own short age.
    const age = host.querySelector('[data-entry="e2"] time').textContent;
    assert.ok(age.length > 0);
    assert.deepEqual(
      [card.name, card.place, card.line, card.actions],
      ["Ben Reader", "comment", `Wrote this · ${age}`, ["Reply"]],
    );
    await card.press(0);
    await settle(50);
    assert.equal(popOpen(), false);
    const field = host.querySelector('[data-slot="comment-composer"] textarea');
    assert.ok(document.activeElement.isSameNode(field));
  });
});

test("no Reply where the thread has no reply field: read only, and resolved", async () => {
  for (const [status, props] of [
    ["open", { readOnly: true }],
    ["resolved", {}],
  ]) {
    seed({ status });
    await shown(panel(props), async (host) => {
      const fields = host.querySelectorAll(
        '[data-slot="comment-thread-body"] [data-slot="comment-composer"]',
      );
      assert.equal(fields.length, 0);
      const { name, actions } = await cardOf(reply(host));
      assert.deepEqual([name, actions], ["Ben Reader", []], status);
      const resolved = status === "resolved";
      const first = await cardOf(author(host), { resolved });
      assert.deepEqual([first.name, first.actions], ["Ada Writer", []], status);
    });
  }
});

test("someone no longer known still has a named card", async () => {
  seed({ reply: { author: null } });
  await shown(panel(), async (host) => {
    const { name, actions } = await cardOf(reply(host));
    assert.deepEqual([name, actions], ["Unnamed person", ["Reply"]]);
  });
});

test("the first comment's face lies beside the card's button, over the space that keeps, closed and open; Add comment and the composer stay pictures", async () => {
  for (const [props, size, space, at] of LOOKS)
    for (const closed of [true, false]) {
      seed({ closed });
      await shown(panel(props), async (host) => {
        const button = opener(host);
        assert.equal(button.getAttribute("aria-expanded"), String(!closed));
        // The card's button has the words and a space of the face's size, and no face.
        assert.equal(button.parentElement.tagName, "LI");
        assert.match(button.textContent, /Ada Writer/);
        assert.equal(faces(button).length, 0);
        assert.equal(marks(button).length, 0);
        const kept = button.querySelectorAll(
          '[data-slot="comment-face-space"]',
        );
        assert.equal(kept.length, 1);
        assert.ok(kept[0].classList.contains(space));
        const face = author(host);
        assert.equal(
          face
            .querySelector('[data-slot="person-avatar"]')
            .getAttribute("data-face-size"),
          size,
        );
        const place = face.parentElement;
        assert.ok(button.nextElementSibling.isSameNode(place));
        for (const name of ["absolute", ...at])
          assert.ok(place.classList.contains(name), name);
        assert.equal(host.querySelectorAll("button button").length, 0);
      });
    }
  // The faces inside Add comment and on the composer only show the person.
  comments.store.set({
    ...comments.store.get(),
    openThreadId: null,
    threads: [],
  });
  await shown(panel({ start: { run() {} } }), async (host) => {
    const add = host.querySelector('[data-slot="comments-add"]');
    assert.equal(add.tagName, "BUTTON");
    assert.equal(marks(add).length, 1);
    assert.equal(faces(host).length, 0);
    assert.ok(add.textContent.trim().length > 0, "the control has its words");
  });
  await shown(
    h(ui.CommentComposer, { kind: "thread", documentId: DOC, floating: true }),
    async (host) => {
      assert.equal(marks(host).length, 1);
      assert.equal(faces(host).length, 0);
      assert.match(host.textContent, /Mia Self/);
    },
  );
});

test("the first comment's card: who wrote it and when; Reply opens the closed thread at its reply field", async () => {
  for (const [props] of LOOKS) {
    const view = seed({ closed: true });
    await shown(panel(props), async (host) => {
      const card = await openCard(author(host));
      assert.deepEqual(
        [card.name, card.place, card.line, card.actions, card.ink],
        [
          "Ada Writer",
          "comment",
          "Wrote this · 2 h",
          ["Reply"],
          ui.personInk(ADA.id),
        ],
      );
      // The card's own button did not hear the click.
      assert.equal(comments.store.get().openThreadId, null);
      await card.press(0);
      assert.equal(popOpen(), false);
      assert.equal(comments.store.get().openThreadId, "t1");
      // The thread is read.
      await act(async () =>
        comments.store.set({ ...comments.store.get(), view }),
      );
      await settle(50);
      const field = thread(host).querySelector(FIELD);
      assert.ok(document.activeElement.isSameNode(field));
    });
  }
});

test("the first comment's Reply in the open thread puts the keyboard in its reply field", async () => {
  for (const [props] of LOOKS) {
    seed();
    await shown(panel(props), async (host) => {
      const card = await openCard(author(host));
      assert.deepEqual(
        [card.line, card.actions],
        ["Wrote this · 2 h", ["Reply"]],
      );
      await card.press(0);
      await settle(50);
      assert.equal(popOpen(), false);
      assert.equal(comments.store.get().openThreadId, "t1");
      const field = thread(host).querySelector(FIELD);
      assert.ok(document.activeElement.isSameNode(field));
    });
  }
});

test("an open thread that is not read yet has no reply field, and its face no Reply", async () => {
  seed();
  comments.store.set({
    ...comments.store.get(),
    view: { status: "loading", error: null, data: null },
  });
  await shown(panel(), async (host) => {
    assert.equal(host.querySelectorAll(FIELD).length, 0);
    assert.deepEqual((await cardOf(author(host))).actions, []);
  });
});

test("a resolved thread's author is grey in the page and in the card, without Reply; read only has none either", async () => {
  for (const closed of [true, false]) {
    seed({ status: "resolved", closed });
    await shown(panel(), async (host) => {
      const face = author(host);
      const drawn = face.querySelector('[data-slot="person-avatar"]');
      assert.equal(drawn.getAttribute("data-ink"), ui.RESOLVED_INK);
      const card = await openCard(face, { resolved: true });
      assert.deepEqual(
        [card.name, card.actions, card.ink],
        ["Ada Writer", [], ui.RESOLVED_INK],
      );
      // The face in the card is the same one, still grey.
      assert.equal(drawn.getAttribute("data-ink"), ui.RESOLVED_INK);
      await card.close();
    });
  }
  seed({ closed: true });
  await shown(panel({ readOnly: true }), async (host) => {
    assert.deepEqual((await cardOf(author(host))).actions, []);
  });
});

test("the rest of the first comment's card opens and closes the thread, and raises its anchor", async () => {
  seed({ closed: true });
  await shown(panel(), async (host) => {
    assert.equal(faces(opener(host)).length, 0);
    await click(opener(host).querySelector('[data-slot="comment-body"]'));
    assert.equal(comments.store.get().openThreadId, "t1");
    await click(opener(host));
    assert.equal(comments.store.get().openThreadId, null);
    await act(async () => opener(host).focus());
    assert.equal(comments.store.get().focusedThreadId, "t1");
    await act(async () => opener(host).blur());
    assert.equal(comments.store.get().focusedThreadId, null);
    await act(async () =>
      author(host).dispatchEvent(
        new window.MouseEvent("mouseover", { bubbles: true }),
      ),
    );
    assert.equal(comments.store.get().focusedThreadId, "t1", "over the face");
  });
});

test("a thread listed away from its asset has the card too, and nothing to do in it", async () => {
  seed({ closed: true });
  const went = [];
  await shown(
    h(
      "ul",
      null,
      h(ui.ThreadCard, {
        thread: comments.store.get().threads[0],
        number: 1,
        shownPublication: null,
        focused: false,
        viewerId: ME.id,
        onOpen: (id) => went.push(id),
      }),
    ),
    async (host) => {
      const { name, line, actions } = await cardOf(author(host));
      assert.deepEqual(
        [name, line, actions],
        ["Ada Writer", "Wrote this · 2 h", []],
      );
      assert.deepEqual(went, []);
      await click(opener(host));
      assert.deepEqual(went, ["t1"]);
    },
  );
});
