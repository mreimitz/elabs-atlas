/**
 * Sharing email in the browser (owner decision 2026-10-11, DG-133): after a saved share, Atlas
 * emails each person the save added, and resumes that email once after Microsoft's consent
 * sign-in. Request bodies and fixtures are validated against schema/managed-api.v1.json.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  CSRF,
  SUBJECT,
  TENANT,
  errorBody,
  managedValidator,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";
import { grant } from "./helpers/managed-ui-collab-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { createManagedClient } = await load("src/managed/client.ts");
const email = await load("src/managed/share-email.ts");

const FOLDER = uuid(7001);
const path = `/api/v1/folders/${FOLDER}/grants/email`;
const bob = {
  tenantId: TENANT,
  objectId: uuid(7002),
  displayName: "Bob Example",
};
const carol = {
  tenantId: TENANT,
  objectId: uuid(7003),
  displayName: "Carol Example",
};

/** A client whose sharing email answers `answer(body)`, with every request recorded. */
function client(answer) {
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`POST ${path}`]: ({ body }) => answer(JSON.parse(body)),
  });
  return { client: createManagedClient(fetcher), calls };
}

const sentAll = ({ recipients }) =>
  respond(200, {
    items: recipients.map(({ objectId }) => ({ objectId, status: "sent" })),
  });

/** Session storage, clock, notices and the consent sign-in, all in memory. */
function browser({ storage = new Map(), now = 1_000_000 } = {}) {
  const notices = [];
  const consents = [];
  const environment = {
    storage: () =>
      storage && {
        getItem: (key) => storage.get(key) ?? null,
        setItem: (key, value) => storage.set(key, value),
        removeItem: (key) => storage.delete(key),
      },
    now: () => now,
    notify: (tone, message) => notices.push([tone, message]),
    openConsent: () => consents.push(true),
  };
  return { environment, notices, consents, storage };
}

test("the client sends the contract's ShareEmailRequest and reads a strict ShareEmailResult", async () => {
  const result = {
    items: [
      { objectId: bob.objectId, status: "sent" },
      { objectId: carol.objectId, status: "not-sent" },
    ],
  };
  assert.equal(managedValidator("ShareEmailResult")(result), true);
  const { client: c, calls } = client(() => respond(200, result));
  const recipients = [bob, carol].map(({ tenantId, objectId }) => ({
    type: "user",
    tenantId,
    objectId,
  }));
  assert.deepEqual(await c.sendShareEmail(FOLDER, recipients), result);
  const post = calls.at(-1);
  const body = JSON.parse(post.body);
  const validate = managedValidator("ShareEmailRequest");
  assert.equal(validate(body), true, JSON.stringify(validate.errors));
  assert.deepEqual(body, { recipients });
  assert.equal(post.headers.get("X-CSRF-Token"), CSRF);

  // Anything outside the contract is refused as a whole.
  for (const bad of [
    { items: [] },
    { items: [{ objectId: bob.objectId, status: "queued" }] },
    { items: [{ objectId: bob.objectId, status: "sent", address: "b@x" }] },
    { items: [{ objectId: "bob", status: "sent" }] },
    { ...result, extra: true },
  ]) {
    const { client: refused } = client(() => respond(200, bad));
    await assert.rejects(refused.sendShareEmail(FOLDER, recipients), {
      code: "invalid-response",
    });
  }
});

test("only people the save added are emailed: no groups, no role changes, never the sharer", () => {
  const kept = grant({ role: "reader" });
  const before = [kept, grant({}, { type: "group", subjectId: null })];
  const me = grant({ role: "folder-owner" }, { subjectId: SUBJECT });
  const added = grant({}, { displayName: "Bob Example" });
  const group = grant({}, { type: "group", subjectId: null });
  const everyone = grant(
    {},
    {
      type: "everyone-signed-in",
      objectId: TENANT,
      displayName: "Everyone signed in to Atlas",
      subjectId: null,
    },
  );
  const neverSignedIn = grant({}, { displayName: "New Hire", subjectId: null });
  const after = [
    // A role change, even after removing and adding the person again, is no addition.
    { ...kept, role: "contributor" },
    me,
    added,
    { ...added, role: "contributor" },
    group,
    everyone,
    neverSignedIn,
  ];
  assert.deepEqual(email.addedPeople(before, after, SUBJECT), [
    {
      tenantId: TENANT,
      objectId: added.principal.objectId,
      displayName: "Bob Example",
    },
    {
      tenantId: TENANT,
      objectId: neverSignedIn.principal.objectId,
      displayName: "New Hire",
    },
  ]);
  assert.deepEqual(email.addedPeople(after, after, SUBJECT), []);
});

test("each person's outcome is reported by name or count", async () => {
  const one = browser();
  const { client: c } = client(sentAll);
  await email.emailAddedPeople(
    c,
    { subjectId: SUBJECT, folderId: FOLDER, people: [bob] },
    { environment: one.environment },
  );
  assert.deepEqual(one.notices, [["success", "Atlas emailed Bob Example"]]);

  const mixed = browser();
  const { client: half } = client(() =>
    respond(200, {
      items: [
        { objectId: bob.objectId, status: "sent" },
        { objectId: carol.objectId, status: "not-sent" },
      ],
    }),
  );
  await email.emailAddedPeople(
    half,
    { subjectId: SUBJECT, folderId: FOLDER, people: [bob, carol] },
    { environment: mixed.environment },
  );
  assert.deepEqual(mixed.notices, [
    ["success", "Atlas emailed Bob Example"],
    ["warning", "Atlas could not email Carol Example. Let them know yourself."],
  ]);

  // Email not available here (development sign-in, application directory
  // access): the server answers every person not sent.
  const off = browser();
  const { client: unavailable } = client(({ recipients }) =>
    respond(200, {
      items: recipients.map(({ objectId }) => ({
        objectId,
        status: "not-sent",
      })),
    }),
  );
  await email.emailAddedPeople(
    unavailable,
    { subjectId: SUBJECT, folderId: FOLDER, people: [bob, carol] },
    { environment: off.environment },
  );
  assert.deepEqual(off.notices, [
    ["warning", "Atlas could not email 2 people. Let them know yourself."],
  ]);
  assert.deepEqual(off.consents, []);

  // Any refusal or outage says the same and never opens a sign-in.
  for (const [status, code] of [
    [503, "service-unavailable"],
    [503, "session-read-only"],
    [409, "conflict"],
  ]) {
    const refused = browser();
    const { client: c } = client(() => respond(status, errorBody(code)));
    await email.emailAddedPeople(
      c,
      { subjectId: SUBJECT, folderId: FOLDER, people: [bob] },
      { environment: refused.environment },
    );
    assert.deepEqual(
      refused.notices,
      [
        [
          "warning",
          "Atlas could not email Bob Example. Let them know yourself.",
        ],
      ],
      code,
    );
    assert.deepEqual(refused.consents, [], code);
  }
});

test("DG-403 B2 email off (ATLAS_MAIL none): the not-emailed notice offers Copy note for a folder and Copy link for an item, with the text the dialog passes; sent people get none", async () => {
  const { productName } = await load("src/pack/wording.ts");
  const notices = [];
  const environment = {
    ...browser().environment,
    notify: (...notice) => notices.push(notice),
  };
  const notSentAll = ({ recipients }) =>
    respond(200, {
      items: recipients.map(({ objectId }) => ({
        objectId,
        status: "not-sent",
      })),
    });
  const note = email.SHARE_EMAIL_LABELS.folderNote(
    "Plans <Q4>",
    "https://atlas.example.com",
  );
  assert.equal(
    note,
    `I shared the folder “Plans <Q4>” with you in ${productName}. Open https://atlas.example.com and find it under Shared with me.`,
  );
  const { client: off } = client(notSentAll);
  await email.emailAddedPeople(
    off,
    { subjectId: SUBJECT, folderId: FOLDER, people: [bob, carol] },
    { environment, copy: { kind: "note", text: note } },
  );
  assert.deepEqual(notices, [
    [
      "warning",
      "Atlas could not email 2 people. Let them know yourself.",
      { label: "Copy note", text: note },
    ],
  ]);
  // An item has an address of its own: Copy link.
  notices.length = 0;
  const link = "https://atlas.example.com/#m/doc/" + uuid(7009);
  const { client: item } = client(notSentAll);
  await email.emailAddedPeople(
    item,
    { subjectId: SUBJECT, folderId: FOLDER, people: [bob] },
    { environment, copy: { kind: "link", text: link } },
  );
  assert.deepEqual(notices, [
    [
      "warning",
      "Atlas could not email Bob Example. Let them know yourself.",
      { label: "Copy link", text: link },
    ],
  ]);

  // Sent people get no action; without copy text the notice is as before.
  notices.length = 0;
  const { client: sent } = client(sentAll);
  await email.emailAddedPeople(
    sent,
    { subjectId: SUBJECT, folderId: FOLDER, people: [bob] },
    { environment, copy: { kind: "note", text: note } },
  );
  assert.deepEqual(notices, [["success", "Atlas emailed Bob Example"]]);
  notices.length = 0;
  const { client: plain } = client(notSentAll);
  await email.emailAddedPeople(
    plain,
    { subjectId: SUBJECT, folderId: FOLDER, people: [bob] },
    { environment },
  );
  assert.deepEqual(notices, [
    ["warning", "Atlas could not email Bob Example. Let them know yourself."],
  ]);
});

test("past 30 people, only the first 30 are asked for and the rest are reported", async () => {
  const people = Array.from({ length: 32 }, (_, n) => ({
    tenantId: TENANT,
    objectId: uuid(7100 + n),
    displayName: `Person ${n}`,
  }));
  const run = browser();
  const { client: c, calls } = client(sentAll);
  await email.emailAddedPeople(
    c,
    { subjectId: SUBJECT, folderId: FOLDER, people },
    { environment: run.environment },
  );
  assert.equal(JSON.parse(calls.at(-1).body).recipients.length, 30);
  assert.deepEqual(run.notices, [
    ["success", "Atlas emailed 30 people"],
    ["warning", "Atlas could not email 2 people. Let them know yourself."],
  ]);
});

test("consent: the email waits for Microsoft's sign-in and is sent once after it", async () => {
  const run = browser();
  let consent = true;
  const { client: c, calls } = client((body) =>
    consent ? respond(403, errorBody("consent-required")) : sentAll(body),
  );
  const pending = { subjectId: SUBJECT, folderId: FOLDER, people: [bob] };
  await email.emailAddedPeople(c, pending, { environment: run.environment });
  assert.deepEqual(run.notices, [
    ["info", "Microsoft will ask you to allow Atlas to send email for you"],
  ]);
  assert.equal(run.consents.length, 1);
  assert.deepEqual(JSON.parse(run.storage.get(email.SHARE_EMAIL_PENDING_KEY)), {
    ...pending,
    at: 1_000_000,
  });

  // Back from the sign-in: sent once, and the waiting email is gone.
  consent = false;
  await email.resumeShareEmail(SUBJECT, c, run.environment);
  assert.deepEqual(run.notices.at(-1), [
    "success",
    "Atlas emailed Bob Example",
  ]);
  assert.equal(run.storage.size, 0);
  const posts = calls.filter(({ key }) => key === `POST ${path}`).length;
  await email.resumeShareEmail(SUBJECT, c, run.environment);
  assert.equal(calls.filter(({ key }) => key === `POST ${path}`).length, posts);
});

test("consent refused again after the sign-in: no second sign-in, the sharer is told", async () => {
  const run = browser();
  const { client: c } = client(() =>
    respond(403, errorBody("consent-required")),
  );
  await email.emailAddedPeople(
    c,
    { subjectId: SUBJECT, folderId: FOLDER, people: [bob] },
    { environment: run.environment },
  );
  await email.resumeShareEmail(SUBJECT, c, run.environment);
  assert.equal(run.consents.length, 1);
  assert.deepEqual(run.notices.at(-1), [
    "warning",
    "Atlas could not email Bob Example. Let them know yourself.",
  ]);
  assert.equal(run.storage.size, 0);
});

test("without session storage Atlas does not leave for the sign-in", async () => {
  const run = browser({ storage: null });
  const { client: c } = client(() =>
    respond(403, errorBody("consent-required")),
  );
  await email.emailAddedPeople(
    c,
    { subjectId: SUBJECT, folderId: FOLDER, people: [bob] },
    { environment: run.environment },
  );
  assert.deepEqual(run.consents, []);
  assert.deepEqual(run.notices, [
    ["warning", "Atlas could not email Bob Example. Let them know yourself."],
  ]);
});

test("a waiting email is resumed only for the same person, within ten minutes, and when intact", async () => {
  const { client: c, calls } = client(sentAll);
  const waiting = (overrides = {}) =>
    JSON.stringify({
      subjectId: SUBJECT,
      folderId: FOLDER,
      people: [bob],
      at: 1_000_000,
      ...overrides,
    });
  const key = email.SHARE_EMAIL_PENDING_KEY;
  for (const [text, now] of [
    [waiting({ subjectId: uuid(7200) }), 1_000_000],
    [waiting(), 1_000_000 + email.SHARE_EMAIL_PENDING_MS + 1],
    [waiting(), 999_999],
    [waiting({ people: [] }), 1_000_000],
    [waiting({ folderId: "../admin" }), 1_000_000],
    [waiting({ people: [{ ...bob, objectId: 7 }] }), 1_000_000],
    ["{not json", 1_000_000],
  ]) {
    const run = browser({ storage: new Map([[key, text]]), now });
    await email.resumeShareEmail(SUBJECT, c, run.environment);
    assert.deepEqual(run.notices, [], text);
    // Read once and removed, whatever it held.
    assert.equal(run.storage.size, 0, text);
  }
  assert.equal(calls.length, 0);

  const due = browser({
    storage: new Map([[key, waiting()]]),
    now: 1_000_000 + email.SHARE_EMAIL_PENDING_MS,
  });
  await email.resumeShareEmail(SUBJECT, c, due.environment);
  assert.deepEqual(due.notices, [["success", "Atlas emailed Bob Example"]]);
});

test("DG-403: the browser notice's copy action copies its text and then says Copied, or how to copy by hand when the browser refuses", async () => {
  const shown = [];
  const notices = {
    success: (...args) => shown.push(["success", ...args]),
    warning: (...args) => shown.push(["warning", ...args]),
    info: (...args) => shown.push(["info", ...args]),
    error: (...args) => shown.push(["error", ...args]),
  };
  const written = [];
  let refuse = null;
  const clipboard = () => ({
    writeText: async (text) => {
      if (refuse === "reject") throw new Error("NotAllowedError");
      written.push(text);
    },
  });
  const notify = email.browserShareEmailNotify(notices, clipboard);
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  // Without copy text: the notice alone, no action.
  notify(
    "warning",
    "Atlas could not email Bob Example. Let them know yourself.",
  );
  assert.deepEqual(shown, [
    ["warning", "Atlas could not email Bob Example. Let them know yourself."],
  ]);

  // With it: the action copies exactly that text, then the Copied toast.
  shown.length = 0;
  const link = "https://atlas.example.com/#m/doc/" + uuid(7009);
  notify(
    "warning",
    "Atlas could not email Bob Example. Let them know yourself.",
    {
      label: "Copy link",
      text: link,
    },
  );
  assert.equal(shown.length, 1);
  const [tone, message, options] = shown[0];
  assert.equal(tone, "warning");
  assert.equal(
    message,
    "Atlas could not email Bob Example. Let them know yourself.",
  );
  assert.equal(options.action.label, "Copy link");
  assert.deepEqual(written, []);
  options.action.onClick();
  await settle();
  assert.deepEqual(written, [link]);
  assert.deepEqual(shown.slice(1), [["success", "Copied"]]);

  // The browser refuses the clipboard: the error says how to copy by hand.
  shown.length = 0;
  refuse = "reject";
  notify(
    "warning",
    "Atlas could not email Bob Example. Let them know yourself.",
    {
      label: "Copy note",
      text: "a note",
    },
  );
  shown[0][2].action.onClick();
  await settle();
  assert.deepEqual(shown.slice(1), [
    ["error", email.SHARE_EMAIL_LABELS.copyFailed],
  ]);
  assert.deepEqual(written, [link]);

  // No clipboard at all (an insecure page): the same error, never a throw.
  shown.length = 0;
  const bare = email.browserShareEmailNotify(notices, () => undefined);
  bare(
    "warning",
    "Atlas could not email Bob Example. Let them know yourself.",
    {
      label: "Copy link",
      text: link,
    },
  );
  assert.doesNotThrow(() => shown[0][2].action.onClick());
  await settle();
  assert.deepEqual(shown.slice(1), [
    ["error", email.SHARE_EMAIL_LABELS.copyFailed],
  ]);
});

test("DG-403: an email resumed after the consent sign-in keeps its copy action, and a waiting email with a malformed copy text is dropped", async () => {
  const notices = [];
  const run = browser();
  const environment = {
    ...run.environment,
    notify: (...notice) => notices.push(notice),
  };
  let consent = true;
  const { client: c } = client(({ recipients }) =>
    consent
      ? respond(403, errorBody("consent-required"))
      : respond(200, {
          items: recipients.map(({ objectId }) => ({
            objectId,
            status: "not-sent",
          })),
        }),
  );
  const note = email.SHARE_EMAIL_LABELS.folderNote(
    "Plans",
    "https://atlas.example.com",
  );
  const pending = { subjectId: SUBJECT, folderId: FOLDER, people: [bob] };
  await email.emailAddedPeople(c, pending, {
    environment,
    copy: { kind: "note", text: note },
  });
  assert.deepEqual(JSON.parse(run.storage.get(email.SHARE_EMAIL_PENDING_KEY)), {
    ...pending,
    at: 1_000_000,
    copy: { kind: "note", text: note },
  });

  consent = false;
  notices.length = 0;
  await email.resumeShareEmail(SUBJECT, c, environment);
  assert.deepEqual(notices, [
    [
      "warning",
      "Atlas could not email Bob Example. Let them know yourself.",
      { label: "Copy note", text: note },
    ],
  ]);
  assert.equal(run.storage.size, 0);

  // A waiting email whose copy text is not one Atlas wrote is not resumed.
  const { client: never, calls } = client(sentAll);
  for (const copy of [
    { kind: "script", text: "x" },
    { kind: "link", text: "" },
    { kind: "link", text: "x".repeat(email.SHARE_EMAIL_COPY_MAX + 1) },
    { kind: "note" },
    "Copy me",
  ]) {
    const bad = browser({
      storage: new Map([
        [
          email.SHARE_EMAIL_PENDING_KEY,
          JSON.stringify({ ...pending, at: 1_000_000, copy }),
        ],
      ]),
    });
    await email.resumeShareEmail(SUBJECT, never, bad.environment);
    assert.deepEqual(bad.notices, [], JSON.stringify(copy));
    assert.equal(bad.storage.size, 0);
  }
  assert.equal(calls.length, 0);
});
