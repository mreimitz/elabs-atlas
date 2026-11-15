# Untangle core-to-UI imports so a change reaches fewer unit tests

## Concepts

* [Untangle core-to-UI imports so a change reaches fewer unit tests](item.md) - Remove the eight imports by which core modules (undo history, layout bridge, catalog and style services, dialect compiler registry) depend on shell, pane, workspace and edge UI modules, so the 157-file import cycle breaks and pnpm gate selects far fewer unit tests per change.
