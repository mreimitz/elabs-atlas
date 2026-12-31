/**
 * DG-204 — who has the shown document open, in the tab bar: the person editing first (ringed,
 * and named "editing" for assistive technology), then the people reading it, smaller and with
 * no state (DG-664: the one face stack). The caller is never drawn. Nothing renders when the
 * lock answer names nobody, which is what a reader of the published version gets.
 */
import { useSyncExternalStore } from "react";
import { FaceStack } from "../managed/person-face-stack";
import { useManagedSession } from "../managed/session";
import { managedDocumentId } from "../state/managed-path";
import { presenceFaces, presenceStore } from "./presence-store";

export function PresenceAvatars({ path }: { path: string | null }) {
  const state = useSyncExternalStore(
    presenceStore.subscribe,
    presenceStore.get,
  );
  const selfId = useManagedSession()?.subject.id ?? null;
  const id = managedDocumentId(path);
  const faces = presenceFaces(id ? state.locks[id] : undefined, selfId);
  if (faces.length === 0) return null;
  return (
    <div data-slot="presence-avatars" className="flex shrink-0 items-center">
      <FaceStack
        label="People with this open"
        surface="var(--background)"
        people={faces.map(({ person, editing }) => ({
          subjectId: person.id,
          name: person.displayName,
          ...(editing
            ? { role: "editor", state: "editing" }
            : { role: "reader" }),
        }))}
      />
    </div>
  );
}
