# Story version links open that version Update Log

## 2026-11-23

* **Built**: The premise held only for a story page that is already open. Pasted in a fresh tab the link worked (every `useRoute` copy starts from the same hash); followed from the open story page, the story redirect in `src/managed/document-view.tsx` replaced the address before `HistoryLinkHost`'s copy of the route saw `&history=`. The redirect now waits while `route.history` is set, as for `&compare=` (DG-387). Walk step `storyVersionLinkWalk` opens the link both ways and checks Versions on that version (expanded, focused), the story address after, and Escape back to the story page: without the fix the open-tab check failed (walk log 2026-11-23T18-10-11Z), with it all 7 checks pass (2026-11-23T18-12-47Z).
* **Start**: Taken from main 3ede1ec0. A walk step (`storyVersionLinkWalk`) opens a story's version link first, to see whether the story page drops it before Versions opens.
* **Initialization**: Created roadmap item [item.md](item.md).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 2 milestone(s) ticked. (task board waived)
