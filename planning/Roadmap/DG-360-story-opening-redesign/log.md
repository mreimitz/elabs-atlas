# Story opening redesign: story page with Routes and Scenes tabs, route story map, editable cover Update Log

## 2026-11-19

* **Edit bar cleanup** (owner: "none of those buttons make any sense"): a story's Edit bar no longer shows the diagram Source and Inspector toggles (they did nothing on a story) or Storyline (it repeated Done); the story page drops Open story map; the view switch shows Page, Map, Slides, Source and Split in words. Walk step `storyPageEditWalk` checks the bar.
* **Diagram cards on the edit page**: the editable story page drew a diagram scene's card blank unless the story had a linked section (it read the head manifest only then). It now uses the map's rule, any non-slide scene too; walk step `storyStudioMapWalk` checks the card, failing before the fix.
* **Owner decisions**: Edit makes the story page editable (title, a new description field, routes and scenes), with the story map kept for detailed work; deleting a route keeps its scenes and the main route cannot be deleted; the work extends this item. New milestone added; status set to active because the story page shipped in 339ae02 while the cover choice and keyboard proof remain open.

## 2026-11-18

* **Initialization**: Created roadmap item [item.md](item.md).
