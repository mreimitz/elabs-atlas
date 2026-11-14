/**
 * Semantic versions of published designs (DG-222 concept §5; DG-321, RS-27 concept §3.5). Pure:
 * no imports, no I/O, React free, and it never throws on user input. One source for the server
 * (server/managed/story-template.mjs re-exports `compareVersions`) and the theme resolver
 * (src/spec/theme-resolution.mjs), so a version means the same everywhere.
 *
 * Exports
 * - `parseVersion(text)` `{ numbers: [major, minor, patch], pre: string[] }`, or null when
 *   `text` is not a version.
 * - `compareVersions(a, b)` -1, 0 or 1 by semver precedence; null when either is not a version.
 * - `versionMajor(text)` the major number, or null.
 */

const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

/** The parts of a version, or null when `text` is not one. */
export function parseVersion(text) {
  const match = typeof text === "string" ? SEMVER.exec(text) : null;
  if (!match) return null;
  return {
    numbers: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] ? match[4].split(".") : [],
  };
}

/** -1, 0 or 1 by semver precedence; null when either is not a version. */
export function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++)
    if (x.numbers[i] !== y.numbers[i])
      return x.numbers[i] < y.numbers[i] ? -1 : 1;
  if (!x.pre.length || !y.pre.length)
    return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    if (x.pre[i] === undefined) return -1;
    if (y.pre[i] === undefined) return 1;
    if (x.pre[i] === y.pre[i]) continue;
    const xn = /^\d+$/.test(x.pre[i]);
    const yn = /^\d+$/.test(y.pre[i]);
    if (xn && yn) return Number(x.pre[i]) < Number(y.pre[i]) ? -1 : 1;
    if (xn !== yn) return xn ? -1 : 1;
    return x.pre[i] < y.pre[i] ? -1 : 1;
  }
  return 0;
}

/** The major number of a version, or null when `text` is not one. */
export function versionMajor(text) {
  return parseVersion(text)?.numbers[0] ?? null;
}
