/**
 * DG-589: two people in one table, as one walk step (`--only tablesLiveWalk`), after the six steps
 * of the RS-45 prototype's checks/team.mjs. Alex owns the folder and has the table open; Chris is a
 * contributor of it and later only its reader, then nobody. Every check that says "stored" reads
 * the rows API.
 *
 *  L1  Chris opens the table: his face is in Alex's top right within 10 s, and the table itself
 *      draws no faces; while the stream is open no lock poll runs for the table
 *  L2  20 changes by Chris reach Alex's page: the median is under one second (all are recorded)
 *  L3  a changed cell is tinted and the tint is gone after two seconds; Alex's own never is; with
 *      reduced motion the tint stands without an animation
 *  L4  Alex types a note, Chris changes another row, Alex undoes: only his note is taken back
 *  L5  in "Open, by date" two changes by Chris leave every row where it is and the page says
 *      "2 rows changed by others"; a waiting row's values go on updating; Show applies them
 *  L6  Alex types in the opened row while Chris changes the same cell: asked, Keep mine stores
 *      Alex's; asked again, Use Chris's keeps Chris's
 *  L7  the same in the grid: typed text stays while the cell changes underneath, then the question
 *  L8  different cells of one row at once: both are stored and nobody is asked
 *  L9  the stream refused (429, too many people): the line says so and changes come by asking
 *  L10 Chris as a reader sees Alex's change live, cannot type, and is refused by the server
 *  L11 Chris's access is taken away while his page is open: what Alex writes next never reaches it
 *  L12 Chris leaves: his face is gone within 30 s
 *
 * The words are the ones in src/managed/tables/table-live-labels.ts, copied as literals.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";

const TABLE_TEXT = (title) => `table: 1
title: ${title}
one: task
columns:
  - { key: name, label: Name, type: text }
  - { key: status, label: Status, type: choice, options: [Open, Doing, Done] }
  - { key: due, label: Due, type: date }
  - { key: notes, label: Notes, type: text }
views:
  - { id: all, name: All tasks, kind: grid }
  - id: open
    name: Open, by date
    kind: grid
    filters: [{ key: status, op: is, value: Open }]
    sort: { key: due }
`;
const SEED = [
  ["Agree the test", "2027-01-04"],
  ["Test laptops", "2027-01-05"],
  ["Book the training", "2027-01-06"],
  ["Write the guide", "2027-01-07"],
  ["Order badges", "2027-01-08"],
  ["Invite the pilots", "2027-01-11"],
];
const PAUSED =
  "Live changes paused: many people are working here. Updating every 10 seconds.";
const DELIVERIES = 20;

export async function tablesLiveWalk(
  origin,
  {
    admin,
    adminName,
    reader: chris,
    readerName: chrisName,
    api,
    check,
    record,
    verify,
    shot,
    personalRootId,
    ownPrincipal,
    folderPrincipal,
  },
) {
  const who = adminName.split(" ")[0];
  const other = chrisName.split(" ")[0];
  const title = `Team tasks ${randomUUID().slice(0, 8)}`;
  const rootId = await personalRootId(admin);
  const self = await ownPrincipal(admin, rootId);
  const second = await folderPrincipal(admin, rootId, chrisName);
  const folder = await api(admin, "POST", "/api/v1/folders", {
    parentId: rootId,
    name: title,
    accessMode: "restricted",
    owners: [self],
    grants: [
      { principal: self, role: "folder-owner" },
      { principal: second, role: "contributor" },
    ],
  });
  const folderId = folder.body?.id;
  const made = await api(admin, "POST", "/api/v1/documents", {
    folderId,
    title,
    kind: "table",
    yaml: TABLE_TEXT(title),
    schemaVersion: "1",
    dependencySelections: [],
  });
  const tableId = made.body?.id;
  const rowsPath = `/api/v1/tables/${tableId}/rows`;
  const added = await api(admin, "POST", rowsPath, {
    rows: SEED.map(([name, due]) => ({ cells: { name, due, status: "Open" } })),
  });
  check(
    `Setup: ${who} shares a folder with ${other} as contributor, with a table of ${SEED.length} rows`,
    folder.status === 201 && made.status === 201 && added.status === 201,
    `${folder.status} ${made.status} ${added.status} ${made.body?.code ?? ""}`,
  );
  /** The folder's people: `role` for Chris, or nobody but Alex. */
  const setChris = async (role) => {
    const now = await api(admin, "GET", `/api/v1/folders/${folderId}`);
    const answer = await api(
      admin,
      "PUT",
      `/api/v1/folders/${folderId}/grants`,
      {
        accessMode: "restricted",
        owners: [self],
        acknowledgeLockout: true,
        grants: [
          { principal: self, role: "folder-owner" },
          ...(role ? [{ principal: second, role }] : []),
        ],
      },
      { "If-Match": now.etag },
    );
    if (answer.status !== 200)
      throw new Error(
        `role ${role}: ${answer.status} ${answer.body?.code} ${answer.body?.error}`,
      );
    return answer;
  };

  const stored = async (name) =>
    (await api(admin, "GET", `${rowsPath}?limit=200`)).body?.rows.find(
      (r) => r.cells.name === name,
    );
  const ids = Object.fromEntries(
    (await api(admin, "GET", `${rowsPath}?limit=200`)).body.rows.map((r) => [
      r.cells.name,
      r.id,
    ]),
  );
  /** `by` writes cells of a row through their own signed-in page. */
  const write = async (by, name, cells) => {
    const row = (await api(by, "GET", `${rowsPath}?limit=200`)).body.rows.find(
      (r) => r.id === ids[name],
    );
    const answer = await api(by, "PATCH", rowsPath, {
      rows: [{ rowId: row.id, version: row.version, cells }],
    });
    if (answer.status !== 200)
      throw new Error(`write ${name}: ${answer.status} ${answer.body?.code}`);
  };
  const ready = (page) =>
    page.locator('[data-slot="table-asset-view"][data-state="ready"]');
  const cell = (page, name, key) =>
    page.locator(`td[data-grid-row="${ids[name]}"][data-grid-col="${key}"]`);
  const names = (page) =>
    page
      .locator('[data-slot="table-grid"] td[data-grid-col="name"]')
      .evaluateAll((cells) => cells.map((c) => c.dataset.gridRow));
  const faces = admin.locator(
    '[data-slot="doc-tabs"] [data-slot="presence-avatars"]',
  );
  // The button's name says who is there, and that nobody is editing; written in it are initials.
  const chrisFace = admin
    .locator('[data-slot="doc-tabs"]')
    .getByRole("button", {
      name: `People with this open: ${chrisName}`,
      exact: true,
    });
  const question = admin.locator('[data-slot="table-clash"]');
  const waiting = admin.locator('[data-slot="table-live-waiting"]');
  const open = async (page) => {
    // The server's first word on the stream: from here changes are delivered.
    const stream = page.waitForResponse(
      (r) =>
        r.url().includes(`/api/v1/tables/${tableId}/changes`) &&
        (r.headers()["content-type"] ?? "").includes("text/event-stream"),
      { timeout: 60000 },
    );
    await page.goto(`${origin}/#m/doc/${tableId}`, {
      waitUntil: "domcontentloaded",
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(ready(page)).toBeVisible({ timeout: 60000 });
    await stream;
  };
  const viewTab = (name) =>
    admin
      .locator('[data-slot="table-views"]')
      .getByRole("tab", { name, exact: true });

  try {
    const locks = [];
    const onRequest = (request) => {
      if (request.url().includes(tableId) && /\/lock(\?|$)/.test(request.url()))
        locks.push(request.url());
    };
    await open(admin);
    // ----- L1: who is here -----
    await expect(faces).toHaveCount(0);
    admin.on("request", onRequest);
    const opened = Date.now();
    await open(chris);
    await verify(
      `L1 ${who}: ${other}'s face is in the top right within 10 s of opening`,
      () => expect(chrisFace).toBeVisible({ timeout: 10000 }),
      `${Date.now() - opened} ms with the page's own load`,
    );
    await verify(
      `L1 ${who}: the faces open a list that says ${other} has the table open`,
      async () => {
        const people = admin.getByRole("dialog", {
          name: "People with this open",
          exact: true,
        });
        await chrisFace.press("Enter");
        const rows = people.getByRole("listitem");
        await expect(rows).toHaveCount(1, { timeout: 5000 });
        await expect(rows.getByText(chrisName, { exact: true })).toBeVisible();
        await expect(
          rows.getByText("Has it open", { exact: true }),
        ).toBeVisible();
        await expect(
          rows.getByRole("button", { name: chrisName, exact: true }),
        ).toBeVisible();
        await admin.keyboard.press("Escape");
        await expect(people).toHaveCount(0, { timeout: 5000 });
      },
    );
    await verify(`L1 ${who}: the table itself draws no faces`, () =>
      expect(
        ready(admin).locator(
          '[data-slot="presence-avatars"], [data-slot="avatar"], [data-slot="person-avatar"]',
        ),
      ).toHaveCount(0),
    );
    await shot(admin, "tables-live-here");

    // ----- L2: how fast -----
    const times = [];
    for (let i = 1; i <= DELIVERIES; i += 1) {
      const row = await stored("Order badges");
      const seen = admin.evaluate(
        ([id, text]) =>
          new Promise((done, fail) => {
            const at = () =>
              document.querySelector(
                `td[data-grid-row="${id}"][data-grid-col="notes"]`,
              );
            const look = () => {
              if (at()?.textContent.trim() !== text) return;
              watch.disconnect();
              clearTimeout(late);
              done(Date.now());
            };
            const watch = new MutationObserver(look);
            const late = setTimeout(() => {
              watch.disconnect();
              fail(new Error(`"${text}" never arrived`));
            }, 15000);
            watch.observe(document.body, {
              subtree: true,
              childList: true,
              characterData: true,
            });
            look();
          }),
        [row.id, `Badge ${i}`],
      );
      const sent = Date.now();
      await api(chris, "PATCH", rowsPath, {
        rows: [
          {
            rowId: row.id,
            version: row.version,
            cells: { notes: `Badge ${i}` },
          },
        ],
      });
      times.push((await seen) - sent);
    }
    const sorted = [...times].sort((a, b) => a - b);
    const median = (sorted[DELIVERIES / 2 - 1] + sorted[DELIVERIES / 2]) / 2;
    check(
      `L2 ${who}: ${DELIVERIES} changes by ${other} arrive with a median under 1 s`,
      median < 1000,
      `median ${median} ms, maximum ${sorted.at(-1)} ms, from sending to drawn: ${times.join(", ")}`,
    );
    check(
      `L1 ${who}: no lock poll ran for the table while its stream was open`,
      locks.length === 0,
      locks.join(", "),
    );
    admin.off("request", onRequest);

    // ----- L3: the tint -----
    const tint = (name, key) =>
      cell(admin, name, key).evaluate((el) => ({
        on: el.hasAttribute("data-live-tint"),
        animation: getComputedStyle(el).animationName,
      }));
    await admin.waitForTimeout(2500);
    await write(chris, "Test laptops", { status: "Doing" });
    await expect(cell(admin, "Test laptops", "status")).toHaveText("Doing");
    const tinted = await tint("Test laptops", "status");
    const beside = await tint("Test laptops", "due");
    await shot(admin, "tables-live-tint");
    await admin.waitForTimeout(2300);
    const faded = await tint("Test laptops", "status");
    check(
      `L3 ${who}: the changed cell alone is tinted, and no longer after two seconds`,
      tinted.on && tinted.animation !== "none" && !beside.on && !faded.on,
      JSON.stringify({ tinted, beside, faded }),
    );
    await admin.emulateMedia({ reducedMotion: "reduce" });
    await write(chris, "Test laptops", { status: "Open" });
    await expect(cell(admin, "Test laptops", "status")).toHaveText("Open");
    const still = await tint("Test laptops", "status");
    await admin.emulateMedia({ reducedMotion: null });
    check(
      `L3 ${who}: with reduced motion the tint stands without an animation`,
      still.on && still.animation === "none",
      JSON.stringify(still),
    );

    // ----- L4: undo takes back only one's own -----
    await cell(admin, "Book the training", "notes").click();
    await admin.keyboard.type("Projector needed");
    await admin.keyboard.press("Enter");
    await expect
      .poll(async () => (await stored("Book the training")).cells.notes)
      .toBe("Projector needed");
    await expect(cell(chris, "Book the training", "notes")).toHaveText(
      "Projector needed",
      { timeout: 10000 },
    );
    const own = await tint("Book the training", "notes");
    check(`L3 ${who}: his own change is not tinted`, !own.on);
    await write(chris, "Test laptops", { status: "Doing" });
    await expect(cell(admin, "Test laptops", "status")).toHaveText("Doing");
    await admin.keyboard.press("ControlOrMeta+z");
    await verify(
      `L4 ${who}: undo takes back his note and leaves ${other}'s change`,
      async () => {
        await expect(cell(admin, "Book the training", "notes")).toHaveText("");
        await expect
          .poll(
            async () => (await stored("Book the training")).cells.notes ?? "",
          )
          .toBe("");
        expect((await stored("Test laptops")).cells.status).toBe("Doing");
        await expect(cell(admin, "Test laptops", "status")).toHaveText("Doing");
      },
    );
    await write(chris, "Test laptops", { status: "Open" });

    // ----- L5: rows wait until they are asked for -----
    await viewTab("Open, by date").click();
    await expect(viewTab("Open, by date")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect.poll(() => names(admin)).toHaveLength(SEED.length);
    const before = await names(admin);
    await write(chris, "Test laptops", { status: "Done" });
    await write(chris, "Order badges", { due: "2026-12-30" });
    await verify(
      `L5 ${who}: "2 rows changed by others", with every row where it was`,
      async () => {
        await expect(waiting).toContainText("2 rows changed by others", {
          timeout: 10000,
        });
        expect(await names(admin)).toEqual(before);
        await expect(cell(admin, "Test laptops", "status")).toHaveText("Done");
      },
    );
    await write(chris, "Test laptops", { notes: "Packed" });
    await verify(`L5 ${who}: a waiting row's values go on updating`, () =>
      expect(cell(admin, "Test laptops", "notes")).toHaveText("Packed"),
    );
    await shot(admin, "tables-live-waiting");
    await waiting.getByRole("button", { name: "Show", exact: true }).click();
    await verify(
      `L5 ${who}: Show drops the row that is done and puts the earliest date first`,
      async () => {
        await expect(waiting).toHaveCount(0);
        await expect.poll(() => names(admin)).toHaveLength(SEED.length - 1);
        expect((await names(admin))[0]).toBe(ids["Order badges"]);
      },
    );
    await viewTab("All tasks").click();
    await expect.poll(() => names(admin)).toHaveLength(SEED.length);

    // ----- L6: the same cell at once, in the opened row -----
    await cell(admin, "Agree the test", "name").click();
    await admin.keyboard.press(" ");
    const field = admin.locator(
      '[data-slot="table-row-panel"] [data-column="notes"] input[data-slot="table-row-field"]',
    );
    await field.fill("Needs the new laptops");
    await write(chris, "Agree the test", {
      notes: "Waiting for the legal team",
    });
    await verify(
      `L6 ${who}: asked, with his own text still there`,
      async () => {
        await expect(question).toHaveCount(1, { timeout: 10000 });
        await expect(question).toContainText(
          `${chrisName} changed this to “Waiting for the legal team” while you were typing.`,
        );
        await expect(field).toHaveValue("Needs the new laptops");
      },
    );
    await shot(admin, "tables-live-clash-row");
    await question.getByRole("button", { name: "Keep mine" }).click();
    await verify(`L6 ${who}: Keep mine stores his text`, async () => {
      await expect
        .poll(async () => (await stored("Agree the test")).cells.notes)
        .toBe("Needs the new laptops");
      await expect(question).toHaveCount(0);
    });
    await field.fill("Something else");
    await write(chris, "Agree the test", { notes: "Signed" });
    await question
      .getByRole("button", { name: `Use ${other}’s` })
      .click({ timeout: 10000 });
    await verify(
      `L6 ${who}: Use ${other}’s keeps ${other}'s text`,
      async () => {
        await expect(field).toHaveValue("Signed");
        await expect(question).toHaveCount(0);
        expect((await stored("Agree the test")).cells.notes).toBe("Signed");
      },
    );
    // Nothing is typed that is not stored: Escape closes the row.
    await field.press("Escape");
    await expect(admin.locator('[data-slot="table-row-panel"]')).toHaveCount(0);

    // ----- L7: the same cell at once, in the grid -----
    await cell(admin, "Write the guide", "notes").click();
    await admin.keyboard.type("Two pages");
    await write(chris, "Write the guide", { notes: "Four pages" });
    await admin.waitForTimeout(1500);
    const typed = await cell(admin, "Write the guide", "notes")
      .locator("input, textarea")
      .inputValue()
      .catch(() => null);
    await admin.keyboard.press("Enter");
    await verify(
      `L7 ${who}: the typed text stays while the cell changes, then the question is at the cell`,
      async () => {
        expect(typed).toBe("Two pages");
        await expect(question).toContainText(
          `${chrisName} changed this to “Four pages”`,
        );
        await expect(question).toContainText("You typed “Two pages”.");
        expect((await stored("Write the guide")).cells.notes).toBe(
          "Four pages",
        );
      },
    );
    await shot(admin, "tables-live-clash-grid");
    await question.getByRole("button", { name: "Keep mine" }).click();
    await verify(`L7 ${who}: Keep mine stores his`, () =>
      expect
        .poll(async () => (await stored("Write the guide")).cells.notes)
        .toBe("Two pages"),
    );

    // ----- L8: different cells of one row -----
    await cell(admin, "Invite the pilots", "notes").click();
    await admin.keyboard.type("By phone");
    // Chris's write lands while Alex's is on its way, so Alex's is out of date.
    const rowsUrl = new RegExp(`${rowsPath}$`);
    const answers = [];
    const onAnswer = (r) => {
      if (rowsUrl.test(r.url()) && r.request().method() === "PATCH")
        answers.push(r.status());
    };
    admin.on("response", onAnswer);
    let first = true;
    await admin.route(rowsUrl, async (route) => {
      if (first && route.request().method() === "PATCH") {
        first = false;
        await write(chris, "Invite the pilots", { status: "Doing" });
      }
      await route.continue();
    });
    await admin.keyboard.press("Enter");
    await verify(
      `L8 ${who}: different cells of one row are both stored and nobody is asked`,
      async () => {
        await expect
          .poll(async () => {
            const { notes, status } = (await stored("Invite the pilots")).cells;
            return { notes, status };
          })
          .toEqual({ notes: "By phone", status: "Doing" });
        await expect(question).toHaveCount(0);
        expect(answers).toEqual([409, 200]);
      },
    );
    admin.off("response", onAnswer);
    await admin.unroute(rowsUrl);

    // ----- L9: too many people (the server's own limit is proven by its DB suite) -----
    const changes = new RegExp(`/api/v1/tables/${tableId}/changes`);
    await admin.route(changes, (route) =>
      route.request().headers().accept === "text/event-stream"
        ? route.fulfill({
            status: 429,
            contentType: "application/json",
            body: JSON.stringify({
              error: "Too many people have a table open.",
              code: "capacity-exceeded",
              requestId: randomUUID(),
            }),
          })
        : route.continue(),
    );
    await admin.reload({ waitUntil: "domcontentloaded" });
    await expect(ready(admin)).toBeVisible({ timeout: 60000 });
    await verify(`L9 ${who}: the line says changes come every 10 seconds`, () =>
      expect(admin.locator('[data-slot="table-live-paused"]')).toHaveText(
        PAUSED,
        { timeout: 30000 },
      ),
    );
    await shot(admin, "tables-live-paused");
    await write(chris, "Order badges", { notes: "By asking" });
    await verify(`L9 ${who}: a change arrives by asking`, () =>
      expect(cell(admin, "Order badges", "notes")).toHaveText("By asking", {
        timeout: 12000,
      }),
    );
    await admin.unroute(changes);
    await open(admin);
    await expect(admin.locator('[data-slot="table-live-paused"]')).toHaveCount(
      0,
    );

    // ----- L10: a reader of the folder -----
    const lowered = await setChris("reader");
    await open(chris);
    await write(admin, "Agree the test", { status: "Doing" });
    await verify(
      `L10 ${other}: a folder reader sees ${who}'s change without asking`,
      () =>
        expect(cell(chris, "Agree the test", "status")).toHaveText("Doing", {
          timeout: 10000,
        }),
      `${lowered.status}`,
    );
    await cell(chris, "Agree the test", "notes").click();
    await chris.keyboard.type("Mine now");
    await chris.keyboard.press("Enter");
    const row = await stored("Agree the test");
    const refused = await api(chris, "PATCH", rowsPath, {
      rows: [
        { rowId: row.id, version: row.version, cells: { notes: "Mine now" } },
      ],
    });
    check(
      `L10 ${other}: a reader cannot type into the table, and the server refuses the write`,
      (await cell(chris, "Agree the test", "notes").innerText()).trim() ===
        "Signed" &&
        refused.status === 403 &&
        (await stored("Agree the test")).cells.notes === "Signed",
      `${refused.status} ${refused.body?.code ?? ""}`,
    );

    // ----- L11: access taken away while the page is open -----
    const taken = await setChris(null);
    await write(admin, "Agree the test", { notes: "Between us" });
    await expect(cell(admin, "Agree the test", "notes")).toHaveText(
      "Between us",
      { timeout: 10000 },
    );
    await chris.waitForTimeout(3000);
    const afterwards = await api(chris, "PATCH", rowsPath, {
      rows: [
        { rowId: row.id, version: row.version + 1, cells: { notes: "x" } },
      ],
    });
    check(
      `L11 ${other}: nothing written after his access was taken away reaches his open page, and his write is refused`,
      taken.status === 200 &&
        !(await chris.locator("body").innerText()).includes("Between us") &&
        [403, 404].includes(afterwards.status),
      `${taken.status}, ${afterwards.status} ${afterwards.body?.code ?? ""}`,
    );
    await shot(chris, "tables-live-access-gone");

    // ----- L12: leaving -----
    await setChris("contributor");
    await open(chris);
    await expect(chrisFace).toBeVisible({ timeout: 30000 });
    const left = Date.now();
    await chris.goto(`${origin}/#home`);
    await chris.reload({ waitUntil: "domcontentloaded" });
    await verify(`L12 ${who}: ${other}'s face is gone within 30 s`, () =>
      expect(faces).toHaveCount(0, { timeout: 30000 }),
    );
    record(
      `L12 ${who}: time until the face was gone`,
      true,
      `${Date.now() - left} ms`,
    );
  } finally {
    await admin.unroute(/\/changes/).catch(() => undefined);
    await admin.emulateMedia({ reducedMotion: null });
    if (tableId) {
      const current = await api(admin, "GET", `/api/v1/documents/${tableId}`);
      const removed = await api(
        admin,
        "DELETE",
        `/api/v1/documents/${tableId}`,
        undefined,
        { "If-Match": current.etag },
      );
      record(
        `Cleanup: ${who} moves "${title}" to Trash (204)`,
        removed.status === 204,
        `${removed.status}`,
      );
    }
  }
}
