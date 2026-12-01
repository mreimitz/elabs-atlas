/**
 * Browser proof of personal sign-in (DG-397, identity kind `better-auth`), in headless Chromium
 * against the real managed server, composition, Better Auth engine and PostgreSQL. Nothing is
 * mocked: the passkey is a Chrome DevTools virtual authenticator.
 *
 *   node scripts/tests/managed-personal-sign-in-browser.mjs [--evidence <dir>]
 *   ATLAS_OWNER_EMAIL=… ATLAS_OWNER_PASSWORD=… \
 *     node scripts/tests/managed-personal-sign-in-browser.mjs --origin <url> [--evidence <dir>]
 *
 * By default it starts `pnpm dev:managed --ephemeral --port 0 --json --identity better-auth`
 * (a throwaway PostgreSQL container, temporary secrets and random ports, all removed
 * afterwards; see helpers/managed-dev-harness.mjs), reads the origin and the owner's email and
 * password from its ready line, and stops it at the end, also on a failure or Ctrl+C. The
 * server's output is not written to a file, because its ready line carries that password.
 * `--origin` walks an already running `better-auth` deployment whose owner account exists
 * instead, and skips step 10, which deletes the owner's account.
 *
 * The walk:
 * 1. A signed-out visit goes straight to `/sign-in?state=…` (owner decision 2026-11-30): no
 *    sign-in screen and no click first, and no organization provider named.
 * 2. The form offers email, password, and the other methods the server's methods answer
 *    offers (Google only when it says so; a passkey because this browser can; "Forgot
 *    password?" only when it says reset links are sent).
 * 3. A wrong password reads in plain words, no engine message.
 * 4. The right password brings the owner back to the address they were headed for.
 * 5. Settings → Personal → Passkey adds a passkey to the virtual authenticator.
 * 6. Settings → Access → Sign out returns straight to the sign-in form; an address nobody
 *    invited is then refused there in plain words (DG-398 acceptance 4).
 * 7. "Sign in with a passkey" signs the owner in again; sign out again.
 * 8. `/sign-in` without a state offers only "Start again".
 * 10. Account deletion (contract D, criterion 5): the owner signs in with the password again,
 *    the owner's engine account is deleted as the DB suite deletes it (`DELETE FROM
 *    "auth"."user"` in the throwaway database: no route or control deletes one yet), and
 *    within the harness's re-check window (60 s) a reload lands on the sign-in form; the
 *    password then no longer signs in.
 * 9. (Runs after step 5, before the first sign-out.) The owner, an administrator, opens
 *    Settings → Users → Invite colleague: an email field replaces the people search; a
 *    malformed address is refused in the dialog, a good one is invited (without mail the dialog
 *    then shows the link to pass on, and Done closes it), the Users tab lists it,
 *    a repeat is refused in plain words, and Revoke invitation removes it from the open list.
 *    The invited address is `atlas-b3-<time>@example.com`; nothing consumes it.
 * 11. (Runs right after step 9; DG-398 acceptance 4.) The owner invites
 *    `atlas-b4-<time>@example.com`; without mail the invite dialog stays open with the link to
 *    pass on (read from its field) and says no email was sent and the link works once. A fresh
 *    browser opens the link, which starts a login attempt and keeps the invitation in the
 *    fragment, sets a name and a password, and lands signed in. Opened again in that signed-in
 *    browser, the link still lands on the sign-in page, never on `/` with the token. The reset screens need a mail sender, which the
 *    harness has not (`passwordReset` false): `personal-sign-in.test.mjs` covers them.
 * Each sign-in page is photographed in light, dark and phone width under `--evidence`
 * (default `.local/evidence/personal-sign-in`, ignored by Git).
 *
 * It adds a passkey to the owner account each run: with `--origin`, use it only on a development
 * deployment. Not part of `pnpm test` or the walk: it needs Docker and a browser. Exit code 0
 * only when every check passed and, when it started the server, the server stopped cleanly.
 */
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs, promisify } from "node:util";
import { chromium, expect } from "@playwright/test";
import { DEV_DEFAULTS } from "../dev-managed.mjs";
import {
  containerGone,
  startDevManagedHarness,
  stopDevManagedHarness,
  waitForHarnessEvent,
} from "./helpers/managed-dev-harness.mjs";

const exec = promisify(execFile);
const { values } = parseArgs({
  options: {
    origin: { type: "string" },
    evidence: { type: "string", default: ".local/evidence/personal-sign-in" },
  },
});
const external = values.origin !== undefined;
if (
  external &&
  (!process.env.ATLAS_OWNER_EMAIL || !process.env.ATLAS_OWNER_PASSWORD)
) {
  console.error(
    "Usage: node scripts/tests/managed-personal-sign-in-browser.mjs [--evidence <dir>]\n" +
      "       ATLAS_OWNER_EMAIL=… ATLAS_OWNER_PASSWORD=… node scripts/tests/managed-personal-sign-in-browser.mjs --origin <url>",
  );
  process.exit(2);
}
const evidence = resolve(values.evidence);
mkdirSync(evidence, { recursive: true });

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), ...(detail ? { detail } : {}) });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
}

// The harness's re-check window (developmentBetterAuthInput in server/managed/dev-identity.mjs):
// a deleted engine account ends its Atlas session within it.
const RECHECK_WINDOW_MS = 60000;

let harness = null;
let ready = null;
let browser = null;
let finishing = null;
/** Closes the browser and stops the started server exactly once; resolves to the exit code. */
function finish() {
  finishing ??= (async () => {
    await browser?.close().catch(() => {});
    if (harness) {
      const stopped = await stopDevManagedHarness(harness);
      const name =
        ready?.database?.container ??
        harness.events.find((event) => event.event === "dev-managed-database")
          ?.container;
      check(
        "the started server stopped cleanly and removed its throwaway database",
        stopped.code === 0 &&
          harness.events.some(
            (event) => event.event === "dev-managed-stopped",
          ) &&
          (!name || (await containerGone(name))),
        JSON.stringify({ ...stopped, container: name ?? null }),
      );
    }
    const failed = results.filter((result) => !result.ok);
    writeFileSync(
      join(evidence, "report.json"),
      `${JSON.stringify({ external, finishedAt: new Date().toISOString(), passed: failed.length === 0, checks: results }, null, 2)}\n`,
    );
    console.log(
      `${results.length - failed.length}/${results.length} checks passed; evidence in ${evidence}`,
    );
    return failed.length ? 1 : 0;
  })();
  return finishing;
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
  process.on(signal, () => {
    check("the run was not interrupted", false, signal);
    finish().then(() => process.exit(1));
  });

let origin;
let email;
let password;
if (external) {
  origin = new URL(values.origin).origin;
  email = process.env.ATLAS_OWNER_EMAIL;
  password = process.env.ATLAS_OWNER_PASSWORD;
} else {
  console.log(
    "Starting pnpm dev:managed --ephemeral --identity better-auth (a throwaway database)...",
  );
  harness = startDevManagedHarness(["--identity", "better-auth"]);
  try {
    ready = await waitForHarnessEvent(
      harness,
      (event) => event.event === "dev-managed-ready",
      "the hosted mode's ready line",
    );
  } catch (error) {
    check(
      "the hosted mode with personal sign-in started",
      false,
      error.message,
    );
    process.exit(await finish());
  }
  origin = ready.origin;
  ({ email, password } = ready.owner ?? {});
  check(
    "the hosted mode started with personal sign-in and an owner account",
    ready.identity === "better-auth" &&
      typeof email === "string" &&
      typeof password === "string" &&
      ready.users.length === 0,
    `${origin}, ${email}`,
  );
  if (!email || !password) process.exit(await finish());
}

const WRONG_PASSWORD =
  "That email address and password do not match. Check them and try again.";
const RETURN = "/?signin-return=1";

// Inside a catch like the harness start above: a failed launch must still stop the started
// server and remove its throwaway database.
try {
  browser = await chromium.launch();
} catch (error) {
  check("the browser started", false, error.message);
  process.exit(await finish());
}
try {
  // A fresh checkout's Vite optimizes the app's dependencies on the first page load, which
  // can take longer than a step's 30 s: load the start page once first, as the hosted walk
  // does (warmUp in managed-e2e-browser.mjs), in a page of its own.
  {
    const warm = await browser.newPage();
    try {
      await warm.goto(`${origin}/`, { waitUntil: "load", timeout: 180_000 });
    } finally {
      await warm.close().catch(() => {});
    }
  }
  const context = await browser.newContext({ baseURL: origin });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send(
    "WebAuthn.addVirtualAuthenticator",
    {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    },
  );

  const methods = await (
    await context.request.get("/api/identity/better-auth/methods")
  ).json();
  check(
    "the deployment answers personal sign-in methods",
    typeof methods.google === "boolean" && methods.passkey === true,
    JSON.stringify(methods),
  );

  const photograph = async (name, on = page) => {
    await on.screenshot({ path: `${evidence}/${name}-light.png` });
    await on.emulateMedia({ colorScheme: "dark" });
    await on.screenshot({ path: `${evidence}/${name}-dark.png` });
    await on.emulateMedia({ colorScheme: "light" });
    const size = on.viewportSize();
    await on.setViewportSize({ width: 390, height: 844 });
    await on.screenshot({ path: `${evidence}/${name}-phone.png` });
    await on.setViewportSize(size);
  };

  // Signed out, the gate itself starts the login attempt: the form, no screen and no click.
  const reachSignInPage = async () => {
    await page.waitForURL(/\/sign-in\?state=[A-Za-z0-9_-]{43}$/);
    await expect(page.locator('[data-slot="personal-sign-in"]')).toBeVisible();
    await expect(page.locator('[data-slot="sign-in-screen"]')).toHaveCount(0);
  };

  // The sidebar's account row, found the way the app finds it (diagram-shell's
  // `[data-settings-account]`). A name match on "workspace" also hits the railed
  // sidebar's "Search workspace" button, and a railed account row has no text.
  const accountMenu = () =>
    page.locator('[data-settings-account] button[aria-haspopup="menu"]');

  const signOut = async () => {
    await accountMenu().click();
    await page.getByRole("menuitem", { name: "Settings" }).click();
    const dialog = page.getByRole("dialog", { name: "Settings" });
    await dialog.getByRole("tab", { name: "Access", exact: true }).click();
    await dialog.getByRole("button", { name: "Sign out" }).click();
    await reachSignInPage();
  };

  // 1. A signed-out visit lands on the sign-in form.
  await page.goto(RETURN);
  await reachSignInPage();
  const signInPage = page.locator('[data-slot="personal-sign-in"]');
  check("a signed-out visit goes straight to the sign-in form", true);
  check(
    "the sign-in form names no organization provider",
    !(await signInPage.innerText()).includes("Microsoft"),
  );

  // 2. The personal sign-in page and its methods.
  check(
    "the email field has focus",
    await page
      .getByLabel("Email address")
      .evaluate((field) => field === document.activeElement),
  );
  check(
    "Google is offered exactly when the server says it is on",
    (await signInPage.locator('[data-method="google"]').count()) ===
      (methods.google ? 1 : 0),
  );
  check(
    "a passkey is offered in a browser that can use one",
    (await signInPage.locator('[data-method="passkey"]').count()) === 1,
  );
  check(
    "Forgot password is offered exactly when the server sends reset links",
    (await signInPage
      .locator('[data-slot="personal-sign-in-forgot-link"]')
      .count()) === (methods.passwordReset === true ? 1 : 0),
    `passwordReset: ${methods.passwordReset}`,
  );
  await photograph("02-personal-sign-in");

  // 3. A wrong password.
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(`${password}-wrong`);
  await page.keyboard.press("Enter");
  const error = signInPage.getByRole("alert");
  await expect(error).toHaveText(WRONG_PASSWORD);
  check("a wrong password reads in plain words", true);
  check(
    "no engine message reaches the page",
    !/INVALID|APIError|Unauthorized/.test(await signInPage.innerText()),
  );
  await photograph("03-wrong-password");

  // 4. The right password.
  await page.getByLabel("Password").fill(password);
  await page.keyboard.press("Enter");
  await page.waitForURL((url) => `${url.pathname}${url.search}` === RETURN);
  await expect(page.locator('[data-slot="sign-in-screen"]')).toHaveCount(0);
  check(
    "the right password returns to the address the owner was headed for",
    true,
  );

  // 5. Add a passkey.
  await accountMenu().click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("tab", { name: "Personal", exact: true }).click();
  const passkey = settings.locator('[data-settings-section="passkey"]');
  await expect(passkey).toBeVisible();
  await passkey.getByRole("button", { name: "Add passkey" }).click();
  await expect(passkey.getByRole("status")).toContainText("Passkey added.");
  const { credentials } = await cdp.send("WebAuthn.getCredentials", {
    authenticatorId,
  });
  check("the passkey is on the authenticator", credentials.length === 1);
  await page.keyboard.press("Escape");

  // 9. Invite an address, see it listed, revoke it.
  const invitee = `atlas-b3-${Date.now()}@example.com`;
  await accountMenu().click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  const admin = page.getByRole("dialog", { name: "Settings" });
  await admin.getByRole("tab", { name: "Users", exact: true }).click();
  await admin.getByRole("button", { name: "Invite colleague" }).click();
  const invite = page.locator('[data-slot="admin-invite"]');
  await expect(
    invite.locator('[data-slot="admin-invite-email"]'),
  ).toBeVisible();
  check(
    "the invite dialog has an email field and no people search",
    (await invite.locator('[data-slot="admin-invite-search"]').count()) === 0,
  );
  await invite
    .locator('[data-slot="admin-invite-email"]')
    .fill("not an address");
  await invite.getByRole("button", { name: "Invite", exact: true }).click();
  await expect(invite.getByRole("alert")).toHaveText(
    "Enter a full email address, like name@example.com.",
  );
  check("a malformed address is refused in the dialog", true);
  await invite.locator('[data-slot="admin-invite-email"]').fill(invitee);
  await invite.getByRole("button", { name: "Invite", exact: true }).click();
  // Without mail (DG-398) the dialog stays open with the link to pass on; Done closes it.
  await expect(invite.locator('[data-slot="admin-invite-link"]')).toBeVisible();
  await invite.getByRole("button", { name: "Done" }).click();
  await expect(invite).toHaveCount(0);
  const listed = admin.locator('[data-slot="admin-email-invitation"]', {
    hasText: invitee,
  });
  await expect(listed).toHaveCount(1);
  check("the Users tab lists the open email invitation", true);
  await admin.getByRole("button", { name: "Invite colleague" }).click();
  await invite.locator('[data-slot="admin-invite-email"]').fill(invitee);
  await invite.getByRole("button", { name: "Invite", exact: true }).click();
  await expect(invite.getByRole("alert")).toHaveText(
    "This address already has an open invitation.",
  );
  check("a repeated address is refused in plain words", true);
  await invite.getByRole("button", { name: "Cancel" }).click();
  await listed.getByRole("button", { name: "Revoke invitation…" }).click();
  await page
    .getByRole("alertdialog")
    .or(page.getByRole("dialog", { name: /Revoke the invitation/ }))
    .getByRole("button", { name: "Revoke invitation", exact: true })
    .click();
  await expect(listed).toHaveCount(0);
  check("revoking removes the invitation from the open list", true);
  // The confirmation must be gone before Escape, or Escape closes it instead of
  // Settings, and Settings' overlay then covers the account menu.
  await expect(page.getByRole("alertdialog")).toHaveCount(0);

  // 11. An invitation link signs a new person in (DG-398 acceptance 4).
  const joiner = `atlas-b4-${Date.now()}@example.com`;
  const joinerPassword = `joins-${Date.now()}-by-invitation`;
  await admin.getByRole("button", { name: "Invite colleague" }).click();
  await invite.locator('[data-slot="admin-invite-email"]').fill(joiner);
  await invite.getByRole("button", { name: "Invite", exact: true }).click();
  // Without mail the dialog stays open with the link to pass on, as the administrator sees it.
  const passOn = invite.locator('[data-slot="admin-invite-link"]');
  await expect(passOn).toBeVisible();
  // The link carries a one-time token: never printed, only opened.
  const link = await passOn.inputValue();
  const told = await invite.innerText();
  check(
    "without mail, the invite dialog shows the link to pass on, says no email was sent and that it works once",
    link.startsWith(`${origin}/sign-in#invitation=`) &&
      told.includes("Atlas sent no email") &&
      told.includes("It works once") &&
      (await invite.getByRole("button", { name: "Copy link" }).count()) === 1,
  );
  await photograph("11-invitation-link");
  await invite.getByRole("button", { name: "Done" }).click();
  await expect(invite).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(admin).toHaveCount(0);
  if (link) {
    const token = link.split("#invitation=")[1].split(".")[1];
    const guest = await browser.newContext({ baseURL: origin });
    const joining = await guest.newPage();
    try {
      await joining.goto(link);
      await joining.waitForURL(
        /\/sign-in\?state=[A-Za-z0-9_-]{43}#invitation=[^#]+$/,
      );
      const join = joining.locator('[data-slot="personal-sign-in-invitation"]');
      await expect(join.getByLabel("Your name")).toBeVisible();
      check(
        "the invitation link opens the join form through a login attempt, its token only in the fragment",
        !new URL(joining.url()).search.includes(token) &&
          (await join.innerText()).includes("Join Atlas"),
      );
      await photograph("11-join-by-invitation", joining);
      await join.getByLabel("Your name").fill("Invited Colleague");
      await join.getByLabel("Password", { exact: true }).fill(joinerPassword);
      await join.getByLabel("Repeat the password").fill(joinerPassword);
      await joining.keyboard.press("Enter");
      await expect(
        joining.locator('[data-settings-account] button[aria-haspopup="menu"]'),
      ).toBeVisible({ timeout: 30_000 });
      check(
        "the invited person sets a password and lands signed in, the token gone from the address",
        new URL(joining.url()).pathname === "/" &&
          !joining.url().includes(token) &&
          (await joining.locator('[data-slot="personal-sign-in"]').count()) ===
            0,
      );
      await photograph("11-joined", joining);
      // Opened again in this signed-in browser, the login start still answers with the sign-in
      // page: the token never lands on `/` or another route.
      await joining.goto(link);
      await joining.waitForURL(
        /\/sign-in\?state=[A-Za-z0-9_-]{43}#invitation=[^#]+$/,
      );
      await expect(
        joining.locator('[data-slot="personal-sign-in-invitation"]'),
      ).toBeVisible();
      check(
        "a signed-in browser opening the link lands on the sign-in page, not on another route",
        new URL(joining.url()).pathname === "/sign-in",
      );
    } finally {
      await guest.close().catch(() => {});
    }
  }

  // 6. Sign out.
  await signOut();
  check("sign-out returns straight to the sign-in form", true);
  // Nobody invited this address: it has no account, and the page says so in plain words.
  await page
    .getByLabel("Email address")
    .fill(`atlas-not-invited-${Date.now()}@example.com`);
  await page.getByLabel("Password").fill(password);
  await page.keyboard.press("Enter");
  await expect(
    page.locator('[data-slot="personal-sign-in"]').getByRole("alert"),
  ).toHaveText(WRONG_PASSWORD);
  check("an address nobody invited is refused at sign-in in plain words", true);
  await photograph("06-not-invited");

  // 7. Sign in with the passkey, then sign out.
  await page
    .locator('[data-slot="personal-sign-in"] [data-method="passkey"]')
    .click();
  await expect(page.locator('[data-slot="personal-sign-in"]')).toHaveCount(0, {
    timeout: 15_000,
  });
  await expect(page.locator('[data-slot="sign-in-screen"]')).toHaveCount(0);
  check("the passkey signs the owner in", true);
  await signOut();

  // 8. A sign-in page without a state.
  await page.goto("/sign-in");
  await expect(
    page.locator('[data-slot="personal-sign-in-expired"]'),
  ).toBeVisible();
  check(
    "a page without a state offers only Start again",
    (await page.locator('[data-slot="personal-sign-in-form"]').count()) === 0 &&
      (await page.getByRole("button", { name: "Start again" }).count()) === 1,
  );
  await photograph("08-no-state");

  // 10. Deleting the owner's engine account ends the Atlas session.
  if (!harness)
    console.log(
      "SKIP account deletion: it deletes the owner's account, so it runs only on the server this script starts",
    );
  else {
    await page.goto(RETURN);
    await reachSignInPage();
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.keyboard.press("Enter");
    await page.waitForURL((url) => `${url.pathname}${url.search}` === RETURN);
    await expect(accountMenu()).toBeVisible();
    check("the password signs the owner in again", true);
    // As the DB suite deletes it (scripts/integration/managed-better-auth.test.mjs): no route
    // or control deletes an engine account yet. Inside the throwaway container only. The
    // address is the harness's own (DEV_OWNER in scripts/dev-managed.mjs); anything else
    // stops here rather than reach the SQL text.
    if (!/^[a-z0-9.-]+@[a-z0-9.-]+$/.test(email))
      throw new Error("the owner's address is not the harness's plain one");
    // Only the throwaway container this script started, never the shared development one.
    const container = ready.database?.container;
    if (
      typeof container !== "string" ||
      !container.startsWith("atlas-dev-check-") ||
      container === DEV_DEFAULTS.container
    )
      throw new Error("the database is not this run's throwaway container");
    const { stdout } = await exec(
      "docker",
      [
        "exec",
        container,
        "psql",
        "--username",
        DEV_DEFAULTS.user,
        "--dbname",
        DEV_DEFAULTS.database,
        "--no-psqlrc",
        "--tuples-only",
        "--quiet",
        "--set",
        "ON_ERROR_STOP=1",
        "--command",
        `DELETE FROM "auth"."user" WHERE "email" = '${email}' RETURNING 1`,
      ],
      { timeout: 60000 },
    );
    const deletedAt = Date.now();
    check(
      "the owner's engine account is deleted",
      // --quiet drops the "DELETE 1" tag, so the one returned row is all there is.
      stdout.trim() === "1",
    );
    // One look: wait 2 s, reload, give the gate 5 s to reach the sign-in form.
    const LOOK_MS = 7000;
    let ended = false;
    let endedAfter = null;
    while (!ended && Date.now() - deletedAt < RECHECK_WINDOW_MS) {
      await page.waitForTimeout(2000);
      await page.reload();
      ended = await page
        .waitForURL(/\/sign-in\?state=[A-Za-z0-9_-]{43}$/, { timeout: 5000 })
        .then(
          () => true,
          () => false,
        );
      if (ended) endedAfter = Date.now() - deletedAt;
    }
    if (ended) await reachSignInPage();
    // Seen within the window, give or take the one look that saw it.
    check(
      "deleting the engine account ends the Atlas session within the re-check window",
      ended && endedAfter <= RECHECK_WINDOW_MS + LOOK_MS,
      `${ended ? `${Math.round(endedAfter / 1000)} s` : "not ended"}, window ${RECHECK_WINDOW_MS / 1000} s`,
    );
    await photograph("10-account-deleted");
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.keyboard.press("Enter");
    await expect(
      page.locator('[data-slot="personal-sign-in"]').getByRole("alert"),
    ).toHaveText(WRONG_PASSWORD);
    check("the deleted account's password no longer signs in", true);
  }
} catch (error) {
  check("the walk ran to the end", false, String(error?.message ?? error));
}

process.exit(await finish());
