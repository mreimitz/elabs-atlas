-- rollback: add-only
-- Whiteboard placements in the reference index (DG-537): additive. A
-- whiteboard pins nothing (its placements show the source as it is when read),
-- so 027's definition, reference_edges_of(), finds no edge for one. Each
-- revision gains a nullable whiteboard_placements: for a whiteboard's
-- revision, its placements as [{id, asset, part}] (the object's ID, the
-- placed document's ID and the part or null), written with the revision by
-- the runtime; null for every other kind and every revision written so far.
-- placement_edges_of() derives a board's edges from it, for its head and its
-- current publication: one row per placement whose document exists, with the
-- placed document's kind (a component is 'diagram', as a pin's is).
-- refresh_reference_edges() of 027 is replaced in place (same name,
-- signature, owner and privileges) and keeps both sets at COMMIT.
--
-- reference_edges gains source_object_id, the placement's object ID on the
-- board and '' for a pin, and its key is widened by it, so two placements of
-- one document are two rows; pins stay one row per source, role and target.
-- The kind check admits every stored kind, since each can be placed. The
-- part-level target of 130 gains the scopes 'scene' (target_scope_ref: a
-- story scene's key) and 'part' (a part of any other kind), and its reference
-- may hold 600 characters, the longest scene key (nine segments of 64).
--
-- No row changes: a board saved before this migration gets its edges with its
-- next save. Older code keeps working: it never writes the new columns, and
-- the edges of the boards it saves then stay empty until a newer save.
-- Checksums 001-134 are unchanged.
LOCK TABLE public.documents, public.revisions, public.publications, public.reference_edges IN SHARE ROW EXCLUSIVE MODE;

ALTER TABLE public.revisions
  ADD COLUMN whiteboard_placements jsonb,
  ADD CONSTRAINT revisions_whiteboard_placements_check CHECK (whiteboard_placements IS NULL OR jsonb_typeof(whiteboard_placements) = 'array');

ALTER TABLE public.reference_edges
  ADD COLUMN source_object_id text NOT NULL DEFAULT '',
  ADD CONSTRAINT reference_edges_source_object_id_check CHECK (length(source_object_id) <= 64),
  DROP CONSTRAINT reference_edges_pkey,
  ADD CONSTRAINT reference_edges_pkey PRIMARY KEY (source_document_id, role, target_document_id, source_object_id),
  DROP CONSTRAINT reference_edges_kind_check,
  ADD CONSTRAINT reference_edges_kind_check CHECK (kind IN ('diagram','doc','image','project','story','product','whiteboard','chart','catalog-entry','story-template','theme','document-design')),
  DROP CONSTRAINT reference_edges_target_scope_check,
  ADD CONSTRAINT reference_edges_target_scope_check CHECK (target_scope IS NULL OR target_scope IN ('board','frame','object','layout','step','area','rect','scene','part')),
  DROP CONSTRAINT reference_edges_target_scope_ref_check,
  ADD CONSTRAINT reference_edges_target_scope_ref_check CHECK (
    (target_scope IS NULL OR target_scope = 'board') = (target_scope_ref IS NULL)
    AND (target_scope_ref IS NULL OR length(target_scope_ref) BETWEEN 1 AND 600)
  );

CREATE FUNCTION public.placement_edges_of(document uuid) RETURNS TABLE(source_document_id uuid, role text, target_document_id uuid, kind text, revision_id uuid, publication_id uuid, source_object_id text, target_scope text, target_scope_ref text) LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT h.source_id, h.role, t.id, CASE t.kind WHEN 'component' THEN 'diagram' ELSE t.kind END, h.revision_id, h.publication_id, x.id,
        CASE WHEN x.part IS NULL THEN NULL WHEN t.kind='story' THEN 'scene' ELSE 'part' END, x.part
   FROM (
     SELECT d.id AS source_id, 'head'::text AS role, d.head_revision_id AS revision_id, NULL::uuid AS publication_id, r.whiteboard_placements AS placements
       FROM public.documents d JOIN public.revisions r ON r.id=d.head_revision_id
      WHERE d.id=$1 AND d.kind='whiteboard'
     UNION ALL
     SELECT d.id, 'publication'::text, NULL::uuid, d.publication_id, r.whiteboard_placements
       FROM public.documents d JOIN public.publications p ON p.id=d.publication_id JOIN public.revisions r ON r.id=p.revision_id
      WHERE d.id=$1 AND d.kind='whiteboard'
   ) h
   CROSS JOIN LATERAL jsonb_to_recordset(h.placements) AS x(id text, asset uuid, part text)
   JOIN public.documents t ON t.id=x.asset
$$;

-- 027's function with the placements beside the pins. A pin row has the
-- source_object_id '', a placement row never has, so each half compares only
-- its own rows.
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
 IF NOT EXISTS(SELECT 1 FROM public.documents d WHERE d.id=affected AND d.kind='whiteboard') THEN RETURN NULL; END IF;
 DELETE FROM public.reference_edges e WHERE e.source_document_id=affected AND e.source_object_id<>'' AND NOT EXISTS(
   SELECT 1 FROM public.placement_edges_of(affected) w
    WHERE w.role=e.role AND w.target_document_id=e.target_document_id AND w.source_object_id=e.source_object_id AND w.kind=e.kind
      AND w.revision_id IS NOT DISTINCT FROM e.revision_id AND w.publication_id IS NOT DISTINCT FROM e.publication_id
      AND w.target_scope IS NOT DISTINCT FROM e.target_scope AND w.target_scope_ref IS NOT DISTINCT FROM e.target_scope_ref);
 INSERT INTO public.reference_edges(source_document_id, role, target_document_id, kind, revision_id, publication_id, source_object_id, target_scope, target_scope_ref)
 SELECT w.source_document_id, w.role, w.target_document_id, w.kind, w.revision_id, w.publication_id, w.source_object_id, w.target_scope, w.target_scope_ref
   FROM public.placement_edges_of(affected) w
 ON CONFLICT (source_document_id, role, target_document_id, source_object_id) DO NOTHING;
 RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.placement_edges_of(uuid) FROM PUBLIC;
