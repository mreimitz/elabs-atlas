import type { ArchIssue } from "../spec/dialect/issues";

export interface ResolvedStoryStep {
  id: string;
  title: string;
  text?: string;
  /** Authored ownership/participant labels kept visible while the camera follows detail. */
  context?: { label: string; items: string[] }[];
  duration: number;
  camera: "fit" | "follow";
  nodeIds: string[];
  edgeIds: string[];
  /**
   * DG-173: elementId to part ids from `<element>.<part>` targets, in written order. Absent when
   * the step names no part. The element is also in `nodeIds`, so camera and dimming are unchanged.
   */
  parts?: Record<string, string[]>;
  callouts: { at: string; text: string }[];
  /** Flow targets in written order; reverse follows a back arrow from target to source. */
  follow: { edgeId: string; reverse: boolean }[];
}
export interface ResolvedStory {
  explicit: boolean;
  steps: ResolvedStoryStep[];
  issues: ArchIssue[];
}
