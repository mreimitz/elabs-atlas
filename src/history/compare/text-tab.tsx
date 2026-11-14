/**
 * DG-214: the Text tab: only the changed hunks, changed words marked, unchanged runs folded.
 */
import { HunkDiff } from "../../managed/yaml-diff";
import type { CompareHunk } from "./compare-data";

export const TEXT_LABELS = {
  label: (markdown: boolean) =>
    markdown ? "Markdown changes" : "YAML changes",
} as const;

export function TextTab({
  hunks,
  after,
  truncated,
  markdown,
  current,
}: {
  hunks: readonly CompareHunk[];
  /** The right-hand text, so folded runs can be shown. */
  after: string | null;
  truncated: boolean;
  markdown: boolean;
  /** The hunk J and K stopped on. */
  current: number;
}) {
  return (
    <div data-slot="compare-text" data-current-hunk={current}>
      <HunkDiff
        hunks={hunks}
        after={after}
        truncated={truncated}
        label={TEXT_LABELS.label(markdown)}
        language={markdown ? "markdown" : "yaml"}
        current={current}
      />
    </div>
  );
}
