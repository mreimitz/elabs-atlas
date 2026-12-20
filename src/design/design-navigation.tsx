/** Published designs in the ordinary library tree; navigation never opens document tabs. */
import { useEffect, useRef, useState } from "react";
import { Palette } from "lucide-react";
import {
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from "@elabs-ai/components-ui";
import { toHash, useRoute } from "../routes/use-hash";
import { managedClient } from "../managed/store";
import { isManagedApiError, type ManagedClient } from "../managed/client";
import { useReviews } from "../reviews/reviews-store";
import {
  followNavigation,
  type NavigationFreshness,
} from "../managed/navigation-freshness";
import { tabChangeStream } from "../managed/tab-change-stream";
import { useManagedSession } from "../managed/session";
import type { DesignSystemName } from "../managed/guards";

/**
 * Listing only: the tree needs no colours, health or usage, just each system's name. DG-619: so
 * it reads the names-only list, which counts no usage; the full list counts every system's usage
 * over all readable content, and the sidebar read it whenever its Design branch was open, on
 * every page and again on each re-read.
 */
export async function loadDesignNavigation(
  client: Pick<ManagedClient, "getDesignSystemNames">,
  signal?: AbortSignal,
): Promise<DesignSystemName[]> {
  try {
    return (await client.getDesignSystemNames(signal)).systems;
  } catch (error) {
    if (isManagedApiError(error) && error.status === 404) return [];
    throw error;
  }
}

export function DesignNavigation({ open }: { open: boolean }) {
  const route = useRoute();
  const here =
    route.kind === "managed" && route.view === "design" ? route : null;
  const { isMobile, setOpenMobile } = useSidebar();
  const subject = useManagedSession()?.subject.id;
  const [loaded, setLoaded] = useState<{
    subject: string | undefined;
    systems: DesignSystemName[];
  } | null>(null);
  const systems =
    loaded?.subject === subject ? (loaded?.systems ?? null) : null;
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setFailed(false);
    loadDesignNavigation(managedClient(), controller.signal).then(
      (next) => {
        if (!controller.signal.aborted) setLoaded({ subject, systems: next });
      },
      () => {
        if (!controller.signal.aborted) setFailed(true);
      },
    );
    return () => controller.abort();
  }, [open, subject, attempt]);
  const freshness = useRef<NavigationFreshness | null>(null);
  useEffect(() => {
    if (!open) return;
    const follow = followNavigation({
      feed: tabChangeStream,
      revalidate: () => setAttempt((value) => value + 1),
    });
    freshness.current = follow;
    return () => {
      follow.stop();
      freshness.current = null;
    };
  }, [open]);
  const page = toHash(route);
  const previousPage = useRef(page);
  useEffect(() => {
    if (previousPage.current !== page) freshness.current?.routeChanged();
    previousPage.current = page;
  }, [page]);
  const reviewing = useReviews((state) => state.open);
  const wasReviewing = useRef(reviewing);
  useEffect(() => {
    if (wasReviewing.current && !reviewing) setAttempt((value) => value + 1);
    wasReviewing.current = reviewing;
  }, [reviewing]);
  const closeSidebar = () => {
    if (isMobile) setOpenMobile(false);
  };
  return (
    <SidebarMenuSub className="me-0 pe-0" data-design-navigation="">
      {!systems && !failed ? (
        <SidebarMenuSubItem>
          <span
            className="block px-2 py-1 text-meta text-muted-foreground"
            role="status"
          >
            Loading…
          </span>
        </SidebarMenuSubItem>
      ) : null}
      {(systems ?? []).map((system) => {
        const active = here?.system === system.id;
        const label =
          system.id === "base" ? `${system.label} (built in)` : system.label;
        return (
          <SidebarMenuSubItem key={system.id}>
            <SidebarMenuSubButton asChild isActive={active}>
              <a
                href={toHash({
                  kind: "managed",
                  view: "design",
                  system: system.id,
                })}
                aria-current={active && !here?.page ? "page" : undefined}
                onClick={closeSidebar}
                title={label}
                data-design-system-entry={system.id}
              >
                <Palette aria-hidden="true" />
                <span className="truncate">{label}</span>
              </a>
            </SidebarMenuSubButton>
          </SidebarMenuSubItem>
        );
      })}
      {failed ? (
        <SidebarMenuSubItem>
          <div
            role="alert"
            className="px-2 py-1 text-meta text-muted-foreground"
          >
            Designs did not load.{" "}
            <button
              type="button"
              className="focus-ring underline"
              onClick={() => setAttempt((value) => value + 1)}
            >
              Retry
            </button>
          </div>
        </SidebarMenuSubItem>
      ) : null}
    </SidebarMenuSub>
  );
}
