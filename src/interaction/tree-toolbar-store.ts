import { useEffect, useSyncExternalStore } from "react";
import { useRoute } from "../routes/use-hash";
import { createStore } from "../state/create-store";
import type { TreeBranchActions } from "./tree-branches";

type Scope = "root" | "drill";
const store = createStore<Record<Scope, TreeBranchActions | null>>({
  root: null,
  drill: null,
});

/** Bridge canvas-owned reader state to the shared document toolbar. */
export function useRegisterTreeToolbar(
  scope: Scope,
  actions: TreeBranchActions | null,
) {
  useEffect(() => {
    store.set({ [scope]: actions });
    return () => {
      if (store.get()[scope] === actions) store.set({ [scope]: null });
    };
  }, [scope, actions]);
}

export function useToolbarTreeBranches() {
  const route = useRoute();
  const scope = route.kind === "doc" && route.into?.length ? "drill" : "root";
  return useSyncExternalStore(store.subscribe, () => store.get()[scope]);
}
