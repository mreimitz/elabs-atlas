// DG-482 (owner decision 2026-12-01, "Filter in place"): one module graph for the test of the
// hits the Home library filter and the explorer's tree filter read from the search window's
// answer, and Home's own hook (`useHomeSearchHits`).
export {
  FIND_PAGE_LIMIT,
  findOptions,
  useFilterHits,
} from "../../../src/managed/full-text-search";
export { useHomeSearchHits } from "../../../src/home/browser-model";
export { createElement, act } from "react";
export { createRoot } from "react-dom/client";
