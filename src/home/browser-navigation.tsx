/** Collection, folder and vendor navigation for the Home browser. */
import { useCatalog, useCatalogRoots } from "../catalog/catalog-service";
import { DESIGN_SHELF_LABELS, DESIGN_VENDOR } from "../catalog/design-shelf";
import { Fragment } from "react";
import {
  Breadcrumb,
  BreadcrumbEllipsis,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@elabs-ai/components-ui";
import { Boxes, FileBox, LayoutTemplate, Library } from "lucide-react";
import {
  browserActions,
  browserParams,
  browserStateStore,
  type BrowserCollection,
  type BrowserState,
} from "./browser-state";

/**
 * The sidebar's collection rows. Home itself is the `recent` collection (`DEFAULT_BROWSER_STATE`);
 * DG-127 removed its "Recent" row: the rail's Home link goes there, and an old Recent link
 * (`#home&collection=recent`) still opens Home.
 */
export const BROWSER_COLLECTIONS = [
  { id: "diagrams", label: "Diagrams", icon: FileBox },
  { id: "components", label: "Components", icon: Boxes },
  { id: "templates", label: "Templates", icon: LayoutTemplate },
  { id: "catalog", label: "Catalog", icon: Library },
] as const;

const LABELS = {
  navigation: "Library navigation",
  breadcrumbs: "Library breadcrumbs",
  ancestorMenu: "Show parent folders",
  home: "Home",
} as const;

type Destination = {
  collection: BrowserCollection;
  folder: string;
  vendor: string;
};

/** Browser navigation clears filters tied to the previous place and keeps layout local. */
export function browserNavigationState(
  state: BrowserState,
  destination: Destination,
): BrowserState {
  return {
    ...state,
    ...destination,
    query: "",
    catalogKind: "",
    tag: "",
    page: 1,
    sort: destination.collection === "recent" ? "recent" : "name",
  };
}

type Crumb = { label: string; href: string };

function LinkedCrumb({
  crumb,
  className,
}: {
  crumb: Crumb;
  className?: string;
}) {
  return (
    <BreadcrumbItem className={className}>
      <BreadcrumbLink href={crumb.href} className="block max-w-28 truncate">
        {crumb.label}
      </BreadcrumbLink>
    </BreadcrumbItem>
  );
}

function AncestorMenu({
  crumbs,
  className,
}: {
  crumbs: readonly Crumb[];
  className?: string;
}) {
  if (crumbs.length === 0) return null;
  return (
    <>
      <BreadcrumbSeparator className={className} />
      <BreadcrumbItem className={className}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={LABELS.ancestorMenu}
              className="focus-ring rounded-sm hover:text-foreground"
            >
              <BreadcrumbEllipsis className="size-7" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {crumbs.map((crumb) => (
              <DropdownMenuItem key={crumb.href} asChild>
                <a href={crumb.href} className="max-w-72 truncate">
                  {crumb.label}
                </a>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </BreadcrumbItem>
    </>
  );
}

/**
 * Go to a Home collection, as local Home's library links do: the browser state changes first,
 * so the page the new hash selects renders that collection at once.
 */
export function browseCollection(collection: BrowserCollection): void {
  const next = browserNavigationState(browserStateStore.get(), {
    collection,
    folder: "",
    vendor: "",
  });
  browserActions.patch(next);
  window.location.hash = `#home${browserParams(next)}`;
}

/**
 * Home (the `recent` collection; hosted mode's landing is `ManagedHome`, DG-56) is "Home" alone
 * (DG-127: there is no Recent collection any more). The collection pages are local mode's
 * (DG-111 step 2) and keep their full trail.
 */
export function BrowserBreadcrumb({ state }: { state: BrowserState }) {
  if (state.collection === "recent")
    return (
      <Breadcrumb aria-label={LABELS.breadcrumbs} className="min-w-0">
        <BreadcrumbList className="min-w-0 flex-nowrap">
          <BreadcrumbItem className="min-w-0">
            <BreadcrumbPage className="block truncate text-body">
              {LABELS.home}
            </BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
    );
  return <LocalBrowserBreadcrumb state={state} />;
}

function LocalBrowserBreadcrumb({ state }: { state: BrowserState }) {
  const { folders: catalogFolders, labels: catalogLabels } = useCatalog();
  const catalogRoots = useCatalogRoots();
  const collection =
    BROWSER_COLLECTIONS.find(({ id }) => id === state.collection) ??
    BROWSER_COLLECTIONS[0];
  const destinations: { label: string; destination: Destination }[] = [
    {
      label: "Home",
      destination: { collection: "recent", folder: "", vendor: "" },
    },
    {
      label: collection.label,
      destination: { collection: state.collection, folder: "", vendor: "" },
    },
  ];
  if (state.collection === "catalog" && state.vendor) {
    const group = catalogRoots.find(
      (root) => root.group && root.vendors.includes(state.vendor),
    );
    if (group)
      destinations.push({
        label: group.label,
        destination: { collection: "catalog", folder: "", vendor: group.id },
      });
    destinations.push({
      label:
        state.vendor === DESIGN_VENDOR
          ? DESIGN_SHELF_LABELS.title
          : (catalogRoots.find((root) => root.id === state.vendor)?.label ??
            catalogLabels[state.vendor] ??
            state.vendor),
      destination: { collection: "catalog", folder: "", vendor: state.vendor },
    });
  }
  if (state.folder) {
    const parts = state.folder.split("/").filter(Boolean);
    const base = state.collection === "diagrams" ? 0 : 1;
    for (let index = base; index < parts.length; index++) {
      destinations.push({
        label:
          (state.collection === "catalog"
            ? catalogFolders[parts.slice(0, index + 1).join("/")]
            : undefined) ??
          parts[index] ??
          "",
        destination: {
          collection: state.collection,
          folder: parts.slice(0, index + 1).join("/"),
          vendor: state.collection === "catalog" ? state.vendor : "",
        },
      });
    }
  }

  const crumbs = destinations.map(({ label, destination }) => ({
    label,
    href: `#home${browserParams(browserNavigationState(state, destination))}`,
  }));
  const current = crumbs.at(-1)!;
  const middle = crumbs.slice(1, -1);
  const parent = middle.at(-1);

  return (
    <Breadcrumb aria-label={LABELS.breadcrumbs} className="min-w-0">
      <BreadcrumbList className="min-w-0 flex-nowrap">
        <LinkedCrumb crumb={crumbs[0]!} className="shrink-0" />
        <AncestorMenu crumbs={middle} className="shrink-0 sm:hidden" />
        <AncestorMenu
          crumbs={middle.slice(0, -1)}
          className="hidden shrink-0 sm:inline-flex"
        />
        {parent ? (
          <Fragment>
            <BreadcrumbSeparator className="hidden shrink-0 sm:inline-flex" />
            <LinkedCrumb
              crumb={parent}
              className="hidden shrink-0 sm:inline-flex"
            />
          </Fragment>
        ) : null}
        <BreadcrumbSeparator className="shrink-0" />
        <BreadcrumbItem className="min-w-0 flex-1 overflow-hidden">
          <BreadcrumbPage className="block min-w-0 max-w-full truncate text-body">
            {current.label}
          </BreadcrumbPage>
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  );
}
