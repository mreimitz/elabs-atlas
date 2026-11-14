// One module graph for DG-284's search request test: the hook and the client seam it reads.
export {
  useHostedSearch,
  resetHostedSearch,
  SEARCH_DEBOUNCE_MS,
} from "../../../src/managed/full-text-search";
export { configureManaged } from "../../../src/managed/store";
export { createElement, act } from "react";
export { createRoot } from "react-dom/client";
