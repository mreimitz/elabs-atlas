# Autoplay for unattended screens and a remote audience Update Log

## 2026-12-06

* **Retirement check (lead decision 2026-12-06 under the owner's delegation of 2026-12-06)**: the one milestone (autoplay) is met: 19d10adac (per-scene durations, Play automatically, pause control, time-left line), ab4784b72 (warning L-414), scripts/tests/story-autoplay.test.mjs. Full gate green on 2c50ae7d9 (docs/releases/0.1.0-rc.4/release-note.md, Verification limitations: the exact-tree full gate passed with no failures and stamped that tree). The follower device and the phone remote are DG-455's, on hold by owner decision 2026-11-24; nothing of them moves to pilot acceptance from here.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-05. 0 milestone(s) ticked. (task board waived)

## 2026-11-24

* **Start entry placement confirmed (owner decision 2026-11-24, relayed by the supervisor)**: the owner confirmed in chat that "Play automatically" stays in the document bar's More menu, next to Rehearse. The open point "the supervisor confirms this placement" in the entry below is settled. Contract: [autoplay](../../../Research/RS-32-stories-rework/outputs/2026-11-24-contract-autoplay.md) section 2.

* **Owner decisions on the start entry and the pause control (owner, asked directly, 2026-11-24, relayed by the supervisor)**: Q1 = A: a "Play automatically" entry in the menu of the other ways to play, no new button; the story plays once and stops on the last scene, and the address part `&autoplay=loop` asks for a loop. Q2 = A: a pause/play icon at the bottom right that shows on mouse move and hides after 3 seconds; Space pauses and resumes, the arrows step, Escape leaves; a thin time-left line under the slide. The Play caret was retired on 2026-11-22 (Rehearse moved to the document bar's More menu), so the entry sits beside Rehearse there; the supervisor confirms this placement with the owner. Contract updated: [autoplay](../../../Research/RS-32-stories-rework/outputs/2026-11-24-contract-autoplay.md) sections 2 and 3.

* **Work started (supervisor go-ahead 2026-11-24)**: built from main fddc171d on branch wp/DG-371. Durations in the story file, the manifest, the timer behind `&autoplay` and the MCP `setDuration` come first; the start entry and the pause control wait for the owner's answers (asked through the supervisor, the controls rule).

* **Follower device moved out (owner decision 2026-11-24)**: the milestone "A follower on another device shows the presenter's scene, beat and transition; access is the story's own" moved to [DG-455](../../DG-455-phone-presenter-remote/item.md), on hold like the phone remote. This item finishes with autoplay only. Contract: [autoplay](../../../Research/RS-32-stories-rework/outputs/2026-11-24-contract-autoplay.md).

* **Phone remote moved out (owner decision 2026-11-24)**: the milestone "A phone can drive Continue, Back, Explore and Return and shows the notes" moved to [DG-455](../../DG-455-phone-presenter-remote/item.md), on hold, kept for later. This item builds autoplay and the follower device only.

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
