/**
 * DG-141 step 4: the stored zip writer (src/io/zip.ts). CRC-32 against known
 * vectors, and archives opened by real zip readers (Python's `zipfile` and,
 * when present, `unzip -t`) with every entry compared byte for byte; the
 * UTF-8 name flag, the DOS time, and the refused names and limits.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: zip } = await runnerImport(`${root}src/io/zip.ts`, {
  root,
  configFile: false,
  logLevel: "error",
});
const {
  crc32,
  dosDateTime,
  zipBlob,
  zipBytes,
  ZipLimitError,
  ZipNameError,
  ZIP_MAX_ENTRIES,
} = zip;

const bytes = (text) => new TextEncoder().encode(text);

/** Which real readers this machine has. */
function has(command, args) {
  try {
    execFileSync(command, args, { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
const PYTHON = has("python3", ["-I", "-c", "import zipfile"]);
const UNZIP = has("unzip", ["-v"]);

const READ_SCRIPT = `
import base64, json, sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as archive:
    bad = archive.testzip()
    out = {"bad": bad, "entries": []}
    for info in archive.infolist():
        out["entries"].append({
            "name": info.filename,
            "data": base64.b64encode(archive.read(info)).decode("ascii"),
            "crc": info.CRC,
            "method": info.compress_type,
            "utf8": bool(info.flag_bits & 0x800),
            "date": list(info.date_time),
        })
print(json.dumps(out))
`;

/** The archive as a real reader sees it; null when no reader exists. */
function readArchive(archive, { unzip = UNZIP } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "atlas-zip-"));
  try {
    const path = join(dir, "test.zip");
    writeFileSync(path, archive);
    const result = { python: null, unzip: null };
    if (PYTHON)
      result.python = JSON.parse(
        execFileSync("python3", ["-I", "-c", READ_SCRIPT, path], {
          encoding: "utf8",
        }),
      );
    if (unzip)
      result.unzip = execFileSync("unzip", ["-t", path], { encoding: "utf8" });
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("CRC-32 matches the known vectors", () => {
  assert.equal(crc32(new Uint8Array()), 0);
  assert.equal(crc32(bytes("123456789")), 0xcbf43926);
  assert.equal(
    crc32(bytes("The quick brown fox jumps over the lazy dog")),
    0x414fa339,
  );
  // A binary vector: every byte value once, 0x00..0xff.
  const all = Uint8Array.from({ length: 256 }, (_, i) => i);
  assert.equal(crc32(all), 0x29058c73);
  assert.equal(crc32(new Uint8Array(32)), 0x190a55ad);
});

test("DOS date and time come from the date passed, clamped to the DOS range", () => {
  const { time, date } = dosDateTime(new Date(2026, 9, 17, 13, 45, 31));
  assert.equal(date >> 9, 2026 - 1980);
  assert.equal((date >> 5) & 0xf, 10);
  assert.equal(date & 0x1f, 17);
  assert.equal(time >> 11, 13);
  assert.equal((time >> 5) & 0x3f, 45);
  assert.equal((time & 0x1f) * 2, 30);
  assert.deepEqual(dosDateTime(new Date(1970, 0, 1)), {
    time: 0,
    date: (1 << 5) | 1,
  });
  assert.equal(dosDateTime(new Date(2200, 0, 1)).date >> 9, 127);
  assert.deepEqual(dosDateTime(new Date(Number.NaN)), {
    time: 0,
    date: (1 << 5) | 1,
  });
});

test("a real zip reader opens the archive and reads every entry byte for byte", async (t) => {
  if (!PYTHON && !UNZIP) {
    t.skip("No zip reader on this machine: neither python3 nor unzip runs.");
    return;
  }
  const binary = Uint8Array.from(
    { length: 70_000 },
    (_, i) => (i * 31 + 7) & 0xff,
  );
  const entries = [
    { name: "report.md", data: "# Report\n\nHello, zip.\n" },
    { name: "figures/1-shop.png", data: binary },
    {
      name: "figures/1-shop.svg",
      data: '<svg xmlns="http://www.w3.org/2000/svg"/>',
    },
    { name: "images/1-café-ünïcødé.webp", data: new Uint8Array([1, 2, 3]) },
    { name: "empty.txt", data: "" },
  ];
  const date = new Date(2026, 9, 17, 9, 30, 10);
  const archive = zipBytes(entries, { date });
  // The Blob holds the same bytes.
  const blob = zipBlob(entries, { date });
  assert.equal(blob.type, "application/zip");
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), archive);
  const seen = readArchive(archive);
  if (seen.unzip !== null)
    assert.match(seen.unzip, /No errors detected/, seen.unzip);
  if (seen.python === null) {
    t.diagnostic("python3 is missing: contents checked by unzip -t only.");
    return;
  }
  assert.equal(seen.python.bad, null);
  assert.deepEqual(
    seen.python.entries.map((entry) => entry.name),
    entries.map((entry) => entry.name),
  );
  for (const [i, entry] of seen.python.entries.entries()) {
    const expected =
      typeof entries[i].data === "string"
        ? bytes(entries[i].data)
        : entries[i].data;
    assert.deepEqual(
      new Uint8Array(Buffer.from(entry.data, "base64")),
      expected,
    );
    assert.equal(entry.crc, crc32(expected));
    assert.equal(entry.method, 0, "stored, not compressed");
    assert.deepEqual(entry.date, [2026, 10, 17, 9, 30, 10]);
    assert.equal(entry.utf8, /[^\x20-\x7e]/.test(entries[i].name));
  }
});

test("an empty archive is a valid end record", (t) => {
  const archive = zipBytes([], { date: new Date(2026, 0, 1) });
  assert.equal(archive.length, 22);
  if (!PYTHON) {
    t.skip("python3 is missing.");
    return;
  }
  // `unzip -t` reports an empty archive as an error by design: Python only.
  assert.deepEqual(readArchive(archive, { unzip: false }).python, {
    bad: null,
    entries: [],
  });
});

test("unsafe or repeated names are refused", () => {
  const date = new Date(2026, 0, 1);
  for (const name of [
    "",
    "/etc/passwd",
    "../up.md",
    "a/../../b.md",
    "a//b.md",
    "./a.md",
    "folder\\file.md",
    "C:evil.md",
    "c:/windows/a.md",
    "report.md:hidden",
    "images/a:b.png",
    "nul\u0000.md",
    "line\nbreak.md",
    "dir/",
  ])
    assert.throws(
      () => zipBytes([{ name, data: "x" }], { date }),
      ZipNameError,
      JSON.stringify(name),
    );
  assert.throws(
    () =>
      zipBytes(
        [
          { name: "Report.md", data: "a" },
          { name: "report.md", data: "b" },
        ],
        { date },
      ),
    ZipNameError,
  );
});

test("more entries than a zip without ZIP64 holds is refused", () => {
  // 0xffff in the end record is the ZIP64 sentinel, never a count.
  assert.equal(ZIP_MAX_ENTRIES, 0xfffe);
  const entries = Array.from({ length: ZIP_MAX_ENTRIES + 1 }, (_, i) => ({
    name: `f${i}`,
    data: "",
  }));
  assert.throws(
    () => zipBytes(entries, { date: new Date(2026, 0, 1) }),
    ZipLimitError,
  );
  // Exactly the limit is still written.
  const archive = zipBytes(entries.slice(0, ZIP_MAX_ENTRIES), {
    date: new Date(2026, 0, 1),
  });
  const view = new DataView(archive.buffer, archive.length - 22);
  assert.equal(view.getUint16(10, true), ZIP_MAX_ENTRIES);
});

test("a file of 4 GiB or more is refused without allocating it", () => {
  // A stand-in whose length says 4 GiB: the size check comes before any read.
  const huge = new Uint8Array(1);
  Object.defineProperty(huge, "length", { value: 0xffffffff });
  assert.throws(
    () => zipBytes([{ name: "big.bin", data: huge }], { date: new Date() }),
    ZipLimitError,
  );
});
