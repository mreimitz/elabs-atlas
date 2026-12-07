import type { DocumentKind } from "../managed/guards";
import manifest from "./recipes.json";

export type Showcase = "decision" | "system" | "project";

export interface GuidePreview {
  file: string;
  name: string;
  alt: string;
  reference: boolean;
}

export interface GuideExample {
  id: string;
  group: Showcase;
  kind: DocumentKind;
  kindLabel: string;
  title: string;
  description: string;
  prompt: string;
  previews: GuidePreview[];
  detour?: GuidePreview;
}

export const GUIDE_EXAMPLES = manifest as [GuideExample, ...GuideExample[]];
export const GUIDE_SHOWCASES = [
  { id: "decision", label: "Make a decision", lead: "rail" },
  { id: "system", label: "Explain a system", lead: "orbit-architecture" },
  { id: "project", label: "Hand off a project", lead: "repair-project" },
] as const;

export function guideExample(id: string | undefined): GuideExample {
  return (
    GUIDE_EXAMPLES.find((example) => example.id === id) ?? GUIDE_EXAMPLES[0]
  );
}

const media = import.meta.glob<string>("./media/*.jpg", {
  query: "?url",
  import: "default",
  eager: true,
});

export function guidePreviewUrl({ file }: GuidePreview): string {
  const url = media[`./media/${file}`];
  if (!url) throw new Error(`Missing How to build media: ${file}`);
  return url;
}
