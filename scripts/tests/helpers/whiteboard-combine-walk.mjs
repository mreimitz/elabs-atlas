/**
 * DG-567: "Combine with the published board", in the browser.
 *
 * Alex owns a published board in a folder Chris may read. Chris makes a private copy, changes
 * the first sticky and adds one, and proposes it. Alex then publishes a change of their own to
 * the same sticky and to the second one, so Chris's proposal is out of date.
 *
 * - The out-of-date proposal offers "Combine…" and no "Bring up to date…" for a whiteboard.
 * - The dialog shows the automatic note and the replacement note before Combine, the one change
 *   made on both sides with both texts, and keeps "Combine and propose again" disabled until it
 *   has a choice.
 * - "All yours" fills the open choice; "All published" then leaves it; the radio sets Public's.
 * - Combine: the copy holds Public's text for the shared sticky, Public's second sticky and
 *   Chris's addition; the stale proposal is withdrawn and a new one is submitted, current, that
 *   links the one it replaced. The link opens the new review, which links the earlier one.
 *
 * Conflict kinds, the copy rules, a raced save, a keyed retry and the pictures of the current
 * publication are proven on PostgreSQL (scripts/integration/managed-whiteboard-combine.test.mjs).
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { parse, stringify } from "yaml";
import { sharedBoards } from "./whiteboard-walk-boards.mjs";

const DIALOG = '[data-slot="whiteboard-combine"]';
const BASE = `whiteboard: 1
title: Combine board
objects:
  - { id: n1, type: sticky, box: { x: 0, y: 0, w: 160, h: 120 }, text: First idea }
  - { id: n2, type: sticky, box: { x: 200, y: 0, w: 160, h: 120 }, text: Second idea }
`;
const textOf = (yaml, id) =>
  (parse(yaml ?? "objects: []").objects ?? []).find((o) => o.id === id)?.text;
const setText = (yaml, id, text) => {
  const board = parse(yaml);
  board.objects = board.objects.map((o) => (o.id === id ? { ...o, text } : o));
  return board;
};

export async function runWhiteboardCombineWalk(
  origin,
  {
    admin: owner,
    adminName: ownerName,
    reader: author,
    readerName: authorName,
    api,
    check,
    verify,
    shot,
    folderPrincipal,
    ownPrincipal,
    personalRootId,
    headOf,
    wearTheme,
    keepTheme,
    restoreTheme,
    dark,
  },
) {
  const who = authorName.split(" ")[0];
  const boss = ownerName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);
  const boards = await sharedBoards(
    {
      admin: owner,
      api,
      check,
      folderPrincipal,
      ownPrincipal,
      personalRootId,
    },
    `Whiteboard combine ${stamp}`,
    [{ name: authorName, role: "reader" }],
  );
  const targetId = await boards.board(`Combine board ${stamp}`, BASE);
  const documentOf = async (page, id) =>
    api(page, "GET", `/api/v1/documents/${id}`);
  const saveOn = async (page, id, yaml, reviewBasePublicationId) => {
    const now = await documentOf(page, id);
    return api(
      page,
      "POST",
      `/api/v1/documents/${id}/revisions`,
      {
        expectedRevisionId: now.body?.headRevisionId,
        yaml,
        schemaVersion: "1",
        summary: "Combine walk edit.",
        dependencySelections: [],
        ...(reviewBasePublicationId ? { reviewBasePublicationId } : {}),
      },
      { "If-Match": now.etag, "Idempotency-Key": randomUUID() },
    );
  };
  /** Alex proposes the board's head and approves it; the new publication's ID. */
  const publish = async (expected) => {
    const now = await documentOf(owner, targetId);
    const proposal = await api(owner, "POST", "/api/v1/proposals", {
      targetDocumentId: targetId,
      submittedDocumentId: targetId,
      submittedRevisionId: now.body?.headRevisionId,
      expectedPublicationId: expected,
      summary: "Published by its owner (combine walk).",
    });
    const review = await api(
      owner,
      "GET",
      `/api/v1/proposals/${proposal.body?.id}`,
    );
    const approval = await api(
      owner,
      "POST",
      `/api/v1/proposals/${proposal.body?.id}/approve`,
      {
        expectedPublicationId: expected,
        submittedRevisionId: now.body?.headRevisionId,
        comment: "Approved (combine walk).",
      },
      { "If-Match": review.etag, "Idempotency-Key": randomUUID() },
    );
    check(
      `Setup: ${boss} publishes the board`,
      proposal.status === 201 && approval.status === 201,
      `${proposal.status} ${proposal.body?.code ?? ""} ${approval.status} ${approval.body?.code ?? ""}`,
    );
    return approval.body?.id ?? null;
  };

  const p1 = await publish(null);
  const copy = await api(author, "POST", "/api/v1/copies", {
    sourcePublicationId: p1,
  });
  const copyId = copy.body?.documentId;
  const mine = setText(BASE, "n1", "First idea, as Chris sees it");
  mine.objects.push({
    id: "n3",
    type: "sticky",
    box: { x: 400, y: 0, w: 160, h: 120 },
    text: "Added by Chris",
  });
  const edited = await saveOn(author, copyId, stringify(mine), p1);
  const stale = await api(author, "POST", "/api/v1/proposals", {
    targetDocumentId: targetId,
    submittedDocumentId: copyId,
    submittedRevisionId: edited.body?.id,
    expectedPublicationId: p1,
    summary: "Chris's ideas.",
  });
  const theirs = setText(BASE, "n1", "First idea, as published");
  const published = setText(stringify(theirs), "n2", "Second idea, published");
  const saved = await saveOn(owner, targetId, stringify(published), p1);
  check(
    `Setup: ${who} proposes a changed copy, then ${boss} changes the same sticky`,
    copy.status === 201 &&
      edited.status === 201 &&
      stale.status === 201 &&
      saved.status === 201,
    `${copy.status} ${edited.status} ${stale.status} ${stale.body?.code ?? ""} ${saved.status}`,
  );
  const p2 = await publish(p1);
  const staleId = stale.body?.id;

  // In Dark first: the dialog's picture, and Escape gives the focus back to "Combine…".
  const kept = await keepTheme(author);
  try {
    await wearTheme(author, origin, dark);
    await author.goto(`${origin}/#m/review/${staleId}`, {
      waitUntil: "domcontentloaded",
    });
    await author.reload({ waitUntil: "domcontentloaded" });
    const darkEntry = author.locator('[data-slot="whiteboard-combine-entry"]');
    await verify(
      `${who}: in Dark, the dialog opens and Escape gives the focus back to "Combine…"`,
      async () => {
        await expect(darkEntry).toBeVisible({ timeout: 60000 });
        await darkEntry.click();
        await expect(author.locator(DIALOG)).toHaveAttribute(
          "data-state",
          "ready",
          { timeout: 30000 },
        );
        await shot(author, "whiteboard-combine-dialog-dark");
        await author.keyboard.press("Escape");
        await expect(author.locator(DIALOG)).toHaveCount(0, { timeout: 10000 });
        await expect(darkEntry).toBeFocused();
      },
    );
  } finally {
    await restoreTheme(author, kept);
  }

  // The out-of-date proposal offers the combine, not the diagram's reconcile.
  await author.goto(`${origin}/#m/review/${staleId}`, {
    waitUntil: "domcontentloaded",
  });
  await author.reload({ waitUntil: "domcontentloaded" });
  const entry = author.locator('[data-slot="whiteboard-combine-entry"]');
  await verify(
    `${who}: the out-of-date whiteboard proposal offers "Combine…" and no "Bring up to date…"`,
    async () => {
      await expect(entry).toBeVisible({ timeout: 60000 });
      await expect(entry).toHaveText("Combine…");
      await expect(
        author.getByRole("button", { name: "Bring up to date…" }),
      ).toHaveCount(0);
    },
  );
  await entry.click();
  const dialog = author.locator(DIALOG);
  const confirm = dialog.locator('[data-slot="whiteboard-combine-confirm"]');
  const row = dialog.locator(
    '[data-slot="whiteboard-combine-conflict"][data-conflict="n1"]',
  );
  await verify(
    `${who}: the dialog says what happens on its own and that this proposal is replaced, before Combine`,
    async () => {
      await expect(dialog).toHaveAttribute("data-state", "ready", {
        timeout: 30000,
      });
      await expect(
        author.getByRole("dialog", {
          name: "Combine with the published board",
        }),
      ).toBeVisible();
      await expect(
        dialog.locator('[data-slot="whiteboard-combine-rules"]'),
      ).toContainText("Changes on only one side are combined on their own.");
      await expect(
        dialog.locator('[data-slot="whiteboard-combine-rules"]'),
      ).toContainText("This proposal is withdrawn");
    },
  );
  await verify(
    `${who}: the one change made on both sides shows both texts, and Combine waits for a choice`,
    async () => {
      await expect(
        dialog.locator('[data-slot="whiteboard-combine-conflict"]'),
      ).toHaveCount(1);
      await expect(dialog).toContainText("1 change needs your choice");
      await expect(row.locator('[data-side="yours"]')).toContainText(
        "First idea, as Chris sees it",
      );
      await expect(row.locator('[data-side="published"]')).toContainText(
        "First idea, as published",
      );
      await expect(confirm).toHaveText("Combine and propose again");
      await expect(confirm).toBeDisabled();
      await expect(
        dialog.locator('[data-slot="whiteboard-combine-remaining"]'),
      ).toHaveText("Choose 1 more change.");
      // Unavailable but focusable: a press takes the focus to the change without a choice.
      await expect(confirm).toHaveAttribute("aria-disabled", "true");
      await confirm.focus();
      await author.keyboard.press("Enter");
      await expect(row.getByRole("radio").first()).toBeFocused();
      await expect(row).toHaveAttribute("data-choice", "");
    },
  );
  await shot(author, "whiteboard-combine-dialog");
  await dialog.locator('[data-slot="whiteboard-combine-all-yours"]').click();
  await dialog
    .locator('[data-slot="whiteboard-combine-all-published"]')
    .click();
  await verify(
    `${who}: "All yours" fills the open choice, and "All published" leaves a choice already made`,
    async () => {
      await expect(row).toHaveAttribute("data-choice", "yours");
      await expect(confirm).toBeEnabled();
    },
  );
  await row.getByRole("radio", { name: "Keep published" }).click();
  await expect(row).toHaveAttribute("data-choice", "published");
  await confirm.click();
  await verify(
    `${who}: "Combine and propose again" proposes the combination`,
    async () => {
      await expect(dialog).toHaveAttribute("data-state", "combined", {
        timeout: 30000,
      });
      await expect(
        dialog.locator('[data-slot="whiteboard-combine-done"]'),
      ).toContainText("Combined and proposed again.");
    },
  );
  await shot(author, "whiteboard-combine-done");

  const head = await headOf(author, copyId);
  const old = await api(author, "GET", `/api/v1/proposals/${staleId}`);
  const openNew = dialog.getByRole("link", { name: "Open the new proposal" });
  const freshId =
    /#m\/review\/([0-9a-f-]{36})$/.exec(
      (await openNew.getAttribute("href")) ?? "",
    )?.[1] ?? null;
  const now = freshId
    ? await api(author, "GET", `/api/v1/proposals/${freshId}`)
    : null;
  check(
    `${who}: the copy holds Public's text for the shared sticky, Public's second sticky and the addition; the old proposal is withdrawn, the new one current and linked to it`,
    textOf(head.yaml, "n1") === "First idea, as published" &&
      textOf(head.yaml, "n2") === "Second idea, published" &&
      textOf(head.yaml, "n3") === "Added by Chris" &&
      old.body?.status === "withdrawn" &&
      now?.body?.status === "submitted" &&
      now?.body?.expectedPublicationId === p2 &&
      now?.body?.baseStatus === "current" &&
      JSON.stringify(now?.body?.earlierProposalIds) ===
        JSON.stringify([staleId]),
    `${head.statuses} n1=${textOf(head.yaml, "n1")} old=${old.body?.status} new=${now?.body?.status}/${now?.body?.baseStatus} earlier=${JSON.stringify(now?.body?.earlierProposalIds)}`,
  );

  await openNew.click();
  const earlier = author.locator('[data-slot="reviews-earlier-proposals"]');
  await verify(
    `${who}: the new proposal opens and links the one it replaced`,
    async () => {
      await expect(author.locator(DIALOG)).toHaveCount(0, { timeout: 30000 });
      // A plain click on a review link opens it in the reviews window, in place (the address
      // stays on the page under it), so the entry shown is the proof, not the address.
      await expect(
        author.locator(
          `[data-slot="managed-review"][data-proposal="${freshId}"]`,
        ),
      ).toBeVisible({ timeout: 30000 });
      await expect(earlier).toContainText("Replaces an earlier proposal", {
        timeout: 30000,
      });
    },
  );
  await earlier.getByRole("link", { name: "Earlier proposal 1" }).click();
  await verify(`${who}: the earlier proposal opens from that link`, () =>
    expect(
      author.locator(
        `[data-slot="managed-review"][data-proposal="${staleId}"][data-status="withdrawn"]`,
      ),
    ).toBeVisible({ timeout: 30000 }),
  );
}
