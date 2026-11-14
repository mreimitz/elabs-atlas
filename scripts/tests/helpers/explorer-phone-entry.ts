// One module graph for the explorer phone tests (DG-153 task 6): the shell the tests render,
// the explorer's stores, the shortcut list and the browser's background-menu handlers.
export {
  explorerActions,
  explorerStore,
} from "../../../src/explorer/explorer-store";
export { phoneSheetHandoff } from "../../../src/explorer/explorer";
export { backgroundMenuHandlers } from "../../../src/explorer/explorer-browser";
export { DiagramShell } from "../../../src/shell/diagram-shell";
export { StaticExplorer } from "./static-explorer";
export { HOME_TAB, modeStore } from "../../../src/shell/mode-store";
export { SHORTCUTS } from "../../../src/shell/keymap";
export { SHORTCUT_GROUPS } from "../../../src/settings/settings-sheet";
export { configureManaged, managedNavStore } from "../../../src/managed/store";
export { GateSessionProvider } from "../../../src/shell/sign-in-screen";
export { ThemeProvider } from "@elabs-ai/components-tokens";
