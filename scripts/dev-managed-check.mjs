import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { createServer as createNetServer } from "node:net";
import { createInterface } from "node:readline";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import {
  SEED_PUBLISHED_TITLE,
  createLifecycle,
  parseDevArgs,
  resetDevManaged,
  seedImportFiles,
  startDevManaged,
} from "./dev-managed.mjs";
import { layeredStarterContent } from "../server/organization-pack-starters.mjs";
import { loadOrganizationPack } from "../server/organization-pack.mjs";

/**
 * Headless end-to-end check of `pnpm dev:managed` (scripts/dev-managed.mjs).
 *
 *   node scripts/dev-managed-check.mjs [--browser]
 *
 * Steps 1 to 3 run the real command as the owner does, `pnpm dev:managed`, with
 * `--ephemeral --port 0 --json`: a throwaway PostgreSQL container on a random loopback
 * port, a temporary state directory and random app and API ports, so they never touch
 * `elabs-dev-postgres`, its volume or `~/.elabs-dev/`. pnpm runs in its own process
 * group, and Ctrl+C is simulated like a terminal does it: SIGINT to the whole group,
 * which pnpm then forwards to the harness a second time.
 *
 * 1. Interrupted startup: Ctrl+C while the example content is being created must end
 *    startup before the app starts, exit 0 and remove the throwaway container.
 * 2. SIGTERM (with --no-seed) to the running harness process alone must run the
 *    harness's own cleanup, not Vite's exit: exit 0, closed ports, removed container
 *    and secrets directory.
 * 3. Full run: a fresh seed (everything created), then through the Vite origin it
 *    checks readiness, the development sign-in (forged, replayed and cookie-less
 *    requests included), Session v2, the seeded Personal, Shared, document and
 *    library views for Bea and Dana, a burst of proxied requests, finding a
 *    colleague by name and deleting an empty folder (sharingChecks), CSRF and logout,
 *    and that Vite refuses the harness's secrets and sends no CORS headers. `--browser` also signs in with headless Chromium
 *    (Playwright) to prove the browser keeps the `__Host-` cookies on
 *    http://localhost and that hot reload connects. Ctrl+C must then exit 0 and leave
 *    no process of the group, closed ports and a removed container and secrets
 *    directory.
 * 4. Restarts of a persistent database, the developer's normal loop: startDevManaged
 *    runs in this process (signals are covered above) against a throwaway container,
 *    volume and secrets directory, so `elabs-dev-postgres`, its volume and
 *    `~/.elabs-dev/` stay untouched. A first start creates everything and the example
 *    content; a second reuses the running container; a third follows `docker stop`
 *    and starts the container; a fourth uses another database port, so the container
 *    is recreated on the kept volume. Every restart must find the example content
 *    again (team folder, Personal folder and publication "existing", both imports
 *    "skip-identical") and the app must still show it once: the imported examples (each a
 *    private draft or shared, as on the first start) and one published diagram whose first publication is the only one. The reset must then
 *    remove exactly that container and volume.
 *
 * Only local containers are used; nothing is pushed or contacted.
 */

const exec = promisify(execFile);
const root = fileURLToPath(new URL("../", import.meta.url));
const passed = [];

/**
 * The two examples the seed imports, with the disposition the import rule gives each
 * against the empty development catalog: an example that names a catalog part is
 * invalid there and stays Bea's private draft; one that names none is valid and is
 * imported shared.
 */
const SEED_EXAMPLES = seedImportFiles(
  layeredStarterContent({ root, pack: loadOrganizationPack({ root }) }),
).map((example) => ({
  path: example.key,
  disposition: /^\s*ref:\s*catalog\//m.test(readFileSync(example.file, "utf8"))
    ? "private-draft"
    : "shared",
}));
const SEED_PRIVATE_DRAFTS = SEED_EXAMPLES.filter(
  (example) => example.disposition === "private-draft",
).length;
const SEED_SHARED_IMPORTS = SEED_EXAMPLES.length - SEED_PRIVATE_DRAFTS;

class CheckError extends Error {}
function check(name, condition, detail = "") {
  if (!condition)
    throw new CheckError(`${name} failed${detail ? `: ${detail}` : ""}`);
  passed.push(name);
}

/** Minimal cookie jar for the managed `__Host-` cookies. */
function cookieJar() {
  const values = new Map();
  return {
    header: () =>
      [...values].map(([name, value]) => `${name}=${value}`).join("; "),
    get: (name) => values.get(name),
    store(setCookies) {
      for (const line of setCookies) {
        const [pair, ...attributes] = line
          .split(";")
          .map((part) => part.trim());
        const index = pair.indexOf("=");
        const name = pair.slice(0, index);
        if (
          /^Max-Age=0$/i.test(
            attributes.find((a) => /^Max-Age=/i.test(a)) ?? "",
          )
        )
          values.delete(name);
        else values.set(name, pair.slice(index + 1));
      }
    },
  };
}

function client(origin) {
  return async function send(
    path,
    { method = "GET", headers = {}, body, jar } = {},
  ) {
    const response = await fetch(origin + path, {
      method,
      headers: {
        ...headers,
        ...(jar && jar.header() ? { cookie: jar.header() } : {}),
      },
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(20000),
    });
    jar?.store(response.headers.getSetCookie());
    return response;
  };
}

/** A raw request with an explicit Host header (fetch cannot set one). */
function withHost(origin, path, host) {
  const url = new URL(path, origin);
  return new Promise((done, fail) => {
    const req = httpRequest(
      {
        host: "localhost",
        port: url.port,
        path: url.pathname + url.search,
        headers: { host },
      },
      (res) => {
        res.resume();
        res.on("end", () => done(res.statusCode));
      },
    );
    req.on("error", fail);
    req.end();
  });
}

const hidden = (html, name) =>
  html.match(new RegExp(`name="${name}" value="([^"]+)"`))?.[1];
const cookieAttributes = (response, name) =>
  response.headers.getSetCookie().find((line) => line.startsWith(`${name}=`)) ??
  "";

/** Signs `user` in through the development flow; returns the cookie jar. */
async function signIn(send, origin, user, label = user.key) {
  const jar = cookieJar();
  const login = await send("/api/auth/login?returnPath=%2F", { jar });
  const location = login.headers.get("location") ?? "";
  check(
    `${label}: login redirects to the development sign-in page`,
    login.status === 302 &&
      location.startsWith(`${origin}/api/auth/dev/sign-in?state=`),
    `${login.status} ${location}`,
  );
  const page = await send(location.slice(origin.length), { jar });
  const html = await page.text();
  const state = hidden(html, "state"),
    token = hidden(html, "token");
  check(
    `${label}: sign-in page lists the user`,
    page.status === 200 &&
      html.includes(`value="${user.objectId}"`) &&
      state &&
      token,
  );
  const form = new URLSearchParams({ state, token, user: user.objectId });
  const chosen = await send("/api/auth/dev/sign-in", {
    method: "POST",
    jar,
    headers: {
      origin,
      "content-type": "application/x-www-form-urlencoded",
      "sec-fetch-site": "same-origin",
    },
    body: form.toString(),
  });
  const callback = chosen.headers.get("location") ?? "";
  check(
    `${label}: sign-in redirects to the real callback`,
    chosen.status === 303 &&
      callback.startsWith(`${origin}/api/auth/callback?`),
    `${chosen.status}`,
  );
  const binding = jar.get("__Host-atlas_login");
  const done = await send(callback.slice(origin.length), { jar });
  check(
    `${label}: callback sets the session`,
    done.status === 303 &&
      done.headers.get("location") === "/" &&
      jar.get("__Host-atlas_session") &&
      jar.get("__Host-atlas_csrf") &&
      !jar.get("__Host-atlas_login"),
    `${done.status}`,
  );
  const session = cookieAttributes(done, "__Host-atlas_session");
  check(
    `${label}: session cookie keeps the contract attributes`,
    /; Path=\/;/.test(session) &&
      /; Secure/.test(session) &&
      /; HttpOnly/.test(session) &&
      /; SameSite=Lax/.test(session),
  );
  return { jar, callback: callback.slice(origin.length), binding };
}

async function httpChecks({ origin, users, stateDir }) {
  const send = client(origin);
  const user = (key) => users.find((u) => u.key === key);
  const bea = user("bea"),
    dana = user("dana");

  check(
    "live 200 through the proxy",
    (await send("/health/live")).status === 200,
  );
  const ready = await send("/health/ready");
  const readyBody = await ready.json().catch(() => null);
  check("ready 200 through the proxy", ready.status === 200);
  // pnpm dev:managed turns the hosted MCP operator switch on.
  check(
    "ready reports hosted MCP enabled (the dev:managed switch)",
    readyBody?.mcp === "enabled",
    JSON.stringify(readyBody),
  );
  const version = await (await send("/api/version")).json();
  check("api version reports managed mode", version.mode === "managed");
  check(
    "anonymous session is 401",
    (await send("/api/session")).status === 401,
  );
  // Hosted MCP (DG-82) through the proxy: POST only, and only a personal API
  // key authenticates (none is created here, so every POST is the one 401).
  check(
    "hosted MCP answers GET with 405 (POST only)",
    (await send("/mcp")).status === 405,
  );
  const mcpPing = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" });
  for (const [label, headers] of [
    ["without a bearer", {}],
    ["with a malformed bearer", { authorization: "Bearer not-a-key" }],
  ]) {
    const refused = await send("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: mcpPing,
    });
    check(
      `hosted MCP refuses a request ${label} (401)`,
      refused.status === 401 &&
        /^Bearer /.test(refused.headers.get("www-authenticate") ?? ""),
    );
  }

  // Vite serves files to anyone who reaches its port: never the harness's secrets.
  const secrets = await send(encodeURI(`/@fs${stateDir}/secrets.json`));
  const secretsText = await secrets.text();
  check(
    "Vite refuses the development secrets file",
    secrets.status === 403 && !secretsText.includes("databasePassword"),
    `${secrets.status}`,
  );
  const foreign = await send("/", {
    headers: { origin: "http://localhost:1" },
  });
  await foreign.arrayBuffer();
  check(
    "Vite sends no CORS headers to other localhost origins",
    foreign.headers.get("access-control-allow-origin") === null,
  );

  // Forged and malformed sign-in requests, against a fresh attempt.
  {
    const jar = cookieJar();
    const login = await send("/api/auth/login?returnPath=%2F", { jar });
    const binding = cookieAttributes(login, "__Host-atlas_login");
    check(
      "login cookie keeps the contract attributes",
      /; Path=\/;/.test(binding) &&
        /; Secure/.test(binding) &&
        /; HttpOnly/.test(binding) &&
        /; SameSite=Lax/.test(binding),
    );
    const pagePath = login.headers.get("location").slice(origin.length);
    // A browser that dropped the binding cookie (Safari on http://localhost).
    const dropped = await send(pagePath);
    const droppedText = await dropped.text();
    check(
      "sign-in page without the login cookie names Safari and Chrome",
      dropped.status === 400 &&
        droppedText.includes("Safari") &&
        droppedText.includes(`open ${origin} in Chrome`) &&
        !droppedText.includes('name="user"'),
      `${dropped.status}`,
    );
    const page = await send(pagePath, { jar });
    check(
      "sign-in page keeps a same-origin referrer policy and CSP",
      page.headers.get("referrer-policy") === "same-origin" &&
        /form-action 'self'/.test(
          page.headers.get("content-security-policy") ?? "",
        ),
    );
    const html = await page.text();
    const state = hidden(html, "state"),
      token = hidden(html, "token");
    const post = (headers, fields) =>
      send("/api/auth/dev/sign-in", {
        method: "POST",
        jar,
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          ...headers,
        },
        body: new URLSearchParams(fields).toString(),
      });
    const good = { state, token, user: bea.objectId };
    check(
      "sign-in post without Origin is refused",
      (await post({}, good)).status === 403,
    );
    check(
      "sign-in post from another origin is refused",
      (await post({ origin: "http://attacker.example" }, good)).status === 403,
    );
    check(
      "sign-in post cross-site is refused",
      (await post({ origin, "sec-fetch-site": "cross-site" }, good)).status ===
        403,
    );
    check(
      "sign-in post with a wrong form token is refused",
      (await post({ origin }, { ...good, token: "A".repeat(43) })).status ===
        403,
    );
    check(
      "sign-in post for an unknown user is refused",
      (
        await post(
          { origin },
          { ...good, user: "de000000-0000-4000-8000-0000000000ff" },
        )
      ).status === 400,
    );
    const cookieless = await send("/api/auth/dev/sign-in", {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(good).toString(),
    });
    check(
      "sign-in post without the login cookie explains it",
      cookieless.status === 400 && (await cookieless.text()).includes("Safari"),
      `${cookieless.status}`,
    );
    check(
      "sign-in page for another host is refused",
      (await withHost(origin, pagePath, "127.0.0.1:1")) === 403,
    );
    check(
      "login without the configured host is refused",
      (await withHost(origin, "/api/auth/login", "attacker.example")) === 403,
    );
    check(
      "bad returnPath is 400",
      (await send("/api/auth/login?returnPath=//evil.example")).status === 400,
    );
    // After the refusals the attempt still works once, and only once.
    const ok = await post({ origin }, good);
    check("the same attempt is still usable after refusals", ok.status === 303);
    check(
      "an attempt is single use",
      (await post({ origin }, good)).status === 401,
    );
  }

  const beaLogin = await signIn(send, origin, bea);
  const beaJar = beaLogin.jar;
  // The same callback URL with the original binding cookie: code and attempt are spent.
  check(
    "a replayed callback is refused",
    (
      await send(beaLogin.callback, {
        headers: { cookie: `__Host-atlas_login=${beaLogin.binding}` },
      })
    ).status === 401,
  );
  const session = await send("/api/session", { jar: beaJar });
  const body = await session.json();
  check(
    "Bea gets Session v2",
    session.status === 200 &&
      body.version === 2 &&
      body.mode === "managed" &&
      body.subject?.displayName === "Bea Author" &&
      body.userAuthorizationEnforced === true,
    JSON.stringify(body).slice(0, 200),
  );

  const personal = await send("/api/v1/personal", { jar: beaJar });
  const area = await personal.json();
  check(
    "GET /api/v1/personal is 200",
    personal.status === 200 && area.root?.name === "Personal",
  );
  const designs = area.children?.items?.find(
    (f) => f.name === "Deployment designs",
  );
  check("Bea's Personal area holds the seeded folder", Boolean(designs));
  const shared = await (await send("/api/v1/shared", { jar: beaJar })).json();
  check(
    "GET /api/v1/shared shows Architecture",
    shared.items?.some((f) => f.name === "Architecture" && f.parentId === null),
  );

  const drafts = await (
    await send(`/api/v1/documents?view=mine&folderId=${designs.id}`, {
      jar: beaJar,
    })
  ).json();
  check(
    `the ${SEED_PRIVATE_DRAFTS} imported example(s) naming catalog parts are Bea's private drafts`,
    drafts.items?.length === SEED_PRIVATE_DRAFTS &&
      drafts.items.every((d) => d.visibility === "private"),
    JSON.stringify(drafts).slice(0, 200),
  );
  const authored = await (
    await send(`/api/v1/documents?view=shared-drafts&folderId=${designs.id}`, {
      jar: beaJar,
    })
  ).json();
  const publishedDoc = authored.items?.find(
    (d) => d.title === SEED_PUBLISHED_TITLE,
  );
  check(
    "the seed diagram is shared and published",
    publishedDoc?.visibility === "shared" &&
      typeof publishedDoc.publicationId === "string",
  );
  check(
    `the ${SEED_SHARED_IMPORTS} catalog-free imported example(s) are shared beside it`,
    authored.items?.length === 1 + SEED_SHARED_IMPORTS &&
      authored.items.every((d) => d.visibility === "shared"),
    JSON.stringify(authored).slice(0, 200),
  );

  // A plain burst: Vite's proxy opens a fresh API connection per request, so the API
  // server's per-connection request limit is covered by managed-server.test.mjs.
  let burst = true;
  for (let i = 0; i < 105 && burst; i++)
    burst = (await send("/api/session", { jar: beaJar })).status === 200;
  check("105 proxied requests in a row stay 200", burst);

  const danaJar = (await signIn(send, origin, dana)).jar;
  const danaShared = await (
    await send("/api/v1/shared", { jar: danaJar })
  ).json();
  check(
    "Dana sees Bea's shared folder with its owner label",
    danaShared.items?.some(
      (f) => f.id === designs.id && f.ownerDisplay === "Bea Author",
    ),
  );
  check(
    "Dana does not see the Architecture team folder",
    !danaShared.items?.some((f) => f.name === "Architecture"),
  );
  for (const draft of drafts.items)
    check(
      `Dana cannot read Bea's private draft ${draft.id.slice(0, 8)}`,
      (await send(`/api/v1/documents/${draft.id}`, { jar: danaJar })).status ===
        404,
    );
  const library = await send("/api/v1/library", { jar: danaJar });
  const libraryText = await library.text();
  check(
    "Dana's library lists the published diagram",
    library.status === 200 && libraryText.includes(publishedDoc.id),
  );

  await sharingChecks({
    send,
    origin,
    beaJar,
    danaJar,
    root: area.root,
    designs,
  });

  const csrf = await send("/api/auth/csrf", {
    jar: beaJar,
    headers: { origin },
  });
  const { token } = await csrf.json();
  check(
    "CSRF token for the session",
    csrf.status === 200 && typeof token === "string",
  );
  check(
    "logout without the CSRF header is refused",
    (
      await send("/api/auth/logout", {
        method: "POST",
        jar: beaJar,
        headers: { origin },
      })
    ).status === 403,
  );
  const sessionCookie = beaJar.get("__Host-atlas_session");
  const logout = await send("/api/auth/logout", {
    method: "POST",
    jar: beaJar,
    headers: { origin, "x-csrf-token": token },
  });
  check("logout is 204", logout.status === 204);
  check(
    "a signed-out session is 401",
    (
      await send("/api/session", {
        headers: { cookie: `__Host-atlas_session=${sessionCookie}` },
      })
    ).status === 401,
  );
}

/**
 * Finding colleagues by name and deleting an empty folder, through the Vite
 * origin as the app does it: Bea searches the development directory from her
 * Personal root (Dana, no manager of it, gets 404), then creates an empty
 * subfolder and deletes it under its ETag; her non-empty seeded folder and
 * her Personal root are refused with 409.
 */
async function sharingChecks({ send, origin, beaJar, danaJar, root, designs }) {
  const principals = (folderId, query, jar) =>
    send(
      `/api/v1/folders/${folderId}/principals?query=${encodeURIComponent(query)}`,
      { jar },
    );
  const found = await principals(root.id, " chris ", beaJar);
  const page = await found.json();
  check(
    "Bea finds Chris Colleague by name",
    found.status === 200 &&
      Object.keys(page).join() === "items,nextCursor" &&
      page.items.some(
        (p) =>
          p.type === "user" &&
          p.displayName === "Chris Colleague" &&
          p.subjectId === null,
      ),
    JSON.stringify(page).slice(0, 200),
  );
  check(
    "a one-letter search is refused",
    (await principals(root.id, "c", beaJar)).status === 400,
  );
  check(
    "Dana cannot search from Bea's Personal folder",
    (await principals(root.id, "chris", danaJar)).status === 404,
  );
  const { token } = await (
    await send("/api/auth/csrf", { jar: beaJar, headers: { origin } })
  ).json();
  const unsafe = { origin, "x-csrf-token": token };
  const createFolder = (parentId, name) =>
    send("/api/v1/folders", {
      method: "POST",
      jar: beaJar,
      headers: { ...unsafe, "content-type": "application/json" },
      body: JSON.stringify({
        parentId,
        name,
        accessMode: "inherited",
        grants: [],
      }),
    });
  const created = await createFolder(root.id, "Dev check folder");
  const folder = await created.json();
  const createdChild = await createFolder(folder.id, "Dev check subfolder");
  const child = await createdChild.json();
  check(
    "Bea creates a subfolder holding another",
    created.status === 201 && createdChild.status === 201,
  );
  const etagOf = async (id) =>
    (await send(`/api/v1/folders/${id}`, { jar: beaJar })).headers.get("etag");
  const remove = (id, etag) =>
    send(`/api/v1/folders/${id}`, {
      method: "DELETE",
      jar: beaJar,
      headers: { ...unsafe, "if-match": etag },
    });
  const refusedRoot = await remove(root.id, await etagOf(root.id));
  check(
    "the Personal root cannot be deleted",
    refusedRoot.status === 409 &&
      (await refusedRoot.json()).error ===
        "A Personal folder cannot be deleted.",
  );
  // Since GitHub #16 (owner decision 2026-11-06) a folder that is not empty moves to
  // the Trash with everything inside it instead of being refused. The seeded folder
  // stays: the restart checks still need its content.
  const deleted = await remove(folder.id, await etagOf(folder.id));
  check(
    "a folder that is not empty is deleted with its contents (204)",
    deleted.status === 204 && (await deleted.text()) === "",
  );
  for (const [name, id] of [
    ["the deleted folder", folder.id],
    ["its subfolder", child.id],
  ])
    check(
      `${name} is gone`,
      (await send(`/api/v1/folders/${id}`, { jar: beaJar })).status === 404,
    );
}

async function browserCheck({ origin }) {
  const require = createRequire(resolve(root, "package.json"));
  const { chromium } = require("@playwright/test");
  // This check's own signal handlers stop the harness and remove its
  // throwaway database; Playwright's would exit as soon as the browser had
  // closed and skip that cleanup.
  const browser = await chromium.launch({
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
  });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const consoleLines = [];
    page.on("console", (message) => consoleLines.push(message.text()));
    await page.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
    await page
      .getByRole("button", { name: /sign in/i })
      .click({ timeout: 90000 });
    await page.waitForURL(/\/api\/auth\/dev\/sign-in/, { timeout: 30000 });
    await page.getByRole("button", { name: /Bea Author/ }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/api/"), {
      timeout: 30000,
    });
    const session = await page.evaluate(async () => {
      const response = await fetch("/api/session");
      return { status: response.status, body: await response.json() };
    });
    check(
      "browser: signed in as Bea",
      session.status === 200 &&
        session.body.subject?.displayName === "Bea Author",
    );
    const cookies = await context.cookies();
    check(
      "browser: keeps the __Host- session cookies on http://localhost",
      ["__Host-atlas_session", "__Host-atlas_csrf"].every((name) =>
        cookies.some((c) => c.name === name && c.secure && c.httpOnly),
      ),
    );
    // Hot reload still connects with CORS switched off.
    const connected = () =>
      consoleLines.some((line) => line.includes("[vite] connected"));
    if (!connected())
      await page
        .waitForEvent("console", {
          predicate: (message) => message.text().includes("[vite] connected"),
          timeout: 15000,
        })
        .catch(() => {});
    check(
      "browser: hot reload connects",
      connected(),
      consoleLines.slice(-5).join(" | "),
    );
    passed.push(`browser: ${browser.version()}`);
  } finally {
    await browser.close();
  }
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
// A race bound that does not keep the check alive once the race is decided.
const bound = (ms) => new Promise((done) => setTimeout(done, ms).unref());

/** True while any process of the process group `pgid` exists. */
function groupAlive(pgid) {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (error) {
    return error.code !== "ESRCH";
  }
}
async function refused(origin) {
  try {
    await fetch(`${origin}/health/live`, { signal: AbortSignal.timeout(3000) });
    return false;
  } catch {
    return true;
  }
}
async function containerExists(name) {
  try {
    await exec("docker", ["container", "inspect", name], { timeout: 60000 });
    return true;
  } catch {
    return false;
  }
}

/** Safety net: throwaway containers of one harness process (name and label). */
async function removeThrowawayContainers(pid) {
  try {
    const { stdout } = await exec(
      "docker",
      [
        "ps",
        "--all",
        "--quiet",
        "--filter",
        "label=atlas.dev=ephemeral",
        "--filter",
        `name=atlas-dev-check-${pid}-`,
      ],
      { timeout: 60000 },
    );
    for (const id of stdout.split("\n").filter(Boolean))
      await exec("docker", ["rm", "--force", "--volumes", id], {
        timeout: 60000,
      });
  } catch {
    // Reported by the container check where it matters.
  }
}

const running = new Set();

/**
 * Starts `pnpm dev:managed --ephemeral --port 0 --json` as a terminal runs it, in its
 * own process group, and collects its JSON lines.
 */
function startHarness(extraArgs = []) {
  const child = spawn(
    "pnpm",
    ["dev:managed", "--ephemeral", "--port", "0", "--json", ...extraArgs],
    {
      cwd: root,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      // The harness must set the development flag itself (the restart check below
      // sets it in this process).
      env: { ...process.env, ATLAS_DEV_IDENTITY: undefined },
    },
  );
  const harness = {
    child,
    events: [],
    errors: [],
    listeners: new Set(),
    exit: null,
  };
  const notify = () => {
    for (const listener of [...harness.listeners]) listener();
  };
  running.add(harness);
  harness.exited = new Promise((done) => {
    child.once("exit", (code, signal) => done({ code, signal }));
    child.once("error", (error) =>
      done({ code: null, signal: null, error: error.message }),
    );
  }).then((result) => {
    running.delete(harness);
    harness.exit = result;
    notify();
    return result;
  });
  child.stderr.on("data", (chunk) => harness.errors.push(String(chunk)));
  createInterface({ input: child.stdout }).on("line", (line) => {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    if (typeof event?.event !== "string") return;
    harness.events.push(event);
    notify();
  });
  return harness;
}

/** The first event that matches; fails on a harness failure, an early exit or a timeout. */
function waitForEvent(harness, match, what, timeoutMs = 300000) {
  return new Promise((done, fail) => {
    const settle = (callback, value) => {
      clearTimeout(timer);
      harness.listeners.delete(listener);
      callback(value);
    };
    const listener = () => {
      const found = harness.events.find(match);
      if (found) return settle(done, found);
      const failed = harness.events.find(
        (event) => event.event === "dev-managed-failed",
      );
      if (failed)
        return settle(
          fail,
          new CheckError(`harness failed: ${failed.message}`),
        );
      if (harness.exit)
        settle(
          fail,
          new CheckError(
            `harness exited before ${what} (${JSON.stringify(harness.exit)}): ${harness.errors.join("").slice(0, 500)}`,
          ),
        );
    };
    const timer = setTimeout(
      () =>
        settle(
          fail,
          new CheckError(`${what} did not happen within ${timeoutMs / 1000} s`),
        ),
      timeoutMs,
    );
    harness.listeners.add(listener);
    listener();
  });
}

/** The harness's own node process (pnpm runs it as a child). */
const harnessPid = (harness) =>
  harness.events.find((event) => event.event === "dev-managed-starting")?.pid;

/**
 * Stops a harness as it is stopped in practice and waits for pnpm to exit (bounded;
 * SIGKILL to the group after 30 s). "ctrl-c": SIGINT to the whole process group, as
 * a terminal sends it (pnpm then forwards it to the harness once more). "sigterm":
 * SIGTERM to the harness process alone, as a process manager sends it.
 */
async function stopHarness(harness, how = "ctrl-c") {
  try {
    if (how === "ctrl-c") process.kill(-harness.child.pid, "SIGINT");
    else process.kill(harnessPid(harness), "SIGTERM");
  } catch {
    // Already gone.
  }
  const result = await Promise.race([
    harness.exited,
    bound(30000).then(() => null),
  ]);
  if (result !== null) return result;
  try {
    process.kill(-harness.child.pid, "SIGKILL");
  } catch {
    // Already gone.
  }
  return { code: null, signal: "SIGKILL after 30 s" };
}

/** Safety net, always last: no process of the group and no throwaway container. */
async function forceCleanup(harness) {
  if (groupAlive(harness.child.pid))
    try {
      process.kill(-harness.child.pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  const pid = harnessPid(harness);
  if (Number.isSafeInteger(pid)) await removeThrowawayContainers(pid);
}

/** Stops a harness and checks that it stopped cleanly and left nothing behind. */
async function stopAndVerify(
  harness,
  name,
  { container, origins = [], how = "ctrl-c", stateDir },
) {
  const result = await stopHarness(harness, how);
  check(
    `${name}: ${how === "ctrl-c" ? "Ctrl+C through pnpm" : "SIGTERM"} exits with code 0`,
    result.code === 0,
    JSON.stringify(result),
  );
  check(
    `${name}: the harness reports a clean stop`,
    harness.events.some((event) => event.event === "dev-managed-stopped") &&
      !harness.events.some((event) => event.event === "dev-managed-failed"),
    harness.errors.join("").slice(0, 300),
  );
  await sleep(500);
  check(
    `${name}: no process of the harness remains`,
    !groupAlive(harness.child.pid),
  );
  for (const origin of origins)
    check(`${name}: ${origin} is closed`, await refused(origin));
  check(
    `${name}: the throwaway database container is removed`,
    !(await containerExists(container)),
  );
  if (stateDir)
    check(
      `${name}: the throwaway secrets directory is removed`,
      await stat(stateDir).then(
        () => false,
        (error) => error.code === "ENOENT",
      ),
    );
}

/** Ctrl+C while the example content is being created. */
async function interruptedStartupCheck() {
  const harness = startHarness();
  try {
    const database = await waitForEvent(
      harness,
      (event) => event.event === "dev-managed-database",
      "the throwaway database start",
    );
    await waitForEvent(
      harness,
      (event) =>
        event.event === "dev-managed-log" &&
        event.message === "Creating example content...",
      "seeding",
    );
    await stopAndVerify(harness, "interrupted startup", {
      container: database.container,
    });
    check(
      "interrupted startup: the app never started",
      !harness.events.some((event) => event.event === "dev-managed-ready"),
    );
  } finally {
    await forceCleanup(harness);
  }
}

/** SIGTERM once running: the harness's own cleanup runs, not Vite's exit. */
async function terminatedCheck() {
  const harness = startHarness(["--no-seed"]);
  try {
    const ready = await waitForEvent(
      harness,
      (event) => event.event === "dev-managed-ready",
      "readiness",
    );
    check("--no-seed starts without example content", ready.seed === null);
    await stopAndVerify(harness, "terminated", {
      container: ready.database.container,
      origins: [ready.origin, ready.apiOrigin],
      how: "sigterm",
      stateDir: ready.stateDir,
    });
  } finally {
    await forceCleanup(harness);
  }
}

async function fullRunCheck({ browser }) {
  const harness = startHarness();
  let ready = null;
  let failure = null;
  try {
    ready = await waitForEvent(
      harness,
      (event) => event.event === "dev-managed-ready",
      "readiness",
    );
    check("harness ready", true);
    check(
      "seed created the example content",
      createdSeed(ready.seed),
      JSON.stringify(ready.seed),
    );
    try {
      await httpChecks(ready);
      if (browser) await browserCheck(ready);
    } catch (error) {
      failure = error;
    }
    try {
      await stopAndVerify(harness, "full run", {
        container: ready.database.container,
        origins: [ready.origin, ready.apiOrigin],
        stateDir: ready.stateDir,
      });
    } catch (error) {
      failure ??= error;
    }
  } finally {
    await forceCleanup(harness);
    if (ready)
      await exec(
        "docker",
        ["rm", "--force", "--volumes", ready.database.container],
        { timeout: 60000 },
      ).catch(() => {});
  }
  if (failure) throw failure;
}

/**
 * A first seed: everything created; both examples imported, each with the disposition
 * the import rule gives it (`SEED_EXAMPLES`).
 */
function createdSeed(seed) {
  return (
    seed?.team === "created" &&
    seed.personalFolder === "created" &&
    seed.publication === "created" &&
    seed.imports?.length === SEED_EXAMPLES.length &&
    SEED_EXAMPLES.every((example) =>
      seed.imports.some(
        (item) =>
          item.path === example.path &&
          item.action === "create" &&
          item.result === "created" &&
          item.disposition === example.disposition,
      ),
    )
  );
}

/** A repeated seed: everything found again; both imports skipped as identical. */
function repeatedSeed(seed) {
  return (
    seed?.team === "existing" &&
    seed.personalFolder === "existing" &&
    seed.publication === "existing" &&
    seed.imports?.length === 2 &&
    seed.imports.every(
      (item) =>
        item.action === "skip-identical" && item.result === "not-applied",
    )
  );
}

/** Through the app as Bea: the example content exists exactly once. */
async function seededContentChecks({ origin, users }, label) {
  const send = client(origin);
  const bea = users.find((u) => u.key === "bea");
  const { jar } = await signIn(send, origin, bea, `${label}: bea`);
  const get = async (path) => {
    const response = await send(path, { jar });
    return { status: response.status, body: await response.json() };
  };
  const personal = await get("/api/v1/personal");
  const designs =
    personal.body.children?.items?.filter(
      (f) => f.name === "Deployment designs",
    ) ?? [];
  check(
    `${label}: Bea's Personal area holds one "Deployment designs"`,
    personal.status === 200 && designs.length === 1,
    JSON.stringify(personal.body).slice(0, 200),
  );
  const shared = await get("/api/v1/shared");
  check(
    `${label}: Shared shows one Architecture team folder`,
    shared.body.items?.filter(
      (f) => f.name === "Architecture" && f.parentId === null,
    ).length === 1,
  );
  const folder = encodeURIComponent(designs[0].id);
  const drafts = await get(`/api/v1/documents?view=mine&folderId=${folder}`);
  check(
    `${label}: still exactly ${SEED_PRIVATE_DRAFTS} private draft(s)`,
    drafts.body.items?.length === SEED_PRIVATE_DRAFTS &&
      drafts.body.items.every((d) => d.visibility === "private"),
    JSON.stringify(drafts.body).slice(0, 200),
  );
  const authored = await get(
    `/api/v1/documents?view=shared-drafts&folderId=${folder}`,
  );
  const published =
    authored.body.items?.filter((d) => d.title === SEED_PUBLISHED_TITLE) ?? [];
  check(
    `${label}: still exactly one seed diagram, published`,
    published.length === 1 && typeof published[0].publicationId === "string",
  );
  check(
    `${label}: still exactly ${SEED_SHARED_IMPORTS} shared imported example(s)`,
    authored.body.items?.length === 1 + SEED_SHARED_IMPORTS,
    JSON.stringify(authored.body).slice(0, 200),
  );
  const library = await get("/api/v1/library");
  const entries =
    library.body.items?.filter((item) => item.id === published[0].id) ?? [];
  check(
    `${label}: its first publication is still the only one`,
    entries.length === 1 &&
      entries[0].publicationNumber === 1 &&
      entries[0].publicationId === published[0].publicationId,
  );
}

async function dockerInspect(kind, name) {
  try {
    const { stdout } = await exec("docker", [kind, "inspect", name], {
      timeout: 60000,
    });
    return JSON.parse(stdout)[0] ?? null;
  } catch {
    return null;
  }
}

async function freeLoopbackPort() {
  return new Promise((done, fail) => {
    const server = createNetServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
}

// Cleanups of in-process runs, also run on Ctrl+C of this check.
const inProcess = new Set();

/** Restarts of a persistent (throwaway-named) database; see step 4 above. */
async function restartCheck() {
  const suffix = `${process.pid}-${randomBytes(4).toString("hex")}`;
  const stateDir = await mkdtemp(join(tmpdir(), ".atlas-dev-check-"));
  const target = {
    container: `atlas-dev-check-restart-${suffix}`,
    volume: `atlas-dev-check-restart-${suffix}`,
    stateDir,
  };
  let current = null;
  const cleanup = async () => {
    await current?.stop().catch(() => {});
    await exec("docker", ["rm", "--force", target.container], {
      timeout: 60000,
    }).catch(() => {});
    await exec("docker", ["volume", "rm", "--force", target.volume], {
      timeout: 60000,
    }).catch(() => {});
    await rm(stateDir, { recursive: true, force: true });
  };
  inProcess.add(cleanup);
  const start = async (label, dbPort = 0) => {
    const events = [];
    const lifecycle = createLifecycle();
    current = lifecycle;
    const output = {
      json: true,
      write: () => {},
      event: (name, fields = {}) => events.push({ event: name, ...fields }),
      log: (message) => events.push({ event: "dev-managed-log", message }),
      logger: () => {},
    };
    try {
      await startDevManaged(
        parseDevArgs(["--port", "0", "--db-port", String(dbPort)]),
        output,
        lifecycle,
        { target },
      );
    } catch (error) {
      throw new CheckError(`${label}: start failed: ${error.message}`);
    }
    const ready = events.find((event) => event.event === "dev-managed-ready");
    const recreated = events.some(
      (event) =>
        event.event === "dev-managed-log" &&
        event.message.startsWith(`Recreating ${target.container}`),
    );
    return { ready, recreated, lifecycle };
  };
  const container = () => dockerInspect("container", target.container);
  try {
    const first = await start("restart 1");
    check(
      "restart 1: a new database gets the example content",
      createdSeed(first.ready?.seed),
      JSON.stringify(first.ready?.seed),
    );
    const created = await container();
    const volume = await dockerInspect("volume", target.volume);
    check(
      "restart 1: container and volume carry the harness label",
      created?.Config?.Labels?.["atlas.dev"] === "managed" &&
        volume?.Labels?.["atlas.dev"] === "managed" &&
        created.Mounts?.some((mount) => mount.Name === target.volume),
    );
    check(
      "restart 1: the secrets file is private (0600)",
      ((await stat(join(stateDir, "secrets.json"))).mode & 0o777) === 0o600,
    );
    await first.lifecycle.stop();
    check(
      "restart 1: the database keeps running after the stop",
      (await container())?.State?.Running === true,
    );

    const second = await start("restart 2");
    check(
      "restart 2: the running database is reused",
      (await container())?.Id === created.Id &&
        !second.recreated &&
        second.ready?.database?.port === first.ready.database.port,
    );
    check(
      "restart 2: the example content is found again, not created twice",
      repeatedSeed(second.ready?.seed),
      JSON.stringify(second.ready?.seed),
    );
    await seededContentChecks(second.ready, "restart 2");
    await second.lifecycle.stop();

    await exec("docker", ["stop", target.container], { timeout: 120000 });
    check(
      "restart 3: the database is stopped, as after a reboot",
      (await container())?.State?.Running === false,
    );
    const third = await start("restart 3");
    const started = await container();
    check(
      "restart 3: the stopped database is started, not recreated",
      started?.Id === created.Id &&
        started.State?.Running === true &&
        !third.recreated,
    );
    check(
      "restart 3: the example content is found again",
      repeatedSeed(third.ready?.seed),
      JSON.stringify(third.ready?.seed),
    );
    await third.lifecycle.stop();

    const port = await freeLoopbackPort();
    const fourth = await start("restart 4", port);
    const recreated = await container();
    check(
      "restart 4: another --db-port recreates the container on the kept volume",
      fourth.recreated &&
        recreated?.Id !== created.Id &&
        recreated?.Config?.Labels?.["atlas.dev"] === "managed" &&
        recreated.Mounts?.some((mount) => mount.Name === target.volume) &&
        fourth.ready?.database?.port === port,
    );
    check(
      "restart 4: the example content survived the recreation",
      repeatedSeed(fourth.ready?.seed),
      JSON.stringify(fourth.ready?.seed),
    );
    await seededContentChecks(fourth.ready, "restart 4");
    await fourth.lifecycle.stop();
    current = null;

    check(
      "reset: --yes removes exactly that container and volume",
      (await resetDevManaged(
        { yes: true },
        { write: () => {} },
        { target },
      )) === true &&
        (await container()) === null &&
        (await dockerInspect("volume", target.volume)) === null,
    );
  } finally {
    await cleanup();
    inProcess.delete(cleanup);
  }
}

async function main() {
  // The harnesses run in their own process groups: pass a Ctrl+C on to them. pnpm
  // forwards a Ctrl+C too, so repeats are ignored while the harnesses stop.
  let stopping = false;
  for (const signal of ["SIGINT", "SIGTERM"])
    process.on(signal, () => {
      if (stopping) return;
      stopping = true;
      void Promise.all([
        ...[...running].map(async (harness) => {
          await stopHarness(harness);
          await forceCleanup(harness);
        }),
        ...[...inProcess].map((cleanup) => cleanup()),
      ]).finally(() => process.exit(130));
    });
  await interruptedStartupCheck();
  await terminatedCheck();
  await fullRunCheck({ browser: process.argv.includes("--browser") });
  await restartCheck();
  console.log(
    JSON.stringify(
      { devManagedCheck: "passed", checks: passed.length, passed },
      null,
      2,
    ),
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  try {
    await main();
  } catch (error) {
    console.error(
      JSON.stringify({
        devManagedCheck: "failed",
        error: error.message,
        passed,
      }),
    );
    process.exitCode = 1;
  }
