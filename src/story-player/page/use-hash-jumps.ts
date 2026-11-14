/**
 * DG-289: counts the hash changes the page did not write itself. The page keeps the address
 * current with `history.replaceState`, which fires no `hashchange`; a `hashchange` is therefore
 * a link, Back or an edited address, and the open story must move to the scene it names (the
 * route keys the page on this count, so the session reopens at the new hash).
 */
import { useEffect, useState } from "react";

export function useHashJumps(): number {
  const [jumps, setJumps] = useState(0);
  useEffect(() => {
    const onChange = () => setJumps((n) => n + 1);
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return jumps;
}
