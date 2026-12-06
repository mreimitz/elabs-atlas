// DG-532 tablet driver: the parts that run without a tablet (argument parsing, device choice and
// the owner-readable setup messages). The attach and the measurements need a device or a dry-run
// Chrome and are not covered here.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  forwardHolder,
  openForward,
  parseDevices,
  parseOptions,
  pickDevice,
} from "./whiteboard-tablet.mjs";

const script = fileURLToPath(
  new URL("./whiteboard-tablet.mjs", import.meta.url),
);

test("tablet driver defaults: representative-v2, 40 opens, no round-trip emulation", () => {
  const o = parseOptions([]);
  assert.deepEqual(o.fixtures, ["representative-v2"]);
  assert.equal(o.opens, 40);
  assert.equal(o.rtt, 0);
  assert.deepEqual(o.openModes, ["route", "cold"]);
  assert.equal(o.cdpPort, 9222);
  assert.equal(o.keep, false);
});

test("tablet driver refuses port 6181, a bad open count and a dry-run origin without a Chrome", () => {
  assert.throws(() => parseOptions(["--cdp-port", "6181"]), /6181/);
  assert.throws(() => parseOptions(["--opens", "0"]), /--opens/);
  assert.throws(() => parseOptions(["--open-mode", "warm"]), /--open-mode/);
  assert.throws(
    () => parseOptions(["--origin", "http://127.0.0.1:1"]),
    /--cdp-url/,
  );
});

test("tablet driver takes a round trip and a dry-run Chrome address as given", () => {
  const o = parseOptions([
    "--rtt",
    "80",
    "--cdp-url",
    "http://127.0.0.1:9333",
    "--origin",
    "http://127.0.0.1:5199",
  ]);
  assert.equal(o.rtt, 80);
  assert.equal(o.cdpUrl, "http://127.0.0.1:9333");
  assert.equal(o.origin, "http://127.0.0.1:5199");
  assert.equal(parseOptions(["--rtt", "12.5"]).rtt, 12.5);
  assert.equal(
    parseOptions(["--cdp-url", "http://127.0.0.1:9333"]).cdpUrl,
    "http://127.0.0.1:9333",
  );
  assert.throws(() => parseOptions(["--rtt", "-1"]), /--rtt/);
  assert.throws(() => parseOptions(["--rtt", "soon"]), /--rtt/);
});

/** A fake adb runner: records each call and answers `forward --list` with `listing`. */
function fakeAdb(listing, { failForward = false } = {}) {
  const calls = [];
  const run = async (args, { serial } = {}) => {
    calls.push([serial ?? "(any)", ...args].join(" "));
    if (args[0] === "forward" && args[1] === "--list") return listing;
    if (args[0] === "forward" && args[1] !== "--remove" && failForward)
      throw new Error("adb: cannot bind listener");
    return "";
  };
  return { run, calls };
}

test("adb forward list: the holder of a Mac port is found; other ports and blank lines are not", () => {
  const listing =
    "R52W1ABC tcp:9223 localabstract:chrome_devtools_remote\nEMU5554 tcp:9222 localabstract:chrome_devtools_remote\n\n";
  assert.equal(forwardHolder(listing, 9222), "EMU5554");
  assert.equal(forwardHolder(listing, 9224), null);
  assert.equal(forwardHolder("", 9222), null);
});

test("CDP forward: a port someone already forwards is refused and never removed", async () => {
  const adb = fakeAdb(
    "EMU5554 tcp:9222 localabstract:chrome_devtools_remote\n",
  );
  await assert.rejects(
    openForward(adb.run, "R52W1ABC", 9222),
    /9222 is already forwarded/,
  );
  assert.deepEqual(adb.calls, ["(any) forward --list"]);
});

test("CDP forward: removed only after it was created", async () => {
  const failing = fakeAdb("", { failForward: true });
  await assert.rejects(openForward(failing.run, "R52W1ABC", 9222));
  assert.ok(
    !failing.calls.some((c) => c.includes("--remove")),
    "a forward that failed is not removed",
  );
  const adb = fakeAdb("");
  const remove = await openForward(adb.run, "R52W1ABC", 9222);
  assert.deepEqual(adb.calls, [
    "(any) forward --list",
    "R52W1ABC forward tcp:9222 localabstract:chrome_devtools_remote",
  ]);
  await remove();
  assert.equal(adb.calls.at(-1), "R52W1ABC forward --remove tcp:9222");
});

test("adb device list is parsed and daemon lines are ignored", () => {
  const text =
    "* daemon not running; starting now at tcp:5037\n* daemon started successfully\nList of devices attached\nR52W1ABC\tdevice usb:1-1 product:x model:SM_X200 device:y transport_id:3\n";
  assert.deepEqual(
    parseDevices(
      "List of devices attached\nR52W1ABC\tdevice usb:1-1 model:SM_X200\n",
    ).map((d) => [d.serial, d.state]),
    [["R52W1ABC", "device"]],
  );
  assert.equal(parseDevices(text).length, 1);
});

test("device choice: none, unauthorized, several and the happy path say what to do", () => {
  assert.throws(() => pickDevice([]), /No Android device is attached/);
  assert.throws(
    () => pickDevice([{ serial: "A", state: "unauthorized" }]),
    /Allow USB debugging/,
  );
  assert.throws(
    () =>
      pickDevice([
        { serial: "A", state: "device" },
        { serial: "B", state: "device" },
      ]),
    /--serial/,
  );
  assert.throws(
    () => pickDevice([{ serial: "A", state: "device" }], "Z"),
    /serial Z/,
  );
  assert.equal(
    pickDevice(
      [
        { serial: "A", state: "offline" },
        { serial: "B", state: "device" },
      ],
      "B",
    ).serial,
    "B",
  );
  assert.throws(
    () => pickDevice([{ serial: "A", state: "offline" }]),
    /offline/,
  );
});

test("without adb on PATH the script exits 2 and names the install command", () => {
  const result = spawnSync(process.execPath, [script, "--check"], {
    encoding: "utf8",
    env: { ...process.env, PATH: "/nonexistent" },
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /brew install --cask android-platform-tools/);
});
