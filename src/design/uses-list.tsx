/**
 * DG-623: the "List uses" control of the design system's Slides and Documents pages. A bare icon
 * button (its name in the tooltip) opens a popover naming up to five readable stories or
 * documents that use a layout or a document design, each opening its page, with "and N more"
 * when the count names more than the read lists.
 */
import {
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@elabs-ai/components-ui";
import { List } from "lucide-react";
import { moreLine, usageHref } from "./system-slides-model";

export interface ListedUse {
  id: string;
  title: string;
  /** A short fact after the title ("12 slides"), or none. */
  detail?: string;
}

export function UsesList({
  heading,
  count,
  uses,
  mark,
  align = "start",
}: {
  /** What the popover lists, "Stories using Cover". */
  heading: string;
  /** How many uses the read counted; more than `uses` adds "and N more". */
  count: number;
  uses: readonly ListedUse[];
  /** The data attribute value the walk finds this control by. */
  mark: string;
  align?: "start" | "end";
}) {
  const more = moreLine(count, uses.length);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <IconButton
          label="List uses"
          icon={<List />}
          variant="ghost"
          size="icon-sm"
          type="button"
          data-uses-list={mark}
        />
      </PopoverTrigger>
      <PopoverContent
        align={align}
        className="flex w-72 flex-col gap-1 p-2"
        data-uses-popover={mark}
      >
        <p className="px-2 pt-1 pb-1 text-meta font-medium text-muted-foreground">
          {heading}
        </p>
        <ul className="flex flex-col">
          {uses.map((use) => (
            <li key={use.id}>
              <a
                href={usageHref(use.id)}
                className="focus-ring flex items-baseline justify-between gap-3 rounded-sm px-2 py-1.5 text-body hover:bg-muted"
                data-usage-asset={use.id}
              >
                <span className="truncate">{use.title}</span>
                {use.detail ? (
                  <span className="shrink-0 text-caption text-muted-foreground">
                    {use.detail}
                  </span>
                ) : null}
              </a>
            </li>
          ))}
        </ul>
        {more ? (
          <p
            className="px-2 pb-1 text-caption text-muted-foreground"
            data-uses-more=""
          >
            {more}
          </p>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
