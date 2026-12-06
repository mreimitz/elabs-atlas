/**
 * DG-532 study: the development-only flag for the whiteboard editor study. It combines the two
 * existing dev-only patterns: `import.meta.env.DEV` (the `#dev/...` pages in `app.tsx`, dropped
 * from a production build and so from the managed image) and a review query flag
 * (`?composite-mock` in `fixtures/composite-mock.ts`). Open any hosted document with `?wb-study`
 * in the page URL under `pnpm dev`; the study surface then replaces that document's canvas and
 * inspector. Without the query flag, or in a production build, nothing changes.
 *
 * Other query parameters of the study, read inline where they are used (so those modules still
 * load in Node's tests without this file): `?wb-study=<board>` picks the board (`wb-small` by
 * default, `representative-v2`, `stress-v2`; `sample-board.ts`), and `&wb-plant=<name>` plants a
 * regression for the timing harness to catch (`busy100` in `marks.ts`, `snap-offset` in
 * `snap.ts`). Plants exist only in development builds: each read is guarded by
 * `import.meta.env.DEV`, which a production build replaces with `false`.
 *
 * Callers must keep the `import.meta.env.DEV &&` test inline at the dynamic import, so the
 * bundler drops the study modules from production builds.
 */

/** The page-URL query flag that turns the study on (development builds only). */
export const WB_STUDY_PARAM = "wb-study";

/** The query flag is present; the caller also checks `import.meta.env.DEV`. */
export function whiteboardStudyRequested(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).has(WB_STUDY_PARAM);
}
