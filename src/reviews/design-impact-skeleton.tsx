/** DG-326: the impact report's loading state, in its final shape: no spinner over content. */
import { Skeleton } from "@elabs-ai/components-ui";
import { DESIGN_IMPACT_LABELS } from "./design-impact-model";

export function DesignImpactSkeleton() {
  return (
    <div
      data-slot="design-impact-loading"
      role="status"
      aria-label={DESIGN_IMPACT_LABELS.loading}
      className="flex min-w-0 flex-col gap-4"
    >
      <div className="flex flex-col gap-2">
        <Skeleton className="h-5 w-3/4 max-w-96" />
        <Skeleton className="h-4 w-full max-w-[32rem]" />
      </div>
      <div className="grid grid-cols-6 gap-2 [&>*]:col-span-2 [&>*:nth-child(n+4)]:col-span-3">
        {[0, 1, 2, 3, 4].map((tile) => (
          <Skeleton key={tile} className="h-19 rounded-md" />
        ))}
      </div>
      <Skeleton className="h-12 rounded-md" />
      <div className="flex flex-col gap-2 rounded-md border border-border p-3">
        <Skeleton className="h-4 w-1/2 max-w-64" />
        <div className="grid grid-cols-2 gap-2">
          {[0, 1, 2, 3].map((picture) => (
            <Skeleton key={picture} className="aspect-video rounded-sm" />
          ))}
        </div>
      </div>
    </div>
  );
}
