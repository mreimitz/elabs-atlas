/**
 * The contract versions the tests expect, derived instead of pinned (DG-597),
 * so a version bump edits the contract and its docs, not every test.
 *
 * - The hosted tool (MCP) contract: the version the MCP docs name in their
 *   "The hosted tool contract is now `X`" line, which every bump rewrites.
 *   The contract file, the server's constant and the docs must all agree.
 * - The API contract: its file states its own version; a test checks that it
 *   is a version and is not older than any API version the contract text or
 *   the MCP docs name.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) =>
  readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

const docs = read("docs/managed-mcp.md");
const nowLine = /^The hosted tool contract is now `(\d+\.\d+\.\d+)`;/m.exec(
  docs,
);
if (!nowLine)
  throw Error(
    "docs/managed-mcp.md has no line 'The hosted tool contract is now `X`;'",
  );

/** The hosted tool contract version the MCP docs name as current. */
export const DOCUMENTED_MCP_VERSION = nowLine[1];

const VERSION = /^\d+\.\d+\.\d+$/;

/** Compares two `major.minor.patch` versions: negative, zero or positive. */
export function compareVersions(a, b) {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < 3; i += 1)
    if (left[i] !== right[i]) return left[i] - right[i];
  return 0;
}

function newestApiVersionNamed() {
  const contract = JSON.parse(read("schema/managed-api.v1.json"));
  // The file's own version is the value under test; leave it out.
  delete contract.info.version;
  const named = [
    ...JSON.stringify(contract).matchAll(/\b(1\.\d+\.\d+)\b/g),
    ...docs.matchAll(/API contract (?:unchanged at )?(1\.\d+\.\d+)/g),
  ].map((match) => match[1]);
  return named.sort(compareVersions).at(-1);
}

/** The newest API contract version the contract text or the MCP docs name. */
export const NEWEST_NAMED_API_VERSION = newestApiVersionNamed();

/**
 * Asserts that `version` is the API contract's version: a version, and not
 * older than any API version the contract text or the MCP docs name.
 */
export function assertApiVersion(version) {
  assert.match(version, VERSION);
  assert.ok(
    compareVersions(version, NEWEST_NAMED_API_VERSION) >= 0,
    `API contract ${version} is older than ${NEWEST_NAMED_API_VERSION}, which the contract or docs/managed-mcp.md name`,
  );
}
