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
 * Options: --ephemeral or --origin http://localhost:<port> (one is required), --sessions (10) --minutes
 * (3) --users (bea,chris,dana) --p95-ms (1000) --think-ms (400, the mean pause between steps)
 * --stream-seconds (2) --json <file> --keep --inject-delay METHOD:/api/path-prefix:ms.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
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
  injectedDelay,
  listedIds,
  loadTarget,
  parseInjectDelay,
  routeTable,
  runPhases,
  SETUP_PREFIX,
  setUpAll,
  summarizeRoutes,
  summarizeServerLog,
  verdict,
  workloadRecord,
} from "./load-managed-checks.mjs";

const USAGE =
  "usage: node scripts/load-managed.mjs (--ephemeral | --origin http://localhost:<port>) [--sessions 10] [--minutes 3] [--users bea,chris,dana] [--p95-ms 1000] [--think-ms 400] [--stream-seconds 2] [--json <file>] [--keep] [--inject-delay METHOD:/api/path-prefix:ms]";

function options(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      // No default: one of --origin and --ephemeral is required (loadTarget).
      origin: { type: "string" },
      ephemeral: { type: "boolean", default: false },
      sessions: { type: "string", default: "10" },
      minutes: { type: "string", default: "3" },
      users: { type: "string", default: "bea,chris,dana" },
      "p95-ms": { type: "string", default: "1000" },
      "think-ms": { type: "string", default: "400" },
      "stream-seconds": { type: "string", default: "2" },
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
  const url = target.ephemeral ? null : new URL(target.origin);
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
    origin: url?.origin ?? null,
    sessions: Math.round(number("sessions", 1, 50)),
    minutes: number("minutes", 0.1, 120),
    users,
    p95Ms: number("p95-ms", 1, 60000),
    thinkMs: number("think-ms", 0, 10000),
    streamMs: number("stream-seconds", 0.1, 30) * 1000,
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
    },
  };
}

class SignInError extends Error {}

/** One signed-in person in one browser-like session. */
function session({ origin, run, index, person, rec, inject = null }) {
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
    const callback = new URL(posted.headers.get("location") ?? "/", origin);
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

  /** This session's folder and documents. */
  const own = { folder: null, documents: [] };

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
      });
    }
  }

  /** Reads a document's ETag and head, as the editor does when it opens one. */
  async function open(doc) {
    const read = await call(
      "GET documents/{id}",
      `/api/v1/documents/${doc.id}`,
    );
    if (read.status === 200) {
      doc.etag = read.headers.get("etag");
      doc.head = read.json.headRevisionId;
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

  async function save() {
    const doc = pick(own.documents);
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
  function postRevision(docId, { etag, head, yaml, summary, route, expect }) {
    return call(route, `/api/v1/documents/${docId}/revisions`, {
      method: "POST",
      unsafe: true,
      expect,
      headers: { "if-match": etag },
      body: { expectedRevisionId: head, yaml, schemaVersion: "1", summary },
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
    [25, "navigate", () => navigate()],
    [18, "read", () => read()],
    [10, "history", () => history()],
    [12, "save", () => save()],
    [4, "race", (c) => race(c.siblings)],
    [6, "staleSave", () => staleSave()],
    [9, "compare", () => compare()],
    [10, "probe", (c) => probe(c.foreign)],
    [6, "stream", (c) => stream(c.streamMs)],
  ];

  /**
   * Runs the mix until `deadline`. `siblings` are the other sessions of the same person. A step
   * that throws is recorded as an unexpected answer and the session goes on.
   */
  async function work(context) {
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
    for (const doc of own.documents) {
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
    const origin = await new Promise((done, fail) => {
      const timer = setTimeout(
        () => fail(new Error("the server was not ready within 5 minutes")),
        300000,
      );
      lines.on("line", (line) => {
        const said = devLifecycle(line);
        if (said?.origin) {
          clearTimeout(timer);
          done(said.origin);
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
    return { origin, stop, serverLog };
  } catch (error) {
    await stop();
    throw error;
  }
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
    });
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
    console.error("Stopping the throwaway hosted Atlas...");
    await server.stop();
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
    session({ origin: o.origin, run, index, person, rec, inject: o.inject }),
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
  try {
    for (const s of sessions) await s.signIn();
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
    cleanUp: async () =>
      o.keep ? ["kept on purpose (--keep)"] : cleanUpAll(sessions),
  });

  const routes = summarizeRoutes(rec.records);
  const leaks = findLeaks(rec.observations, rec.owners);
  const losses = findDataLoss(rec.documents, finals);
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
  });
  if (fatal) {
    failures.push(`the run ended early: ${fatal.message ?? fatal}`);
    console.error(fatal);
  }

  const summary = {
    run,
    commit: commit(),
    server: o.ephemeral ? "ephemeral" : "running",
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
      image: "a source checkout at `commit`, not a release image",
    },
    workload: workloadRecord({
      documents: rec.documents,
      sessions: o.sessions,
      people,
    }),
    serverRoutes: o.serverLog
      ? summarizeServerLog(o.serverLog.slice(serverLogStart))
      : "not read: only an --ephemeral run reads the server's log",
    requests: rec.records.length,
    saves: rec.counts.saves,
    conflicts: rec.counts.conflicts,
    races: rec.counts.races,
    racesWithoutWinner: rec.counts.racesWithoutWinner,
    leakProbes: rec.counts.leakProbes,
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
    `${summary.requests} requests, ${summary.saves} saves, ${summary.conflicts} conflicts, ${summary.leakProbes} leak probes, ${leaks.length} leaks, ${losses.length} data-loss findings.`,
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
