# Document block assets: folder, deep links and MCP

## Concepts

* [Document block assets: folder, deep links and MCP](item.md) - Every built-in block a document holds beyond plain Markdown (a chart, a pricing table, a feature comparison, a referenced and modified diagram view, and the blocks DG-162 adds) is a document-scoped asset stored in the document's own Blocks folder beside its Media folder (DG-157), referenced from the body by one directive (::block{ref="blk/<uuid>"}), opened standalone through a deep link (the page URL of the asset) and read and written through MCP tools, so a person or an LLM session works on one block without loading the whole document.
