---
type: "Source Reference"
title: "Reference patterns: history, compare, avatars, comments, feedback"
description: "How other products lay out version history, compare, avatars, comments, toasts, empty states and icon buttons, with what Atlas takes from each."
tags: ["research", "source", "RS-46"]
timestamp: "2026-12-19T12:30:00Z"
status: "captured"
---

# Reference patterns from other products

Read on 2026-12-19 as search extracts (grade **B**: the maker's own page read as an extract; **C**: a third party). Paraphrased. What Atlas takes from each is under *Used for*.

## Version history and compare

| Fact | Grade | Source | Used for |
| --- | --- | --- | --- |
| Google Docs lists versions in a right-hand panel, each with time and the people who edited; grouped versions expand; a version can be named, and a switch shows only named ones | B | S1, S2 | History panel: day groups, folded autosaves, *Only named* switch |
| Google Docs offers *Restore this version* and *Make a copy* from a past version; a blue dot on the history icon marks changes since your last visit | B | S1 | Preview banner with one lime Restore and a Copy icon; "changed since you looked" marker |
| Figma groups autosave checkpoints and asks for a name and description to make a named version; history sits in the right sidebar | B | S3 | Same panel placement and named versions |
| Figma Dev Mode compares a frame with earlier versions side by side or as an overlay, and lists changed properties | B | S4 | *Visual / Structured / Text* switch in Compare |
| GitHub's changed-files view has a resizable file tree with markers for comments and problems, and switches between split and unified diffs | B | S5, S6 | Change list on the left of text compare; Unified / Split |
| Several diff tools show a new file as unified only, because a split view would have an empty side | C | S7 | Split offered only when both sides exist; a new asset in Reviews is one column |
| Notion's page history lists versions by time and author and restores a whole version | C | S8 | Restore copy and author on every entry |

## People, avatars and comments

| Fact | Grade | Source | Used for |
| --- | --- | --- | --- |
| GitLab uses round avatars for people and rounded squares for groups, sizes 16 to 96, and ends a stack with a count badge of the same size | B | S9 | Avatar sizes and the reviewer stack |
| Primer limits an avatar stack to a few avatars, overlapping, spreading on hover | B | S10 | Reviewer stack in Reviews |
| Red Hat and PatternFly tie size to context: small in tables and lists, medium in cards, large on profile pages | B | S11, S12 | Avatar size by use (16 to 64) |
| Figma marks contextual comments with a pin next to the commenter's avatar and a *See in context* line | B | S13 | Anchor line and *See in context* in each thread |
| A comment layout that puts avatar, name and time in one row and drops your own avatar from the reply box saves width | C | S14 | Comment card anatomy and composer |

## Feedback, states and buttons

| Fact | Grade | Source | Used for |
| --- | --- | --- | --- |
| Toast guidance: one at a time, short noun-plus-verb text, one short action such as Undo, no Cancel or Dismiss action; with an action it stays about 10 s, without about 5 s | B | S15, S16, S17 | Undo toast timing and copy |
| An empty state says why it is empty and where to go next; the heading can say what the person can do | B | S18 | Empty state copy |
| A failed region gets one concise error summary and one primary action; do not push people elsewhere to escape the error | B | S19 | One message and *Try again* per region |
| An autosave indicator moves through *Unsaved*, *Saving…*, *Saved*, debounced, in one fixed place near the work | C | S20, S21 | Save status in the editor header |
| Icon-only buttons need an accessible name and a tooltip, and tooltips are used consistently on all of them | B | S22, S23 | House rule for toolbars |
| Notion's slash menu is a short scrolling popover with suggestions first, then basic blocks with their markdown shortcut on the right, and an Esc row | C | S24 | Document editor slash menu |

# Citations

- S1: https://support.google.com/docs/answer/190843
- S2: https://workspaceupdates.googleblog.com/2017/08/get-on-same-page-new-google-docs.html
- S3: https://help.figma.com/hc/articles/360038006754
- S4: https://help.figma.com/hc/en-us/articles/15023193382935
- S5: https://github.blog/changelog/2025-06-26-improved-pull-request-files-changed-experience-now-in-public-preview/
- S6: https://github.blog/news-insights/product-news/introducing-split-diffs
- S7: https://docs.rs/aether-tui/0.1.4/src/tui/diffs/split_diff.rs.html
- S8: https://super.so/blog/how-to-check-notion-page-history-and-restore-versions
- S9: https://design.gitlab.com/components/avatar
- S10: https://primer.style/components/avatar-stack
- S11: https://ux.redhat.com/elements/avatar/guidelines
- S12: https://patternfly.org/components/avatar/design-guidelines
- S13: https://www.figma.com/blog/behind-the-feature-figma-community-comments/
- S14: https://uxdesign.cc/designing-meaningful-conversations-1ce3dfa8fafc
- S15: https://design.customer.io/components/snackbar
- S16: https://m1.material.io/components/snackbars-toasts.html
- S17: https://www.canva.dev/docs/apps/design-guidelines/toasts/
- S18: https://atlassian.design/content/designing-messages/empty-state
- S19: https://primer.style/design/ui-patterns/empty-states
- S20: https://www.saasui.design/blog/saas-autosave-save-states-ux-patterns
- S21: https://www.techinterview.org/post/3233475354/frontend-real-time-ux-liveness-activity-saving/
- S22: https://design.alberta.ca/components/icon-button
- S23: https://mesadesignsystem.lanl.gov/components/tooltip/accessibility
- S24: https://www.saasframe.io/examples/notion-slash-command-menu
