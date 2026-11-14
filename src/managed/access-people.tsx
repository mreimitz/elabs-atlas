/**
 * The parts of the one Access dialog that list and add people (DG-134).
 *
 * - `AddPeople`: the fixed row at the top of the dialog. A name search on the left, whose results
 *   open in a panel over the list below, and the role the people found are added with on the
 *   right (Co-owner only inside Public). The panel closes on Escape (the dialog stays open) and
 *   when focus leaves the search; Add keeps focus in the search.
 * - `PersonRow`: one listed person, group or Everyone signed in, with its role and Remove, or
 *   read-only. Inside Public a grant other than a person's Co-owner grant has no effect and the
 *   next save drops it (`access-model.ts`); its row says so. Each role option carries its
 *   one-line explanation (DG-197); removing a saved row or lowering its role asks first, on the
 *   row, and the diagram's owner is marked.
 * - `InheritedRows`: the access a folder above passes down, greyed, with its source and a
 *   Manage link to that folder's own dialog; never edited here (DG-197).
 * - `LockedRows`: inside Public, who has access without being listed: everyone signed in reads
 *   it, and administrators manage it by role.
 * - `AddById` and `AddEveryone`: the directory-ID fallback, and Everyone signed in (outside
 *   Public only).
 */
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type MutableRefObject,
  type RefObject,
} from "react";
import { Folder, ShieldCheck, Trash2, UserPlus, Users } from "lucide-react";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Text,
} from "@elabs-ai/components-ui";
import {
  addRoles,
  rolesFor,
  type AccessRow,
  type InheritedSource,
} from "./access-model";
import type { FolderRole, PrincipalDisplay } from "./guards";
import { EVERYONE_SIGNED_IN_NAME, everyoneSignedIn } from "./guards";
import {
  ColleagueResults,
  ROLE_LABELS,
  SEARCH_MAX_CHARACTERS,
  SHARE_LABELS,
  SignInAgainButton,
  colleagueStatus,
  useColleagueSearch,
} from "./share-dialog";
import { PersonAvatar } from "./person-avatar";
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
  from: (name: string) => `From “${name}”`,
  manage: "Manage",
  manageLabel: (name: string) => `Manage access to “${name}”`,
  hiddenSource: (name: string) => `People with access to “${name}”`,
  hiddenHint: "Only that folder’s owners can see who they are.",
  removeConfirm: (name: string) =>
    `Remove ${name}? They lose this access when you press Done.`,
  demoteConfirm: (name: string, role: string) =>
    `Make ${name} a ${role}? They keep less access once you press Done.`,
  removeAction: "Remove",
  demoteAction: "Change role",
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
  const [showResults, setShowResults] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const { search, available } = useColleagueSearch(
    folderId,
    text,
    () => onUnavailable(document.activeElement === searchRef.current),
    documentId,
  );

  const results = search.kind === "results" ? search.items : [];
  const open = showResults && results.length > 0;
  useEffect(() => {
    escapeRef.current = () => {
      if (!open) return false;
      // Focus first: focusing the search from a result would otherwise reopen the panel.
      searchRef.current?.focus();
      setShowResults(false);
      return true;
    };
    return () => {
      escapeRef.current = null;
    };
  }, [open, escapeRef]);

  const add = (principal: PrincipalDisplay) => {
    onAdd(principal, role);
    setAdded(principal.displayName);
    // The result's Add turns into an "Added" badge: keep focus in the search.
    searchRef.current?.focus();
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
          <div
            className="relative flex min-w-48 flex-1 flex-col gap-1"
            onBlur={(event) => {
              const next = event.relatedTarget;
              if (!(next instanceof Node && event.currentTarget.contains(next)))
                setShowResults(false);
            }}
          >
            <Label htmlFor={`${id}-search`}>{SHARE_LABELS.searchLabel}</Label>
            <Input
              ref={searchRef}
              id={`${id}-search`}
              type="search"
              data-slot="share-search"
              // The dialog opens to add someone: the search takes focus once the list is read.
              autoFocus
              value={text}
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="search"
              maxLength={SEARCH_MAX_CHARACTERS}
              aria-describedby={`${id}-status`}
              onFocus={() => setShowResults(true)}
              onChange={(event) => {
                setText(event.target.value);
                setAdded(null);
                setShowResults(true);
              }}
            />
            <p
              id={`${id}-status`}
              role="status"
              aria-live="polite"
              data-slot="share-search-status"
              data-state={search.kind}
              // Two lines reserved: the list below never moves while the status changes.
              className="min-h-[2lh] text-meta text-muted-foreground"
            >
              {colleagueStatus(search, added)}
            </p>
            {search.kind === "error" && search.signIn ? (
              <SignInAgainButton />
            ) : null}
            {open ? (
              <div
                data-slot="share-search-panel"
                className="absolute inset-x-0 top-full z-10 mt-1 max-h-[min(16rem,40dvh)] overflow-y-auto overscroll-contain rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-popover"
                // A press on a result keeps focus in the add row, so the panel stays open
                // for the click (Safari never focuses a pressed button).
                onMouseDown={(event) => event.preventDefault()}
              >
                <ColleagueResults
                  items={results}
                  action={(item) => {
                    const row = listed(rows, item);
                    return row ? (
                      <Badge variant="secondary">
                        {row.saved
                          ? SHARE_LABELS.hasAccess
                          : SHARE_LABELS.addedBadge}
                      </Badge>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={SHARE_LABELS.addResult(item.displayName)}
                        onClick={() => add(item)}
                      >
                        {SHARE_LABELS.add}
                      </Button>
                    );
                  }}
                />
              </div>
            ) : null}
          </div>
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
              <Badge variant="outline" className="self-start">
                {ROLE_LABELS[role]}
              </Badge>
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
 * One listed principal; `onRole` and `onRemove` only when the list can be changed. Owner
 * 2026-10-22: no frame and no "You" chip (people know their own face), a larger picture.
 * `owner` marks the diagram's owner; `ask` shows the row's own confirmation under it.
 */
export function PersonRow({
  row,
  inPublic,
  hidden = false,
  owner = false,
  onRole,
  onRemove,
  ask,
}: {
  row: AccessRow;
  inPublic: boolean;
  /** The folder is a hidden Public folder: a person is a Reader or a Co-owner there. */
  hidden?: boolean;
  owner?: boolean;
  onRole?: (role: FolderRole) => void;
  onRemove?: () => void;
  ask?: RowAsk | null;
}) {
  const name = row.principal.displayName;
  const roles = rolesFor(row.principal.type, inPublic, hidden);
  return (
    <li
      data-slot="managed-grant"
      data-inert={row.inert || undefined}
      data-asking={ask ? ask.kind : undefined}
      className="flex flex-col gap-2 py-1"
    >
      <div className="flex flex-wrap items-center gap-3">
        {row.principal.type === "user" ? (
          <PersonAvatar
            subjectId={row.principal.subjectId}
            name={name}
            className="size-9"
          />
        ) : (
          <RowMark Icon={Users} />
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-medium" title={name}>
            {name}
          </span>
          <span className="flex flex-wrap gap-1">
            {owner ? (
              <Badge variant="secondary" data-slot="access-owner-mark">
                {PEOPLE_LABELS.owner}
              </Badge>
            ) : null}
            {row.principal.type === "group" ? (
              <Badge variant="secondary">{SHARE_LABELS.group}</Badge>
            ) : null}
            {row.saved ? null : (
              <Badge variant="info">{SHARE_LABELS.pending}</Badge>
            )}
          </span>
          {row.inert ? (
            <Text variant="meta" tone="muted">
              {PEOPLE_LABELS.inert}
            </Text>
          ) : null}
        </div>
        {/* Outside Public every row keeps its picker, Everyone signed in's Reader-only one
            too; inside Public the one role there is shows as a label. */}
        {onRole && !row.inert && (roles.length > 1 || !inPublic) ? (
          <Select
            value={row.role}
            onValueChange={(value) => onRole(value as FolderRole)}
          >
            <SelectTrigger
              aria-label={SHARE_LABELS.role(name)}
              className="w-36"
            >
              <SelectValue>{ROLE_LABELS[row.role]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {roles.map((role) => (
                <RoleOption
                  key={role}
                  role={role}
                  inPublic={inPublic}
                  hidden={hidden}
                />
              ))}
            </SelectContent>
          </Select>
        ) : (
          <Badge variant="outline">{ROLE_LABELS[row.role]}</Badge>
        )}
        {onRemove ? (
          <Button
            variant="ghost"
            size="icon"
            aria-label={SHARE_LABELS.remove(name)}
            onClick={onRemove}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        ) : null}
      </div>
      {ask ? (
        <Alert variant="warning" role="alert" data-slot="access-row-confirm">
          <AlertDescription className="flex flex-col items-start gap-2">
            <span>{ask.message}</span>
            <span className="flex flex-wrap gap-2">
              <Button size="sm" onClick={ask.onConfirm}>
                {ask.kind === "remove"
                  ? PEOPLE_LABELS.removeAction
                  : PEOPLE_LABELS.demoteAction}
              </Button>
              {/* The safe answer takes focus: Enter right away keeps the row as it is. */}
              <Button
                size="sm"
                variant="outline"
                autoFocus
                onClick={ask.onKeep}
              >
                {PEOPLE_LABELS.keep}
              </Button>
            </span>
          </AlertDescription>
        </Alert>
      ) : null}
    </li>
  );
}

/**
 * The access folders above pass down (DG-197), greyed and never edited here: each source names
 * its folder and offers Manage, which opens that folder's own Access dialog. A folder whose
 * people the person may not read is one row saying so.
 */
export function InheritedRows({
  sources,
  ownerSubjectId,
  onManage,
}: {
  sources: readonly InheritedSource[];
  ownerSubjectId?: string | null;
  onManage?: (folderId: string) => void;
}) {
  return (
    <>
      {sources.map(({ folder, rows }) => {
        if (rows !== null && rows.length === 0) return null;
        const manage = onManage ? (
          <Button
            variant="link"
            size="sm"
            className="h-auto p-0"
            aria-label={PEOPLE_LABELS.manageLabel(folder.name)}
            onClick={() => onManage(folder.id)}
          >
            {PEOPLE_LABELS.manage}
          </Button>
        ) : null;
        if (rows === null)
          return (
            <li
              key={folder.id}
              data-slot="managed-grant-inherited"
              data-source={folder.id}
              className="flex items-center gap-3 py-1 text-muted-foreground"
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
              {manage}
            </li>
          );
        return rows.map((row) => (
          <li
            key={row.key}
            data-slot="managed-grant-inherited"
            data-source={folder.id}
            className="flex items-center gap-3 py-1 text-muted-foreground"
          >
            {row.principal.type === "user" ? (
              <PersonAvatar
                subjectId={row.principal.subjectId}
                name={row.principal.displayName}
                className="size-9 opacity-70"
              />
            ) : (
              <RowMark Icon={Users} />
            )}
            <div className="flex min-w-0 flex-1 flex-col">
              <span
                className="truncate font-medium"
                title={row.principal.displayName}
              >
                {row.principal.displayName}
              </span>
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Text variant="meta" tone="muted">
                  {PEOPLE_LABELS.from(folder.name)}
                </Text>
                {ownerSubjectId &&
                row.principal.subjectId === ownerSubjectId ? (
                  <Badge variant="secondary" data-slot="access-owner-mark">
                    {PEOPLE_LABELS.owner}
                  </Badge>
                ) : null}
                {manage}
              </span>
            </div>
            <Badge variant="outline">
              {/* Inside Public a row passed down is a Co-owner, or a hidden Public
                  folder's Reader (`inheritedRows`). */}
              {ROLE_LABELS[row.role]}
            </Badge>
          </li>
        ));
      })}
    </>
  );
}

/** A group's or role's mark, in a person's picture's place and size. */
function RowMark({ Icon }: { Icon: typeof Users }) {
  return (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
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
          className="flex items-center gap-3 py-1 text-muted-foreground"
        >
          <RowMark Icon={Icon} />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-medium">{name}</span>
            <Text variant="meta" tone="muted">
              {why}
            </Text>
          </div>
          <Badge variant="outline">{role}</Badge>
        </li>
      ))}
    </>
  );
}

/** "Add everyone signed in to Atlas (Reader)", outside Public. */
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
    <Button
      variant="outline"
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
        <Button type="submit" variant="outline" disabled={!value.trim()}>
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
