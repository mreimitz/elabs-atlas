/**
 * DG-665: who saved a version opens into their card, with Compare where the version's own Compare
 * is. The face stands beside the row's toggle, not in it: one opens the card, the other the version.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { act } from "react";
import {
  ME,
  cardOf,
  click,
  faces,
  h,
  marks,
  openCard,
  popOpen,
  shown,
  ui,
  window,
} from "./helpers/person-card-surfaces.mjs";

after(() => window.close());

const DANA = { id: "subject-dana", displayName: "Dana Reviewer" };
const AT = "2026-10-27T09:00:00Z";
const LATER = "2026-10-27T09:12:00Z";
const entry = (extra = {}) => ({
  id: "r1",
  documentId: "doc-1",
  parentRevisionId: "r0",
  restoredFromRevisionId: null,
  actorId: DANA.id,
  author: DANA,
  createdAt: AT,
  summary: "Checkout flow",
  valid: true,
  kind: "edit",
  publications: [],
  resolvedThreadCount: 0,
  orphanedThreadCount: 0,
  digest: null,
  ...extra,
});
const row = (over, props = {}) =>
  h(
    ui.TimelineRoot,
    { variant: "plain" },
    h(ui.TimelineEntry, {
      entry: entry(over),
      document: { id: "doc-1", kind: "diagram", ownerId: ME.id },
      current: false,
      subjectId: ME.id,
      expanded: false,
      onExpandedChange() {},
      checked: false,
      onCheckedChange() {},
      canEditSummary: false,
      onSummarySaved() {},
      onCopyLink() {},
      ...props,
    }),
  );
const session = (props = {}) =>
  h(
    ui.TimelineRoot,
    { variant: "plain" },
    h(ui.AutosaveSession, {
      id: "s1",
      count: 7,
      author: DANA.displayName,
      actorId: DANA.id,
      oldestAt: AT,
      newestAt: LATER,
      expanded: false,
      onExpandedChange() {},
      children: null,
      ...props,
    }),
  );
/** What a browser does with Enter on a focused button that lets the key through. */
const enter = (button) =>
  act(async () => {
    button.focus();
    assert.ok(document.activeElement.isSameNode(button));
    const goes = button.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    );
    if (goes) button.click();
  });

test("a version's author: the card says when it was saved, and Compare is the row's own", async () => {
  let compared = 0;
  const onComparePrevious = () => (compared += 1);
  await shown(row({}, { onComparePrevious }), async (host) => {
    assert.equal(faces(host).length, 1);
    const card = await openCard(faces(host)[0]);
    assert.deepEqual(
      [card.name, card.place, card.line, card.actions],
      [
        "Dana Reviewer",
        "history",
        `Saved this version · ${host.querySelector("time").textContent}`,
        ["Compare"],
      ],
    );
    await card.press(0);
    assert.equal(compared, 1);
    assert.equal(popOpen(), false);
  });
  // The first version has nothing before it: the row has no Compare, and neither has the card.
  await shown(row({ parentRevisionId: null }), async (host) =>
    assert.deepEqual((await cardOf(faces(host)[0])).actions, []),
  );
});

test("the face opens only the card; the row opens by a click and by the keyboard", async () => {
  for (const [make, slot] of [
    [(props) => row({}, props), "history-entry-toggle"],
    [session, "managed-revision-group-toggle"],
  ]) {
    const asked = [];
    await shown(
      make({ onExpandedChange: (next) => asked.push(next) }),
      async (host) => {
        const toggle = host.querySelector(`[data-slot="${slot}"]`);
        assert.equal(faces(toggle).length, 0, "no button in the button");
        assert.equal(marks(toggle).length, 0);
        await cardOf(faces(host)[0]);
        await enter(faces(host)[0]);
        assert.equal(popOpen(), true);
        assert.deepEqual(asked, [], "the version stays as it is");
        await click(toggle);
        assert.deepEqual(asked, [true]);
        await enter(toggle);
        assert.deepEqual(asked, [true, true]);
      },
    );
  }
});

test("the row says You, the card the person's name; Atlas's own version is no person", async () => {
  await shown(row({ actorId: ME.id, author: ME }), async (host) => {
    assert.match(
      host.querySelector('[data-slot="history-entry-author"]').textContent,
      /^You$/,
    );
    assert.equal((await cardOf(faces(host)[0])).name, "Mia Self");
  });
  await shown(row({ converted: true, actorId: ME.id }), async (host) =>
    assert.equal((await cardOf(faces(host)[0])).name, "Atlas"),
  );
});

test("autosaves while editing: the session's words, and no action", async () => {
  await shown(session(), async (host) => {
    const span = `${ui.formatTime(AT)}–${ui.formatTime(LATER)}`;
    assert.ok(host.textContent.includes(span));
    assert.deepEqual(await cardOf(faces(host)[0]), {
      name: "Dana Reviewer",
      place: "history",
      line: `7 autosaves while editing · ${span}`,
      actions: [],
    });
  });
});

test("both versions of a comparison: a card each, and no action, as they are compared already", async () => {
  const revision = (id, author) => ({
    id,
    documentId: "doc-1",
    actorId: author.id,
    author,
    createdAt: AT,
    summary: `Summary ${id}`,
    yaml: "",
  });
  await shown(
    h(ui.CompareHeader, {
      before: revision("r1", DANA),
      after: revision("r2", ME),
      headRevisionId: "r2",
      canRestore: false,
      busy: false,
      onSwap() {},
      onRestore() {},
    }),
    async (host) => {
      const all = faces(host);
      assert.equal(all.length, 2);
      for (const [face, name] of [
        [all[0], "Dana Reviewer"],
        [all[1], "Mia Self"],
      ])
        assert.deepEqual(await cardOf(face), {
          name,
          place: "history",
          line: `Version from ${ui.formatWhen(AT)}`,
          actions: [],
        });
    },
  );
});
