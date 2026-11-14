/**
 * DG-214: opens the compare review from the address (`#m/doc/<id>&compare=<from>..<to>`).
 * Closing removes the parameter; swap rewrites it in place (no new Back step).
 */
import { navigate, useRoute } from "../../routes/use-hash";
import { managedPath } from "../../state/managed-path";
import { CompareReview, type CompareReviewProps } from "./compare-review";

export function CompareRouteHost({
  document,
  etag,
  canRestore,
  onRestored,
}: Pick<
  CompareReviewProps,
  "document" | "etag" | "canRestore" | "onRestored"
>) {
  const route = useRoute();
  const pair =
    route.kind === "doc" && route.path === managedPath(document.id)
      ? (route.compare ?? null)
      : null;
  if (route.kind !== "doc") return null;
  return (
    <CompareReview
      open={pair !== null}
      document={document}
      etag={etag}
      canRestore={canRestore}
      pair={pair}
      onOpenChange={(next) => {
        if (next) return;
        const { compare: _gone, ...rest } = route;
        navigate(rest, { replace: true });
      }}
      onPairChange={(next) =>
        navigate({ ...route, compare: next }, { replace: true })
      }
      onRestored={onRestored}
    />
  );
}
