# Publishing tables and workbooks Update Log

## 2026-12-20

* **From DG-615 (erasure)**: when shown states exist, erasing a row (`erase_table_rows`, and the re-erasure after a restore, `reapply_table_erasures`) must also remove the row's entries in every shown state, in the same transaction, and a restore must not bring them back. DG-615 keeps erasure switched off until this holds (its open conditions). Row comments are already erased with the row (DG-615 S4, migration 166).

## 2026-12-19

* **From DG-585**: prototype checks that need this item moved here from the table editor's acceptance (owner decision 2026-12-19: the editor is judged on its own steps only); the acceptance section names them.

## 2026-12-18

* **Initialization**: Created roadmap item [item.md](item.md).
