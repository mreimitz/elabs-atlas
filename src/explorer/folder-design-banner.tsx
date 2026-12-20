/**
 * DG-611: the folder's design system banner in the Explorer (RS-50 prototype "scope-folder"). A
 * folder that has a design system, its own or from a parent, shows its swatches, name and one
 * chip. A folder owner may change or clear the setting; the server still decides, and its
 * message is shown on a refusal. The banner alone asks for the counts of assets that follow it
 * (`?include=counts`); a folder whose chosen system is in the Trash says so once.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Badge,
  Dialog,
  IconButton,
  Input,
  RadioGroup,
  RadioGroupItem,
  Label,
  Text,
  toast,
} from "@elabs-ai/components-ui";
import { Palette, X } from "lucide-react";
import { ManagedApiError } from "../managed/client";
import {
  FOLDER_DESIGN_LABELS,
  bannerCounts,
  canManageDesignSystem,
  folderBanner,
  ownChoiceTrashed,
  searchSystems,
} from "../managed/folder-design-model";
import type {
  DesignSystemSummary,
  FolderDesignSystem,
  ManagedFolder,
} from "../managed/guards";
import { useManagedSession } from "../managed/session";
import { managedClient, managedNavActions } from "../managed/store";
import { DialogShell } from "../shell/dialog-shell";

const L = FOLDER_DESIGN_LABELS;

const refusal = (error: unknown) =>
  error instanceof ManagedApiError
    ? error.message
    : "The design system could not be changed.";

/** The folder's own and nearest design system, and the readable systems; reloads on `reload`. */
export function useFolderDesign(folderId: string) {
  const [state, setState] = useState<{
    folderId: string;
    design: FolderDesignSystem | null;
    systems: DesignSystemSummary[];
  } | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const client = managedClient();
    Promise.all([
      client.getFolderDesignSystem(folderId, controller.signal, true),
      client.getDesignSystems(controller.signal),
    ]).then(
      ([design, list]) => {
        if (!controller.signal.aborted)
          setState({ folderId, design, systems: list.systems });
      },
      // A folder without a readable design system simply has no banner.
      () => {
        if (!controller.signal.aborted)
          setState({ folderId, design: null, systems: [] });
      },
    );
    return () => controller.abort();
  }, [folderId, tick]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return {
    design: state?.folderId === folderId ? state.design : null,
    systems: state?.folderId === folderId ? state.systems : [],
    reload,
  };
}

export function FolderDesignBanner({
  folder,
  folderName,
}: {
  folder: ManagedFolder;
  /** The name of a folder the client already knows, for "From <parent folder>". */
  folderName: (folderId: string) => string | null;
}) {
  const session = useManagedSession();
  const { design, systems, reload: reloadBanner } = useFolderDesign(folder.id);
  // A choice reaches every subfolder that inherits it: their rows' chips are re-read with
  // the areas, as after a sharing change (DG-611-d).
  const reload = useCallback(() => {
    reloadBanner();
    void managedNavActions.refreshAll();
  }, [reloadBanner]);
  const [choosing, setChoosing] = useState(false);
  const banner = useMemo(
    () => folderBanner(design, folderName),
    [design, folderName],
  );
  const system = systems.find((s) => s.id === banner?.packageId) ?? null;
  const manage = canManageDesignSystem(
    folder.ownerIds,
    session?.subject.id ?? null,
  );
  const clear = async () => {
    try {
      await managedClient().clearFolderDesignSystem(folder.id);
      reload();
    } catch (error) {
      toast.error(refusal(error));
    }
  };
  const trashed = ownChoiceTrashed(design);
  if (design === null || (!banner && !manage && !trashed)) return null;
  if (!banner && trashed)
    return (
      <div
        className="flex items-center gap-2"
        data-slot="folder-design-banner"
        data-folder-design-trashed=""
      >
        <Text variant="caption" tone="muted">
          {L.banner.trashed}
        </Text>
        {manage ? (
          <IconButton
            label={L.banner.clearTrashed}
            icon={<X />}
            variant="ghost"
            size="icon-sm"
            onClick={() => void clear()}
          />
        ) : null}
      </div>
    );
  if (!banner)
    return (
      <div className="flex items-center gap-2" data-slot="folder-design-banner">
        <IconButton
          label={L.banner.choose}
          icon={<Palette />}
          variant="ghost"
          size="icon-sm"
          onClick={() => setChoosing(true)}
        />
        <ChooseDialog
          open={choosing}
          folder={folder}
          systems={systems}
          onClose={() => setChoosing(false)}
          onDone={reload}
        />
      </div>
    );
  const counts = bannerCounts(design.counts ?? null);
  return (
    <div
      data-slot="folder-design-banner"
      data-design-system={banner.packageId}
      className="flex flex-wrap items-center gap-3 rounded-md border border-border p-3"
    >
      <span
        className="flex h-8 w-24 overflow-hidden rounded-sm border border-border"
        aria-hidden="true"
      >
        {(system?.board.swatches ?? []).map((swatch) => (
          <span
            key={swatch.role}
            className="h-full min-w-0 flex-1"
            style={{ backgroundColor: swatch.light }}
          />
        ))}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-body font-medium">
            {system?.label ?? L.banner.unreadable}
          </span>
          <Badge variant="secondary" data-folder-design-chip="">
            {banner.chip}
          </Badge>
        </span>
        <Text variant="caption" tone="muted">
          {banner.waiting ? L.banner.waiting : L.banner.uses}
          {counts ? ` ${counts}` : ""}
        </Text>
        {trashed ? (
          <Text variant="caption" tone="muted" data-folder-design-trashed="">
            {L.banner.trashed}
          </Text>
        ) : null}
      </div>
      {manage ? (
        <div className="flex items-center gap-1">
          <IconButton
            label={L.banner.change}
            icon={<Palette />}
            variant="ghost"
            size="icon-sm"
            onClick={() => setChoosing(true)}
          />
          {banner.inherited && !trashed ? null : (
            <IconButton
              label={trashed ? L.banner.clearTrashed : L.banner.clear}
              icon={<X />}
              variant="ghost"
              size="icon-sm"
              onClick={() => void clear()}
            />
          )}
        </div>
      ) : null}
      <ChooseDialog
        open={choosing}
        folder={folder}
        systems={systems}
        onClose={() => setChoosing(false)}
        onDone={reload}
      />
    </div>
  );
}

/**
 * Choosing the design system of a folder. The counts of assets that follow it and keep their own
 * choice are shown only when a read gives them; none does yet, so the dialog names the system.
 */
function ChooseDialog({
  open,
  folder,
  systems,
  onClose,
  onDone,
}: {
  open: boolean;
  folder: ManagedFolder;
  systems: DesignSystemSummary[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Only a published system in a folder or the Design area is a package; Base is not one.
  const choices = searchSystems(
    systems.filter((s) => s.id !== "base"),
    query,
  );
  const confirm = async () => {
    if (!picked || busy) return;
    setBusy(true);
    try {
      await managedClient().setFolderDesignSystem(folder.id, picked);
      onDone();
      onClose();
    } catch (error) {
      toast.error(refusal(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      {open ? (
        <DialogShell
          data-dialog="folder-design-choose"
          size="sm"
          title={L.setDialog.title}
          description={folder.name}
          closeLabel="Close"
          bodyClassName="flex flex-col gap-3"
          secondary={{ label: L.setDialog.cancel }}
          primary={{
            label: L.setDialog.confirm,
            busy,
            disabled: !picked || busy,
            slot: "folder-design-choose-confirm",
            onClick: () => void confirm(),
          }}
        >
          <Input
            type="search"
            aria-label={L.choice.search}
            placeholder={L.choice.search}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {choices.length === 0 ? (
            <Text variant="caption" tone="muted">
              {L.choice.none}
            </Text>
          ) : (
            <RadioGroup
              value={picked ?? ""}
              onValueChange={setPicked}
              className="flex max-h-64 flex-col gap-2 overflow-y-auto"
            >
              {choices.map((system) => (
                <div key={system.id} className="flex items-center gap-2">
                  <RadioGroupItem id={`fd-${system.id}`} value={system.id} />
                  <Label htmlFor={`fd-${system.id}`} className="font-normal">
                    {system.label}
                    {system.official ? ` · ${L.choice.official}` : ""}
                    {system.publicationId === null
                      ? ` · ${L.setDialogExtra.notPublished}`
                      : ""}
                  </Label>
                </div>
              ))}
            </RadioGroup>
          )}
        </DialogShell>
      ) : null}
    </Dialog>
  );
}
