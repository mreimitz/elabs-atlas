// Static markup of the whole shell (DG-153): most of Atlas's stores are client-only and give
// `useSyncExternalStore` no server snapshot, which the server renderer refuses. For a render
// test the client snapshot is the right one. Import this before anything else imports React:
// the patched export is what every later import of "react" sees.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const React = require("react");
const original = React.useSyncExternalStore;
React.useSyncExternalStore = (subscribe, getSnapshot, getServerSnapshot) =>
  original(subscribe, getSnapshot, getServerSnapshot ?? getSnapshot);
