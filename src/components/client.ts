/** Local component lifecycle API; authored files and released reference content are separate. */
export interface ComponentStatus {
  path: string;
  componentState: "draft" | "published";
  hasPublished: boolean;
  catalogRef?: string;
  revision: string;
  publishedAt: number | null;
}
export interface ComponentMatch extends ComponentStatus {
  title: string;
  suggestions: { name: string; label: string; score: number }[];
}
export interface ReplacementReview {
  component: string;
  source: string;
  publishedAt: number;
  files: {
    path: string;
    title: string;
    revision: string;
    kind: string;
    occurrences: {
      key: string;
      id: string;
      title: string;
      ref: string;
      blocked: string | null;
    }[];
  }[];
  problems: { path: string; error: string }[];
}
export async function componentRequest<T>(
  action: string,
  input?: object,
): Promise<T> {
  const response = await fetch(
    `/api/workspace/components/${action}`,
    input
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        }
      : { cache: "no-store" },
  );
  const body = await response.json();
  if (!response.ok)
    throw new Error(body.error ?? "The component service is unavailable.");
  return body as T;
}
export const componentStatus = (path: string) =>
  componentRequest<ComponentStatus>(`status?${new URLSearchParams({ path })}`);
export const replacementReview = (path: string) =>
  componentRequest<ReplacementReview>(
    `replacements?${new URLSearchParams({ path })}`,
  );
