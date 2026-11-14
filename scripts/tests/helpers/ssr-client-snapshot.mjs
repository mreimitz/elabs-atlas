// Static markup of the phone layout (DG-153 task 6): the design system's `useIsMobile` gives
// `useSyncExternalStore` a server snapshot that is always "not a phone" (it matches what a
// server rendered). A render test that sets `window.innerWidth` wants the client snapshot
// instead, so every snapshot is read from the client. Import right after `ssr-client-stores.mjs`
// and before anything else imports React, for the reason given there.
import { createRequire } from "node:module";

const React = createRequire(import.meta.url)("react");
React.useSyncExternalStore = (_subscribe, getSnapshot) => getSnapshot();
