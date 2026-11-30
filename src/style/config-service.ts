import type { StyleIssue, WorkspaceStyleConfig } from "./types";

/**
 * The workspace style configuration the app draws with. DG-113: hosted Atlas has no workspace
 * `atlas.config.yaml`, so it is empty; the offline viewer swaps this module for its snapshot's
 * (`viewer/adapters/style-config.ts`, chosen by `scripts/build-viewer.mjs`).
 */
const NONE: WorkspaceStyleConfig = {};
export const currentStyleConfig = (): WorkspaceStyleConfig => NONE;
export const styleConfigVersion = () => 0;
export const styleConfigIssues = (): readonly StyleIssue[] => [];
export const onStyleConfigChange = (_listener: () => void) => () => {};
