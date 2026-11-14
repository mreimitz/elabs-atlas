/**
 * DG-204 — who has the shown document open, in the tab bar: the person editing first (ringed,
 * and named "editing" for assistive technology), then the people reading it. The caller is
 * never drawn. Nothing renders when the lock answer names nobody, which is what a reader of
 * the published version gets.
 */
import { useSyncExternalStore } from "react";
import { PersonAvatar } from "../managed/person-avatar";
import { useManagedSession } from "../managed/session";
import { managedDocumentId } from "../state/managed-path";
import { presenceFaces, presenceStore } from "./presence-store";

const MAX_FACES = 4;

export function PresenceAvatars({ path }: { path: string | null }) {
  const state = useSyncExternalStore(
    presenceStore.subscribe,
    presenceStore.get,
  );
  const selfId = useManagedSession()?.subject.id ?? null;
  const id = managedDocumentId(path);
  const faces = presenceFaces(id ? state.locks[id] : undefined, selfId);
  if (faces.length === 0) return null;
  const shown = faces.slice(0, MAX_FACES);
  const more = faces.length - shown.length;
  return (
    <ul
      aria-label="People with this open"
      data-slot="presence-avatars"
      className="flex shrink-0 items-center"
    >
      {shown.map(({ person, editing }) => (
        <li
          key={person.id}
          title={
            editing ? `${person.displayName} is editing` : person.displayName
          }
          data-editing={editing || undefined}
          className="-ms-1.5 flex rounded-full first:ms-0"
        >
          <PersonAvatar
            subjectId={person.id}
            name={person.displayName}
            className={
              editing
                ? "size-6 ring-2 ring-primary ring-offset-1 ring-offset-background"
                : "size-6 ring-2 ring-background"
            }
          />
          <span className="sr-only">
            {editing ? `${person.displayName} (editing)` : person.displayName}
          </span>
        </li>
      ))}
      {more > 0 ? (
        <li className="ps-2 text-meta text-muted-foreground">{`+${more}`}</li>
      ) : null}
    </ul>
  );
}
