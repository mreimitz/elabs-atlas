-- rollback: add-only
-- Whiteboard embeds in documents (DG-540): a document's
-- `::whiteboard{ref="ws/<id>" scope="…"}` pins the board's revision as a
-- dependency of kind 'whiteboard' (admitted by 144), so the board's used-in
-- reads already list the document. This migration adds the part-level half:
-- each revision gains a nullable board_scopes, for a document's revision
-- the board parts its `::whiteboard` directives show as [{asset, scope, ref}]
-- (the board's ID, 'frame', 'area', 'rect' or 'step', and the frame ID, area
-- name, rectangle or step ID), written with the revision by the runtime;
-- null for every other kind, for a document showing no board part and for
-- every revision written so far. board_scope_edges_of() derives a source's
-- part edges from it, for its head and its current publication: one row per
-- part of a board that exists, with source_object_id 'scope:' and the md5 of
-- the scope and its reference (a reference may be longer than the key's 64
-- characters). refresh_reference_edges() of 135 is replaced in place (same
-- name, signature, owner and privileges): its object half now keeps the
-- placements of a board and the scopes of any other source, so a frame's or
-- a step's used-in read names the document. The export part check admits
-- the part name 'whiteboard', so an export of a document that shows a board
-- records the board it read.
--
-- No row changes: a document saved before this migration gets its part
-- edges with its next save. Older code keeps working: it never writes the
-- new column, and its parser refuses the scope of `::whiteboard`.
-- Checksums 001-145 are unchanged.
LOCK TABLE public.revisions, public.reference_edges, public.export_parts IN SHARE ROW EXCLUSIVE MODE;

ALTER TABLE public.revisions
  ADD COLUMN board_scopes jsonb,
  ADD CONSTRAINT revisions_board_scopes_check CHECK (board_scopes IS NULL OR jsonb_typeof(board_scopes) = 'array');

ALTER TABLE public.export_parts
  DROP CONSTRAINT export_parts_name_check,
  ADD CONSTRAINT export_parts_name_check CHECK (name IN ('diagram','story','element','catalog','include','image','project','product','chart-asset','whiteboard'));

CREATE FUNCTION public.board_scope_edges_of(document uuid) RETURNS TABLE(source_document_id uuid, role text, target_document_id uuid, kind text, revision_id uuid, publication_id uuid, source_object_id text, target_scope text, target_scope_ref text) LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT DISTINCT h.source_id, h.role, t.id, 'whiteboard'::text, h.revision_id, h.publication_id,
        'scope:'||md5(x.scope||':'||x.ref), x.scope, x.ref
   FROM (
     SELECT d.id AS source_id, 'head'::text AS role, d.head_revision_id AS revision_id, NULL::uuid AS publication_id, r.board_scopes AS scopes
       FROM public.documents d JOIN public.revisions r ON r.id=d.head_revision_id
      WHERE d.id=$1 AND d.kind<>'whiteboard' AND r.board_scopes IS NOT NULL
     UNION ALL
     SELECT d.id, 'publication'::text, NULL::uuid, d.publication_id, r.board_scopes
       FROM public.documents d JOIN public.publications p ON p.id=d.publication_id JOIN public.revisions r ON r.id=p.revision_id
      WHERE d.id=$1 AND d.kind<>'whiteboard' AND r.board_scopes IS NOT NULL
   ) h
   CROSS JOIN LATERAL jsonb_to_recordset(h.scopes) AS x(asset uuid, scope text, ref text)
   JOIN public.documents t ON t.id=x.asset AND t.kind='whiteboard'
  WHERE x.scope IN ('frame','area','rect','step') AND length(x.ref) BETWEEN 1 AND 600
$$;

-- 135's function: the object half compares the placements of a board and
-- the board scopes of any other source. A pin row has the source_object_id
-- '', an object row never has, so each half compares only its own rows.
CREATE OR REPLACE FUNCTION public.refresh_reference_edges() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE affected uuid;
BEGIN
 IF TG_TABLE_SCHEMA<>'public' OR TG_WHEN<>'AFTER' OR TG_LEVEL<>'ROW' OR TG_OP NOT IN ('INSERT','UPDATE') THEN RAISE EXCEPTION 'unsupported reference edge trigger' USING ERRCODE='23514'; END IF;
 IF TG_TABLE_NAME='documents' THEN affected:=NEW.id;
 ELSIF TG_TABLE_NAME='revision_dependencies' THEN SELECT r.document_id INTO affected FROM public.revisions r WHERE r.id=NEW.revision_id;
 ELSIF TG_TABLE_NAME='publication_dependencies' THEN SELECT p.document_id INTO affected FROM public.publications p WHERE p.id=NEW.publication_id;
 ELSE RAISE EXCEPTION 'unsupported reference edge source' USING ERRCODE='23514';
 END IF;
 IF affected IS NULL THEN RETURN NULL; END IF;
 DELETE FROM public.reference_edges e WHERE e.source_document_id=affected AND e.source_object_id='' AND NOT EXISTS(
   SELECT 1 FROM public.reference_edges_of(affected) w
    WHERE w.role=e.role AND w.target_document_id=e.target_document_id AND w.kind=e.kind
      AND w.revision_id IS NOT DISTINCT FROM e.revision_id AND w.publication_id IS NOT DISTINCT FROM e.publication_id);
 INSERT INTO public.reference_edges(source_document_id, role, target_document_id, kind, revision_id, publication_id)
 SELECT w.source_document_id, w.role, w.target_document_id, w.kind, w.revision_id, w.publication_id
   FROM public.reference_edges_of(affected) w
 ON CONFLICT (source_document_id, role, target_document_id, source_object_id) DO NOTHING;
 DELETE FROM public.reference_edges e WHERE e.source_document_id=affected AND e.source_object_id<>'' AND NOT EXISTS(
   SELECT 1 FROM (SELECT * FROM public.placement_edges_of(affected) UNION ALL SELECT * FROM public.board_scope_edges_of(affected)) w
    WHERE w.role=e.role AND w.target_document_id=e.target_document_id AND w.source_object_id=e.source_object_id AND w.kind=e.kind
      AND w.revision_id IS NOT DISTINCT FROM e.revision_id AND w.publication_id IS NOT DISTINCT FROM e.publication_id
      AND w.target_scope IS NOT DISTINCT FROM e.target_scope AND w.target_scope_ref IS NOT DISTINCT FROM e.target_scope_ref);
 INSERT INTO public.reference_edges(source_document_id, role, target_document_id, kind, revision_id, publication_id, source_object_id, target_scope, target_scope_ref)
 SELECT w.source_document_id, w.role, w.target_document_id, w.kind, w.revision_id, w.publication_id, w.source_object_id, w.target_scope, w.target_scope_ref
   FROM (SELECT * FROM public.placement_edges_of(affected) UNION ALL SELECT * FROM public.board_scope_edges_of(affected)) w
 ON CONFLICT (source_document_id, role, target_document_id, source_object_id) DO NOTHING;
 RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.board_scope_edges_of(uuid) FROM PUBLIC;
