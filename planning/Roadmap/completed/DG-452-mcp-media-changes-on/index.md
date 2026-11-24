# MCP Media changes on Public documents need editLive

## Concepts

* [MCP Media changes on Public documents need editLive](item.md) - Every MCP media verb that changes a Public document's Media (update-item, delete-item, create-folder, update-folder, delete-folder) follows the Public guard as upload and stage do since contract 4.2.0: 409 public-live-edit-required without editLive, 403 public-live-edit-refused for a non-author, live for an author; and the DG-335 E3 review's open test carry-overs are closed.
