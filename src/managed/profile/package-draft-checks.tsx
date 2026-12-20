/**
 * DG-609: the "Check this" marks of an imported design system on its draft's page, the one page
 * that holds the system's text. A value read from a PowerPoint or PDF carries one quiet mark and
 * one bare Confirm button; "Confirm all" sits beside the count, which is named once here. The
 * server removes a mark only on a confirm, and refuses to send a system with a mark open
 * (409 import-unconfirmed), so Submit package is disabled with its reason while any is open.
 */
import { useState } from "react";
import {
  Badge,
  Button,
  Heading,
  IconButton,
  Text,
  toast,
} from "@elabs-ai/components-ui";
import { Check } from "lucide-react";
import { managedErrorMessage } from "../client";
import { requestDocumentRefresh } from "../document-refresh";
import { managedClient } from "../store";
import {
  CHECK_WORDS,
  checkTitle,
  groupChecks,
  type PackageCheck,
} from "./package-checks-model";
import { PROFILE_PHONE_TARGET } from "./profile-page";

export function PackageChecks({
  marks,
  documentId,
  headId,
  mayConfirm,
}: {
  marks: readonly PackageCheck[];
  documentId: string;
  headId: string | null;
  /** The person may change the draft and it is saved, so the confirm is made on what they see. */
  mayConfirm: boolean;
}) {
  const [busy, setBusy] = useState(false);
  if (!marks.length) return null;
  const confirm = (keys: readonly PackageCheck[] | "all") => {
    if (busy) return;
    setBusy(true);
    managedClient()
      .confirmDesignChecks(documentId, {
        keys: keys === "all" ? "all" : keys,
        ...(headId ? { expectedRevisionId: headId } : {}),
      })
      .then(
        () => {
          setBusy(false);
          requestDocumentRefresh();
        },
        (error: unknown) => {
          setBusy(false);
          toast.error(CHECK_WORDS.failed, {
            description: managedErrorMessage(error),
          });
        },
      );
  };
  return (
    <section
      aria-label={CHECK_WORDS.heading}
      className="flex min-w-0 flex-col gap-2"
      data-slot="package-checks"
      data-open-checks={marks.length}
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <Heading level={2} size="subtitle">
            {CHECK_WORDS.heading}
          </Heading>
          <Text variant="meta" tone="muted" role="status">
            {CHECK_WORDS.count(marks.length)}
          </Text>
        </div>
        {mayConfirm ? (
          <Button
            variant="secondary"
            size="sm"
            className={PROFILE_PHONE_TARGET}
            disabled={busy}
            data-slot="package-checks-confirm-all"
            onClick={() => confirm("all")}
          >
            {CHECK_WORDS.confirmAll}
          </Button>
        ) : null}
      </div>
      {groupChecks(marks).map((group) => (
        <div
          key={group.id}
          className="flex min-w-0 flex-col"
          data-check-page={group.id}
        >
          <Text variant="meta" tone="muted" className="pt-2 font-medium">
            {group.label}
          </Text>
          <ul className="m-0 flex list-none flex-col p-0">
            {group.marks.map((mark) => {
              const title = checkTitle(mark);
              return (
                <li
                  key={`${mark.part}:${mark.key}`}
                  className="flex min-h-11 min-w-0 items-center gap-3 border-t border-rule py-2"
                  data-check={`${mark.part}:${mark.key}`}
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="min-w-0 break-words text-body text-foreground">
                        {title}
                      </span>
                      <Badge variant="secondary">{CHECK_WORDS.mark}</Badge>
                    </div>
                    {mark.from ? (
                      <Text variant="meta" tone="muted" className="break-words">
                        {CHECK_WORDS.fromFile(mark.from)}
                      </Text>
                    ) : null}
                  </div>
                  {mayConfirm ? (
                    <IconButton
                      variant="ghost"
                      size="icon-sm"
                      className="max-sm:size-11"
                      label={CHECK_WORDS.confirmValue(title)}
                      icon={<Check aria-hidden="true" />}
                      disabled={busy}
                      data-slot="package-check-confirm"
                      onClick={() => confirm([mark])}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}
