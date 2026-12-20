/**
 * DG-585: the table's views as tabs. A tab only changes which view the grid shows; changing a
 * view's filter, sort or grouping is a later slice.
 */
import { Tabs, TabsList, TabsTrigger } from "@elabs-ai/components-ui";
import type { TableViewTab } from "./table-client";
import { TABLE_LABELS } from "./labels";

export interface TableTabsProps {
  readonly views: readonly TableViewTab[];
  readonly selected: string;
  readonly onSelect: (id: string) => void;
}

export function TableTabs({ views, selected, onSelect }: TableTabsProps) {
  if (views.length === 0) return null;
  return (
    <Tabs value={selected} onValueChange={onSelect} data-slot="table-tabs">
      <TabsList aria-label={TABLE_LABELS.viewsLabel}>
        {views.map((view) => (
          <TabsTrigger key={view.id} value={view.id}>
            {view.name}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
