# Explore mode: independent exploration with orientation, explanations and endings Update Log

## 2026-11-23

* **Milestone 3 met (fallbacks, acceptance 11)**: the hosted walk step `storyExploreFallbacksWalk` (`scripts/tests/managed-e2e-browser.mjs`) has a reader walk one story's main route in Explore through a colleague's diagram unshared from them (manifest `restricted`), their own published diagram moved to the Trash (`withdrawn`), a demo on a site that refuses frames (link check answered by a local stand-in) and a video at a plain `http:` address. Both unreadable scenes show "Content unavailable" with the author's fallback and no title, and their placeholders are identical (DG-288); the demo shows its authored fallback and Open in a new tab, with no frame and no request to the site; the video shows its fallback and explanation, with no player; Next reaches 6 of 6; the presenter note of the opening slide is in neither the Explore manifest nor the page. Walk log `2026-11-23T18-48-17-774Z-walk.log`: 8 of 8 checks pass. No product change was needed. Two findings while writing it, both intended behaviour: a trashed draft reads as `restricted` (withdrawn needs a publication the reader could read), and a demo at a non-`https:` address offers no new-tab link. The two-page harness (`scripts/tests/story-explore-browser.mjs`) keeps covering the same states on a hand-made manifest. Milestones 1 and 2 stay open; milestone 4 is owner-only.

## 2026-10-31

* **Initialization**: Created roadmap item [item.md](item.md).
