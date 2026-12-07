/** What the person sees of an export while it runs, shared by the diagram's and a chart's. */
import { toast } from "@elabs-ai/components-ui";

export const EXPORTING = "Exporting…";

/** The toast of a failed export: what failed, then the reason the error gives. */
export function reportFailure(
  id: string | number,
  failed: string,
  error: unknown,
): void {
  toast.error(failed, {
    id,
    description: error instanceof Error ? error.message : undefined,
  });
}

/** One toast per export: "Exporting…" until `work` settles, then its result. */
export async function reported<T>(
  work: Promise<T>,
  failed: string,
  success: (result: T) => { message: string; description?: string },
): Promise<void> {
  const id = toast.loading(EXPORTING);
  try {
    const { message, description } = success(await work);
    toast.success(message, { id, description });
  } catch (error) {
    reportFailure(id, failed, error);
  }
}
