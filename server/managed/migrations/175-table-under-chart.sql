-- rollback: add-only
-- A table can belong to a chart (DG-593): additive, one function and its
-- trigger. The chart may stand alone or belong to a document, story or
-- whiteboard, so there are at most two levels: a table owns nothing (173).
--
-- check_document_parent() (173) stays as it is. It compares each document with
-- its own parent when the transaction commits, so a table agrees with its
-- chart and the chart with the document above it.
--
-- guard_document_parent() is 173's with three additions:
--   * a chart may be the parent of a table, and of nothing else;
--   * a chart has at most one table that did not go to the Trash alone. The
--     chart's row is held against another one being made at the same time;
--   * a table that went to the Trash alone does not come back into its chart,
--     which may have another table by then. It leaves the chart in the same
--     update, as a table of the library.
--
-- As in 173, a document gets its parent when it is made; the one later way in
-- is a workbook made in the same transaction. A table of the library entering
-- a document later is not opened here and not ruled out: it is one more
-- condition in this function.
--
-- No row is written. Older code keeps working: it never puts a table under a
-- chart. Checksums 001-174 are unchanged.
CREATE OR REPLACE FUNCTION public.guard_document_parent() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='UPDATE' AND OLD.trashed_alone AND NOT NEW.trashed_alone AND EXISTS(SELECT 1 FROM public.documents c WHERE c.id=NEW.parent_document_id AND c.kind='chart') THEN
  RAISE EXCEPTION 'table trashed alone does not return to its chart' USING ERRCODE='23514';
 END IF;
 IF TG_OP='UPDATE' AND NEW.parent_document_id IS NOT DISTINCT FROM OLD.parent_document_id THEN RETURN NEW; END IF;
 IF NEW.parent_document_id IS NULL THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND NOT (OLD.parent_document_id IS NULL AND NEW.kind='table' AND EXISTS(SELECT 1 FROM public.documents w WHERE w.id=NEW.parent_document_id AND w.kind='workbook' AND w.creation_xid=pg_current_xact_id())) THEN
  RAISE EXCEPTION 'document parent is set at creation' USING ERRCODE='23514';
 END IF;
 IF NEW.kind='table' AND EXISTS(SELECT 1 FROM public.documents c WHERE c.id=NEW.parent_document_id AND c.kind='chart') THEN
  PERFORM 1 FROM public.documents WHERE id=NEW.parent_document_id FOR NO KEY UPDATE;
  IF EXISTS(SELECT 1 FROM public.documents o WHERE o.parent_document_id=NEW.parent_document_id AND o.kind='table' AND o.id<>NEW.id AND NOT o.trashed_alone) THEN
   RAISE EXCEPTION 'chart has a table already' USING ERRCODE='23514';
  END IF;
 ELSE
  PERFORM 1 FROM public.documents WHERE id=NEW.parent_document_id FOR SHARE;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.documents p WHERE p.id=NEW.parent_document_id AND (p.kind IN ('doc','story','whiteboard') OR (p.kind IN ('workbook','chart') AND NEW.kind='table')) AND p.deleted_at IS NULL) THEN RAISE EXCEPTION 'document parent invalid' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
REVOKE ALL ON FUNCTION public.guard_document_parent() FROM PUBLIC;
DROP TRIGGER document_parent ON public.documents;
CREATE TRIGGER document_parent BEFORE INSERT OR UPDATE OF parent_document_id,trashed_alone ON public.documents FOR EACH ROW EXECUTE FUNCTION public.guard_document_parent();
