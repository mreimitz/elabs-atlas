// DG-157: the Media hook hands the server renderer an empty snapshot on purpose; a static render
// of the Media card needs the held listing. Import this straight after `ssr-client-stores.mjs`
// and before anything else imports React: it makes every store hook read its client snapshot.
import { createRequire } from "node:module";

const React = createRequire(import.meta.url)("react");
const patched = React.useSyncExternalStore;
React.useSyncExternalStore = (subscribe, getSnapshot) =>
  patched(subscribe, getSnapshot, getSnapshot);
