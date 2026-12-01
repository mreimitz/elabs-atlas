# Access dialog: Make owner on an inherited person's row

## Concepts

* [Access dialog: Make owner on an inherited person's row](item.md) - Outside Public, Catalog and Design, where the viewer may change a diagram's owner, the role menu of an inherited row for a person (someone who reaches the diagram through a folder above) offers Make owner. Choosing it stages that person as the new owner and writes no grant; the row stays not removable, and groups and everyone signed in never get it. The server already accepts such a person: the document.owner.manage rule checks the new owner with the same folder walk the inherited rows come from (grants of the folders above, up to the first restricted folder), so a person granted on a folder above is allowed and one behind a restricted folder is denied (checked on main 60181ddb).
