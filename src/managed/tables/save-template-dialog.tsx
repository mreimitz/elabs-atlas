/**
 * DG-587: Save as a template, for a table, or for all the tables of a workbook together. What
 * goes along is said, and what never does. The template is the person's own at once; "everyone"
 * sends it for review into Public's Templates.
 */
import {
  Dialog,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from "@elabs-ai/components-ui";
import { Table2 } from "lucide-react";
import { useState } from "react";
import { DialogShell } from "../../shell/dialog-shell";
import { managedErrorMessage } from "../client";
import { rowsRefusal } from "../copy-document";
import { templatesFolderIfAny } from "../document-create-templates";
import type { ManagedDocument } from "../guards";
import { proposalInput } from "../proposals";
import { knownFolders, managedClient, managedNavStore } from "../store";
import { joinNames, TEMPLATE_LABELS as L } from "./labels";
import { useTableFamily } from "./table-family";
import { saveTemplate, type TemplateRows } from "./workbook-client";

type Audience = "me" | "everyone";

export interface TemplateSource {
  readonly id: string;
  readonly title: string;
  readonly tables: readonly string[];
}

/**
 * Sends the person's own template for review; it stays theirs whatever comes of it. False where
 * there is no Templates folder to send it to.
 */
async function proposeTemplate(id: string, name: string): Promise<boolean> {
  const client = managedClient();
  const folder = await templatesFolderIfAny(
    client,
    knownFolders(managedNavStore.get()),
  );
  if (!folder) return false;
  const { value: document } = await client.getDocument(id);
  const head = await client.getRevision(id, document.headRevisionId);
  await client.submitProposal(
    proposalInput(document, head, L.summary(name), folder),
  );
  return true;
}

function Body({
  source,
  open,
  onClose,
}: {
  readonly source: TemplateSource;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const [name, setName] = useState(source.title);
  const [rows, setRows] = useState<TemplateRows>("none");
  const [audience, setAudience] = useState<Audience>("me");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** DG-591: why the example rows were refused, shown beside their choice. */
  const [refused, setRefused] = useState<string | null>(null);
  const several = source.tables.length > 1;

  const save = async () => {
    const title = name.trim();
    if (title === "" || pending) return;
    setPending(true);
    setError(null);
    setRefused(null);
    let id: string;
    try {
      id = await saveTemplate(source.id, { title, rows });
    } catch (reason) {
      const words = rowsRefusal(reason, L.rowsNotAllowed);
      setRefused(words);
      setError(words === null ? managedErrorMessage(reason) : null);
      setPending(false);
      return;
    }
    if (audience === "me")
      toast.success(L.saved(title), { description: L.savedDetail });
    else
      try {
        if (await proposeTemplate(id, title))
          toast.success(L.sent(title), { description: L.sentDetail });
        else
          toast.error(L.notSent, {
            description: `${L.notSentDetail} ${L.noFolder}`,
          });
      } catch (reason) {
        toast.error(L.notSent, {
          description: `${L.notSentDetail} ${managedErrorMessage(reason)}`,
        });
      }
    onClose();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !pending) onClose();
      }}
    >
      <DialogShell
        size="md"
        data-slot="save-template"
        title={L.title}
        description={L.description}
        secondary={{ label: L.cancel }}
        primary={{
          label: audience === "me" ? L.save : L.send,
          slot: "save-template-submit",
          disabled: name.trim() === "" || pending,
        }}
        error={error}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="template-name">{L.name}</Label>
            <Input
              id="template-name"
              autoFocus
              maxLength={200}
              value={name}
              onChange={(event) => setName(event.target.value)}
              onFocus={(event) => event.target.select()}
            />
          </div>
          <div data-slot="template-keeps" className="flex gap-3 text-sm">
            <Table2
              aria-hidden
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            />
            <div className="min-w-0">
              <b className="font-semibold">{joinNames(source.tables)}</b>
              <p className="text-muted-foreground">{L.keeps(several)}</p>
            </div>
          </div>
          <RadioGroup
            aria-label={L.rows}
            value={rows}
            onValueChange={(value) => setRows(value as TemplateRows)}
            className="flex flex-col gap-2"
          >
            {(["none", "examples"] as const).map((value) => (
              <div
                key={value}
                className="rounded-md border has-data-[state=checked]:border-foreground"
              >
                <Label
                  htmlFor={`template-rows-${value}`}
                  className="flex cursor-pointer items-start gap-3 p-3 font-normal"
                >
                  <RadioGroupItem
                    value={value}
                    id={`template-rows-${value}`}
                    className="mt-0.5"
                    aria-describedby={
                      value === "examples" && refused
                        ? "template-rows-refused"
                        : undefined
                    }
                  />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="font-medium">{L.rowsChoice[value]}</span>
                    <span className="text-xs text-muted-foreground">
                      {L.rowsHint[value]}
                    </span>
                  </span>
                </Label>
                {value === "examples" && refused ? (
                  <p
                    id="template-rows-refused"
                    data-slot="template-rows-refused"
                    role="alert"
                    className="pb-3 pl-10 pr-3 text-sm text-destructive-text"
                  >
                    {refused}
                  </p>
                ) : null}
              </div>
            ))}
          </RadioGroup>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span id="template-audience">{L.usedBy}</span>
            <Select
              value={audience}
              onValueChange={(value) => setAudience(value as Audience)}
            >
              <SelectTrigger
                aria-labelledby="template-audience"
                data-slot="template-audience"
                className="w-auto"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="me">{L.audience.me}</SelectItem>
                <SelectItem value="everyone">{L.audience.everyone}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </DialogShell>
    </Dialog>
  );
}

/** A workbook, and a table of one, are saved with all its tables; any other table alone. */
export function SaveTemplateDialog({
  document,
  open,
  onClose,
}: {
  readonly document: Pick<
    ManagedDocument,
    "id" | "title" | "kind" | "parentDocumentId"
  >;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const parentId =
    document.kind === "workbook"
      ? document.id
      : (document.parentDocumentId ?? null);
  const { state } = useTableFamily(parentId);
  if (parentId !== null && state.kind === "loading") return null;
  const family = state.kind === "ready" ? state.value : null;
  const source: TemplateSource =
    family?.parent.kind === "workbook"
      ? {
          id: family.parent.id,
          title: family.parent.title,
          tables: family.tables.map(({ title }) => title),
        }
      : { id: document.id, title: document.title, tables: [document.title] };
  return <Body source={source} open={open} onClose={onClose} />;
}
