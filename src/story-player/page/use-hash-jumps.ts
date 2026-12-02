/**
 * DG-289: counts the hash changes the page did not write itself. The page keeps the address
 * current with `history.replaceState`, which fires no `hashchange`; a `hashchange` is therefore
 * a link, Back or an edited address, and the open story must move to the scene it names (the
 * route keys the page on this count, so the session reopens at the new hash).
 *
 * DG-520: a change of only the `&find=` part (a search's marks started or cleared on the shown
 * scene) names the same place, so it is not a jump: clearing the marks keeps the story as it is.
 */
import { useEffect, useState } from "react";
import { withoutFindPart } from "../../routes/find-param";

const hashOf = (url: string) => {
  const at = url.indexOf("#");
  return at === -1 ? "" : url.slice(at);
};

/** Whether a `hashchange` from `oldURL` to `newURL` moves the story (not only its find words). */
export function isHashJump(oldURL: string, newURL: string): boolean {
  return withoutFindPart(hashOf(oldURL)) !== withoutFindPart(hashOf(newURL));
}

export function useHashJumps(): number {
  const [jumps, setJumps] = useState(0);
  useEffect(() => {
    const onChange = (event: HashChangeEvent) => {
      if (isHashJump(event.oldURL, event.newURL)) setJumps((n) => n + 1);
    };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return jumps;
}
