#!/usr/bin/env node
/**
 * DG-62 slice 3: browser responsiveness on the release-derived local image. Starts a throwaway
 * stack of that image (scripts/load-image-stack.mjs: built FROM the release web image, a unique
 * name, a random loopback port, removed afterwards; only what it created), seeds two diagrams of
 * `--nodes` nodes and one Markdown document in the local owner's Personal area, and then times,
 * in Chromium, over `--rounds` rounds (each in a fresh browser context with the cache off):
 * - `home`: loading the home page until "Welcome, ..." shows;
 * - `diagramOpen`: loading a diagram until all its nodes are drawn;
 * - `diagramSwitch`: from that loaded diagram, moving the address to the other diagram until
 *   all of its nodes are drawn (in the app, no page load);
 * - `documentOpen`: loading the Markdown document until its title heading shows.
 * Each p95 is checked against a proposed budget (scripts/browser-timing-checks.mjs). The summary
 * (printed, and written to `--json <file>`) records both images' ids and labels, the machine and
 * the 1-minute load average of every round.
 *
 * The seed is not cleaned up one by one: it lives only in the throwaway stack's database,
 * which is removed with the stack.
 *
 * Refuses to start (exit 2) when the 1-minute load average is above 12: a timing on a busy
 * machine measures the machine. Exits 1 when a budget is missed or a round failed, 2 when the
 * stack or the seed could not start.
 *
 *   node scripts/browser-timing.mjs --image [--rounds 7] [--nodes 40] [--json <file>]
 */
import { writeFileSync } from "node:fs";
import os from "node:os";
import { parseArgs } from "node:util";
import { chromium } from "@playwright/test";
import {
  BROWSER_BUDGETS,
  browserFindings,
  diagramOfSize,
  summarizeRounds,
} from "./browser-timing-checks.mjs";
import { loadRefusal, startImageStack } from "./load-image-stack.mjs";

const USAGE =
  "usage: node scripts/browser-timing.mjs --image [--rounds 7] [--nodes 40] [--json <file>]";

function options(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      image: { type: "boolean", default: false },
      rounds: { type: "string", default: "7" },
      nodes: { type: "string", default: "40" },
      json: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    console.log(USAGE);
    process.exit(0);
  }
  if (!values.image)
    throw new Error(
      "--image is required: the timing runs on its own stack of the release-derived local image",
    );
  const rounds = Number(values.rounds);
  const nodes = Number(values.nodes);
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 50)
    throw new Error("--rounds is a whole number from 1 to 50");
  if (!Number.isInteger(nodes) || nodes < 2 || nodes > 500)
    throw new Error("--nodes is a whole number from 2 to 500");
  return { rounds, nodes, json: values.json };
}

/** Signs the context in: the local image signs its one person in on the first page load. */
async function signIn(context, origin) {
  const page = await context.newPage();
  await page.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
  await page
    .getByText(/^Welcome, /)
    .first()
    .waitFor({ timeout: 60000 });
  return page;
}

/** Creates the seed through the API with the signed-in context's cookies. */
async function seed(context, origin, nodes) {
  const api = context.request;
  const csrf = (
    await (
      await api.get(`${origin}/api/auth/csrf`, { headers: { origin } })
    ).json()
  ).token;
  const unsafe = { origin, "x-csrf-token": csrf };
  const personal = await (await api.get(`${origin}/api/v1/personal`)).json();
  const stamp = new Date().toISOString().slice(0, 16);
  const folder = await api.post(`${origin}/api/v1/folders`, {
    headers: unsafe,
    data: {
      parentId: personal.root.id,
      name: `Browser timing ${stamp}`,
      accessMode: "inherited",
      grants: [],
    },
  });
  if (folder.status() !== 201)
    throw new Error(`creating the folder answered ${folder.status()}`);
  const folderId = (await folder.json()).id;
  const create = async (title, kind, yaml) => {
    const made = await api.post(`${origin}/api/v1/documents`, {
      headers: unsafe,
      data: {
        folderId,
        title,
        kind,
        yaml,
        schemaVersion: "1",
        dependencySelections: [],
      },
    });
    if (made.status() !== 201)
      throw new Error(`creating "${title}" answered ${made.status()}`);
    return (await made.json()).id;
  };
  const docTitle = `Timing document ${stamp}`;
  const paragraphs = Array.from(
    { length: 40 },
    (_, i) => `Paragraph ${i + 1}: a line of ordinary prose to lay out.`,
  ).join("\n\n");
  return {
    diagramA: await create(
      "Timing diagram A",
      "diagram",
      diagramOfSize("Timing diagram A", nodes, "a"),
    ),
    diagramB: await create(
      "Timing diagram B",
      "diagram",
      diagramOfSize("Timing diagram B", nodes, "b"),
    ),
    document: await create(docTitle, "doc", `# ${docTitle}\n\n${paragraphs}\n`),
    docTitle,
  };
}

/** A fresh page with the browser cache off, so a load reads the app from the server. */
async function coldPage(context) {
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  return page;
}

const drawn = (page, prefix, nodes) =>
  page.waitForFunction(
    ([p, n]) =>
      document.querySelectorAll(`.react-flow__node[data-id^="${p}"]`).length >=
      n,
    [prefix, nodes],
    { timeout: 60000, polling: "raf" },
  );

async function time(samples, screen, fn) {
  const started = performance.now();
  try {
    await fn();
    samples.push({ screen, ms: performance.now() - started });
  } catch (error) {
    samples.push({ screen, error: error.message.split("\n")[0] });
  }
}

async function main() {
  let o;
  try {
    o = options(process.argv.slice(2));
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    return 2;
  }
  const startLoad = os.loadavg()[0];
  const refusal = loadRefusal(startLoad);
  if (refusal) {
    console.error(refusal);
    return 2;
  }
  let stack = null;
  let browser = null;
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
    Promise.resolve(browser?.close())
      .catch(() => {})
      .then(stop)
      .finally(() => process.exit(130));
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
      browser = await chromium.launch();
    } catch (error) {
      console.error(`Could not start: ${error.message}`);
      return 2;
    }
    const { origin } = stack;
    let ids;
    {
      const context = await browser.newContext();
      try {
        await signIn(context, origin);
        ids = await seed(context, origin, o.nodes);
      } catch (error) {
        console.error(`Could not seed: ${error.message}`);
        return 2;
      } finally {
        await context.close();
      }
    }
    const samples = [];
    const loads = [];
    for (let round = 1; round <= o.rounds; round++) {
      loads.push(Math.round(os.loadavg()[0] * 10) / 10);
      console.error(`Round ${round} of ${o.rounds}...`);
      const context = await browser.newContext();
      try {
        await (await signIn(context, origin)).close();
        let page = await coldPage(context);
        await time(samples, "home", async () => {
          await page.goto(`${origin}/#home`, { waitUntil: "commit" });
          await page
            .getByText(/^Welcome, /)
            .first()
            .waitFor({ timeout: 60000 });
        });
        await page.close();
        page = await coldPage(context);
        await time(samples, "diagramOpen", async () => {
          await page.goto(`${origin}/#m/doc/${ids.diagramA}`, {
            waitUntil: "commit",
          });
          await drawn(page, "a", o.nodes);
        });
        await time(samples, "diagramSwitch", async () => {
          await page.evaluate((hash) => {
            location.hash = hash;
          }, `#m/doc/${ids.diagramB}`);
          await drawn(page, "b", o.nodes);
        });
        await page.close();
        page = await coldPage(context);
        await time(samples, "documentOpen", async () => {
          await page.goto(`${origin}/#m/doc/${ids.document}`, {
            waitUntil: "commit",
          });
          await page
            .getByRole("heading", { level: 1, name: ids.docTitle })
            .waitFor({ timeout: 60000 });
        });
        await page.close();
      } finally {
        await context.close();
      }
    }
    const screens = summarizeRounds(samples);
    const failures = browserFindings(screens);
    const summary = {
      what: "DG-62 browser responsiveness",
      origin,
      rounds: o.rounds,
      nodes: o.nodes,
      environment: {
        where: "this machine, not Azure",
        platform: `${os.platform()} ${os.release()} ${os.arch()}`,
        cpus: os.cpus().length,
        cpuModel: os.cpus()[0]?.model ?? null,
        memoryGiB: Math.round(os.totalmem() / 2 ** 30),
        browser: `chromium ${browser.version()}`,
        image: {
          kind: "the release-derived local image: built FROM the release web image, plus the local sign-in layer",
          project: stack.names.project,
          local: stack.image,
          release: stack.runtimeImage,
        },
        loadAverage1m: {
          start: Math.round(startLoad * 10) / 10,
          rounds: loads,
        },
      },
      start: stack.timings,
      budgets: BROWSER_BUDGETS,
      screens,
      failures,
      passed: failures.length === 0,
    };
    const json = JSON.stringify(summary, null, 2);
    console.log(json);
    if (o.json) writeFileSync(o.json, `${json}\n`);
    for (const [screen, s] of Object.entries(screens))
      console.log(
        `${screen}: p50 ${s.p50} ms, p95 ${s.p95} ms, max ${s.max} ms (${s.rounds} rounds, ${s.failed} failed)`,
      );
    console.log(
      failures.length ? `FAILED:\n- ${failures.join("\n- ")}` : "PASSED",
    );
    return failures.length ? 1 : 0;
  } finally {
    await browser?.close().catch(() => {});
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

process.exitCode = await main();
