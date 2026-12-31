/**
 * DG-609: the "Check this" mark on the theme editor's rows. The mark and its bare Confirm button
 * are the package page's own (a gray Badge, a ghost icon button with the value's name in its
 * tooltip); the count and "Confirm all" stay on the package page. The editor's page reads the
 * package text once and hands the marks to its rows through this context, so a row needs no
 * prop of its own; outside the provider a row draws nothing extra. A phone only reads a design
 * (DG-619): the mark stays there, the Confirm button, which changes the package text, does not.
 */
import { createContext, useContext } from "react";
import { Badge, IconButton, cn } from "@elabs-ai/components-ui";
import { Check } from "lucide-react";
import {
  CHECK_WORDS,
  type PackageCheck,
} from "../managed/profile/package-checks-model";
import { useDesignView } from "./design-shared";

export interface RowChecks {
  /** The marks the package text still holds. */
  marks: readonly PackageCheck[];
  /** Confirms one mark; absent where the person may not change the package. */
  confirm?: (mark: PackageCheck) => void;
  /** A confirm is on its way. */
  busy: boolean;
}

const RowChecksContext = createContext<RowChecks | null>(null);
export const RowChecksProvider = RowChecksContext.Provider;

/** The marks of the page this row sits on; none outside the provider. */
export function useRowChecks(): RowChecks | null {
  return useContext(RowChecksContext);
}

/**
 * One mark and its Confirm button (none on a phone), for the row named `name`; nothing without
 * a mark.
 */
export function RowCheck({
  mark,
  name,
  className,
}: {
  mark: PackageCheck | null;
  name: string;
  className?: string;
}) {
  const checks = useRowChecks();
  const { phone } = useDesignView();
  if (!mark) return null;
  return (
    <span
      className={cn("flex min-w-0 items-center gap-1", className)}
      data-row-check={`${mark.part}:${mark.key}`}
    >
      <Badge
        variant="secondary"
        title={mark.from ? CHECK_WORDS.fromFile(mark.from) : undefined}
      >
        {CHECK_WORDS.mark}
      </Badge>
      {checks?.confirm && !phone ? (
        <IconButton
          variant="ghost"
          size="icon-sm"
          label={CHECK_WORDS.confirmValue(name)}
          icon={<Check aria-hidden="true" />}
          disabled={checks.busy}
          data-slot="row-check-confirm"
          onClick={() => checks.confirm?.(mark)}
        />
      ) : null}
    </span>
  );
}
