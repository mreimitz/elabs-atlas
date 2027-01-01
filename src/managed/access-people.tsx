/**
 * The parts of the one Access dialog that list and add people (DG-134).
 *
 * - `AddPeople`: the fixed row at the top of the dialog. A name search on the left, whose results
 *   open in a panel over the list below, and the role the people found are added with on the
 *   right (Co-owner only inside Public). The panel closes on Escape (the dialog stays open) and
 *   when focus leaves the search; Add keeps focus in the search.
 * - `PersonRow`: one listed person, group or Everyone signed in, with its role menu (which also
 *   holds Make owner and Remove access), or read-only. Inside Public a grant other than a person's Co-owner grant has no effect and the
 *   next save drops it (`access-model.ts`); its row says so. Each role option carries its
 *   one-line explanation (DG-197); removing a saved row or lowering its role asks first, on the
 *   row, and the diagram's owner is marked.
 * - `InheritedRows`: the people who reach it through a folder above, one row per principal with
 *   a "Through “folder”" line that opens that folder's own dialog; never edited here (DG-197,
 *   DG-506).
 * - `LockedRows`: inside Public, who has access without being listed: everyone signed in reads
 *   it, and administrators manage it by role.
 * - `AddById` and `AddEveryone`: the directory-ID fallback, and Everyone signed in inside
 *   Catalog and Design; elsewhere outside Public that is General access (DG-506).
 */
import {
  useId,
  useRef,
  useState,
  type FormEvent,
  type MutableRefObject,
  type RefObject,
} from "react";
import {
  ChevronDown,
  Folder,
  ShieldCheck,
  Trash2,
  UserCog,
  UserPen,
  UserPlus,
  Users,
} from "lucide-react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Text,
} from "@elabs-ai/components-ui";
import { addRoles, rolesFor, type AccessRow } from "./access-model";
import { CHOICE_LABELS, throughLine, type InheritedRow } from "./access-choice";
import type { FolderRole, ManagedFolder, PrincipalDisplay } from "./guards";
import { EVERYONE_SIGNED_IN_NAME, everyoneSignedIn } from "./guards";
import {
  colleagueOptions,
  ROLE_LABELS,
  SEARCH_MAX_CHARACTERS,
  SHARE_LABELS,
  SignInAgainButton,
  colleagueStatus,
  useColleagueSearch,
} from "./share-dialog";
import { PersonButton } from "./person-card";
import { PersonFace } from "./person-face";
import { PeoplePicker } from "./people-picker";
import { CANONICAL_UUID } from "./uuid";

export const PEOPLE_LABELS = {
  inert: "No effect in Public; dropped the next time this list is saved",
  everyone: EVERYONE_SIGNED_IN_NAME,
  fromPublic: "From Public",
  administrators: "Administrators",
  byRole: "By role",
  noCoOwners:
    "No co-owners listed. Add a colleague above to help manage this folder.",
  empty: "Only you have access. Add a colleague above.",
  owner: "Owner",
  manage: "Manage",
  manageLabel: (name: string) => `Manage access to “${name}”`,
  hiddenSource: (name: string) => `People with access to “${name}”`,
  hiddenHint: "Only that folder’s owners can see who they are.",
  removeConfirm: (name: string) =>
    `Remove ${name}? They lose this access when you press Done.`,
  demoteConfirm: (name: string, role: string) =>
    `Make ${name} a ${role}? They keep less access once you press Done.`,
  removeAction: "Remove",
  removeAccess: "Remove access",
  makeOwner: "Make owner",
  demoteAction: "Change role",
  /** DG-665: on a person's card; it opens the row's own role menu. */
  changeRole: "Change role",
  keep: "Keep",
} as const;

export const ROLE_HINTS: Record<FolderRole, string> = {
  reader: "Can view published diagrams.",
  contributor: "Can also create and edit drafts.",
  "folder-owner": "Can also manage sharing and approve publication.",
};

/** Inside Public a Co-owner is the only role a person is given. */
const PUBLIC_CO_OWNER_HINT =
  "Manages this folder and everything below it: edits, approves publication, creates folders and changes who helps.";

/** The hint under the add row's role; a hidden Public folder's Reader reads as anywhere else. */
export function roleHint(
  role: FolderRole,
  inPublic: boolean,
  hidden = false,
): string {
  return inPublic && (role === "folder-owner" || !hidden)
    ? PUBLIC_CO_OWNER_HINT
    : ROLE_HINTS[role];
}

/** Whether a principal is listed with effect (by directory identity); an inert row does not count. */
export function listed(
  rows: readonly AccessRow[],
  principal: Pick<PrincipalDisplay, "type" | "objectId">,
): AccessRow | undefined {
  return rows.find(
    (row) =>
      !row.inert &&
      row.principal.type === principal.type &&
      row.principal.objectId === principal.objectId,
  );
}

/** A role option: its name, and under it the one line saying what the role allows (DG-197). */
function RoleOption({
  role,
  inPublic,
  hidden = false,
}: {
  role: FolderRole;
  inPublic: boolean;
  hidden?: boolean;
}) {
  return (
    <SelectItem value={role} textValue={ROLE_LABELS[role]}>
      <span className="flex flex-col">
        <span>{ROLE_LABELS[role]}</span>
        <span className="text-meta text-muted-foreground">
          {roleHint(role, inPublic, hidden)}
        </span>
      </span>
    </SelectItem>
  );
}

/**
 * The fixed add row. `escapeRef` lets the dialog ask it to close the results first: it answers
 * `true` when it did, and the dialog then stays open. `onUnavailable` tells the dialog that the
 * server has no name search, and whether the search box had focus, so the directory-ID field
 * can take over. DG-301: `documentId` (sharing one document on its own) makes the search the
 * document's, so its Co-owner, who does not own the folder, may search too. `hidden`: the
 * folder is a hidden Public folder, where a person may also be added as a Reader.
 */
export function AddPeople({
  folderId,
  inPublic,
  hidden = false,
  rows,
  role,
  onRole,
  onAdd,
  escapeRef,
  onUnavailable,
  documentId,
}: {
  folderId: string;
  inPublic: boolean;
  hidden?: boolean;
  rows: readonly AccessRow[];
  role: FolderRole;
  onRole: (role: FolderRole) => void;
  onAdd: (principal: PrincipalDisplay, role: FolderRole) => void;
  escapeRef: MutableRefObject<(() => boolean) | null>;
  onUnavailable: (hadFocus: boolean) => void;
  documentId?: string;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const [added, setAdded] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const { search, available } = useColleagueSearch(
    folderId,
    text,
    () => onUnavailable(document.activeElement === searchRef.current),
    documentId,
  );

  const results = search.kind === "results" ? search.items : [];

  const add = (principal: PrincipalDisplay) => {
    onAdd(principal, role);
    setAdded(principal.displayName);
    // The row now reads "Added"; focus never left the search.
  };
  const roles = addRoles(inPublic, hidden);

  return (
    <section
      aria-labelledby={`${id}-title`}
      data-slot="share-add"
      className="flex flex-col gap-2"
    >
      <h3 id={`${id}-title`} className="flex items-center gap-2 font-medium">
        <UserPlus aria-hidden="true" className="size-4" />
        {SHARE_LABELS.addTitle}
      </h3>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        {available ? (
          <PeoplePicker
            className="min-w-48 flex-1"
            label={SHARE_LABELS.searchLabel}
            listLabel={SHARE_LABELS.results}
            inputRef={searchRef}
            slot="share-search"
            statusSlot="share-search-status"
            statusState={search.kind}
            listSlot="share-search-results"
            optionSlot="share-search-result"
            // The dialog opens to add someone: the search takes focus once the list is read.
            autoFocus
            multiple
            maxLength={SEARCH_MAX_CHARACTERS}
            value={text}
            onValueChange={(next) => {
              setText(next);
              setAdded(null);
            }}
            options={colleagueOptions(
              results,
              (item) => {
                const row = listed(rows, item);
                return row
                  ? row.saved
                    ? SHARE_LABELS.hasAccess
                    : SHARE_LABELS.addedBadge
                  : null;
              },
              SHARE_LABELS.addResult,
            )}
            onPick={(key) => {
              const item = results.find((result) => result.objectId === key);
              if (item) add(item);
            }}
            status={colleagueStatus(search, added)}
            reserveStatus
            footer={
              search.kind === "error" && search.signIn ? (
                <SignInAgainButton />
              ) : null
            }
            escapeRef={escapeRef}
          />
        ) : (
          <p
            role="status"
            data-slot="share-search-unavailable"
            className="min-w-48 flex-1 text-meta text-muted-foreground"
          >
            {SHARE_LABELS.searchUnavailable}
          </p>
        )}
        <div className="flex w-full flex-col gap-1 sm:w-48">
          {roles.length > 1 ? (
            <>
              <Label htmlFor={`${id}-role`}>{SHARE_LABELS.addRole}</Label>
              <Select
                value={role}
                onValueChange={(next) => onRole(next as FolderRole)}
              >
                <SelectTrigger id={`${id}-role`} className="w-full">
                  {/* The name only: the option's explanation stays in the list. */}
                  <SelectValue>{ROLE_LABELS[role]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {roles.map((r) => (
                    <RoleOption
                      key={r}
                      role={r}
                      inPublic={inPublic}
                      hidden={hidden}
                    />
                  ))}
                </SelectContent>
              </Select>
            </>
          ) : (
            <>
              <span className="text-body font-medium leading-none">
                {SHARE_LABELS.addRole}
              </span>
              <span className="text-body">{ROLE_LABELS[role]}</span>
            </>
          )}
          <Text variant="meta" tone="muted" className="min-h-[2lh]">
            {roleHint(role, inPublic, hidden)}
          </Text>
        </div>
      </div>
    </section>
  );
}

/** What a row asks before a change to it applies: removal or a lower role (DG-197). */
export interface RowAsk {
  kind: "remove" | "demote";
  /** The sentence; removing yourself says what you stop managing. */
  message: string;
  onConfirm: () => void;
  onKeep: () => void;
}

/**
 * One listed principal. Owner 2026-10-22: no frame and no "You" chip (people know their own face),
 * a larger picture. DG-506: its states are one muted line under the name (Owner, Group, New), and
 * its role is a quiet menu that also holds Make owner and Remove access, where those are allowed;
 * a row that cannot be changed shows its role as plain text. `owner` marks the diagram's owner;
 * `ask` shows the row's own confirmation under it.
 */
export function PersonRow({
  row,
  inPublic,
  hidden = false,
  owner = false,
  onRole,
  onRemove,
  onMakeOwner,
  ask,
}: {
  row: AccessRow;
  inPublic: boolean;
  /** The folder is a hidden Public folder: a person is a Reader or a Co-owner there. */
  hidden?: boolean;
  owner?: boolean;
  onRole?: (role: FolderRole) => void;
  onRemove?: () => void;
  /** DG-506: hand the diagram to this person, saved or just added (`makeOwnerOffered`). */
  onMakeOwner?: () => void;
  ask?: RowAsk | null;
}) {
  const name = row.principal.displayName;
  const roles = rolesFor(row.principal.type, inPublic, hidden);
  // Inside Public the one role there is shows as text; outside it every row keeps its choice.
  const choose = onRole && !row.inert && (roles.length > 1 || !inPublic);
  const [menuOpen, setMenuOpen] = useState(false);
  const states = [
    owner ? (
      <span key="owner" data-slot="access-owner-mark">
        {PEOPLE_LABELS.owner}
      </span>
    ) : null,
    row.principal.type === "group" ? SHARE_LABELS.group : null,
    row.saved ? null : CHOICE_LABELS.pending,
    row.inert ? PEOPLE_LABELS.inert : null,
  ].filter((state) => state !== null);
  return (
    <li
      data-slot="managed-grant"
      data-inert={row.inert || undefined}
      data-asking={ask ? ask.kind : undefined}
      className="flex flex-col gap-2 py-1"
    >
      <div className="flex items-center gap-3">
        {row.principal.type === "user" ? (
          <PersonButton
            person={{ subjectId: row.principal.subjectId, name }}
            size="md"
            place="access"
            line={[
              ROLE_LABELS[row.role],
              row.saved === false ? CHOICE_LABELS.pending : null,
              row.inert ? PEOPLE_LABELS.inert : null,
            ]
              .filter(Boolean)
              .join(" · ")}
            actions={
              choose
                ? [
                    {
                      label: PEOPLE_LABELS.changeRole,
                      icon: <UserPen aria-hidden="true" />,
                      onSelect: () => setMenuOpen(true),
                    },
                  ]
                : []
            }
          />
        ) : row.principal.type === "group" ? (
          <PersonFace kind="team" subjectId={null} name={name} size="md" />
        ) : (
          <RowMark Icon={Users} />
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-medium" title={name}>
            {name}
          </span>
          {states.length > 0 ? (
            <Text variant="meta" tone="muted" data-slot="access-row-states">
              {states.flatMap((state, index) =>
                index === 0 ? [state] : [" · ", state],
              )}
            </Text>
          ) : null}
        </div>
        {choose || onRemove || onMakeOwner ? (
          <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                data-slot="access-role-menu"
                // The visible role is part of the name (label in name).
                aria-label={`${SHARE_LABELS.role(name)}: ${ROLE_LABELS[row.role]}`}
              >
                {ROLE_LABELS[row.role]}
                <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72">
              {choose ? (
                <DropdownMenuRadioGroup
                  value={row.role}
                  onValueChange={(value) => onRole?.(value as FolderRole)}
                >
                  {roles.map((role) => (
                    <DropdownMenuRadioItem
                      key={role}
                      value={role}
                      textValue={ROLE_LABELS[role]}
                    >
                      <span className="flex flex-col">
                        <span>{ROLE_LABELS[role]}</span>
                        <span className="text-meta text-muted-foreground">
                          {roleHint(role, inPublic, hidden)}
                        </span>
                      </span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              ) : null}
              {onMakeOwner ? (
                <>
                  {choose ? <DropdownMenuSeparator /> : null}
                  <DropdownMenuItem
                    data-slot="access-make-owner"
                    onSelect={onMakeOwner}
                  >
                    <UserCog aria-hidden="true" />
                    {PEOPLE_LABELS.makeOwner}
                  </DropdownMenuItem>
                </>
              ) : null}
              {onRemove ? (
                <>
                  {choose || onMakeOwner ? <DropdownMenuSeparator /> : null}
                  {/* P4: library gap — DropdownMenuItem has no destructive variant; Remove
                      relies on its icon and its word. */}
                  <DropdownMenuItem
                    data-slot="access-remove"
                    onSelect={onRemove}
                  >
                    <Trash2 aria-hidden="true" />
                    {PEOPLE_LABELS.removeAccess}
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <Text variant="meta" tone="muted" className="shrink-0">
            {ROLE_LABELS[row.role]}
          </Text>
        )}
      </div>
      {ask ? (
        <div
          role="alert"
          data-slot="access-row-confirm"
          className="flex flex-col items-start gap-2 pl-12"
        >
          <Text variant="meta">{ask.message}</Text>
          <span className="flex flex-wrap gap-2">
            <Button size="sm" onClick={ask.onConfirm}>
              {ask.kind === "remove"
                ? PEOPLE_LABELS.removeAction
                : PEOPLE_LABELS.demoteAction}
            </Button>
            {/* The safe answer takes focus: Enter right away keeps the row as it is. A
                labelled control that is not the accent: the gray plate. */}
            <Button
              size="sm"
              variant="secondary"
              autoFocus
              onClick={ask.onKeep}
            >
              {PEOPLE_LABELS.keep}
            </Button>
          </span>
        </div>
      ) : null}
    </li>
  );
}

/**
 * The people who reach it through a folder above (DG-197, DG-506), after the people listed here:
 * one row per principal, never edited here. The name, one muted line saying which folder it comes
 * through (a link to that folder's own Access dialog when `onManage` is given and the folder is
 * named), and the role as plain text; no Remove. A folder whose people the person may not read
 * is one row saying so. DG-512: where `makeOwner` gives a row an action, its role is a quiet menu
 * holding Make owner alone: the row stays not removable here, and staging writes no grant.
 */
export function InheritedRows({
  rows,
  unreadable = [],
  ownerSubjectId,
  onManage,
  makeOwner,
}: {
  rows: readonly InheritedRow[];
  unreadable?: readonly Pick<ManagedFolder, "id" | "name">[];
  ownerSubjectId?: string | null;
  onManage?: (folderId: string) => void;
  /** DG-512: this row's Make owner, or undefined where it is not offered (`makeOwnerOffered`). */
  makeOwner?: (row: InheritedRow) => (() => void) | undefined;
}) {
  return (
    <>
      {rows.map((row) => {
        const name = row.principal.displayName;
        const through = throughLine(row.through);
        const folderName = row.through.name;
        const onMakeOwner = makeOwner?.(row);
        return (
          <li
            key={row.key}
            data-slot="managed-grant-inherited"
            data-source={row.through.folderId}
            className="flex items-center gap-3 py-1"
          >
            {row.principal.type === "user" ? (
              // No action: a role passed down is not changed here.
              <PersonButton
                person={{ subjectId: row.principal.subjectId, name }}
                size="md"
                place="access"
                line={`${ROLE_LABELS[row.role]} · ${through}`}
              />
            ) : row.principal.type === "group" ? (
              <PersonFace kind="team" subjectId={null} name={name} size="md" />
            ) : (
              <RowMark Icon={Users} />
            )}
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate font-medium" title={name}>
                {name}
              </span>
              <Text variant="meta" tone="muted" data-slot="access-through">
                {onManage && folderName ? (
                  <Button
                    variant="link"
                    size="sm"
                    className="h-auto p-0 text-meta font-normal text-muted-foreground"
                    aria-label={`${through}. ${PEOPLE_LABELS.manageLabel(folderName)}`}
                    onClick={() => onManage(row.through.folderId)}
                  >
                    {through}
                  </Button>
                ) : (
                  through
                )}
                {ownerSubjectId &&
                row.principal.subjectId === ownerSubjectId ? (
                  <>
                    {" · "}
                    <span data-slot="access-owner-mark">
                      {PEOPLE_LABELS.owner}
                    </span>
                  </>
                ) : null}
              </Text>
            </div>
            {onMakeOwner ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    data-slot="access-inherited-menu"
                    // The visible role is part of the name (label in name).
                    aria-label={`${SHARE_LABELS.role(name)}: ${ROLE_LABELS[row.role]}`}
                  >
                    {ROLE_LABELS[row.role]}
                    <ChevronDown aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-72">
                  <DropdownMenuItem
                    data-slot="access-make-owner"
                    onSelect={onMakeOwner}
                  >
                    <UserCog aria-hidden="true" />
                    {PEOPLE_LABELS.makeOwner}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <Text variant="meta" tone="muted" className="shrink-0">
                {/* Inside Public a row passed down is a Co-owner, or a hidden Public folder's
                    Reader (`inheritedRows`). */}
                {ROLE_LABELS[row.role]}
              </Text>
            )}
          </li>
        );
      })}
      {unreadable.map((folder) => (
        <li
          key={folder.id}
          data-slot="managed-grant-inherited"
          data-source={folder.id}
          className="flex items-center gap-3 py-1"
        >
          <RowMark Icon={Folder} />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-medium">
              {PEOPLE_LABELS.hiddenSource(folder.name)}
            </span>
            <Text variant="meta" tone="muted">
              {PEOPLE_LABELS.hiddenHint}
            </Text>
          </div>
          {onManage ? (
            <Button
              variant="link"
              size="sm"
              className="h-auto p-0"
              aria-label={PEOPLE_LABELS.manageLabel(folder.name)}
              onClick={() => onManage(folder.id)}
            >
              {PEOPLE_LABELS.manage}
            </Button>
          ) : null}
        </li>
      ))}
    </>
  );
}

/** The mark of a row that is no person and no team, in a face's place and size. */
function RowMark({ Icon }: { Icon: typeof Users }) {
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
      <Icon aria-hidden="true" className="size-4" />
    </span>
  );
}

/**
 * Inside Public: who has access without being listed. Nothing here can be changed. In or below
 * a hidden Public folder (`hidden`) everyone signed in is not among them.
 */
export function LockedRows({ hidden = false }: { hidden?: boolean } = {}) {
  const rows = [
    ...(hidden
      ? []
      : [
          {
            key: "everyone",
            icon: Users,
            name: PEOPLE_LABELS.everyone,
            why: PEOPLE_LABELS.fromPublic,
            role: ROLE_LABELS.reader,
          },
        ]),
    {
      key: "administrators",
      icon: ShieldCheck,
      name: PEOPLE_LABELS.administrators,
      why: PEOPLE_LABELS.byRole,
      role: ROLE_LABELS["folder-owner"],
    },
  ];
  return (
    <>
      {rows.map(({ key, icon: Icon, name, why, role }) => (
        <li
          key={key}
          data-slot="managed-grant-locked"
          className="flex items-center gap-3 py-1"
        >
          <RowMark Icon={Icon} />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-medium">{name}</span>
            <Text variant="meta" tone="muted">
              {why}
            </Text>
          </div>
          <Text variant="meta" tone="muted" className="shrink-0">
            {role}
          </Text>
        </li>
      ))}
    </>
  );
}

/**
 * "Add everyone signed in to Atlas (Reader)", inside Catalog and Design only; elsewhere outside
 * Public it is the General access choice (DG-506).
 */
export function AddEveryone({
  tenantId,
  rows,
  onAdd,
}: {
  tenantId: string;
  rows: readonly AccessRow[];
  onAdd: (principal: PrincipalDisplay) => void;
}) {
  const everyone = everyoneSignedIn(tenantId);
  const already = listed(rows, everyone) !== undefined;
  return (
    // A labelled control that is not the accent: the gray plate (no outline buttons).
    <Button
      variant="secondary"
      size="sm"
      className="self-start"
      data-slot="share-add-everyone"
      disabled={already}
      onClick={() => onAdd(everyone)}
    >
      <Users aria-hidden="true" />
      {already ? SHARE_LABELS.everyoneListed : SHARE_LABELS.addEveryone}
    </Button>
  );
}

/** The fallback: a colleague by directory object ID, with the role chosen in the add row. */
export function AddById({
  inputRef,
  existing,
  onAdd,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  existing: readonly AccessRow[];
  onAdd: (objectId: string) => void;
}) {
  const id = useId();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // The field's current text, not the last rendered state: an Add right after typing
    // (or a paste) must not read a stale value.
    const field = new FormData(event.currentTarget).get("objectId");
    const objectId = (typeof field === "string" ? field : value)
      .trim()
      .toLowerCase();
    // Nothing typed: nothing to add (Add is disabled then). A repeated submit right after a
    // successful add, which clears the field, must not replace that result with an error.
    if (!objectId) return;
    if (!CANONICAL_UUID.test(objectId)) return setError(SHARE_LABELS.invalidId);
    if (listed(existing, { type: "user", objectId }))
      return setError(SHARE_LABELS.duplicate);
    setError(null);
    setValue("");
    onAdd(objectId);
  };
  return (
    <form
      onSubmit={submit}
      aria-labelledby={`${id}-title`}
      data-slot="share-add-by-id"
      className="flex flex-col gap-2 border-t border-rule pt-3"
    >
      <h4 id={`${id}-title`} className="text-meta font-medium">
        {SHARE_LABELS.byIdTitle}
      </h4>
      <Text variant="meta" tone="muted" id={`${id}-hint`}>
        {SHARE_LABELS.addHint}
      </Text>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-48 flex-1 flex-col gap-1">
          <Label htmlFor={`${id}-object`}>{SHARE_LABELS.objectId}</Label>
          <Input
            ref={inputRef}
            id={`${id}-object`}
            name="objectId"
            value={value}
            autoComplete="off"
            spellCheck={false}
            inputMode="text"
            className="font-mono"
            aria-invalid={error !== null || undefined}
            aria-describedby={error ? `${id}-hint ${id}-error` : `${id}-hint`}
            onChange={(event) => setValue(event.target.value)}
          />
        </div>
        <Button type="submit" variant="secondary" disabled={!value.trim()}>
          {SHARE_LABELS.add}
        </Button>
      </div>
      {error ? (
        <p
          id={`${id}-error`}
          role="alert"
          className="text-meta text-destructive"
        >
          {error}
        </p>
      ) : null}
    </form>
  );
}
