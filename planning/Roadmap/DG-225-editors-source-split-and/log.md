# Editors: source, split and slides views; sorter; slot editing; box drag Update Log

## 2026-11-09

* **Lead ruling, undo past the stamp**: Undoing past the save that gave a typed scene its id leaves that scene without one in the editor, and each such step stores a head with a fresh id. This stays. Undo is linear, so anything authored against the id after it appeared is undone first, and no text in the story can still name it. Giving the id back by matching text could hand a deleted scene's id to a different one, which is the fault the id pass exists to prevent. A link from outside the story to an id that an undo removed would break; nothing outside links to a scene id today (not checked beyond the story's own routes and links).
* **Follow-up**: MCP `story_write` reaches `saveStory` and stores the text as sent, with no id pass, so a scene stays id-less until a person's next edited editor save. From reading the code and a `compilePresentation` probe; no live MCP call.
* **Follow-up**: On a fresh server with no starter content, every story create and save answers 422 `validation-failed` with no reason in the body, and the id still stamps into the editor when the save is refused.
* **Walk**: The story steps now set up the release's story design themselves, so each works alone with `--only`.
* **Product fix**: A save from the story editor no longer stamps Markdown heading ids. The hosted save used the Markdown document codec for stories and story templates, so one title edit added `{#s-…}` to all 28 heading lines of the pilot story and to all 33 `#` comment lines of the brand template. That broke this item's binding acceptance ("typing in the title rewrites only the `#` line", "differs from the original only in the intended attributes") and the slide source's own rule that title and subtitle headings take no id. A story template saves as typed. A story saves as typed plus the documented id passes (`addPresentationIds`, then `addStoryIds`, in `saveCodec("story")`), which a technical ruling wired in the same change, because `server/managed/story-ids.mjs` said a save runs them and no save path did: a hand-typed scene compiled with `id: null`, so it could not be linked or addressed. They edit only the lines of elements without an id, so a fully identified story changes only the lines the person edited. A source whose front matter does not read as a map comes back unchanged, and a new id never takes one the server's text has. Stories saved earlier keep the `{#s-…}` heading ids they were given; nothing rewrites them. Opening an older story writes nothing; its first edited save adds its missing ids. A whole-text MCP `story_write` runs no pass and stays as it is. Found while making the hosted walk step `storyEditorWalk` pass.

## 2026-11-06

* **Owner decision**: DG-164 and DG-165 removed from the prerequisites; the slide editor reuses the finished document editor parts. Recorded in [item.md](item.md).

## 2026-10-24

* **Initialization**: Created roadmap item [item.md](item.md).
