/**
 * A version as a person reads it: `1.4.0` is "1.4"; `1.4.2` stays whole. Small, for the eager
 * graph. Plain JavaScript (types in short-version.d.mts) so design-model.ts still loads in Node's
 * own test runner, which resolves no extensionless import.
 */
export function shortVersion(version) {
  return /^(\d+\.\d+)\.0$/.exec(version)?.[1] ?? version;
}
