/**
 * The two versions of the corporate story design that the version cases compare (DG-228), derived
 * from the neutral 1.1.2 sample (corporate-sample-1.1.2.mjs) exactly as the organization pack's
 * own fixture derives them from its frozen text, so the generic cases in scripts/tests/ run under
 * every pack:
 *
 * - `corporateAt100`: the 1.1.0 text with its version line set back to 1.0.0.
 * - `corporateTest110`: a test 1.1.0 whose cover title region starts 40 px lower and keeps its
 *   bottom edge (y 285 h 364 to y 325 h 324).
 *
 * Both throw when the sample no longer has the version, patch comment or cover title line they
 * need.
 */
import { CORPORATE_1_1_2 } from "./corporate-sample-1.1.2.mjs";

const SHIPPED_TITLE =
  "title: { type: inline, required: true, max: 70, lines: 3, at: { x: 71, y: 285, w: 889, h: 364 } }";
const MOVED_TITLE =
  "title: { type: inline, required: true, max: 70, lines: 3, at: { x: 71, y: 325, w: 889, h: 324 } }";

const SHIPPED_HEAD = "version: 1.1.2\ntheme: corporate\n";
const PATCH_COMMENT =
  "# 1.1.2 (DG-323): the patch that moves it to Design › Story designs; a hosted server seeds it\n" +
  "# there, and one seeded before gets its document moved there (history kept) and this text\n" +
  "# appended once. Same layouts, roles and values as 1.1.1.\n";

/** The 1.1.0 text, from the 1.1.2 sample (DG-323, DG-340). */
function shipped110() {
  const shippedText = CORPORATE_1_1_2;
  if (
    shippedText.split(SHIPPED_HEAD).length !== 2 ||
    shippedText.split(PATCH_COMMENT).length !== 2 ||
    shippedText.split(SHIPPED_TITLE).length !== 2
  )
    throw new Error(
      "The corporate version fixtures no longer apply to the shipped template.",
    );
  return shippedText
    .replace(PATCH_COMMENT, "")
    .replace(SHIPPED_HEAD, "version: 1.1.0\n");
}

/** The corporate template's real 1.0.0 text. */
export function corporateAt100() {
  return shipped110().replace(
    /^version: 1\.1\.0$/m,
    "version: 1.0.0",
  );
}

/** A test 1.1.0 of the corporate template whose cover title region moved. */
export function corporateTest110() {
  return shipped110().replace(SHIPPED_TITLE, MOVED_TITLE);
}
