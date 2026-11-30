/** Published designs in the ordinary library tree; navigation never opens document tabs. */
import { useEffect, useRef, useState } from "react";
import { FileText, Images, Palette, Presentation } from "lucide-react";
import {
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from "@elabs-ai/components-ui";
import { CollectionBranch } from "../shell/collection-branch";
import { toHash, useRoute, type DesignSection } from "../routes/use-hash";
import { managedClient } from "../managed/store";
import { isManagedApiError, type ManagedClient } from "../managed/client";
import { useReviews } from "../reviews/reviews-store";
import {
  followNavigation,
  type NavigationFreshness,
} from "../managed/navigation-freshness";
import { tabChangeStream } from "../managed/tab-change-stream";
import { useManagedSession } from "../managed/session";
import type { PublishedDocumentItem } from "../managed/guards";

const SECTIONS = [
  {
    section: "themes",
    label: "Themes",
    Icon: Palette,
    slot: "design-themes",
    kind: "theme",
  },
  {
    section: "artwork",
    label: "Artwork",
    Icon: Images,
    slot: null,
    kind: null,
  },
  {
    section: "stories",
    label: "Story designs",
    Icon: Presentation,
    slot: "design-stories",
    kind: "story-template",
  },
  {
    section: "documents",
    label: "Document designs",
    Icon: FileText,
    slot: "design-documents",
    kind: "document-design",
  },
] as const;

type Entries = Partial<Record<DesignSection, PublishedDocumentItem[]>>;

/** Listing only: the tree needs no YAML, preview, versions or private drafts. */
export async function loadDesignNavigation(
  client: ManagedClient,
  signal?: AbortSignal,
): Promise<Entries> {
  let area;
  try {
    area = (await client.getDesignArea({ limit: 100, signal })).value;
  } catch (error) {
    if (isManagedApiError(error) && error.status === 404) return {};
    throw error;
  }
  const entries: Entries = {};
  await Promise.all(
    SECTIONS.map(async ({ section, slot, kind }) => {
      if (!slot) return;
      const folder = area.children.items.find(
        (candidate) => candidate.slot === slot,
      );
      if (!folder) return;
      const items: PublishedDocumentItem[] = [];
      let cursor: string | undefined;
      do {
        const page = await client.listLibrary({
          folderId: folder.id,
          limit: 100,
          cursor,
          signal,
        });
        items.push(...page.items.filter((item) => item.kind === kind));
        cursor = page.nextCursor ?? undefined;
      } while (cursor && !signal?.aborted);
      entries[section] = items;
    }),
  );
  return entries;
}

export function DesignNavigation({ open }: { open: boolean }) {
  const route = useRoute();
  const here =
    route.kind === "managed" && route.view === "design" ? route : null;
  const { isMobile, setOpenMobile } = useSidebar();
  const subject = useManagedSession()?.subject.id;
  const [loaded, setLoaded] = useState<{
    subject: string | undefined;
    entries: Entries;
  } | null>(null);
  const entries =
    loaded?.subject === subject ? (loaded?.entries ?? null) : null;
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [closed, setClosed] = useState<ReadonlySet<DesignSection>>(new Set());
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setFailed(false);
    loadDesignNavigation(managedClient(), controller.signal).then(
      (next) => {
        if (!controller.signal.aborted) setLoaded({ subject, entries: next });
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
  useEffect(() => {
    if (here?.section)
      setClosed((previous) => {
        const next = new Set(previous);
        next.delete(here.section!);
        return next;
      });
  }, [here?.section, here?.id]);
  const closeSidebar = () => {
    if (isMobile) setOpenMobile(false);
  };
  return (
    <SidebarMenuSub className="me-0 pe-0" data-design-navigation="">
      {SECTIONS.map(({ section, label, Icon, slot }) => {
        const items = entries?.[section] ?? [];
        return (
          <CollectionBranch
            key={section}
            label={label}
            icon={<Icon aria-hidden="true" />}
            labelId={`managed-design-${section}`}
            href={toHash({ kind: "managed", view: "design", section })}
            active={here?.section === section && !here.id}
            open={!closed.has(section)}
            onToggle={(expanded) =>
              setClosed((previous) => {
                const next = new Set(previous);
                if (expanded) next.delete(section);
                else next.add(section);
                return next;
              })
            }
            onNavigate={closeSidebar}
          >
            {slot && (items.length > 0 || (!entries && !failed)) ? (
              <SidebarMenuSub className="me-0 pe-0">
                {!entries ? (
                  <SidebarMenuSubItem>
                    <span
                      className="block px-2 py-1 text-meta text-muted-foreground"
                      role="status"
                    >
                      Loading…
                    </span>
                  </SidebarMenuSubItem>
                ) : (
                  items.map((item) => {
                    const active =
                      here?.section === section && here.id === item.id;
                    return (
                      <SidebarMenuSubItem key={item.id}>
                        <SidebarMenuSubButton asChild isActive={active}>
                          <a
                            href={toHash({
                              kind: "managed",
                              view: "design",
                              section,
                              id: item.id,
                            })}
                            aria-current={active ? "page" : undefined}
                            onClick={closeSidebar}
                            title={item.title}
                            data-design-entry={item.id}
                          >
                            <span className="truncate">{item.title}</span>
                          </a>
                        </SidebarMenuSubButton>
                      </SidebarMenuSubItem>
                    );
                  })
                )}
              </SidebarMenuSub>
            ) : null}
          </CollectionBranch>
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
