// DG-223c: the presentation fixtures the measured lint stage's browser runner
// (scripts/tests/presentation-measured-browser.mjs) renders and checks. One list, read by the
// runner and by the fixture unit test (presentation-fixtures.test.mjs), which fails when an
// expected.json entry with `stage: "measured"` names a fixture this list leaves out.
//
// The three measured fixtures report exactly their codes; the others are controls that must
// report no measured diagnostic at all: the clean minimal deck, the two accepted-edge fixtures
// and the pilot deck (every slide, hidden ones included, at every beat).
import { hasTestFixture } from "./dialect-fixtures.mjs";

export const MEASURED_RUNNER_FIXTURES = [
  "lint/L-201-overflow.md",
  "lint/L-202-off-canvas.md",
  "lint/L-203-overlapping-boxes.md",
  "lint/valid-minimal.md",
  "lint/L-009-gap-accepted.md",
  "lint/L-010-shared-across-slides.md",
  // The pilot is the organization's own deck, a fixture of the active pack's checks: it is a
  // control only where that pack ships it.
  ...(hasTestFixture("tests/fixtures/presentations/pilot-ai-analysis.md")
    ? ["pilot-ai-analysis.md"]
    : []),
];
