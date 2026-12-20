#!/usr/bin/env node
/**
 * DG-339 / DG-62: ten concurrent signed-in sessions against a hosted Atlas on this machine:
 * its own throwaway one (`pnpm load:managed --ephemeral`) or a running one named with
 * `--origin`. It names no default server: the dev port is where someone works, and a run
 * writes into that server's database.
 *
 * Each session signs in through the development sign-in (the test people of
 * server/managed/dev-identity.mjs; by default the three employees who are not administrators,
 * shared round-robin, so one person has several sessions as with several tabs, at most 8 each:
 * the change stream's per-person limit), creates its own folder "E2E load <run> s<NN>" in its
 * Personal area with two diagrams (recorded under "setup ..." routes, which have no latency
 * budget), and then, until the time is up, works through a mix with short pauses: navigation
 * lists, opening a document (lock, head revision, a conditional re-read), history and revision
 * lists, saves under If-Match (renewing the draft lock as an editor does), a race where two
 * sessions of the same person save the same version at once (exactly one must win, the other
 * gets 409 or 412), a save on a stale version (must be 409 or 412), compare, a probe of another
 * person's private items (a direct read must be 403 or 404; a view-count batch must leave the
 * other person's document out), and a short read of the change stream when the server has it
 * on. It never reads or writes anything it did not create, except the navigation lists every
 * person sees. A step that throws is recorded as an unexpected answer and the session goes on.
 *
 * Afterwards it reads every document back and checks that no save was lost (the head is the
 * last successful save, with its text, and every saved revision is in the history), that no
 * person saw another's private item (direct read, list or stream event), and per-route latency.
 * Then it moves its documents to the trash and deletes its folders (`--keep` leaves them); the
 * cleanup runs even when an earlier phase failed.
 *
 * Prints a JSON summary (also written to `--json <file>`) and a table. Exits 1 on a leak, data
 * loss, an unexpected answer (a 5xx included), a p95 over `--p95-ms`, a run that saved nothing,
 * met no conflict or ran no race, or a run that ended early; 2 on a usage, sign-in or setup
 * problem. Refuses any origin that is not this
 * machine: the development sign-in exists only there, and this never touches a deployment.
 *
 * `--ephemeral` needs no running server: it starts its own hosted Atlas with a throwaway
 * database and random ports (`dev-managed.mjs --ephemeral --port 0 --json`, Docker required),
 * runs against it, and stops it afterwards, also when the run fails or is interrupted, so the
 * run never writes into a database someone is working in. The summary records the commit.
 *
 * DG-62: the summary also records what the result covers: the machine (`environment`), the
 * workload (`workload`: concurrent sessions and distinct people, never accounts; documents,
 * revisions and YAML sizes) and the budget's status (proposed until the owner names workload
 * sizes). An `--ephemeral` run also reads the server's own request log and reports, per server
 * route, server time and database statements per request (`serverRoutes`).
 * `--inject-delay METHOD:/api/path-prefix:ms` slows the matching measured requests on purpose
 * (inside the load test, before each is sent; the server is untouched) to prove that the budget
 * check fails a slow route; such a run is marked `injectedDelay` and is never a measurement.
 *
 * DG-62 slice 2: the mix also publishes (a proposal of the session's own document and its own
 * approval), copies a publication into the session's folder, and downloads a document (the
 * server's part of a download: the revision or publication read and the export record; the file
 * itself is drawn in the browser, which this does not measure). Each session also seeds one
 * document with `--history-revisions` saves (setup) and walks its history page by page; a page
 * with more entries than it asked for fails the run. Each session runs every new operation once
 * before its random mix, so a short run covers them. An `--ephemeral` run also samples
 * `pg_stat_activity` of the throwaway database during the run (read only, with that database's
 * own credential) and reports the connections in use (`connections`).
 *
 * DG-62 slice 3: each session also files pictures (a PNG of `--picture-kib`, 512 KiB by default,
 * different every time) in a Markdown document of its own and reads each one back, comparing
 * the bytes; the summary reports MB/s and p95 per direction (`pictures`) against proposed floors.
 *
 * `--image` runs on the release-derived local image instead (scripts/load-image-stack.mjs): it
 * builds that image (FROM the release web image), starts compose.yaml's stack under a unique
 * name with a random loopback port, times its cold start, signs in its one person (the local
 * owner, automatically) in up to 8 sessions, runs the same mix (no leak probes: one person),
 * reads the app's own request log, times `--restarts` restarts of the app container, and removes
 * everything it created. The summary records both images' ids and labels.
 *
 * Options: --ephemeral, --image or --origin http://localhost:<port> (one is required), --sessions
 * (10; 8 with --image) --minutes (3) --users (bea,chris,dana; not with --image) --p95-ms (1000)
 * --think-ms (400, the mean pause between steps) --stream-seconds (2) --history-revisions (60)
 * --picture-kib (512) --restarts (3, --image only) --json <file> --keep
 * --inject-delay METHOD:/api/path-prefix:ms.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import os from "node:os";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  assignPeople,
  BUDGET_STATUS,
  devLifecycle,
  findDataLoss,
  findLeaks,
  guardedStep,
  HISTORY_PAGE_SIZE,
  historyPageGuard,
  historyWalkFindings,
  injectedDelay,
  listedIds,
  loadTarget,
  parseInjectDelay,
  pictureFindings,
  PICTURE_BUDGETS,
  pngOfSize,
  requestLogEntries,
  routeTable,
  runPhases,
  SETUP_PREFIX,
  setUpAll,
  summarizeConnections,
  summarizePictures,
  summarizeRoutes,
  summarizeServerLog,
  verdict,
  workloadRecord,
} from "./load-managed-checks.mjs";
import {
  loadRefusal,
  startImageStack,
  startReport,
} from "./load-image-stack.mjs";

const USAGE =
  "usage: node scripts/load-managed.mjs (--ephemeral | --image | --origin http://localhost:<port>) [--sessions 10] [--minutes 3] [--users bea,chris,dana] [--p95-ms 1000] [--think-ms 400] [--stream-seconds 2] [--history-revisions 60] [--picture-kib 512] [--restarts 3] [--json <file>] [--keep] [--inject-delay METHOD:/api/path-prefix:ms]";

function options(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      // No default: one of --origin and --ephemeral is required (loadTarget).
      origin: { type: "string" },
      ephemeral: { type: "boolean", default: false },
      image: { type: "boolean", default: false },
      // Defaults depend on the target (--image: 8 sessions of its one person).
      sessions: { type: "string" },
      minutes: { type: "string", default: "3" },
      users: { type: "string" },
      "p95-ms": { type: "string", default: "1000" },
      "think-ms": { type: "string", default: "400" },
      "stream-seconds": { type: "string", default: "2" },
      "history-revisions": { type: "string", default: "60" },
      "picture-kib": { type: "string", default: "512" },
      restarts: { type: "string" },
      json: { type: "string" },
      keep: { type: "boolean", default: false },
      "inject-delay": { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    console.log(USAGE);
    process.exit(0);
  }
  const number = (name, min, max) => {
    const n = Number(values[name]);
    if (!Number.isFinite(n) || n < min || n > max)
      throw new Error(`--${name} must be a number from ${min} to ${max}`);
    return n;
  };
  const target = loadTarget(values);
  if (target.image) {
    // The local image signs in one person, its owner, automatically (start-local.mjs).
    if (values.users !== undefined)
      throw new Error(
        "--image signs in the local image's one person: leave out --users",
      );
    values.users = "owner";
    values.sessions ??= "8";
    values.restarts ??= "3";
  } else if (values.restarts !== undefined)
    throw new Error("--restarts times the --image stack: use it with --image");
  values.sessions ??= "10";
  values.users ??= "bea,chris,dana";
  values.restarts ??= "0";
  const url = target.origin === null ? null : new URL(target.origin);
  if (
    url &&
    (url.protocol !== "http:" ||
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.pathname !== "/" ||
      url.search)
  )
    throw new Error(
      "--origin must be http://localhost:<port> (or 127.0.0.1, [::1]): the load test runs only against a hosted Atlas on this machine",
    );
  const users = values.users
    .split(",")
    .map((u) => u.trim().toLowerCase())
    .filter(Boolean);
  if (!users.length || users.some((u) => !/^[a-z]+$/.test(u)))
    throw new Error("--users is a comma-separated list of first names");
  return {
    ephemeral: target.ephemeral,
    image: target.image === true,
    automatic: target.image === true,
    origin: url?.origin ?? null,
    sessions: Math.round(number("sessions", 1, 50)),
    minutes: number("minutes", 0.1, 120),
    users,
    p95Ms: number("p95-ms", 1, 60000),
    thinkMs: number("think-ms", 0, 10000),
    streamMs: number("stream-seconds", 0.1, 30) * 1000,
    // More than one page, so the walk follows a cursor; at most 500 saves per session in setup.
    historyRevisions: Math.round(
      number("history-revisions", HISTORY_PAGE_SIZE + 1, 500),
    ),
    // Up to 8 MiB: under the upload's 12 MB closure limit with room to spare.
    pictureBytes: Math.round(number("picture-kib", 1, 8192)) * 1024,
    restarts: Math.round(number("restarts", 0, 10)),
    json: values.json,
    keep: values.keep,
    inject: parseInjectDelay(values["inject-delay"]),
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hash = (text) => createHash("sha256").update(text).digest("hex");
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const diagram = (label, n) =>
  `# ${label}, version ${n}\ndiagram: "1"\nnodes: []\nedges: []\n`;

/** Minimal jar for the managed `__Host-` cookies. */
function cookieJar() {
  const values = new Map();
  return {
    header: () =>
      [...values].map(([name, value]) => `${name}=${value}`).join("; "),
    get: (name) => values.get(name),
    store(lines) {
      for (const line of lines) {
        const [pair, ...attributes] = line.split(";").map((p) => p.trim());
        const at = pair.indexOf("=");
        if (attributes.some((a) => /^Max-Age=0$/i.test(a)))
          values.delete(pair.slice(0, at));
        else values.set(pair.slice(0, at), pair.slice(at + 1));
      }
    },
  };
}

/** Everything the run records; the checks read it afterwards. */
function recorder() {
  return {
    records: [],
    observations: [],
    owners: new Map(),
    documents: new Map(),
    created: { folders: [], documents: [] },
    counts: {
      saves: 0,
      conflicts: 0,
      races: 0,
      racesWithoutWinner: 0,
      leakProbes: 0,
      streamsOpened: 0,
      streamsDisabled: false,
      streamFrames: 0,
      proposals: 0,
      publications: 0,
      copies: 0,
      downloads: 0,
      pictures: 0,
      pictureMismatches: 0,
    },
    historyWalks: [],
    // DG-62 slice 3: `{ direction, bytes, ms }` per picture upload and read back.
    transfers: [],
  };
}

class SignInError extends Error {}

/** One signed-in person in one browser-like session. */
function session({
  origin,
  run,
  index,
  person,
  rec,
  inject = null,
  historyRevisions = HISTORY_PAGE_SIZE + 1,
  automatic = false,
  pictureBytes = 512 * 1024,
}) {
  const jar = cookieJar();
  let csrf = null;
  const label = `s${String(index + 1).padStart(2, "0")}`;

  async function send(path, { method = "GET", headers = {}, body } = {}) {
    const response = await fetch(origin + path, {
      method,
      headers: {
        ...headers,
        ...(jar.header() ? { cookie: jar.header() } : {}),
      },
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(30000),
    });
    jar.store(response.headers.getSetCookie());
    return response;
  }

  /**
   * One measured request. `expect` lists the statuses this step expects; anything else is
   * recorded as unexpected. Returns `{ status, headers, json, ms }` (`status` 0: no answer).
   */
  async function call(route, path, { expect = [200], unsafe, ...init } = {}) {
    const headers = { ...init.headers };
    if (unsafe) {
      headers.origin = origin;
      headers["x-csrf-token"] = csrf;
    }
    if (init.body !== undefined) headers["content-type"] = "application/json";
    const started = performance.now();
    // DG-62 --inject-delay: a deliberate slowdown inside the timed window.
    const delay = injectedDelay(inject, init.method ?? "GET", path);
    if (delay) await sleep(delay);
    let response;
    try {
      response = await send(path, {
        ...init,
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
    } catch (error) {
      const ms = performance.now() - started;
      rec.records.push({ route, ms, status: 0, expected: false });
      return { status: 0, headers: new Headers(), json: null, ms, error };
    }
    const text = await response.text();
    const ms = performance.now() - started;
    const json = /^application\/json/.test(
      response.headers.get("content-type") ?? "",
    )
      ? JSON.parse(text || "null")
      : null;
    rec.records.push({
      route,
      ms,
      status: response.status,
      expected: expect.includes(response.status),
    });
    return { status: response.status, headers: response.headers, json, ms };
  }

  async function signIn() {
    const login = await send("/api/auth/login?returnPath=%2F");
    const location = login.headers.get("location") ?? "";
    const target = location ? new URL(location, origin) : null;
    // --image: the local image signs its one person in at once, straight to the callback.
    if (automatic) {
      if (
        login.status !== 302 ||
        !target ||
        target.pathname === "/api/auth/dev/sign-in"
      )
        throw new SignInError(
          `the local image did not sign in automatically (${login.status} ${location})`,
        );
      if (target.origin !== origin)
        throw new SignInError(
          `the local image's origin is ${target.origin}, not ${origin}`,
        );
      return finishSignIn(target);
    }
    if (login.status !== 302 || target?.pathname !== "/api/auth/dev/sign-in")
      throw new SignInError(
        `sign-in did not reach the development sign-in page (${login.status} ${location}); is this \`pnpm dev\`?`,
      );
    if (target.origin !== origin)
      throw new SignInError(
        `the server's origin is ${target.origin}; run with --origin ${target.origin}`,
      );
    const page = await send(target.pathname + target.search);
    const html = await page.text();
    const hidden = (name) =>
      html.match(new RegExp(`name="${name}" value="([^"]+)"`))?.[1];
    const people = [
      ...html.matchAll(
        /name="user" value="([0-9a-f-]{36})">\s*<span class="name">([^<]+)<\/span>/g,
      ),
    ];
    const chosen = people.find(([, , name]) =>
      name.toLowerCase().startsWith(`${person} `),
    );
    if (!chosen)
      throw new SignInError(
        `the development sign-in lists no "${person}" (it lists ${people.map(([, , n]) => n).join(", ")})`,
      );
    const posted = await send("/api/auth/dev/sign-in", {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/x-www-form-urlencoded",
        "sec-fetch-site": "same-origin",
      },
      body: new URLSearchParams({
        state: hidden("state"),
        token: hidden("token"),
        user: chosen[1],
      }).toString(),
    });
    return finishSignIn(new URL(posted.headers.get("location") ?? "/", origin));
  }

  /** Follows the sign-in callback and reads the CSRF token. */
  async function finishSignIn(callback) {
    const done = await send(callback.pathname + callback.search);
    if (done.status !== 303 || !jar.get("__Host-atlas_session"))
      throw new SignInError(
        `${person}: the sign-in callback answered ${done.status} without a session`,
      );
    const token = await send("/api/auth/csrf", { headers: { origin } });
    csrf = (await token.json()).token;
    if (typeof csrf !== "string")
      throw new SignInError(`${person}: no CSRF token`);
  }

  /**
   * This session's folder and documents; `history` is the document seeded with a long history
   * for the paged walk (never saved during the mix), `copies` the copies the mix made.
   */
  const own = {
    folder: null,
    documents: [],
    history: null,
    copies: [],
    pictures: null,
  };

  async function setUp() {
    const personal = await call(
      `${SETUP_PREFIX}GET personal`,
      "/api/v1/personal",
    );
    if (personal.status !== 200)
      throw new SignInError(`${person}: Personal answered ${personal.status}`);
    const folder = await call(
      `${SETUP_PREFIX}POST folders`,
      "/api/v1/folders",
      {
        method: "POST",
        unsafe: true,
        expect: [201],
        body: {
          parentId: personal.json.root.id,
          name: `E2E load ${run} ${label}`,
          accessMode: "inherited",
          grants: [],
        },
      },
    );
    if (folder.status !== 201)
      throw new SignInError(
        `${label}: creating its folder answered ${folder.status}`,
      );
    own.folder = folder.json.id;
    rec.owners.set(own.folder, person);
    rec.created.folders.push({ id: own.folder, session: label });
    for (const n of [1, 2]) {
      const title = `E2E load ${run} ${label} diagram ${n}`;
      const yaml = diagram(title, 0);
      const created = await call(
        `${SETUP_PREFIX}POST documents`,
        "/api/v1/documents",
        {
          method: "POST",
          unsafe: true,
          expect: [201],
          body: {
            folderId: own.folder,
            title,
            kind: "diagram",
            yaml,
            schemaVersion: "1",
            dependencySelections: [],
          },
        },
      );
      if (created.status !== 201)
        throw new SignInError(
          `${label}: creating a diagram answered ${created.status}`,
        );
      const id = created.json.id;
      const head = created.json.headRevisionId;
      rec.owners.set(id, person);
      rec.created.documents.push({ id, session: label });
      rec.documents.set(id, {
        created: {
          revisionId: head,
          yamlHash: hash(yaml),
          bytes: Buffer.byteLength(yaml),
        },
        saves: [],
        staleAccepted: 0,
      });
      own.documents.push({
        id,
        title,
        head,
        first: head,
        etag: null,
        stale: null,
        version: 0,
        lockedAt: 0,
        revisionTag: null,
        publicationId: null,
        publishedRevisionId: null,
      });
    }
    await seedHistory();
    await seedPictures();
  }

  /**
   * DG-62 slice 3: the Markdown document whose Media receives this session's pictures (a kind
   * that owns uploaded pictures). Never saved during the mix, so its head stays the expected one.
   */
  async function seedPictures() {
    const title = `E2E load ${run} ${label} pictures`;
    const created = await call(
      `${SETUP_PREFIX}POST documents (pictures)`,
      "/api/v1/documents",
      {
        method: "POST",
        unsafe: true,
        expect: [201],
        body: {
          folderId: own.folder,
          title,
          kind: "doc",
          yaml: `# ${title}\n`,
          schemaVersion: "1",
          dependencySelections: [],
        },
      },
    );
    if (created.status !== 201)
      throw new SignInError(
        `${label}: creating its pictures document answered ${created.status}`,
      );
    const id = created.json.id;
    rec.owners.set(id, person);
    rec.created.documents.push({ id, session: label });
    own.pictures = {
      id,
      title,
      head: created.json.headRevisionId,
      etag: created.headers.get("etag"),
    };
  }

  /** One timed request outside `call`: records it and returns the response, or null. */
  async function timed(route, path, init, expect) {
    const started = performance.now();
    const delay = injectedDelay(inject, init.method ?? "GET", path);
    if (delay) await sleep(delay);
    try {
      const response = await send(path, init);
      const body = Buffer.from(await response.arrayBuffer());
      const ms = performance.now() - started;
      rec.records.push({
        route,
        ms,
        status: response.status,
        expected: expect.includes(response.status),
      });
      return { response, body, ms };
    } catch {
      rec.records.push({
        route,
        ms: performance.now() - started,
        status: 0,
        expected: false,
      });
      return null;
    }
  }

  /**
   * DG-62 slice 3: uploads a new picture into the pictures document's Media and reads it back
   * through the content route, comparing the bytes. Each direction's bytes and time feed the
   * throughput summary.
   */
  async function picture() {
    const doc = own.pictures;
    if (!doc) return navigate();
    if (!doc.etag) {
      const read = await send(`/api/v1/documents/${doc.id}`);
      doc.etag = read.headers.get("etag");
      doc.head = (await read.json())?.headRevisionId ?? doc.head;
    }
    const bytes = pngOfSize(pictureBytes);
    const form = new FormData();
    form.set("expectedRevisionId", doc.head);
    form.set("contentType", "image/png");
    form.set(
      "file",
      new Blob([bytes], { type: "image/png" }),
      `load-${label}.png`,
    );
    const up = await timed(
      "POST documents/{id}/assets (picture)",
      `/api/v1/documents/${doc.id}/assets`,
      {
        method: "POST",
        headers: { origin, "x-csrf-token": csrf, "if-match": doc.etag },
        body: form,
      },
      [201],
    );
    if (up?.response.status !== 201) {
      doc.etag = null;
      return;
    }
    doc.etag = up.response.headers.get("etag") ?? null;
    rec.counts.pictures++;
    rec.transfers.push({ direction: "upload", bytes: bytes.length, ms: up.ms });
    const assetId = JSON.parse(up.body.toString()).id;
    const down = await timed(
      "GET assets/{id}/content (picture)",
      `/api/v1/assets/${assetId}/content`,
      {},
      [200],
    );
    if (down?.response.status !== 200) return;
    rec.transfers.push({
      direction: "download",
      bytes: down.body.length,
      ms: down.ms,
    });
    if (hash(down.body) !== hash(bytes)) rec.counts.pictureMismatches++;
  }

  /**
   * DG-62 slice 2: one document with `historyRevisions` revisions (its first and the saves after
   * it), for the paged history walk. Recorded under setup routes: no latency budget.
   */
  async function seedHistory() {
    const title = `E2E load ${run} ${label} history`;
    const created = await call(
      `${SETUP_PREFIX}POST documents (history)`,
      "/api/v1/documents",
      {
        method: "POST",
        unsafe: true,
        expect: [201],
        body: {
          folderId: own.folder,
          title,
          kind: "diagram",
          yaml: diagram(title, 0),
          schemaVersion: "1",
          dependencySelections: [],
        },
      },
    );
    if (created.status !== 201)
      throw new SignInError(
        `${label}: creating its history document answered ${created.status}`,
      );
    const id = created.json.id;
    rec.owners.set(id, person);
    rec.created.documents.push({ id, session: label });
    own.history = { id, title, revisions: 1 };
    await call(
      `${SETUP_PREFIX}POST lock (history)`,
      `/api/v1/documents/${id}/lock`,
      {
        method: "POST",
        unsafe: true,
      },
    );
    let head = created.json.headRevisionId;
    let etag = null;
    for (let n = 1; n < historyRevisions; n++) {
      if (!etag) {
        const read = await call(
          `${SETUP_PREFIX}GET documents/{id} (history)`,
          `/api/v1/documents/${id}`,
        );
        etag = read.headers.get("etag");
        head = read.json?.headRevisionId ?? head;
      }
      const saved = await call(
        `${SETUP_PREFIX}POST revisions (history)`,
        `/api/v1/documents/${id}/revisions`,
        {
          method: "POST",
          unsafe: true,
          expect: [201],
          headers: { "if-match": etag },
          body: {
            expectedRevisionId: head,
            yaml: diagram(title, n),
            schemaVersion: "1",
            summary: `Load test history ${n}`,
          },
        },
      );
      if (saved.status !== 201)
        throw new SignInError(
          `${label}: seeding its history answered ${saved.status}`,
        );
      head = saved.json.id;
      etag = saved.headers.get("etag");
      own.history.revisions++;
    }
  }

  /**
   * DG-62 slice 2: the review base a save sends, as the editor's saves do (DG-469): the
   * document's current publication once it has one, so the next proposal is based on it.
   */
  const reviewBase = (doc) =>
    doc.publicationId ? { reviewBasePublicationId: doc.publicationId } : {};

  /** Reads a document's ETag and head, as the editor does when it opens one. */
  async function open(doc) {
    const read = await call(
      "GET documents/{id}",
      `/api/v1/documents/${doc.id}`,
    );
    if (read.status === 200) {
      doc.etag = read.headers.get("etag");
      doc.head = read.json.headRevisionId;
      doc.publicationId = read.json.publicationId ?? null;
    }
    return read.status === 200;
  }

  /** Every item id a list answer names, recorded as seen by this person. */
  function sawListed(route, json) {
    for (const itemId of listedIds(json))
      rec.observations.push({ observer: person, itemId, how: "list", route });
  }

  const area = [200, 404];
  const lists = [
    ["GET personal", () => "/api/v1/personal", [200]],
    ["GET shared", () => "/api/v1/shared", [200]],
    ["GET public", () => "/api/v1/public", area],
    ["GET catalog-area", () => "/api/v1/catalog-area", area],
    ["GET projects", () => "/api/v1/projects?limit=25", [200]],
    [
      "GET documents mine in a folder (25)",
      () => `/api/v1/documents?view=mine&folderId=${own.folder}&limit=25`,
      [200],
    ],
    [
      "GET documents shared-drafts, no folder (25)",
      () => "/api/v1/documents?view=shared-drafts&limit=25",
      [200],
    ],
    ["GET folders/{id}", () => `/api/v1/folders/${own.folder}`, [200]],
    [
      "GET stats/views",
      () =>
        `/api/v1/stats/views?documentIds=${own.documents.map((d) => d.id).join(",")}`,
      [200],
    ],
  ];

  async function navigate() {
    const [route, path, expect] = pick(lists);
    const answer = await call(route, path(), { expect });
    if (answer.status === 200) sawListed(route, answer.json);
  }

  async function read() {
    const doc = pick(own.documents);
    if (!(await open(doc))) return;
    await call("GET lock", `/api/v1/documents/${doc.id}/lock`);
    const path = `/api/v1/documents/${doc.id}/revisions/${doc.head}`;
    const revision = await call("GET revisions/{rid}", path);
    const tag = revision.headers.get("etag");
    if (tag)
      await call("GET revisions/{rid} 304", path, {
        headers: { "if-none-match": tag },
        expect: [304],
      });
  }

  async function history() {
    const doc = pick(own.documents);
    await call(
      "GET documents/{id}/history",
      `/api/v1/documents/${doc.id}/history?limit=20`,
    );
    await call(
      "GET documents/{id}/revisions",
      `/api/v1/documents/${doc.id}/revisions?limit=20`,
    );
  }

  async function save(doc = pick(own.documents)) {
    if (!(await open(doc))) return;
    // The editor holds the draft lock and renews it every 20 seconds.
    if (Date.now() - doc.lockedAt > 20000) {
      const lock = await call("POST lock", `/api/v1/documents/${doc.id}/lock`, {
        method: "POST",
        unsafe: true,
      });
      if (lock.status === 200) doc.lockedAt = Date.now();
    }
    const yaml = diagram(doc.title, doc.version + 1);
    const before = { etag: doc.etag, head: doc.head };
    const saved = await call(
      "POST revisions",
      `/api/v1/documents/${doc.id}/revisions`,
      {
        method: "POST",
        unsafe: true,
        expect: [201],
        headers: { "if-match": doc.etag },
        body: {
          expectedRevisionId: doc.head,
          yaml,
          schemaVersion: "1",
          summary: `Load test save ${doc.version + 1}`,
          ...reviewBase(doc),
        },
      },
    );
    if (saved.status !== 201) return;
    doc.version++;
    doc.stale = before;
    doc.head = saved.json.id;
    doc.etag = saved.headers.get("etag") ?? doc.etag;
    rec.documents.get(doc.id).saves.push({
      revisionId: saved.json.id,
      yamlHash: hash(yaml),
      bytes: Buffer.byteLength(yaml),
    });
    rec.counts.saves++;
  }

  /** One save under this session's cookies; the race step sends it as a sibling tab. */
  function postRevision(
    docId,
    { etag, head, yaml, summary, route, expect, base = {} },
  ) {
    return call(route, `/api/v1/documents/${docId}/revisions`, {
      method: "POST",
      unsafe: true,
      expect,
      headers: { "if-match": etag },
      body: {
        expectedRevisionId: head,
        yaml,
        schemaVersion: "1",
        summary,
        ...base,
      },
    });
  }

  /**
   * Two tabs of one person save the same version of one document at the same moment: this
   * session and a sibling (another session signed in as the same person), each with its own
   * text. Exactly one must be accepted and the other refused (409 or 412); the accepted one is
   * recorded as the document's next save, so the data-loss check holds the head to its text.
   */
  async function race(siblings) {
    if (!siblings.length) return save();
    const doc = pick(own.documents);
    if (!(await open(doc))) return;
    rec.counts.races++;
    const sibling = pick(siblings);
    const before = { etag: doc.etag, head: doc.head };
    const n = doc.version + 1;
    const tabs = [
      { send: postRevision, yaml: diagram(`${doc.title} tab ${label}`, n) },
      {
        send: sibling.postRevision,
        yaml: diagram(`${doc.title} tab ${sibling.label}`, n),
      },
    ];
    const answers = await Promise.all(
      tabs.map((tab) =>
        tab.send(doc.id, {
          ...before,
          yaml: tab.yaml,
          summary: `Load test race ${n}`,
          base: reviewBase(doc),
          route: "POST revisions (race)",
          expect: [201, 409, 412],
        }),
      ),
    );
    const won = answers.flatMap((answer, i) =>
      answer.status === 201 ? [{ answer, yaml: tabs[i].yaml }] : [],
    );
    const entry = rec.documents.get(doc.id);
    for (const { answer, yaml } of won) {
      entry.saves.push({
        revisionId: answer.json.id,
        yamlHash: hash(yaml),
        bytes: Buffer.byteLength(yaml),
      });
      rec.counts.saves++;
    }
    if (!won.length) {
      rec.counts.racesWithoutWinner++;
      return;
    }
    if (won.length > 1) entry.bothAccepted = (entry.bothAccepted ?? 0) + 1;
    const last = won.at(-1).answer;
    doc.version = n;
    doc.stale = before;
    doc.head = last.json.id;
    // The next save opens the document again, which reads the current ETag.
    doc.etag = last.headers.get("etag") ?? null;
  }

  /** A save from a version that is no longer the head: another tab's old copy. */
  async function staleSave() {
    const doc = own.documents.find((d) => d.stale);
    if (!doc) return save();
    const saved = await call(
      "POST revisions (stale)",
      `/api/v1/documents/${doc.id}/revisions`,
      {
        method: "POST",
        unsafe: true,
        expect: [409, 412],
        headers: { "if-match": doc.stale.etag },
        body: {
          expectedRevisionId: doc.stale.head,
          yaml: diagram(`${doc.title} stale`, doc.version),
          schemaVersion: "1",
          summary: "Load test stale save",
        },
      },
    );
    if (saved.status === 409 || saved.status === 412) rec.counts.conflicts++;
    else if (saved.status === 201) rec.documents.get(doc.id).staleAccepted++;
  }

  async function compare() {
    const doc = pick(own.documents);
    if (doc.head === doc.first) return history();
    await call(
      "GET documents/{id}/compare",
      `/api/v1/documents/${doc.id}/compare?baseRevisionId=${doc.first}&targetRevisionId=${doc.head}`,
    );
  }

  /**
   * DG-62 slice 2: a proposal of this session's document and its own approval, as an author
   * publishing their own diagram does (submit, read the proposal for its ETag, approve). A head
   * that is already the published revision is saved once first, so there is something to publish.
   */
  async function publish(doc = pick(own.documents)) {
    if (!(await open(doc))) return false;
    if (doc.publishedRevisionId === doc.head) {
      await save(doc);
      if (!(await open(doc))) return false;
      if (doc.publishedRevisionId === doc.head) return false;
    }
    const submitted = await call("POST proposals", "/api/v1/proposals", {
      method: "POST",
      unsafe: true,
      expect: [201],
      body: {
        targetDocumentId: doc.id,
        submittedDocumentId: doc.id,
        submittedRevisionId: doc.head,
        expectedPublicationId: doc.publicationId,
        summary: `Load test publication ${doc.version}`,
      },
    });
    if (submitted.status !== 201) return false;
    rec.counts.proposals++;
    const proposal = await call(
      "GET proposals/{id}",
      `/api/v1/proposals/${submitted.json.id}`,
    );
    if (proposal.status !== 200) return false;
    const approved = await call(
      "POST proposals/{id}/approve",
      `/api/v1/proposals/${submitted.json.id}/approve`,
      {
        method: "POST",
        unsafe: true,
        expect: [200, 201],
        headers: {
          "if-match": proposal.headers.get("etag"),
          "idempotency-key": randomUUID(),
        },
        body: {
          expectedPublicationId: proposal.json.expectedPublicationId ?? null,
          submittedRevisionId: proposal.json.submittedRevisionId,
          comment: "Approved by its author (load test).",
        },
      },
    );
    if (approved.status !== 200 && approved.status !== 201) return false;
    doc.publicationId = approved.json.id;
    doc.publishedRevisionId = approved.json.revisionId;
    rec.counts.publications++;
    return true;
  }

  /** DG-62 slice 2: a copy of one of this session's publications into its own folder. */
  async function copy() {
    let doc = own.documents.find((d) => d.publicationId);
    if (!doc) {
      doc = pick(own.documents);
      if (!(await publish(doc))) return;
    }
    const copied = await call("POST copies", "/api/v1/copies", {
      method: "POST",
      unsafe: true,
      expect: [201],
      body: {
        sourcePublicationId: doc.publicationId,
        destinationFolderId: own.folder,
        title: `${doc.title} copy ${own.copies.length + 1}`,
      },
    });
    if (copied.status !== 201) return;
    own.copies.push({ id: copied.json.documentId });
    rec.owners.set(copied.json.documentId, person);
    rec.created.documents.push({ id: copied.json.documentId, session: label });
    rec.counts.copies++;
  }

  /**
   * DG-62 slice 2: the server's part of a diagram download, as the editor or the reading page
   * does it: read the text (the head revision, or the current publication's snapshot) and write
   * the export record (`acknowledgeUngoverned`). The file is drawn in the browser, not here.
   */
  async function download() {
    const doc = pick(own.documents);
    if (!(await open(doc))) return;
    const published = doc.publicationId && Math.random() < 0.5;
    const read = published
      ? await call(
          "GET publications/{pid}/snapshot (download)",
          `/api/v1/publications/${doc.publicationId}/snapshot`,
        )
      : await call(
          "GET revisions/{rid} (download)",
          `/api/v1/documents/${doc.id}/revisions/${doc.head}`,
        );
    if (read.status !== 200) return;
    const recorded = await call(
      "POST export-records (download)",
      `/api/v1/documents/${doc.id}/export-records`,
      {
        method: "POST",
        unsafe: true,
        expect: [201],
        body: published
          ? {
              acknowledgeUngoverned: true,
              format: "html",
              publicationId: doc.publicationId,
            }
          : {
              acknowledgeUngoverned: true,
              format: "svg",
              revisionId: doc.head,
            },
      },
    );
    if (recorded.status === 201) rec.counts.downloads++;
  }

  /**
   * DG-62 slice 2: reads the seeded document's history page by page, following `nextCursor`, as
   * the history panel does when scrolled to the end. Every page is a measured request; the walk
   * stops at the page guard so an unbounded cursor cannot run forever.
   */
  async function historyWalk() {
    const doc = own.history;
    const walk = {
      documentId: doc.id,
      expected: doc.revisions,
      pageSizes: [],
      ids: [],
      complete: false,
    };
    rec.historyWalks.push(walk);
    const guard = historyPageGuard(doc.revisions);
    let cursor = null;
    do {
      if (walk.pageSizes.length >= guard) return;
      const page = await call(
        "GET documents/{id}/history (paged walk)",
        `/api/v1/documents/${doc.id}/history?limit=${HISTORY_PAGE_SIZE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
      );
      if (page.status !== 200 || !Array.isArray(page.json?.items)) return;
      walk.pageSizes.push(page.json.items.length);
      walk.ids.push(...page.json.items.map((entry) => entry.id));
      cursor = page.json.nextCursor;
    } while (cursor);
    walk.complete = true;
  }

  /** Another person's private document, folder and revision must stay hidden. */
  async function probe(foreign) {
    const others = foreign.filter((o) => o.person !== person);
    if (!others.length) return navigate();
    const other = pick(others);
    rec.counts.leakProbes++;
    const hidden = [403, 404];
    const checks = [
      [
        "GET documents/{id} (other person)",
        `/api/v1/documents/${other.documentId}`,
        other.documentId,
      ],
      [
        "GET folders/{id} (other person)",
        `/api/v1/folders/${other.folderId}`,
        other.folderId,
      ],
      [
        "GET revisions/{rid} (other person)",
        `/api/v1/documents/${other.documentId}/revisions/${other.revisionId}`,
        other.documentId,
      ],
    ];
    // The view counts of a batch with one of this person's documents and the other person's:
    // the other person's must be left out of the answer.
    if (Math.random() < 0.25) {
      const route = "GET stats/views (other person)";
      const answer = await call(
        route,
        `/api/v1/stats/views?documentIds=${own.documents[0].id},${other.documentId}`,
      );
      if (answer.status === 200) sawListed(route, answer.json);
      return;
    }
    const [route, path, itemId] = pick(checks);
    const answer = await call(route, path, { expect: hidden });
    rec.observations.push({
      observer: person,
      itemId,
      how: "read",
      route,
      status: answer.status,
    });
  }

  /** Opens the change stream, reads it for a moment and closes it, as a page does. */
  async function stream(streamMs) {
    if (rec.counts.streamsDisabled) return navigate();
    const controller = new AbortController();
    const started = performance.now();
    // A stream that never answers is cut after 30 s, as any other request.
    const opening = setTimeout(() => controller.abort(), 30000);
    let response;
    try {
      response = await fetch(`${origin}/api/v1/events`, {
        headers: { cookie: jar.header(), accept: "text/event-stream" },
        signal: controller.signal,
      });
    } catch {
      rec.records.push({
        route: "GET events (open)",
        ms: performance.now() - started,
        status: 0,
        expected: false,
      });
      return;
    } finally {
      clearTimeout(opening);
    }
    const ms = performance.now() - started;
    if (response.status === 503) {
      const body = await response.json().catch(() => null);
      const off = body?.code === "events-disabled";
      if (off) rec.counts.streamsDisabled = true;
      rec.records.push({
        route: "GET events (open)",
        ms,
        status: 503,
        expected: off,
      });
      return;
    }
    rec.records.push({
      route: "GET events (open)",
      ms,
      status: response.status,
      expected: response.status === 200,
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      return;
    }
    rec.counts.streamsOpened++;
    const timer = setTimeout(() => controller.abort(), streamMs);
    let text = "";
    try {
      for await (const chunk of response.body)
        text += Buffer.from(chunk).toString();
    } catch {
      // The abort ends the read.
    } finally {
      clearTimeout(timer);
    }
    for (const frame of text.split("\n\n")) {
      const data = frame
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .join("\n");
      if (!data) continue;
      rec.counts.streamFrames++;
      // Any id this run created that another person owns is a leak (findLeaks decides).
      for (const id of data.match(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
      ) ?? [])
        if (rec.owners.has(id))
          rec.observations.push({
            observer: person,
            itemId: id,
            how: "event",
            route: "GET events (open)",
          });
    }
  }

  /** The weighted mix, as a share of 100 steps. */
  const MIX = [
    [18, "navigate", () => navigate()],
    [16, "read", () => read()],
    [8, "history", () => history()],
    [12, "save", () => save()],
    [4, "race", (c) => race(c.siblings)],
    [6, "staleSave", () => staleSave()],
    [7, "compare", () => compare()],
    [9, "probe", (c) => probe(c.foreign)],
    [5, "stream", (c) => stream(c.streamMs)],
    [3, "publish", () => publish()],
    [3, "copy", () => copy()],
    [4, "download", () => download()],
    [2, "historyWalk", () => historyWalk()],
    [3, "picture", () => picture()],
  ];

  /**
   * DG-62 slice 2: run once each before the random mix, so a short run covers them all (a save
   * and a stale save too: the opening steps take a few seconds of a short run).
   */
  const FIRST = [
    ["publish", () => publish()],
    ["copy", () => copy()],
    ["download", () => download()],
    ["historyWalk", () => historyWalk()],
    ["picture", () => picture()],
    ["save", () => save()],
    ["staleSave", () => staleSave()],
  ];

  /**
   * Runs the mix until `deadline`. `siblings` are the other sessions of the same person. A step
   * that throws is recorded as an unexpected answer and the session goes on.
   */
  async function work(context) {
    for (const [name, step] of FIRST) {
      if (Date.now() >= context.deadline) break;
      await guardedStep(`step ${name}`, () => step(context), rec.records);
    }
    while (Date.now() < context.deadline) {
      let roll = Math.random() * 100;
      let [, name, step] = MIX.at(-1);
      for (const [weight, stepName, fn] of MIX) {
        if (roll < weight) {
          [name, step] = [stepName, fn];
          break;
        }
        roll -= weight;
      }
      await guardedStep(`step ${name}`, () => step(context), rec.records);
      await sleep(context.thinkMs * 2 * Math.random());
    }
  }

  /** Reads every own document back for the data-loss check (not timed into the mix). */
  async function readBack(finals) {
    for (const doc of own.documents) {
      try {
        const read = await send(`/api/v1/documents/${doc.id}`);
        if (read.status !== 200) throw new Error(`document ${read.status}`);
        const headRevisionId = (await read.json()).headRevisionId;
        const head = await send(
          `/api/v1/documents/${doc.id}/revisions/${headRevisionId}`,
        );
        if (head.status !== 200)
          throw new Error(`head revision ${head.status}`);
        const headYamlHash = hash((await head.json()).yaml);
        const revisionIds = [];
        let cursor = null;
        do {
          const page = await send(
            `/api/v1/documents/${doc.id}/revisions?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
          );
          if (page.status !== 200) throw new Error(`revisions ${page.status}`);
          const body = await page.json();
          revisionIds.push(...body.items.map((r) => r.id));
          cursor = body.nextCursor;
        } while (cursor);
        finals.set(doc.id, { headRevisionId, headYamlHash, revisionIds });
      } catch (error) {
        finals.set(doc.id, { error: error.message });
      }
    }
  }

  /** Releases the locks, moves the documents to the trash and deletes the folder. */
  async function cleanUp() {
    const left = [];
    const unsafe = { origin, "x-csrf-token": csrf };
    // Copies first: a copy whose source is in the trash can no longer be read, so not deleted.
    const all = [
      ...own.copies.map((c) => ({ id: c.id, title: `copy ${c.id}` })),
      ...(own.history ? [own.history] : []),
      ...(own.pictures ? [own.pictures] : []),
      ...own.documents,
    ];
    for (const doc of all) {
      await send(`/api/v1/documents/${doc.id}/lock`, {
        method: "DELETE",
        headers: unsafe,
      });
      const read = await send(`/api/v1/documents/${doc.id}`);
      const etag = read.headers.get("etag");
      await read.body?.cancel();
      const gone = await send(`/api/v1/documents/${doc.id}`, {
        method: "DELETE",
        headers: { ...unsafe, "if-match": etag },
      });
      await gone.body?.cancel();
      if (gone.status >= 300) left.push(`${doc.title} (${gone.status})`);
    }
    const folder = await send(`/api/v1/folders/${own.folder}`);
    const etag = folder.headers.get("etag");
    await folder.body?.cancel();
    const gone = await send(`/api/v1/folders/${own.folder}`, {
      method: "DELETE",
      headers: { ...unsafe, "if-match": etag },
    });
    await gone.body?.cancel();
    if (gone.status >= 300)
      left.push(`E2E load ${run} ${label} (folder, ${gone.status})`);
    return left;
  }

  return {
    label,
    person,
    own,
    signIn,
    setUp,
    postRevision,
    work,
    readBack,
    cleanUp,
  };
}

const root = fileURLToPath(new URL("../", import.meta.url));

/** The checked-out commit, recorded in the summary; null outside a git checkout. */
function commit() {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: root })
      .toString()
      .trim();
  } catch {
    return null;
  }
}

/**
 * `--ephemeral`: starts a throwaway hosted Atlas (its own PostgreSQL container, state
 * directory and random loopback ports) in its own process group and waits for its ready line.
 * Returns `{ origin, stop, serverLog }`; `stop` ends the whole group as Ctrl+C in a terminal
 * does, and kills it after 60 s. `serverLog` collects the server's `request-complete` lines
 * from then on (DG-62). Throws when it fails, exits or is not ready within 5 minutes.
 */
async function startEphemeral() {
  const child = spawn(
    process.execPath,
    [
      fileURLToPath(new URL("./dev-managed.mjs", import.meta.url)),
      "--ephemeral",
      "--port",
      "0",
      "--json",
    ],
    {
      cwd: root,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      // The development server sets its development flag itself.
      env: { ...process.env, ATLAS_DEV_IDENTITY: undefined },
    },
  );
  const stderr = [];
  child.stderr.on("data", (chunk) => {
    stderr.push(String(chunk));
    if (stderr.length > 40) stderr.shift();
  });
  const exited = new Promise((done) => {
    child.once("exit", (code, signal) => done({ code, signal }));
    child.once("error", (error) => done({ error: error.message }));
  });
  let gone = false;
  exited.then(() => (gone = true));
  const stop = async () => {
    if (gone) return;
    try {
      process.kill(-child.pid, "SIGINT");
    } catch {
      return;
    }
    const late = await Promise.race([
      exited.then(() => false),
      sleep(60000).then(() => true),
    ]);
    if (late) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // Already gone.
      }
      await exited;
    }
  };
  const lines = createInterface({ input: child.stdout });
  const serverLog = [];
  lines.on("line", (line) => {
    if (!line.includes('"request-complete"')) return;
    try {
      const entry = JSON.parse(line);
      if (entry?.event === "request-complete")
        serverLog.push({
          event: entry.event,
          method: entry.method,
          route: entry.route,
          status: entry.status,
          durationMs: entry.durationMs,
          dbStatements: entry.dbStatements,
          dbMs: entry.dbMs,
        });
    } catch {
      // Not JSON: a line the load test does not read.
    }
  });
  try {
    const ready = await new Promise((done, fail) => {
      const timer = setTimeout(
        () => fail(new Error("the server was not ready within 5 minutes")),
        300000,
      );
      lines.on("line", (line) => {
        const said = devLifecycle(line);
        if (said?.origin) {
          clearTimeout(timer);
          done(said);
        } else if (said?.failed) {
          clearTimeout(timer);
          fail(new Error(`the server did not start: ${said.failed}`));
        }
      });
      exited.then((how) => {
        clearTimeout(timer);
        fail(
          new Error(
            `the server exited before it was ready (${JSON.stringify(how)}): ${stderr.join("").trim().slice(-2000)}`,
          ),
        );
      });
    });
    return {
      origin: ready.origin,
      stop,
      serverLog,
      database: { port: ready.databasePort, stateDir: ready.stateDir },
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

/**
 * DG-62 slice 2: samples the connections of the throwaway database during an `--ephemeral` run,
 * every `intervalMs`, with that database's own credential (the password the dev server wrote to
 * its run directory) over one read-only connection of its own, which the counts leave out.
 * Nothing is written. Returns `{ start, stop }`; `stop` resolves to the samples and an error
 * message when the readout could not run (the run then reports it instead of numbers).
 */
async function connectionSampler({ port, stateDir }, intervalMs = 250) {
  const samples = [];
  let client = null;
  let timer = null;
  let error = null;
  let pending = Promise.resolve();
  const sample = async () => {
    const result = await client.query(
      `select coalesce(nullif(application_name, ''), '(none)') as app,
              count(*)::int as n,
              count(*) filter (where state = 'active')::int as active
         from pg_stat_activity
        where datname = current_database() and pid <> pg_backend_pid()
        group by 1`,
    );
    const byApplication = Object.fromEntries(
      result.rows.map((r) => [r.app, r.n]),
    );
    samples.push({
      total: result.rows.reduce((sum, r) => sum + r.n, 0),
      active: result.rows.reduce((sum, r) => sum + r.active, 0),
      byApplication,
    });
  };
  return {
    async start() {
      try {
        if (!Number.isInteger(port) || !stateDir)
          throw new Error(
            "the ready line named no database port or run directory",
          );
        const { databasePassword } = JSON.parse(
          readFileSync(join(stateDir, "secrets.json"), "utf8"),
        );
        // The throwaway database's own role and name (dev-managed.mjs): no other credential.
        const { DEV_DEFAULTS } = await import("./dev-managed.mjs");
        const { default: pg } = await import("pg");
        client = new pg.Client({
          host: "127.0.0.1",
          port,
          user: DEV_DEFAULTS.user,
          database: DEV_DEFAULTS.database,
          password: databasePassword,
          application_name: "atlas-load-readout",
          options: "-c default_transaction_read_only=on",
        });
        await client.connect();
        await sample();
        timer = setInterval(() => {
          pending = pending.then(sample).catch((e) => {
            error ??= e.message;
          });
        }, intervalMs);
      } catch (e) {
        error = e.message;
      }
    },
    async stop() {
      if (timer) clearInterval(timer);
      await pending;
      await client?.end().catch(() => {});
      return { samples, error, intervalMs };
    },
  };
}

async function main() {
  let o;
  try {
    o = options(process.argv.slice(2));
    assignPeople(o.sessions, o.users);
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    return 2;
  }
  if (o.image) return runOnImage(o);
  if (!o.ephemeral) return runLoad(o);
  console.error(
    "Starting a throwaway hosted Atlas (its own database and ports)...",
  );
  let server;
  try {
    server = await startEphemeral();
  } catch (error) {
    console.error(`Could not start: ${error.message}`);
    return 2;
  }
  // A Ctrl+C reaches this process only (the server runs in its own group): stop it too.
  const interrupt = () => {
    server.stop().finally(() => process.exit(130));
  };
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  try {
    return await runLoad({
      ...o,
      origin: server.origin,
      serverLog: server.serverLog,
      sampler: await connectionSampler(server.database),
    });
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
    console.error("Stopping the throwaway hosted Atlas...");
    await server.stop();
  }
}

/**
 * `--image`: the run on a throwaway stack of the release-derived local image. The stack is
 * removed afterwards, also when the run fails or is interrupted (only what it created).
 */
async function runOnImage(o) {
  // Build, cold start and restarts are timed: on a busy machine they mean little.
  const refusal = loadRefusal(os.loadavg()[0]);
  if (refusal) {
    console.error(refusal);
    return 2;
  }
  console.error(
    "Starting a throwaway Atlas on the release-derived local image (its own containers, network, volumes and port)...",
  );
  let stack = null;
  let stopStack = null;
  let stopping = null;
  const stop = () => (stopping ??= stopStack?.() ?? Promise.resolve([]));
  // DG-62: a second Ctrl+C while the stack is removed only says so; the removal finishes.
  let interrupted = false;
  const interrupt = () => {
    if (interrupted) {
      console.error(
        "Still removing this run's throwaway stack; it ends by itself when done.",
      );
      return;
    }
    interrupted = true;
    stop().finally(() => process.exit(130));
  };
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  try {
    try {
      stack = await startImageStack({
        onStop: (fn) => {
          stopStack = fn;
        },
      });
    } catch (error) {
      console.error(`Could not start: ${error.message}`);
      return 2;
    }
    return await runLoad({ ...o, origin: stack.origin, stack });
  } finally {
    console.error(
      "Removing this run's throwaway stack (only what it created)...",
    );
    // The handlers stay until the removal ends: a Ctrl+C now waits for it instead of killing node.
    const removed = await stop();
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
    console.error(`Removed: ${removed.join(", ") || "nothing"}`);
  }
}

async function runLoad(o) {
  const run =
    new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "") +
    "-" +
    randomUUID().slice(0, 4);
  let people;
  try {
    people = assignPeople(o.sessions, o.users);
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    return 2;
  }
  const rec = recorder();
  const sessions = people.map((person, index) =>
    session({
      origin: o.origin,
      run,
      index,
      person,
      rec,
      inject: o.inject,
      historyRevisions: o.historyRevisions,
      automatic: o.automatic,
      pictureBytes: o.pictureBytes,
    }),
  );
  /** Cleans every session up, also when one cleanup fails; returns what was left behind. */
  const cleanUpAll = async (list) =>
    (await Promise.allSettled(list.map((s) => s.cleanUp()))).flatMap((r, i) =>
      r.status === "fulfilled"
        ? r.value
        : [
            `${list[i].label}: cleanup failed (${r.reason?.message ?? r.reason})`,
          ],
    );
  console.error(
    `Load run ${run}: ${o.sessions} sessions (${o.users.join(", ")}) for ${o.minutes} min against ${o.origin}`,
  );
  if (o.inject)
    console.error(
      `Injected slowdown: ${o.inject.method} ${o.inject.prefix}… waits ${o.inject.ms} ms (proves the budget check; not a measurement)`,
    );
  // Requests made before the measured run (sign-in) are not part of the server's view.
  const serverLogStart = o.serverLog?.length ?? 0;
  let stackLogSince = null;
  try {
    for (const s of sessions) await s.signIn();
    stackLogSince = new Date().toISOString();
  } catch (error) {
    if (error.cause?.code === "ECONNREFUSED")
      console.error(
        `Could not start: nothing answers at ${o.origin}. Start the hosted server with \`pnpm dev\` first.`,
      );
    else console.error(`Could not start: ${error.message}`);
    if (!(error instanceof SignInError) && error.cause?.code !== "ECONNREFUSED")
      console.error(error);
    return 2;
  }
  // Every setup finishes (or fails) before any cleanup starts.
  const setUpFailures = await setUpAll(sessions);
  if (setUpFailures.length) {
    for (const { index, error } of setUpFailures) {
      console.error(
        `Could not start: ${sessions[index].label}: ${error?.message ?? error}`,
      );
      if (!(error instanceof SignInError)) console.error(error);
    }
    if (!o.keep) {
      const left = await cleanUpAll(sessions.filter((s) => s.own.folder));
      if (left.length) console.error(`Left behind: ${left.join(", ")}`);
    }
    return 2;
  }
  // Every session's first document, folder and revision, for the other people's probes.
  const foreign = sessions.map((s) => ({
    person: s.person,
    documentId: s.own.documents[0].id,
    folderId: s.own.folder,
    revisionId: s.own.documents[0].first,
  }));
  // Same-document races need a second session of the same person.
  const racing = sessions.some((s) =>
    sessions.some((t) => t !== s && t.person === s.person),
  );
  const startedAt = new Date().toISOString();
  const started = performance.now();
  const deadline = Date.now() + o.minutes * 60000;
  let durationMs = null;
  const finals = new Map();
  await o.sampler?.start();
  let readout = null;
  const { fatal, left } = await runPhases({
    work: async () => {
      try {
        await Promise.all(
          sessions.map((s) =>
            s.work({
              deadline,
              foreign,
              siblings: sessions.filter(
                (t) => t !== s && t.person === s.person,
              ),
              thinkMs: o.thinkMs,
              streamMs: o.streamMs,
            }),
          ),
        );
      } finally {
        durationMs = Math.round(performance.now() - started);
      }
    },
    readBack: () => Promise.all(sessions.map((s) => s.readBack(finals))),
    cleanUp: async () => {
      // The readout covers the mix and the read back, not the cleanup.
      readout = (await o.sampler?.stop()) ?? null;
      return o.keep ? ["kept on purpose (--keep)"] : cleanUpAll(sessions);
    },
  });

  const routes = summarizeRoutes(rec.records);
  const leaks = findLeaks(rec.observations, rec.owners);
  const losses = findDataLoss(rec.documents, finals);
  const operations = {
    proposals: rec.counts.proposals,
    publications: rec.counts.publications,
    copies: rec.counts.copies,
    downloads: rec.counts.downloads,
  };
  const history = historyWalkFindings(rec.historyWalks);
  const pictures = summarizePictures(rec.transfers);
  // --image: the app's own request log, then the restarts (after the run: a database with data).
  let stackServerLog = null;
  let start = null;
  if (o.stack) {
    try {
      stackServerLog = requestLogEntries(
        await o.stack.serverLog(stackLogSince),
      );
    } catch (error) {
      stackServerLog = `not read: ${error.message}`;
    }
    const restartsMs = [];
    let restartError = null;
    for (let i = 0; i < o.restarts; i++) {
      console.error(`Restart ${i + 1} of ${o.restarts}...`);
      try {
        restartsMs.push(await o.stack.restart());
      } catch (error) {
        restartError = error.message;
        break;
      }
    }
    start = startReport(
      { ...o.stack.timings, restartsMs, restartError },
      o.restarts,
    );
  }
  const failures = verdict({
    routes,
    leaks,
    losses,
    p95Ms: o.p95Ms,
    exempt: ["GET events (open)"],
    saves: rec.counts.saves,
    conflicts: rec.counts.conflicts,
    races: racing ? rec.counts.races : null,
    racesWithoutWinner: rec.counts.racesWithoutWinner,
    operations,
    history,
  });
  failures.push(...pictureFindings(pictures, rec.counts.pictureMismatches));
  if (start) failures.push(...start.failures);
  if (fatal) {
    failures.push(`the run ended early: ${fatal.message ?? fatal}`);
    console.error(fatal);
  }

  const summary = {
    run,
    commit: commit(),
    server: o.stack ? "image" : o.ephemeral ? "ephemeral" : "running",
    origin: o.origin,
    sessions: o.sessions,
    people: o.users,
    sessionsPerPerson: Object.fromEntries(
      o.users.map((u) => [u, people.filter((p) => p === u).length]),
    ),
    minutes: o.minutes,
    startedAt,
    durationMs,
    p95BudgetMs: o.p95Ms,
    budgetStatus: BUDGET_STATUS,
    injectedDelay: o.inject,
    environment: {
      where: "this machine, not Azure",
      platform: `${os.platform()} ${os.release()} ${os.arch()}`,
      cpus: os.cpus().length,
      cpuModel: os.cpus()[0]?.model ?? null,
      memoryGiB: Math.round(os.totalmem() / 2 ** 30),
      node: process.version,
      image: o.stack
        ? {
            kind: "the release-derived local image: built FROM the release web image, plus the local sign-in layer (one person, automatic)",
            project: o.stack.names.project,
            local: o.stack.image,
            release: o.stack.runtimeImage,
            note: "The local image runs with NODE_ENV=development (its sign-in layer refuses production); the release image itself signs in only through a real identity provider, so the three-person run on it is a pilot step (DG-456).",
          }
        : "a source checkout at `commit`, not a release image",
    },
    // --image: build, cold start and restart timings of the stack, against proposed budgets.
    start: start
      ? start.record
      : "not timed: only an --image run starts the image",
    workload: workloadRecord({
      documents: rec.documents,
      sessions: o.sessions,
      people,
      operations,
      history: {
        count: sessions.filter((s) => s.own.history).length,
        revisionsEach: o.historyRevisions,
      },
    }),
    serverRoutes: o.serverLog
      ? summarizeServerLog(o.serverLog.slice(serverLogStart))
      : Array.isArray(stackServerLog)
        ? summarizeServerLog(stackServerLog)
        : (stackServerLog ??
          "not read: only an --ephemeral or --image run reads the server's log"),
    // DG-62 slice 2: the database connections in use during the mix and the read back.
    connections: o.stack
      ? "not read: the image stack's database publishes no port"
      : !readout
        ? "not read: only an --ephemeral run samples its own database"
        : readout.error && !readout.samples.length
          ? `not read: ${readout.error}`
          : {
              ...summarizeConnections(readout.samples, {
                intervalMs: readout.intervalMs,
              }),
              ...(readout.error ? { stoppedEarly: readout.error } : {}),
              note: "Connections to the run's own database in pg_stat_activity, the readout's own left out; atlas-managed is the server's pool (10 at most unless ATLAS_DATABASE_POOL_MAX says otherwise).",
            },
    history: {
      walks: history.walks,
      pagesRead: history.pagesRead,
      entriesRead: history.entriesRead,
      pageSize: history.pageSize,
      unit: "pages; entries per page",
      findings: history.findings,
    },
    requests: rec.records.length,
    saves: rec.counts.saves,
    conflicts: rec.counts.conflicts,
    races: rec.counts.races,
    racesWithoutWinner: rec.counts.racesWithoutWinner,
    leakProbes: rec.counts.leakProbes,
    ...(o.users.length === 1
      ? {
          leakProbesNote:
            "none: one person signs in, so there is no other person's item to probe; the three-person leak check on the live installation is a pilot step (DG-456)",
        }
      : {}),
    ...operations,
    // DG-62 slice 3: picture uploads and read backs, per direction, against proposed floors.
    pictures: {
      ...pictures,
      pictureBytes: o.pictureBytes,
      mismatches: rec.counts.pictureMismatches,
      budgets: PICTURE_BUDGETS,
    },
    stream: rec.counts.streamsDisabled
      ? "off (503 events-disabled)"
      : { opened: rec.counts.streamsOpened, frames: rec.counts.streamFrames },
    routes,
    // Every leak fails the run; the first 50 are enough to find the cause.
    leakCount: leaks.length,
    leaks: leaks.slice(0, 50),
    dataLoss: losses,
    leftBehind: left,
    failures,
    passed: failures.length === 0,
  };
  const json = JSON.stringify(summary, null, 2);
  console.log(json);
  if (o.json) writeFileSync(o.json, `${json}\n`);
  console.log(`\n${routeTable(routes)}\n`);
  console.log(
    `${summary.requests} requests, ${summary.saves} saves, ${summary.conflicts} conflicts, ${summary.publications} publications, ${summary.copies} copies, ${summary.downloads} downloads, ${rec.counts.pictures} pictures, ${history.pagesRead} history pages, ${summary.leakProbes} leak probes, ${leaks.length} leaks, ${losses.length} data-loss findings.`,
  );
  for (const direction of ["upload", "download"])
    if (pictures[direction])
      console.log(
        `Pictures ${direction}: ${pictures[direction].count} x ${o.pictureBytes / 1024} KiB, ${pictures[direction].mbPerSecond} MB/s, p95 ${pictures[direction].p95Ms} ms.`,
      );
  if (start)
    console.log(
      `Image: build ${start.record.buildMs} ms, cold start ${start.record.coldStartMs} ms, restarts ${start.record.restartsMs.join(", ") || "none"} ms.`,
    );
  if (o.inject)
    console.log(
      `Injected slowdown on ${o.inject.method} ${o.inject.prefix}… (${o.inject.ms} ms): this run proves the budget check and is not a measurement.`,
    );
  console.log(
    failures.length ? `FAILED:\n- ${failures.join("\n- ")}` : "PASSED",
  );
  return failures.length ? 1 : 0;
}

process.exitCode = await main();
