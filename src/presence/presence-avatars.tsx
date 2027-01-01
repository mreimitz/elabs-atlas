/**
 * DG-204 — who has the shown document open, in the tab bar: the person editing first (ringed),
 * then the people reading it, smaller and with no state (DG-664: the one face stack). DG-665: the
 * faces are one button that opens the list of these people (`people-list.tsx`). The caller is
 * never drawn. Nothing renders when the lock answer names nobody, which is what a reader of the
 * published version gets.
 */
import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { useManagedSession } from "../managed/session";
import { focusSelectedTab } from "../shell/focus";
import { managedDocumentId } from "../state/managed-path";
import { PeopleList } from "./people-list";
import { presenceFaces, presenceStore } from "./presence-store";

export function PresenceAvatars({ path }: { path: string | null }) {
  const state = useSyncExternalStore(
    presenceStore.subscribe,
    presenceStore.get,
  );
  const selfId = useManagedSession()?.subject.id ?? null;
  const id = managedDocumentId(path);
  const people = presenceFaces(id ? state.locks[id] : undefined, selfId);
  const nobody = id === null || people.length === 0;
  const lostFocus = useRef(false);
  // The last person left while the keyboard was on the button or in its list: both are gone.
  useLayoutEffect(() => {
    if (nobody && lostFocus.current) focusSelectedTab();
    lostFocus.current = false;
  }, [nobody]);
  if (nobody) return null;
  return <PeopleList documentId={id} people={people} lostFocus={lostFocus} />;
}
