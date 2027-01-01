/**
 * DG-610: approving a proposal into Public that is redrawn with the official design, in a real
 * browser against the real server.
 *
 * Two published documents of Public each get a suggestion from a private copy that says
 * `brand: off`, which Public does not take while the brand setting "Allow off-brand assets in
 * Public" is off, so it is sent with a redraw: the text that publishes is not the text sent.
 *
 * - The review names the design and Approve waits while the text is read; then it shows what
 *   differs, below it the text that will be published, and Approve opens.
 * - The read of that text fails (answered by the walk, marked as its own): an error with
 *   "Try again" stands where the text would, Approve is off and says why, and the other decisions
 *   stay usable. "Try again" brings text and Approve back.
 * - Another version is published between the read and the approval: the server refuses the
 *   approval (its own 409), the new text is shown, focus is on the sentence that says so, and
 *   approving again publishes exactly that text.
 * - The second proposal meets the failed read and is approved at phone width, with nothing
 *   scrolling sideways.
 *
 * Not looked at here: a History comparison that could not be loaded. The server has none for these
 * proposals (the target document never holds the submitted version of a private copy), so its
 * "Try again" has nothing to bring back; the review shows its own comparison.
 *
 * Needs the starter content: the redraw uses the published default design for documents. `api` is
 * the walk's own wrapper, which makes Public › Assets › Documents where it is missing.
 *
 * Everything is made here under a name of its own. The brand setting is put back when it had to
 * be changed; the two published documents stay in Public › Assets › Documents and the two copies
 * in the author's Personal area.
 *
 * To be registered in `scripts/tests/managed-e2e-browser.mjs` as `redrawApprovalWalk`.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";

const SETTINGS = "/api/v1/admin/brand-settings";
const ENTRY = '[data-slot="reviews-entry"]';
const DECISION = '[data-slot="reviews-decision"]';
const DIALOG = '[data-slot="managed-decision"]';
const NOTICE = '[data-slot="reviews-redraw-notice"]';
const REFUSED = '[data-slot="reviews-redraw-changed"]';
const WAITING = '[data-slot="reviews-approve-waiting"]';
const SHOWN = '[data-slot="reviews-redrawn"]';
const FAILED = '[data-slot="reviews-redrawn-failed"]';
const TEXT = '[data-slot="reviews-redrawn-text"]';

// The app's own words (src/reviews/reviews-model.ts REDRAW_LABELS and REVIEW_LABELS in
// src/managed/reviews-view.tsx): this file is plain Node.
const notice = (design) =>
  `The published text differs from the submitted one: it is drawn with "${design}".`;
const HEADING = "What will be published";
const TEXT_HEADING = "Published text";
const DIFFERS = "Text before and after the redraw";
const DIFFERS_MERGED =
  "Current published version and the text that will be published";
const LOADING =
  "Approve waits until the text that will be published has loaded.";
const FAILED_TITLE = "The text that will be published could not be read.";
const WAITS_FAILED =
  "Approve waits until the text that will be published can be read.";
const CHANGED =
  "The text that will be published has changed. Read the new result, then approve again.";
const DESCRIPTION =
  "Readers will see the redrawn text shown in this review as the new published version.";

export async function redrawApprovalWalk(
  origin,
  {
    author,
    authorName,
    admin,
    adminName,
    api,
    headOf,
    check,
    verify,
    shot,
    desktop,
    phone,
    routedFailureHeader,
  },
) {
  const writer = authorName.split(" ")[0];
  const who = adminName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);

  const modal = admin.getByRole("dialog", { name: "Reviews", exact: true });
  const review = modal.locator('[data-slot="managed-review"]');
  const decision = modal.locator(DECISION);
  const approve = decision.getByRole("button", {
    name: "Approve and publish…",
    exact: true,
  });
  const shownSection = modal.locator(SHOWN);
  const failed = modal.locator(FAILED);
  const retry = failed.getByRole("button", { name: "Try again" });

  // Asked as the administrator: the walk makes Public › Assets › Documents where it is missing.
  const area = await api(admin, "GET", "/api/v1/public?limit=50");
  const folderId = area.body?.children?.items?.find(
    (folder) => folder.slot === "public-documents",
  )?.id;
  check(
    `Setup: Public has a documents folder`,
    Boolean(folderId),
    String(area.status),
  );

  const documentOf = async (page, id) =>
    (await api(page, "GET", `/api/v1/documents/${id}`)).body;

  /** The publication of a document's head; a Public save publishes after it is answered. */
  const publicationOfHead = async (documentId) => {
    let publicationId = null;
    await expect
      .poll(
        async () => {
          const now = await documentOf(admin, documentId);
          if (!now?.publicationId) return false;
          const publication = await api(
            admin,
            "GET",
            `/api/v1/publications/${now.publicationId}`,
          );
          publicationId =
            publication.body?.revisionId === now.headRevisionId
              ? now.publicationId
              : null;
          return publicationId !== null;
        },
        {
          message: `the head of ${documentId} is published`,
          timeout: 30000,
        },
      )
      .toBe(true);
    return publicationId;
  };

  const save = async (page, documentId, mutate, basePublication) => {
    const now = await api(page, "GET", `/api/v1/documents/${documentId}`);
    const { yaml } = await headOf(page, documentId);
    return api(
      page,
      "POST",
      `/api/v1/documents/${documentId}/revisions`,
      {
        expectedRevisionId: now.body?.headRevisionId,
        yaml: mutate(yaml),
        schemaVersion: "1",
        summary: "Redraw approval proof edit.",
        reviewBasePublicationId: basePublication,
      },
      { "If-Match": now.etag },
    );
  };

  /** A published Public document, and an off-brand suggestion for it from a private copy. */
  const propose = async (name) => {
    const title = `Redraw approval ${name} ${stamp}`;
    const base = `---\ntitle: ${title}\n---\n# ${title}\n\nIntro paragraph.\n\n## Flow\n\nCard is charged.\n\n## Risks\n\nFraud.\n`;
    const created = await api(admin, "POST", "/api/v1/documents", {
      folderId,
      title,
      kind: "doc",
      yaml: base,
      schemaVersion: "1",
      dependencySelections: [],
    });
    const documentId = created.body?.id;
    check(
      `Setup: ${who} publishes "${title}" in Public`,
      created.status === 201,
      `${created.status} ${created.body?.code ?? ""}`,
    );
    const publicationId = await publicationOfHead(documentId);
    const copy = await api(author, "POST", "/api/v1/copies", {
      sourcePublicationId: publicationId,
    });
    const copyId = copy.body?.documentId;
    const saved = await save(
      author,
      copyId,
      (text) =>
        text
          .replace("---\n", "---\nbrand: off\n")
          .replace(
            "Intro paragraph.",
            "A paragraph long enough to wrap on a narrow screen, so that the text the approver reads has to break its lines and not scroll sideways.",
          ),
      publicationId,
    );
    const submitted = (await headOf(author, copyId)).yaml;
    const sent = await api(author, "POST", "/api/v1/proposals", {
      targetDocumentId: documentId,
      submittedDocumentId: copyId,
      submittedRevisionId: saved.body?.id,
      expectedPublicationId: publicationId,
      summary: `Please publish ${title}.`,
      redraw: true,
    });
    const id = sent.body?.id;
    const merge = await api(admin, "GET", `/api/v1/proposals/${id}/merge`);
    const redraw = merge.body?.redraw;
    check(
      `Setup: ${writer} suggests a change to "${title}" with a redraw, and the server has the redrawn text`,
      copy.status === 201 &&
        saved.status === 201 &&
        submitted.includes("brand: off") &&
        sent.status === 201 &&
        merge.status === 200 &&
        redraw?.status === "ready" &&
        typeof redraw.yaml === "string" &&
        redraw.yaml !== submitted &&
        redraw.yaml.includes(`design: ${redraw.design}`) &&
        !redraw.yaml.includes("brand: off"),
      `${copy.status} ${saved.status} ${sent.status} ${sent.body?.code ?? ""} ${sent.body?.rule ?? ""} ${merge.status} ${redraw?.status ?? ""}`,
    );
    return {
      id,
      documentId,
      title,
      submitted,
      redrawn: redraw.yaml,
      design: redraw.design,
    };
  };

  /** Routes added and not yet removed; `finally` removes what is left. */
  const routes = new Set();
  const route = async (proposal, handler) => {
    const entry = {
      url: (url) => url.pathname === `/api/v1/proposals/${proposal.id}/merge`,
      handler,
    };
    routes.add(entry);
    await admin.route(entry.url, entry.handler);
    return async () => {
      await admin.unroute(entry.url, entry.handler);
      routes.delete(entry);
    };
  };

  /** A full load each time: a second visit of the same address would not load anything. */
  const open = async (proposal) => {
    await admin.goto("about:blank");
    await admin.goto(`${origin}/#m/review/${proposal.id}`, {
      waitUntil: "domcontentloaded",
    });
    await expect(
      modal.locator(
        `[data-slot="managed-review"][data-proposal="${proposal.id}"]`,
      ),
    ).toBeVisible({ timeout: 60000 });
  };

  /** What differs, then the text the server will publish; Approve is then available. */
  const read = async (text, design, label, where) => {
    await verify(
      `${who}${where}: the decision says the published text differs and names the design`,
      () =>
        expect(decision.locator(NOTICE)).toHaveText(notice(design), {
          timeout: 30000,
        }),
    );
    const differs = shownSection.locator(`[aria-label^="${label}"]`).first();
    await verify(
      `${who}${where}: "${HEADING}" shows what differs and below it the published text`,
      async () => {
        await expect(
          shownSection.getByRole("heading", { name: HEADING }),
        ).toBeVisible({ timeout: 30000 });
        await expect(differs).toBeAttached({ timeout: 60000 });
        const below = shownSection.getByRole("heading", { name: TEXT_HEADING });
        await expect(below).toBeVisible({ timeout: 10000 });
        const diffFirst = await differs.evaluate(
          (node, heading) =>
            Boolean(
              node.compareDocumentPosition(heading) &
              Node.DOCUMENT_POSITION_FOLLOWING,
            ),
          await below.elementHandle(),
        );
        expect(diffFirst).toBe(true);
        await expect
          .poll(() => shownSection.locator(TEXT).textContent(), {
            timeout: 10000,
          })
          .toBe(text);
      },
    );
    await verify(`${who}${where}: Approve is available`, () =>
      expect(approve).toBeEnabled({ timeout: 30000 }),
    );
  };

  /** Fails the one read of the text, looks, and brings it back with "Try again". */
  const failOnce = async (proposal, where, whileFailed) => {
    const remove = await route(proposal, (request) =>
      request.fulfill({
        status: 503,
        contentType: "application/json",
        headers: { [routedFailureHeader]: "1" },
        body: JSON.stringify({
          error: "Routed merge failure",
          code: "service-unavailable",
          requestId: "e2e-routed-redraw",
        }),
      }),
    );
    await open(proposal);
    await verify(
      `${who}${where}: a failed read shows the error with "Try again" where the text would be`,
      async () => {
        await expect(failed).toContainText(FAILED_TITLE, { timeout: 60000 });
        await expect(retry).toBeEnabled();
        await expect(modal.locator(TEXT)).toHaveCount(0);
      },
    );
    await verify(`${who}${where}: Approve is off and says why`, async () => {
      await expect(approve).toBeDisabled();
      await expect(decision.locator(WAITING)).toHaveText(WAITS_FAILED);
    });
    await whileFailed();
    await remove();
    await retry.click({ timeout: 10000 });
    await verify(
      `${who}${where}: after "Try again" focus is on the heading of the text`,
      () =>
        expect(
          shownSection.getByRole("heading", { name: HEADING }),
        ).toBeFocused({ timeout: 60000 }),
    );
    await read(
      proposal.redrawn,
      proposal.design,
      DIFFERS,
      `${where} after Try again`,
    );
  };

  /** Clicks Approve and answers the confirmation that opens. */
  const askToApprove = async (where) => {
    await decision
      .getByRole("radio", { name: /^Approve and publish/ })
      .check({ timeout: 10000 });
    await approve.click({ timeout: 10000 });
    const confirm = admin.getByRole("dialog", { name: "Approve and publish?" });
    await verify(
      `${who}${where}: the confirmation says readers will see the redrawn text shown`,
      () =>
        expect(confirm).toContainText(DESCRIPTION, {
          timeout: 30000,
        }),
    );
    return confirm;
  };

  const confirmed = async (proposal, confirm) => {
    const answered = admin.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname ===
          `/api/v1/proposals/${proposal.id}/approve`,
      { timeout: 60000 },
    );
    await confirm
      .getByRole("button", { name: "Approve and publish", exact: true })
      .click({ timeout: 10000 });
    const response = await answered;
    return {
      status: response.status(),
      body: await response.json().catch(() => ({})),
    };
  };

  /** Approves what is on screen; the published document is that text, not the submitted one. */
  const approveAndCompare = async (proposal, expected, where) => {
    const onScreen = await shownSection.locator(TEXT).textContent();
    const approval = await confirmed(proposal, await askToApprove(where));
    check(
      `${who}${where}: approving is accepted`,
      approval.status === 201,
      `${approval.status} ${approval.body.code ?? ""}`,
    );
    await publicationOfHead(proposal.documentId);
    const published = await headOf(admin, proposal.documentId);
    check(
      `${who}${where}: the published document is exactly the text that was shown, not the submitted one`,
      published.yaml === onScreen &&
        published.yaml === expected &&
        published.yaml !== proposal.submitted,
      `${published.statuses} ${JSON.stringify(published.yaml?.slice(0, 160))}`,
    );
  };

  /**
   * The server refuses an approval whose text changed since it was read. Focus belongs on the
   * sentence that says so (`keepFocus` in decision-block.tsx). The confirmation's closing is
   * slowed so that it ends after that sentence took focus: without `keepFocus` its closing
   * would then give focus back to the Approve button.
   */
  const refusedThenApproved = async (proposal) => {
    const changed = proposal.redrawn.replace("Fraud.", "Fraud and refunds.");
    await admin.emulateMedia({ reducedMotion: "no-preference" });
    const slow = await admin.addStyleTag({
      content: `${DIALOG}[data-state="closed"] { animation-duration: 60s !important; }`,
    });
    const confirm = await askToApprove("");
    // The real cause: another version is published after the approver read the text.
    const before = await publicationOfHead(proposal.documentId);
    const other = await save(
      admin,
      proposal.documentId,
      (text) => text.replace("Fraud.", "Fraud and refunds."),
      before,
    );
    check(
      `Setup: ${who} publishes another version while the confirmation is open`,
      other.status === 201 &&
        (await publicationOfHead(proposal.documentId)) !== before,
      `${other.status} ${other.body?.code ?? ""}`,
    );
    const answer = await confirmed(proposal, confirm);
    check(
      `${who}: approving the text that was read before is refused as changed`,
      answer.status === 409 &&
        answer.body.code === "conflict" &&
        !answer.body.rule,
      `${answer.status} ${answer.body.code ?? ""} ${answer.body.rule ?? ""}`,
    );
    // The closing confirmation still hides the rest from roles: these are found by slot.
    await verify(
      `${who}: the sentence for the changed text and the new text stand before the confirmation is gone`,
      async () => {
        await expect(admin.locator(REFUSED)).toHaveText(CHANGED, {
          timeout: 15000,
        });
        await expect
          .poll(() => admin.locator(TEXT).textContent(), { timeout: 10000 })
          .toBe(changed);
        await expect(
          admin.locator(`${DECISION} button`, {
            hasText: "Approve and publish…",
          }),
        ).toBeEnabled({ timeout: 5000 });
        await expect(admin.locator(DIALOG)).toHaveCount(1, { timeout: 100 });
      },
    );
    await expect(admin.locator(DIALOG)).toHaveCount(0, { timeout: 90000 });
    await slow.evaluate((node) => node.remove());
    // The dialog places focus in a task after it is gone.
    await admin.evaluate(
      () => new Promise((resolve) => setTimeout(resolve, 500)),
    );
    const focused = await admin.evaluate(() => ({
      slot: document.activeElement?.getAttribute("data-slot") ?? null,
      tag: document.activeElement?.tagName ?? null,
      text: document.activeElement?.textContent?.slice(0, 80) ?? "",
    }));
    check(
      `${who}: after the refusal focus is on the sentence that says the text changed`,
      focused.slot === "reviews-redraw-changed",
      JSON.stringify(focused),
    );
    await admin.emulateMedia({ reducedMotion: null });
    await read(
      changed,
      proposal.design,
      DIFFERS_MERGED,
      " after another version was published",
    );
    await shot(admin, "redraw-approval-changed");
    await approveAndCompare(proposal, changed, " approving again");
  };

  const settings = await api(admin, "GET", SETTINGS);
  check(
    `Setup: ${who} reads the Public brand settings`,
    settings.status === 200,
    String(settings.status),
  );
  const before = {
    offBrandPublic: settings.body.offBrandPublic,
    folderSystemsPublic: settings.body.folderSystemsPublic,
  };
  const store = async (values) => {
    const now = await api(admin, "GET", SETTINGS);
    return api(admin, "PUT", SETTINGS, values, { "If-Match": now.etag });
  };
  let release = () => {};
  try {
    if (before.offBrandPublic) {
      const off = await store({ ...before, offBrandPublic: false });
      check(
        `Setup: off-brand assets are not allowed in Public`,
        off.status === 200,
        String(off.status),
      );
    }
    await admin.setViewportSize(desktop);
    const first = await propose("wide");
    const second = await propose("narrow");

    // The first read is held back, so that the waiting state can be seen.
    const held = new Promise((resolve) => (release = resolve));
    const letGo = await route(first, async (request) => {
      await held;
      await request.continue();
    });
    await open(first);
    await verify(`${who}: Approve waits while the text is read`, async () => {
      await expect(decision.locator(WAITING)).toHaveText(LOADING, {
        timeout: 30000,
      });
      await expect(approve).toBeDisabled();
    });
    release();
    await read(first.redrawn, first.design, DIFFERS, "");
    await letGo();
    await shot(admin, "redraw-approval");

    await failOnce(first, "", async () => {
      await verify(
        `${who}: the rest of the review stays usable while the read has failed`,
        async () => {
          await expect(
            review.locator('[data-slot="reviews-tile-lines"]'),
          ).toBeVisible();
          await decision
            .getByRole("radio", { name: /^Request changes/ })
            .check({ timeout: 10000 });
          await expect(
            decision.getByRole("button", { name: /^Request changes/ }),
          ).toBeEnabled();
          await decision
            .getByRole("radio", { name: /^Approve and publish/ })
            .check({ timeout: 10000 });
        },
      );
      await shot(admin, "redraw-approval-failed-read");
    });
    await refusedThenApproved(first);

    await admin.setViewportSize(phone);
    /** Nothing scrolls sideways, and `parts` lie within the screen's width. */
    const fits = async (what, parts) => {
      await verify(
        `${who} at phone width: ${what} without scrolling sideways`,
        async () => {
          for (const part of parts) {
            await part.scrollIntoViewIfNeeded({ timeout: 10000 });
            const box = await part.boundingBox();
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width).toBeLessThanOrEqual(phone.width + 1);
            expect(
              await part.evaluate((node) =>
                node.clientWidth ? node.scrollWidth - node.clientWidth : 0,
              ),
            ).toBeLessThanOrEqual(1);
          }
          expect(
            await modal
              .locator(ENTRY)
              .evaluate((node) => node.scrollWidth - node.clientWidth),
          ).toBeLessThanOrEqual(1);
          expect(
            await admin.evaluate(
              () => document.documentElement.scrollWidth - innerWidth,
            ),
          ).toBeLessThanOrEqual(1);
        },
      );
    };
    await failOnce(second, " at phone width", async () => {
      await fits(`the error, "Try again" and why Approve waits are read`, [
        failed.getByRole("heading", { name: FAILED_TITLE }),
        retry,
        decision.locator(WAITING),
      ]);
      await shot(admin, "redraw-approval-phone-failed-read");
    });
    await fits("the published text is read", [shownSection.locator(TEXT)]);
    await shot(admin, "redraw-approval-phone");
    await approveAndCompare(second, second.redrawn, " at phone width");
  } finally {
    release();
    for (const entry of routes)
      await admin.unroute(entry.url, entry.handler).catch(() => {});
    await admin
      .evaluate(() => {
        for (const style of document.querySelectorAll("style"))
          if (style.textContent.includes("animation-duration: 60s"))
            style.remove();
      })
      .catch(() => {});
    await admin.emulateMedia({ reducedMotion: null }).catch(() => {});
    await admin.setViewportSize(desktop).catch(() => {});
    if (before.offBrandPublic) {
      const back = await store(before).catch((error) => ({
        status: String(error),
      }));
      try {
        check(
          `Cleanup: the brand setting is put back`,
          back.status === 200,
          String(back.status),
        );
      } catch {
        // Recorded as a failed check; the step's own error stays the one thrown.
      }
    }
  }
}
