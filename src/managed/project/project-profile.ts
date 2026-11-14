/**
 * DG-260: what the text workspace draws a `project` document with (`profile-area.ts`): the
 * project page, loaded on first use so the document page's bundle stays as it was.
 */
import { lazy } from "react";
import type { ProfileWorkspace } from "../profile/profile-area";

export const PROJECT_PROFILE: ProfileWorkspace = Object.freeze({
  Page: lazy(() => import("./project-page")),
  sourceLabel: "Project file (YAML)",
});
