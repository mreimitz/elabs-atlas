import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { join } from "node:path";

const maxMarkerBytes = 128;

/** Ordinary local builds can contain private workspace data and must never be served. */
export async function requireManagedBuild(root) {
  let file;
  try {
    const path = join(root, ".atlas-managed-build.json");
    const before = await lstat(path);
    if (!before.isFile() || before.size < 1 || before.size > maxMarkerBytes)
      throw new Error("Invalid build marker.");
    file = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const stat = await file.stat();
    if (
      !stat.isFile() ||
      stat.dev !== before.dev ||
      stat.ino !== before.ino ||
      stat.size !== before.size
    )
      throw new Error("Invalid build marker.");
    const bytes = Buffer.alloc(maxMarkerBytes + 1);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    const after = await file.stat();
    if (
      bytesRead !== stat.size ||
      after.size !== stat.size ||
      after.mtimeMs !== stat.mtimeMs
    )
      throw new Error("Invalid build marker.");
    const marker = JSON.parse(bytes.subarray(0, bytesRead).toString("utf8"));
    if (
      marker === null ||
      Array.isArray(marker) ||
      typeof marker !== "object" ||
      Object.keys(marker).length !== 2 ||
      marker.version !== 1 ||
      marker.mode !== "managed"
    )
      throw new Error("Invalid build marker.");
  } catch {
    throw new Error("Managed build marker is unavailable or invalid.");
  } finally {
    await file?.close();
  }
}
