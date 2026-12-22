/**
 * Whether rows read again may replace the ones on the page. A read that was asked for before an
 * edit, or answered while an edit was still on its way to the server, may hold the value from
 * before it: such an answer is not taken, and the rows are asked for once more when it can hold
 * the edit. With live changes on, a person's own new choice is such a case: the page hears of the
 * new version and reads the rows again while the cell is being written.
 */
export interface ReadGuard {
  /** The person changed the rows on the page, or a write of theirs settled. */
  edited(): void;
  /** Whether a write is on its way. When the last one ends, a read that is owed is asked for. */
  saving(now: boolean): void;
  /** A read starts. The result says, at its answer, whether that holds every edit. */
  begin(): () => boolean;
}

export function createReadGuard(again: () => void): ReadGuard {
  let edits = 0;
  let writing = false;
  let owed = false;
  return {
    edited() {
      edits += 1;
    },
    saving(now) {
      writing = now;
      if (now || !owed) return;
      owed = false;
      again();
    },
    begin() {
      owed = false;
      const then = edits;
      return () => {
        if (writing) {
          owed = true;
          return false;
        }
        if (edits === then) return true;
        again();
        return false;
      };
    },
  };
}
