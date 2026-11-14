/**
 * DG-256: "New product…": the name, the slug (it follows the name until edited) and an optional
 * summary, then `createProduct` makes the product folder and its file in one request (RS-22
 * contract §5, §6). The new product opens its page, as a click on its item does (DG-315,
 * `openCreatedPage`). The server decides; a refusal (the slug taken, a
 * folder that already holds a product) stays in the dialog as an alert and nothing is assumed
 * created. The same form as "New project…" (`create-project-dialog.tsx`), without a type.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Dialog, Input, Label, Text, Textarea } from "@elabs-ai/components-ui";
import { DialogShell } from "../../shell/dialog-shell";
import { managedErrorMessage } from "../client";
import type { ManagedFolder } from "../guards";
import { managedClient, managedNavActions } from "../store";
import { openCreatedPage } from "../profile/open-created-page";
import { PROJECT_LIMITS } from "../project/project-descriptor";
import {
  EMPTY_PRODUCT_FORM,
  PRODUCT_CREATE_LABELS,
  PRODUCT_SUMMARY_MAX,
  productFormProblems,
  withProductName,
  withProductSlug,
  type ProductForm,
} from "./product-create";

type Problems = ReturnType<typeof productFormProblems>;

export function CreateProductDialog({
  folder,
  inPublic,
  onOpenChange,
  onCreated,
}: {
  /** The folder the product is made in; `null` closes the dialog. */
  folder: ManagedFolder | null;
  /** The folder is Public › Products or below it. */
  inPublic: boolean;
  onOpenChange: (open: boolean) => void;
  /** The server made the product (just before the dialog closes). */
  onCreated?: () => void;
}) {
  const open = folder !== null;
  const [form, setForm] = useState<ProductForm>(EMPTY_PRODUCT_FORM);
  const [shown, setShown] = useState<Problems>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  useEffect(() => {
    if (!open) return;
    setForm(EMPTY_PRODUCT_FORM);
    setShown({});
    setError(null);
    setPending(false);
    inFlight.current = false;
  }, [open]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    // One request per submit, even if the form is submitted twice in one tick.
    if (!folder || pending || inFlight.current) return;
    const problems = productFormProblems(form);
    setShown(problems);
    if (problems.name || problems.slug || problems.summary) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      const summary = form.summary.trim();
      const created = await managedClient().createProduct({
        parentFolderId: folder.id,
        name: form.name.trim(),
        slug: form.slug,
        ...(summary ? { summary } : {}),
      });
      onCreated?.();
      onOpenChange(false);
      void managedNavActions.refreshAll();
      openCreatedPage(created);
    } catch (caught) {
      setError(managedErrorMessage(caught));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogShell
        size="md"
        title={PRODUCT_CREATE_LABELS.title}
        description={
          !folder
            ? ""
            : inPublic
              ? PRODUCT_CREATE_LABELS.inPublic(folder.name)
              : PRODUCT_CREATE_LABELS.inPersonal(folder.name)
        }
        onSubmit={(event) => void submit(event)}
        secondary={{ label: PRODUCT_CREATE_LABELS.cancel }}
        primary={{
          label: pending
            ? PRODUCT_CREATE_LABELS.working
            : PRODUCT_CREATE_LABELS.create,
          busy: pending,
        }}
      >
        <div className="flex flex-col gap-4" data-slot="create-product">
          {error ? (
            <p role="alert" className="text-meta text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex flex-col gap-2">
            <Label htmlFor="create-product-name">
              {PRODUCT_CREATE_LABELS.name}
            </Label>
            <Input
              id="create-product-name"
              autoComplete="off"
              maxLength={PROJECT_LIMITS.name}
              value={form.name}
              aria-invalid={shown.name ? true : undefined}
              aria-describedby={
                shown.name ? "create-product-name-error" : undefined
              }
              onChange={(event) =>
                setForm((now) => withProductName(now, event.target.value))
              }
            />
            {shown.name ? (
              <p
                id="create-product-name-error"
                role="alert"
                className="text-meta text-destructive"
              >
                {shown.name}
              </p>
            ) : null}
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="create-product-slug">
              {PRODUCT_CREATE_LABELS.slug}
            </Label>
            <Input
              id="create-product-slug"
              autoComplete="off"
              spellCheck={false}
              maxLength={PROJECT_LIMITS.slug}
              value={form.slug}
              aria-invalid={shown.slug ? true : undefined}
              aria-describedby={
                shown.slug
                  ? "create-product-slug-hint create-product-slug-error"
                  : "create-product-slug-hint"
              }
              onChange={(event) =>
                setForm((now) => withProductSlug(now, event.target.value))
              }
            />
            <Text variant="meta" tone="muted" id="create-product-slug-hint">
              {PRODUCT_CREATE_LABELS.slugHint}
            </Text>
            {shown.slug ? (
              <p
                id="create-product-slug-error"
                role="alert"
                className="text-meta text-destructive"
              >
                {shown.slug}
              </p>
            ) : null}
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="create-product-summary">
              {PRODUCT_CREATE_LABELS.summary}
            </Label>
            <Textarea
              id="create-product-summary"
              rows={3}
              maxLength={PRODUCT_SUMMARY_MAX}
              value={form.summary}
              aria-invalid={shown.summary ? true : undefined}
              aria-describedby={
                shown.summary
                  ? "create-product-summary-hint create-product-summary-error"
                  : "create-product-summary-hint"
              }
              onChange={(event) =>
                setForm((now) => ({ ...now, summary: event.target.value }))
              }
            />
            <Text variant="meta" tone="muted" id="create-product-summary-hint">
              {PRODUCT_CREATE_LABELS.summaryHint}
            </Text>
            {shown.summary ? (
              <p
                id="create-product-summary-error"
                role="alert"
                className="text-meta text-destructive"
              >
                {shown.summary}
              </p>
            ) : null}
          </div>
        </div>
      </DialogShell>
    </Dialog>
  );
}
