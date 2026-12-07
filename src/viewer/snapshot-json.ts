/** The most a published page holds as data, in characters of its JSON. */
export const MAX_SNAPSHOT_BYTES = 12_000_000;

/** JSON that can stand inside a `<script>` element: nothing in it can end the element. */
export function safeSnapshotJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
