-- rollback: add-only
-- DG-593: whether a table's definition is still the one a row write was
-- prepared from, asked inside the write's own statement once it holds the
-- table's store (the CTE "fits", table-rows.mjs). Until now a statement of its own.
--
-- p_store: the store's id from the locked row, so that there is nothing to
--   call the function on before the lock is granted. NULL answers false.
-- p_document: the table written; for a draft whose rows are in Public the
--   draft, not the document that holds the rows.
-- p_head: its newest version when the write was prepared; NULL where it does
--   not count (read as published while the rows follow the table in Public).
-- p_shown: the newest version of the document in Public whose rows it shows,
--   by the rule of SHOWN_IN_PUBLIC in table-in-public.mjs; NULL for none.
--
-- It must stay VOLATILE. In READ COMMITTED each query of a volatile function
-- sees what is committed when that query starts; a STABLE one would see what
-- the calling statement saw when it started, before it waited for the lock.
--
-- It answers true or false, never a value or an id, and runs with the
-- caller's rights. Older code never calls it: add-only.
CREATE FUNCTION public.table_definition_unchanged(p_store uuid, p_document uuid, p_head uuid, p_shown uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE unchanged boolean; BEGIN
 IF p_store IS NULL THEN
  RETURN false;
 END IF;
 SELECT (p_head IS NULL OR d.head_revision_id IS NOT DISTINCT FROM p_head)
        AND o.head_revision_id IS NOT DISTINCT FROM p_shown
  INTO unchanged
  FROM public.documents d
  LEFT JOIN public.documents o ON o.id=d.published_as
   AND EXISTS (SELECT 1 FROM public.table_stores s WHERE s.document_id=o.id AND s.kind='table')
   AND NOT EXISTS (SELECT 1 FROM public.table_stores w WHERE w.document_id=d.id)
  WHERE d.id=p_document;
 RETURN coalesce(unchanged, false);
END $$;
REVOKE ALL ON FUNCTION public.table_definition_unchanged(uuid, uuid, uuid, uuid) FROM PUBLIC;
