/**
 * DG-532 tablet driver (acceptance S2, tablet half; the manual S8 rows use the server it can keep
 * running). It runs the board-open measurement of `whiteboard-timing.mjs` against Chrome on an
 * Android tablet connected over USB, and writes the same `harness-<label>.json` shape.
 *
 * How it reaches the tablet (nothing leaves the Mac, nothing listens on the network):
 *   1. It starts the same throwaway hosted Atlas as the desktop harness (`pnpm dev:managed
 *      --ephemeral --port 0 --json`), which listens on the Mac's loopback only. Never bind it to
 *      the LAN or 0.0.0.0: it signs people in with test identities.
 *   2. `adb reverse tcp:<port> tcp:<port>` makes the tablet's own `localhost:<port>` reach that
 *      server through the USB cable.
 *   3. `adb forward tcp:<cdp> localabstract:chrome_devtools_remote` exposes the running Chrome's
 *      DevTools socket on the Mac's loopback, and Playwright attaches with `connectOverCDP`.
 *      Playwright's own `_android` driver is experimental, needs its own on-device driver app and
 *      does not drive the Chrome the owner has open; CDP over `adb forward` is the documented
 *      route for a real Chrome and works with the Playwright in package.json (^1.55).
 *   The script removes only the forward and reverse it created. It never touches port 6181.
 *
 *   node scripts/tests/whiteboard-tablet.mjs [options]
 *     --fixture representative-v2,stress-v2   boards (default representative-v2)
 *     --theme light,dark                      themes (default light)
 *     --opens 40                              cold opens per fixture, theme and mode (default 40)
 *     --open-mode route,cold                  as in whiteboard-timing.mjs (default both)
 *     --serial <id>                           adb device serial (required when several are attached)
 *     --cdp-port 9222                         Mac loopback port for the DevTools forward
 *     --rtt 0                                 optional emulated round trip in ms. Default 0: the S2
 *                                             tablet run records the real measured round trip, with
 *                                             no emulation. Note that over `adb reverse` the real
 *                                             round trip is the USB loopback (a few ms), not a
 *                                             network; the JSON says so.
 *     --keep                                  after measuring, leave the server, the reverse and the
 *                                             study page open for the manual S8 rows until Ctrl-C
 *     --label tablet                          output name: <out>/harness-<label>.json
 *     --out dir                               default .local/evidence/DG-532
 *     --check                                 only check adb and the device, print the facts, exit
 *     --cdp-url http://127.0.0.1:9333         dry-run seam: attach to a Chrome already listening
 *                                             there (a desktop Chrome with touch emulation) and skip
 *                                             adb. The result is marked `dryRun: true`.
 *     --origin http://127.0.0.1:PORT          dry-run seam: use a server already running (skips
 *                                             starting one and the adb reverse); needs --person
 *     --person bea                            development sign-in person key (default first)
 *
 * Exit codes: 0 every check passes, 1 a check fails, 2 setup problem (no adb, no device, Chrome
 * not reachable), 3 nothing failed but a check lacks samples (as in whiteboard-timing.mjs).
 */
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs, promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { loadavg } from "node:os";
import { chromium } from "@playwright/test";
import {
  firstDocumentId,
  frames,
  percentile,
  round,
  runFacts,
  signIn,
  startStudyServer,
  studyUrl,
  verdict,
  waitSelectReady,
} from "./helpers/whiteboard-study-host.mjs";

const run = promisify(execFile);
const root = fileURLToPath(new URL("../../", import.meta.url));
const MIN = { opens: 40 };
const TARGET_OPEN = 2000;
const LOADED_ABOVE = 4;

class SetupError extends Error {}

/** Parses the command line. Exported for the dry-run test; never starts anything. */
export function parseOptions(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      fixture: { type: "string", default: "representative-v2" },
      theme: { type: "string", default: "light" },
      opens: { type: "string", default: "40" },
      "open-mode": { type: "string", default: "route,cold" },
      serial: { type: "string" },
      "cdp-port": { type: "string", default: "9222" },
      rtt: { type: "string", default: "0" },
      keep: { type: "boolean", default: false },
      label: { type: "string", default: "tablet" },
      out: { type: "string", default: join(root, ".local/evidence/DG-532") },
      check: { type: "boolean", default: false },
      "cdp-url": { type: "string" },
      origin: { type: "string" },
      person: { type: "string" },
    },
  });
  const list = (text) => text.split(",").filter(Boolean);
  const opens = Number(values.opens);
  const rtt = Number(values.rtt);
  const cdpPort = Number(values["cdp-port"]);
  if (!Number.isInteger(opens) || opens < 1)
    throw new SetupError(
      `--opens must be a positive whole number, got "${values.opens}"`,
    );
  if (!Number.isFinite(rtt) || rtt < 0)
    throw new SetupError(`--rtt must be 0 or more, got "${values.rtt}"`);
  if (!Number.isInteger(cdpPort) || cdpPort < 1024 || cdpPort > 65535)
    throw new SetupError(
      `--cdp-port must be 1024..65535, got "${values["cdp-port"]}"`,
    );
  if (cdpPort === 6181)
    throw new SetupError(
      "port 6181 is the owner's own server; pick another --cdp-port",
    );
  const openModes = list(values["open-mode"]);
  for (const mode of openModes)
    if (mode !== "route" && mode !== "cold")
      throw new SetupError(
        `--open-mode takes route and/or cold, got "${mode}"`,
      );
  if (values.origin && !values["cdp-url"])
    throw new SetupError("--origin is a dry-run seam and needs --cdp-url");
  return {
    fixtures: list(values.fixture),
    themes: list(values.theme),
    opens,
    openModes,
    serial: values.serial,
    cdpPort,
    rtt,
    keep: values.keep,
    label: values.label,
    out: values.out,
    check: values.check,
    cdpUrl: values["cdp-url"],
    origin: values.origin,
    person: values.person,
  };
}

// ---- adb ---------------------------------------------------------------------------------------

const ADB_HELP =
  "adb is not installed. Install it with: brew install --cask android-platform-tools (then open a new terminal and run `adb version`). See .local/evidence/DG-532/tablet-session.md, step 1.";

/** Runs adb; throws SetupError with an owner-readable message when adb is missing. */
async function adb(args, { serial } = {}) {
  const full = serial ? ["-s", serial, ...args] : args;
  try {
    const { stdout } = await run("adb", full, { timeout: 30000 });
    return stdout.trim();
  } catch (error) {
    if (error.code === "ENOENT") throw new SetupError(ADB_HELP);
    throw new SetupError(
      `adb ${full.join(" ")} failed: ${(error.stderr || error.message).toString().trim()}`,
    );
  }
}

/** Parses `adb devices -l` output into `{ serial, state, detail }` rows. Exported for tests. */
export function parseDevices(text) {
  const lines = text.split("\n").map((line) => line.trim());
  const header = lines.findIndex((line) => line.startsWith("List of devices"));
  return lines
    .slice(header + 1)
    .filter((line) => line && !line.startsWith("*"))
    .map((line) => {
      const [serial, state, ...rest] = line.split(/\s+/);
      return { serial, state, detail: rest.join(" ") };
    });
}

/** Picks the one device to use, or throws a message saying what to do. Exported for tests. */
export function pickDevice(devices, wanted) {
  if (devices.length === 0)
    throw new SetupError(
      "No Android device is attached. Connect the tablet with the USB cable, switch on USB debugging (Settings > Developer options), unlock the tablet and accept the 'Allow USB debugging?' prompt, then run `adb devices` and check it lists the tablet as `device`.",
    );
  const usable = wanted ? devices.filter((d) => d.serial === wanted) : devices;
  if (usable.length === 0)
    throw new SetupError(
      `No attached device has the serial ${wanted}. Attached: ${devices.map((d) => `${d.serial} (${d.state})`).join(", ")}.`,
    );
  if (usable.length > 1)
    throw new SetupError(
      `More than one device is attached (${usable.map((d) => d.serial).join(", ")}). Pass --serial <id> for the tablet.`,
    );
  const [device] = usable;
  if (device.state === "unauthorized")
    throw new SetupError(
      `The tablet ${device.serial} is unauthorized: unlock it and accept the 'Allow USB debugging?' prompt (tick 'Always allow'), then run again.`,
    );
  if (device.state !== "device")
    throw new SetupError(
      `The tablet ${device.serial} is in state "${device.state}", not "device". Reconnect the cable and check \`adb devices\`.`,
    );
  return device;
}

/**
 * The serial holding Mac port `port` in `adb forward --list` output (`<serial> tcp:<port> <remote>`
 * per line), or null when the port is free. Exported for tests.
 */
export function forwardHolder(listing, port) {
  for (const line of listing.split("\n")) {
    const [serial, local] = line.trim().split(/\s+/);
    if (local === `tcp:${port}`) return serial;
  }
  return null;
}

/**
 * Opens the DevTools forward on Mac port `port` and returns the function that removes it. It
 * refuses a port some forward already holds (that forward is someone else's, and removing it
 * afterwards would break them), and hands out the remover only once the forward exists, so a
 * failed forward is never "removed" either. `run` is the adb runner. Exported for tests.
 */
export async function openForward(run, serial, port) {
  const holder = forwardHolder(await run(["forward", "--list"]), port);
  if (holder)
    throw new SetupError(
      `Mac port ${port} is already forwarded (device ${holder}); this run will not take it over. Pass another --cdp-port, or remove that forward with \`adb forward --remove tcp:${port}\` if it is yours.`,
    );
  await run(
    ["forward", `tcp:${port}`, "localabstract:chrome_devtools_remote"],
    {
      serial,
    },
  );
  return () =>
    run(["forward", "--remove", `tcp:${port}`], { serial }).catch(() => {});
}

async function deviceFacts(serial) {
  const prop = (name) =>
    adb(["shell", "getprop", name], { serial }).catch(() => null);
  const display = await adb(["shell", "dumpsys", "display"], { serial }).catch(
    () => "",
  );
  // The active mode line reads like `fps=120.000` (or `refreshRate=120.0`).
  const rates = [...display.matchAll(/(?:fps|refreshRate)=([\d.]+)/g)].map(
    (m) => Number(m[1]),
  );
  return {
    serial,
    manufacturer: await prop("ro.product.manufacturer"),
    model: await prop("ro.product.model"),
    name: await prop("ro.product.name"),
    androidRelease: await prop("ro.build.version.release"),
    androidSdk: await prop("ro.build.version.sdk"),
    securityPatch: await prop("ro.build.version.security_patch"),
    displayRatesReportedHz: [...new Set(rates)].slice(0, 6),
    powerSaver:
      (await adb(["shell", "settings", "get", "global", "low_power"], {
        serial,
      }).catch(() => "")) === "1",
  };
}

// ---- In-page facts -----------------------------------------------------------------------------

/** Median animation-frame gap over 40 frames: the refresh the page actually gets. */
const idleFrameMs = (page) =>
  page.evaluate(
    () =>
      new Promise((done) => {
        const times = [];
        const tick = (t) => {
          times.push(t);
          if (times.length < 40) requestAnimationFrame(tick);
          else {
            const gaps = times
              .slice(1)
              .map((x, i) => x - times[i])
              .sort((a, b) => a - b);
            done(gaps[Math.floor(gaps.length / 2)]);
          }
        };
        requestAnimationFrame(tick);
      }),
  );

const pageFacts = (page) =>
  page.evaluate(() => ({
    userAgent: navigator.userAgent,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    screenWidth: screen.width,
    screenHeight: screen.height,
    devicePixelRatio: window.devicePixelRatio,
    maxTouchPoints: navigator.maxTouchPoints,
    coarsePointer: matchMedia("(pointer: coarse)").matches,
    finePointerAvailable: matchMedia("(any-pointer: fine)").matches,
    scheme: document.documentElement.dataset.colorScheme ?? null,
  }));

/** Median of 8 small same-origin requests, no emulation. */
const measureRoundTrip = (page) =>
  page.evaluate(async () => {
    const times = [];
    for (let i = 0; i < 8; i++) {
      const t = performance.now();
      await fetch(`/api/v1/me/published?limit=1&r=${i}`, { cache: "no-store" });
      times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    return times[Math.floor(times.length / 2)];
  });

// ---- Main --------------------------------------------------------------------------------------

async function attach(options) {
  const endpoint = options.cdpUrl ?? `http://127.0.0.1:${options.cdpPort}`;
  let version;
  try {
    const response = await fetch(`${endpoint}/json/version`, {
      signal: AbortSignal.timeout(5000),
    });
    version = await response.json();
  } catch {
    throw new SetupError(
      `Chrome's DevTools socket did not answer at ${endpoint}. On the tablet, open Chrome (not another browser), leave it on screen and unlocked, close its other tabs, then run again. If Chrome was already open, force-stop it once and reopen.`,
    );
  }
  const browser = await chromium.connectOverCDP(endpoint);
  return { browser, version, endpoint };
}

async function main(options) {
  const loadAtStart = round(loadavg()[0]);
  await mkdir(options.out, { recursive: true });
  const dry = Boolean(options.cdpUrl);
  let device = null;
  let deviceInfo = null;
  if (!dry) {
    // adb first: a missing adb or device must fail before a server or a database is started.
    const listing = await adb(["devices", "-l"]);
    device = pickDevice(parseDevices(listing), options.serial);
    deviceInfo = await deviceFacts(device.serial);
    console.log(
      `device ${deviceInfo.manufacturer} ${deviceInfo.model}, Android ${deviceInfo.androidRelease} (SDK ${deviceInfo.androidSdk}), display rates ${deviceInfo.displayRatesReportedHz.join("/") || "unknown"} Hz`,
    );
    if (deviceInfo.powerSaver)
      console.log(
        "WARNING: battery saver is on; it can lower the refresh rate. Switch it off and run again.",
      );
  }

  let server = null;
  let reversed = null;
  let removeForward = null;
  let browser = null;
  const cleanup = async () => {
    try {
      await browser?.close();
    } catch {
      // Closing a CDP connection never closes the tablet's Chrome.
    }
    if (reversed)
      await adb(["reverse", "--remove", `tcp:${reversed}`], {
        serial: device.serial,
      }).catch(() => {});
    await removeForward?.();
    if (server) {
      const stopped = await server.stop();
      if (stopped?.code && stopped.code !== 0 && stopped.code !== 130)
        console.error(`server stop: ${JSON.stringify(stopped)}`);
    }
  };

  try {
    let origin = options.origin;
    let users = [];
    if (!origin) {
      server = await startStudyServer({
        logFile: join(options.out, `harness-${options.label}-server.log`),
      });
      origin = server.origin;
      users = server.users;
    }
    const url = new URL(origin);
    if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
      throw new SetupError(
        `the server origin ${origin} is not loopback; refusing to continue`,
      );
    if (!dry) {
      await adb(["reverse", `tcp:${url.port}`, `tcp:${url.port}`], {
        serial: device.serial,
      });
      reversed = url.port;
      removeForward = await openForward(adb, device.serial, options.cdpPort);
    }
    const attached = await attach(options);
    browser = attached.browser;
    const context = browser.contexts()[0];
    if (!context)
      throw new SetupError(
        "Chrome has no browser context to attach to; open a tab in Chrome and run again.",
      );

    // Sign in on the tablet's own Chrome (the test identity page), then find a document to open.
    const personKey = options.person ?? "bea";
    const person =
      users.find((u) => u.key === personKey) ??
      users[0] ??
      (options.person ? { displayName: options.person } : null);
    if (!person)
      throw new SetupError(
        "no sign-in person: pass --person <display name> with --origin, or let the script start the server",
      );
    await context.addInitScript((theme) => {
      try {
        localStorage.setItem("atlas-theme-preference", theme);
        localStorage.setItem("atlas-theme", theme);
      } catch {
        // Storage unavailable: the page draws in Light.
      }
    }, options.themes[0]);
    const home = await signIn(context, origin, person.displayName);
    const docId = await firstDocumentId(home);
    const urlFor = (fixture) => studyUrl(origin, docId, { board: fixture });

    /** A fresh tab with the HTTP cache off; falls back to the sign-in tab when Chrome refuses a new one. */
    const freshPage = async () => {
      let page;
      try {
        page = await context.newPage();
      } catch {
        page = home;
      }
      const cdp = await context.newCDPSession(page);
      await cdp.send("Network.enable");
      await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
      if (options.rtt > 0)
        await cdp.send("Network.emulateNetworkConditions", {
          offline: false,
          latency: options.rtt,
          downloadThroughput: -1,
          uploadThroughput: -1,
        });
      return { page, cdp, own: page !== home };
    };
    const finish = async (tab) => {
      if (tab.own) await tab.page.close().catch(() => {});
      else await tab.page.goto("about:blank").catch(() => {});
    };

    const checks = [];
    const results = { opens: [] };
    const addCheck = (check) => {
      checks.push(check);
      console.log(
        `${check.status.toUpperCase().padEnd(18)} ${check.name}: p95 ${check.p95}ms (target ${check.target}ms), n=${check.n}, worst ${check.worstRun}ms`,
      );
    };
    for (const fixture of options.fixtures)
      for (const mode of options.openModes) {
        const times = [];
        for (let i = 0; i < options.opens; i++) {
          const tab = await freshPage();
          const { page } = tab;
          if (mode === "cold") {
            await page.goto(urlFor(fixture), { waitUntil: "commit" });
            const marks = await waitSelectReady(page);
            times.push(marks["wb-study:select-ready"]);
          } else {
            const query = new URL(urlFor(fixture)).search;
            await page.goto(`${origin}/${query}#home`, {
              waitUntil: "domcontentloaded",
            });
            await page
              .getByText(/^Welcome, /)
              .waitFor({ state: "visible", timeout: 120000 });
            await frames(page, 5);
            await page.evaluate((id) => {
              performance.mark("wb-harness:route-start");
              location.hash = `#m/doc/${id}`;
            }, docId);
            const marks = await waitSelectReady(page);
            const start = await page.evaluate(
              () =>
                performance.getEntriesByName("wb-harness:route-start")[0]
                  .startTime,
            );
            times.push(marks["wb-study:select-ready"] - start);
          }
          await finish(tab);
        }
        results.opens.push({ fixture, theme: options.themes[0], mode, times });
        const p95 = percentile(times, 0.95);
        addCheck({
          name: `open ${mode} ${fixture} ${options.themes[0]} (tablet)`,
          kind: "open",
          unit: "ms",
          target: TARGET_OPEN,
          p95: round(p95),
          n: times.length,
          worstRun: round(Math.max(...times)),
          status: verdict(p95, TARGET_OPEN, times.length >= MIN.opens),
        });
      }

    // Page facts on a warm study page, so the refresh rate and viewport are the study's own.
    const warm = await freshPage();
    await warm.page.goto(urlFor(options.fixtures[0]), { waitUntil: "commit" });
    await waitSelectReady(warm.page);
    await frames(warm.page, 5);
    const facts = await pageFacts(warm.page);
    const idle = await idleFrameMs(warm.page);
    const measured = round(await measureRoundTrip(warm.page));
    await finish(warm);

    const failed = checks.filter((c) => c.status === "fail");
    const lacking = checks.filter((c) => c.status === "not-enough-samples");
    const loadAtEnd = round(loadavg()[0]);
    const meta = {
      startedAt: new Date().toISOString(),
      dryRun: dry,
      tablet: !dry,
      device: {
        ...(deviceInfo ?? { note: "dry run: no adb device" }),
        loadAverage1mAtStart: loadAtStart,
        loadAverage1mAtEnd: loadAtEnd,
        loaded: loadAtStart > LOADED_ABOVE || loadAtEnd > LOADED_ABOVE,
        hostNote:
          "load average is of the Mac that drives the run and serves the app",
      },
      browser: `Chrome ${attached.version.Browser ?? "unknown"} (attached over CDP)`,
      protocolVersion: attached.version["Protocol-Version"],
      viewport: { width: facts.innerWidth, height: facts.innerHeight },
      pageFacts: {
        ...facts,
        idleFrameMs: round(idle),
        refreshHz: Math.round(1000 / idle),
      },
      ...runFacts(),
      roundTrip: {
        emulatedMs: options.rtt,
        measuredMs: measured,
        note:
          options.rtt > 0
            ? "emulated with the browser's network conditions on top of the USB loopback"
            : "no emulation. The tablet reaches the Mac through `adb reverse` over USB, so this is the USB loopback round trip, not a network round trip",
      },
      minimums: MIN,
      config: options,
      node: process.version,
    };
    const file = join(options.out, `harness-${options.label}.json`);
    await writeFile(
      file,
      `${JSON.stringify({ meta, checks, results }, null, 1)}\n`,
    );
    console.log(
      `\n${checks.length} checks: ${checks.length - failed.length - lacking.length} pass, ${failed.length} fail, ${lacking.length} not enough samples`,
    );
    console.log(
      `device ${meta.device.model ?? "dry run"}, ${meta.browser}, viewport ${facts.innerWidth}x${facts.innerHeight} @${facts.devicePixelRatio}x, refresh ${meta.pageFacts.refreshHz} Hz, commit ${meta.commit}${meta.dirty ? " (dirty)" : ""}, round trip measured ${measured} ms (emulated ${options.rtt})`,
    );
    if (meta.device.loaded)
      console.log(
        `LOADED RUN: Mac load average ${loadAtStart} at the start, ${loadAtEnd} at the end (over ${LOADED_ABOVE}); this is not a baseline`,
      );
    console.log(`wrote ${file}`);
    process.exitCode = failed.length ? 1 : lacking.length ? 3 : 0;

    if (options.keep) {
      const live = await freshPage();
      await live.page.goto(urlFor("representative-v2"), {
        waitUntil: "commit",
      });
      await waitSelectReady(live.page);
      console.log(
        `\nKEEPING the server and the study page open for the manual S8 rows. The study is open on the tablet (representative-v2). Press Ctrl-C here when the S8 rows are done.`,
      );
      await new Promise((done) => {
        process.once("SIGINT", done);
        process.once("SIGTERM", done);
      });
    }
  } finally {
    await cleanup();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const options = parseOptions(process.argv.slice(2));
    if (options.check) {
      const device = pickDevice(
        parseDevices(await adb(["devices", "-l"])),
        options.serial,
      );
      console.log(JSON.stringify(await deviceFacts(device.serial), null, 1));
    } else await main(options);
  } catch (error) {
    if (error instanceof SetupError) {
      console.error(`\nSETUP PROBLEM: ${error.message}`);
      process.exit(2);
    }
    throw error;
  }
}
