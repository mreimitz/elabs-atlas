/**
 * DG-260: "New project…": the name, the slug (it follows the name until edited) and the type,
 * then `createProject` makes the project folder and its file in one request (RS-23 contract §4).
 * The new project opens. The server decides; a refusal stays in the dialog as an alert and
 * nothing is assumed created.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Dialog,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Text,
} from "@elabs-ai/components-ui";
import { openCreatedPage } from "../profile/open-created-page";
import { DialogShell } from "../../shell/dialog-shell";
import { managedErrorMessage } from "../client";
import { PROJECT_TYPES, type ManagedFolder, type ProjectType } from "../guards";
import { managedClient, managedNavActions } from "../store";
import { PROJECT_LIMITS, PROJECT_TYPE_LABELS } from "./project-descriptor";
import {
  EMPTY_PROJECT_FORM,
  PROJECT_CREATE_LABELS,
  projectFormProblems,
  withName,
  withSlug,
  type ProjectForm,
} from "./project-create";

export function CreateProjectDialog({
  folder,
  inPublic,
  onOpenChange,
  onCreated,
}: {
  /** The folder the project is made in; `null` closes the dialog. */
  folder: ManagedFolder | null;
  /** The folder is Public › Projects. */
  inPublic: boolean;
  onOpenChange: (open: boolean) => void;
  /** The server made the project (just before the dialog closes). */
  onCreated?: () => void;
}) {
  const open = folder !== null;
  const [form, setForm] = useState<ProjectForm>(EMPTY_PROJECT_FORM);
  const [shown, setShown] = useState<{ name?: string; slug?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  useEffect(() => {
    if (!open) return;
    setForm(EMPTY_PROJECT_FORM);
    setShown({});
    setError(null);
    setPending(false);
    inFlight.current = false;
  }, [open]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    // One request per submit, even if the form is submitted twice in one tick.
    if (!folder || pending || inFlight.current) return;
    const problems = projectFormProblems(form);
    setShown(problems);
    if (problems.name || problems.slug) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      const created = await managedClient().createProject({
        parentFolderId: folder.id,
        name: form.name.trim(),
        slug: form.slug,
        type: form.type,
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
        title={PROJECT_CREATE_LABELS.title}
        description={
          !folder
            ? ""
            : inPublic
              ? PROJECT_CREATE_LABELS.inPublic
              : PROJECT_CREATE_LABELS.inPersonal(folder.name)
        }
        onSubmit={(event) => void submit(event)}
        secondary={{ label: PROJECT_CREATE_LABELS.cancel }}
        primary={{
          label: pending
            ? PROJECT_CREATE_LABELS.working
            : PROJECT_CREATE_LABELS.create,
          busy: pending,
        }}
      >
        <div className="flex flex-col gap-4" data-slot="create-project">
          {error ? (
            <p role="alert" className="text-meta text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex flex-col gap-2">
            <Label htmlFor="create-project-name">
              {PROJECT_CREATE_LABELS.name}
            </Label>
            <Input
              id="create-project-name"
              autoComplete="off"
              maxLength={PROJECT_LIMITS.name}
              value={form.name}
              aria-invalid={shown.name ? true : undefined}
              aria-describedby={
                shown.name ? "create-project-name-error" : undefined
              }
              onChange={(event) =>
                setForm((now) => withName(now, event.target.value))
              }
            />
            {shown.name ? (
              <p
                id="create-project-name-error"
                role="alert"
                className="text-meta text-destructive"
              >
                {shown.name}
              </p>
            ) : null}
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="create-project-slug">
              {PROJECT_CREATE_LABELS.slug}
            </Label>
            <Input
              id="create-project-slug"
              autoComplete="off"
              spellCheck={false}
              maxLength={PROJECT_LIMITS.slug}
              value={form.slug}
              aria-invalid={shown.slug ? true : undefined}
              aria-describedby={
                shown.slug
                  ? "create-project-slug-hint create-project-slug-error"
                  : "create-project-slug-hint"
              }
              onChange={(event) =>
                setForm((now) => withSlug(now, event.target.value))
              }
            />
            <Text variant="meta" tone="muted" id="create-project-slug-hint">
              {PROJECT_CREATE_LABELS.slugHint}
            </Text>
            {shown.slug ? (
              <p
                id="create-project-slug-error"
                role="alert"
                className="text-meta text-destructive"
              >
                {shown.slug}
              </p>
            ) : null}
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="create-project-type">
              {PROJECT_CREATE_LABELS.type}
            </Label>
            <Select
              value={form.type}
              onValueChange={(next) =>
                setForm((now) => ({ ...now, type: next as ProjectType }))
              }
            >
              <SelectTrigger id="create-project-type" className="w-full">
                <SelectValue>{PROJECT_TYPE_LABELS[form.type]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {PROJECT_TYPES.map((type) => (
                  <SelectItem key={type} value={type}>
                    {PROJECT_TYPE_LABELS[type]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </DialogShell>
    </Dialog>
  );
}
