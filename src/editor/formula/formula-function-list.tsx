/** DG-596 M2b: the ƒ button and its searchable list of the functions allowed in this place. */
import { useState } from "react";
import { SquareFunction } from "lucide-react";
import {
  IconButton,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@elabs-ai/components-ui";
import { groupFunctions } from "./formula-position";
import type {
  FormulaContext,
  FormulaFunction,
  FormulaLanguageService,
} from "./formula-service";

export function FormulaFunctionList({
  service,
  context,
  onPick,
}: {
  service: FormulaLanguageService;
  context: FormulaContext;
  onPick: (fn: FormulaFunction) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const groups = groupFunctions(service, context, query);
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setQuery("");
      }}
    >
      <PopoverTrigger asChild>
        <IconButton
          label="Functions"
          icon={<SquareFunction />}
          variant="ghost"
          size="icon-sm"
          type="button"
          data-slot="formula-functions"
        />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-80 p-2"
        data-slot="formula-function-list"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement)
            .querySelector<HTMLInputElement>("input")
            ?.focus();
        }}
      >
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search functions"
          aria-label="Search functions"
        />
        <div className="mt-2 max-h-72 overflow-y-auto">
          {groups.map((g) => (
            <div key={g.group}>
              <div className="px-2 pt-2 pb-1 text-meta font-medium text-muted-foreground">
                {g.group}
              </div>
              {g.functions.map((f) => (
                <button
                  type="button"
                  key={f.name}
                  data-slot="formula-function-item"
                  className="flex w-full flex-col rounded-md px-2 py-1 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                  onClick={() => {
                    onPick(f);
                    setOpen(false);
                  }}
                >
                  <span className="font-mono text-sm font-medium">
                    {f.name}
                  </span>
                  <span className="text-meta text-muted-foreground">
                    {f.meaning}
                  </span>
                </button>
              ))}
            </div>
          ))}
          {!groups.length && (
            <p className="p-2 text-meta text-muted-foreground">
              No function matches.
            </p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
