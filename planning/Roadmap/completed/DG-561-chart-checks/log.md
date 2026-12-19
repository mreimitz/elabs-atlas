# Chart checks Update Log

## 2026-12-19

* **Product call (chart track)**: there is no folder setting. Publishing refuses a chart with a blocking check in every folder, through the hosted app and MCP alike (relayed by the orchestrator session under the chart-track delegation; no owner question). It holds only at publication: a draft still saves, Export and preview still draw it, a version published before stays as it is. It adds no control.
* **Product call (chart track)**: `bars-from-zero` is a warning, not blocking. Zoom to the changes is an option the editor offers for a waterfall and the library draws it honestly (true step lengths, totals as points); an offered option must not make a chart unpublishable. The check still says what the zoom costs the reader.
* **Milestone 3 built**: the publish refusal (422 `validation-failed`, the chart named, each check's id and route as a problem), the chart tool's `checks` on create, validate and write, and the pie's kept slices fixed. API contract 1.101.0, MCP tool contract 5.3.0.
* **Product call (chart track), lead review**: a chart needs an authored description for screen readers, not only a headline. Milestone 2 adds a `description` text to the chart format (after the combined-charts format change lands, to avoid two edits of the schema at once), and `screen-reader-description` then reads it; until then the check asks for a headline.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-03, DC-07. 1 milestone(s) ticked. (task board waived)

## 2026-12-05

* **Initialization**: Created roadmap item [item.md](item.md).
