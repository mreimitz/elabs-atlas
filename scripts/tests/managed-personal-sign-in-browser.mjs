/**
 * Browser proof of personal sign-in (DG-397, identity kind `better-auth`), in headless Chromium
 * against an already running hosted Atlas whose identity kind is `better-auth` and whose owner
 * account exists. Nothing is mocked: the passkey is a Chrome DevTools virtual authenticator.
 *
 *   ATLAS_OWNER_EMAIL=… ATLAS_OWNER_PASSWORD=… \
 *     node scripts/tests/managed-personal-sign-in-browser.mjs --origin <url> [--evidence <dir>]
 *
 * The walk:
 * 1. A signed-out visit goes straight to `/sign-in?state=…` (owner decision 2026-11-30): no
 *    sign-in screen and no click first, and no organization provider named.
 * 2. The form offers email, password, and the other methods the server's methods answer
 *    offers (Google only when it says so; a passkey because this browser can).
 * 3. A wrong password reads in plain words, no engine message.
 * 4. The right password brings the owner back to the address they were headed for.
 * 5. Settings → Personal → Passkey adds a passkey to the virtual authenticator.
 * 6. Settings → Access → Sign out returns straight to the sign-in form.
 * 7. "Sign in with a passkey" signs the owner in again; sign out again.
 * 8. `/sign-in` without a state offers only "Start again".
 * 9. (Runs after step 5, before the first sign-out.) The owner, an administrator, opens
 *    Settings → Users → Invite colleague: an email field replaces the people search; a
 *    malformed address is refused in the dialog, a good one is invited, the Users tab lists it,
 *    a repeat is refused in plain words, and Revoke invitation removes it from the open list.
 *    The invited address is `atlas-b3-<time>@example.com`; nothing consumes it.
 * Each sign-in page is photographed in light, dark and phone width under `--evidence`
 * (default `.local/evidence/personal-sign-in`, ignored by Git).
 *
 * It adds a passkey to the owner account each run: use it only on a development deployment.
 * Not part of `pnpm test` or the walk: it needs a `better-auth` deployment, which
 * `pnpm dev:managed` does not start yet. Exit code 0 only when every check passed.
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium, expect } from "@playwright/test";

const { values } = parseArgs({
  options: {
    origin: { type: "string" },
    evidence: { type: "string", default: ".local/evidence/personal-sign-in" },
  },
});
const email = process.env.ATLAS_OWNER_EMAIL;
const password = process.env.ATLAS_OWNER_PASSWORD;
if (!values.origin || !email || !password) {
  console.error(
    "Usage: ATLAS_OWNER_EMAIL=… ATLAS_OWNER_PASSWORD=… node scripts/tests/managed-personal-sign-in-browser.mjs --origin <url>",
  );
  process.exit(2);
}
const origin = new URL(values.origin).origin;
const evidence = resolve(values.evidence);
mkdirSync(evidence, { recursive: true });

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
}

const WRONG_PASSWORD =
  "That email address and password do not match. Check them and try again.";
const RETURN = "/?signin-return=1";

const browser = await chromium.launch();
try {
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

  const photograph = async (name) => {
    await page.screenshot({ path: `${evidence}/${name}-light.png` });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.screenshot({ path: `${evidence}/${name}-dark.png` });
    await page.emulateMedia({ colorScheme: "light" });
    const size = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${evidence}/${name}-phone.png` });
    await page.setViewportSize(size);
  };

  // Signed out, the gate itself starts the login attempt: the form, no screen and no click.
  const reachSignInPage = async () => {
    await page.waitForURL(/\/sign-in\?state=[A-Za-z0-9_-]{43}$/);
    await expect(page.locator('[data-slot="personal-sign-in"]')).toBeVisible();
    await expect(page.locator('[data-slot="sign-in-screen"]')).toHaveCount(0);
  };

  const signOut = async () => {
    await page
      .getByRole("button", { name: /workspace$/ })
      .first()
      .click();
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
  await page
    .getByRole("button", { name: /workspace$/ })
    .first()
    .click();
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
  await page
    .getByRole("button", { name: /workspace$/ })
    .first()
    .click();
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
  await page.keyboard.press("Escape");

  // 6. Sign out.
  await signOut();
  check("sign-out returns straight to the sign-in form", true);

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
} catch (error) {
  check("the walk ran to the end", false, String(error?.message ?? error));
} finally {
  await browser.close();
}

const failed = results.filter((result) => !result.ok);
console.log(
  `${results.length - failed.length}/${results.length} checks passed; evidence in ${evidence}`,
);
process.exit(failed.length ? 1 : 0);
