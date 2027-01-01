-- rollback: add-only
-- Redraw with the official design system (DG-610, owner decision 2026-12-19).
-- An author may ask for the Public copy of an off-brand asset, or of one
-- drawn with a folder's design system, to be drawn with the workspace's
-- official default design system. The submitted revision keeps the author's
-- own text; the approval writes the redrawn text into the Public copy
-- (server/managed/brand-redraw.mjs).
--
-- `proposals.redraw_design` is the name of the default design the author was
-- shown (a story design, document design or theme, by the asset's kind), so an
-- approval can tell that the default has changed since. NULL, every existing
-- row and every proposal of older code, asks for no redraw. It is fixed once
-- written, like the resealed revision (migration 098), and never stands beside
-- one: a reseal publishes a revision's exact bytes again.
ALTER TABLE public.proposals
  ADD COLUMN redraw_design text,
  ADD CONSTRAINT proposal_redraw_shape CHECK(redraw_design IS NULL OR (redraw_design ~ '^[a-z][a-z0-9-]{0,63}$' AND redraw_design<>'follow' AND resealed_revision_id IS NULL));
CREATE OR REPLACE FUNCTION public.guard_proposal_reseal() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NEW.resealed_revision_id IS DISTINCT FROM OLD.resealed_revision_id OR NEW.redraw_design IS DISTINCT FROM OLD.redraw_design THEN RAISE EXCEPTION 'proposal snapshot immutable' USING ERRCODE='23514'; END IF; RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_proposal_reseal() FROM PUBLIC;
-- The nightly backup reads the new column. The same grant is in
-- infra/azure/sql/30-backup-role.sql; a database without the atlas_backup
-- role skips it.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='atlas_backup') THEN
  GRANT SELECT (redraw_design) ON public.proposals TO atlas_backup;
 END IF;
END $$;

-- What an approval may write that the author did not submit. The trigger below
-- compares the published text with the submitted one (or the approver's merge)
-- byte for byte. With `redraw_design` set, and only then, these lines of the
-- front matter (a diagram: of the whole file), at its left edge, may differ:
--   1. the design choice (story `template:`, document `design:`, diagram
--      `theme:`): added or changed, but only to the design `redraw_design`
--      names, and it must stand there exactly once;
--   2. `brand:`: removed, and it must be gone;
--   3. the version pins (`template-version:` or `design-version:`, and
--      `package-version:`): removed, only when the choice changed;
--   4. two `---` lines around the choice, when the text had no front matter.
-- A line of 1 to 3 may differ as a whole, its line end included. Only its
-- comment (as in YAML, a `#` after a blank or a tab; `corp#x` is one name) must
-- still be there, to the end of the line and in the same order among the other
-- lines. Every byte outside these lines is compared as before, so a value
-- written by anyone but the submission allows no more than a published text
-- that names that design. A redraw is never accepted for another kind, for a
-- document published onto itself, or when the submitted revision itself is
-- published.
-- A `#` after a blank inside a value in quotes is read as a comment too: that
-- can only refuse a text, never allow more, for what is left of the value
-- starts with a quote and names no design.
--
-- The loop below reads the published text first and the submitted one second,
-- and makes `v_rest` of each: the text without the lines 1 to 3 (their
-- comments kept) and, for a text without front matter, with the two lines of
-- 4; NULL when its front matter never ends. The two are then compared as the
-- whole texts were. It stands inside the trigger function, not in one of its
-- own: the trigger runs with the writer's rights, and a helper would need a
-- new grant that an approval between migration and grants would not have.
--
-- Otherwise this is migration 136's function: without `redraw_design` it
-- decides as before.
CREATE OR REPLACE FUNCTION public.check_review_publication() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE pid uuid; q record; v_stored_id uuid; v_basis_id uuid; b record; v_stored text; v_approved text; pair record; v_pattern text; v_rest text[]:=ARRAY[NULL,NULL]::text[]; v_marks text[]:=ARRAY['','']; v_side integer; v_text text; v_key text; v_pins text[]; v_lines text[]; v_close bigint; v_eol text; v_choices bigint; v_choice text; v_brand boolean; v_part text; v_exact boolean; BEGIN
 IF TG_TABLE_NAME='proposals' THEN
  IF NEW.status<>'approved' THEN RETURN NULL; END IF; pid:=NEW.id;
 ELSE pid:=NEW.proposal_id; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.publications pub JOIN public.proposals p ON p.id=pub.proposal_id JOIN public.review_approval_receipts receipt ON receipt.proposal_id=p.id AND receipt.proposal_version=p.version AND receipt.approver_id=p.decision_actor_id WHERE p.id=pid AND p.status='approved' AND p.decision_actor_id=pub.approver_id AND (pub.document_id,pub.revision_document_id,pub.revision_id,pub.author_id)=(p.publication_document_id,p.publication_revision_document_id,p.publication_revision_id,p.author_id)
  AND (p.target_folder_id IS NULL OR (pub.number=1 AND EXISTS(SELECT 1 FROM public.documents created JOIN public.documents submitted ON submitted.id=p.submitted_document_id JOIN public.revisions cr ON cr.id=p.created_revision_id AND cr.document_id=created.id JOIN public.revisions sr ON sr.id=p.submitted_revision_id AND sr.document_id=submitted.id WHERE created.id=p.created_document_id AND created.folder_id=p.target_folder_id AND created.kind=submitted.kind AND created.visibility='shared' AND created.owner_id=p.author_id AND cr.parent_revision_id IS NULL AND cr.review_base_publication_id IS NULL
   AND (cr.content_hash=sr.content_hash OR created.kind='whiteboard' OR p.redraw_design IS NOT NULL
   OR (created.kind='doc' AND NOT EXISTS(SELECT 1 FROM unnest(string_to_array(convert_from(cr.source_bytes,'UTF8'),E'\n')) WITH ORDINALITY c(line,n) FULL JOIN unnest(string_to_array(convert_from(sr.source_bytes,'UTF8'),E'\n')) WITH ORDINALITY s(line,n) ON s.n=c.n
    WHERE c.line IS NULL OR s.line IS NULL OR (c.line<>s.line AND (s.line ~ E'\\{#[^{}\\r\\n]*\\}(?=([ \\t]+#+)?[ \\t]*\\r?$)' OR regexp_replace(c.line,E' \\{#s-[a-z0-9]{3,8}\\}(?=([ \\t]+#+)?[ \\t]*\\r?$)','')<>s.line))))
   OR (
    EXISTS(SELECT 1 FROM public.revision_dependencies sd JOIN public.documents part ON part.id=sd.document_id JOIN public.revision_dependencies cd ON cd.revision_id=cr.id AND cd.document_id=part.published_as WHERE sd.revision_id=sr.id)
    AND NOT EXISTS(SELECT 1 FROM public.revision_dependencies cd WHERE cd.revision_id=cr.id AND NOT EXISTS(SELECT 1 FROM public.revision_dependencies sd JOIN public.documents part ON part.id=sd.document_id WHERE sd.revision_id=sr.id AND (sd.document_id=cd.document_id OR part.published_as=cd.document_id))))))))
  AND (p.approved_revision_id IS NULL OR EXISTS(SELECT 1 FROM public.revisions ar WHERE ar.id=p.approved_revision_id AND ar.document_id=p.target_document_id AND ar.review_target_id=p.target_document_id AND ar.actor_id=p.author_id AND ar.review_base_publication_id IS NOT DISTINCT FROM p.expected_publication_id AND ar.creation_xid=pg_current_xact_id())))
 THEN RAISE EXCEPTION 'exact approved publication required in transaction' USING ERRCODE='23514'; END IF;

 SELECT p.submitted_revision_id, p.approved_revision_id, p.resealed_revision_id, p.target_document_id, p.created_revision_id, p.decision_actor_id, p.expected_publication_id, p.creation_xid, p.redraw_design, p.submitted_document_id, t.kind, pub.number INTO q
  FROM public.proposals p JOIN public.publications pub ON pub.proposal_id=p.id JOIN public.documents t ON t.id=COALESCE(p.target_document_id,p.created_document_id) WHERE p.id=pid;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF q.target_document_id IS NULL THEN
  IF q.kind<>'whiteboard' AND q.redraw_design IS NULL THEN RETURN NULL; END IF;
  v_stored_id:=q.created_revision_id; v_basis_id:=q.submitted_revision_id;
 ELSIF q.approved_revision_id IS NOT NULL THEN
  v_stored_id:=q.approved_revision_id;
  SELECT m.id INTO v_basis_id FROM public.revisions ar JOIN public.revisions m ON m.id=ar.parent_revision_id
   WHERE ar.id=q.approved_revision_id AND m.document_id=q.target_document_id AND m.actor_id=q.decision_actor_id AND m.creation_xid=pg_current_xact_id() AND q.creation_xid<>pg_current_xact_id()
    AND (SELECT prev.id FROM public.publications prev WHERE prev.document_id=q.target_document_id AND prev.number=q.number-1) IS DISTINCT FROM q.expected_publication_id;
  IF NOT FOUND THEN v_basis_id:=q.submitted_revision_id; END IF;
 ELSIF q.resealed_revision_id IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM public.publications ep JOIN public.revisions sr ON sr.id=q.submitted_revision_id WHERE ep.id=q.expected_publication_id AND ep.document_id=q.target_document_id AND ep.revision_id=q.resealed_revision_id AND sr.document_id=q.target_document_id AND sr.parent_revision_id=q.resealed_revision_id AND sr.creation_xid=pg_current_xact_id())
  THEN RAISE EXCEPTION 'exact approved publication required in transaction' USING ERRCODE='23514'; END IF;
  v_stored_id:=q.submitted_revision_id; v_basis_id:=q.resealed_revision_id;
 ELSIF q.redraw_design IS NOT NULL THEN RAISE EXCEPTION 'exact approved publication required in transaction' USING ERRCODE='23514';
 ELSE RETURN NULL; END IF;
 SELECT s.content_hash AS stored_hash, s.source_bytes AS stored_bytes, a.content_hash AS basis_hash, a.source_bytes AS basis_bytes INTO b FROM public.revisions s CROSS JOIN public.revisions a WHERE s.id=v_stored_id AND a.id=v_basis_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'exact approved publication required in transaction' USING ERRCODE='23514'; END IF;
 IF b.stored_hash=b.basis_hash AND q.redraw_design IS NULL THEN RETURN NULL; END IF;
 v_stored:=convert_from(b.stored_bytes,'UTF8'); v_approved:=convert_from(b.basis_bytes,'UTF8');
 IF q.redraw_design IS NOT NULL THEN
  v_exact:=q.kind IN ('story','doc','diagram') AND q.submitted_document_id IS DISTINCT FROM q.target_document_id;
  v_key:=CASE q.kind WHEN 'story' THEN 'template' WHEN 'doc' THEN 'design' ELSE 'theme' END;
  v_pins:=CASE q.kind WHEN 'story' THEN ARRAY['template-version','package-version'] WHEN 'doc' THEN ARRAY['design-version','package-version'] ELSE ARRAY[]::text[] END;
  FOR v_side IN 1..2 LOOP
   v_text:=CASE v_side WHEN 1 THEN v_stored ELSE v_approved END;
   IF left(v_text,1)=chr(65279) THEN v_marks[v_side]:=chr(65279); v_text:=substr(v_text,2); END IF;
   v_lines:=string_to_array(v_text,E'\n'); v_choices:=0; v_choice:=NULL; v_brand:=false; v_part:=NULL; v_close:=NULL;
   IF q.kind='diagram' THEN v_close:=COALESCE(cardinality(v_lines),0)+1;
   ELSIF COALESCE(rtrim(v_lines[1],E'\r')='---' AND cardinality(v_lines)>1,false) THEN
    SELECT min(l.n) INTO v_close FROM unnest(v_lines) WITH ORDINALITY l(line,n) WHERE l.n>1 AND rtrim(l.line,E'\r') IN ('---','...');
   ELSE
    v_eol:=CASE WHEN cardinality(v_lines)>1 AND right(v_lines[1],1)=E'\r' THEN E'\r\n' ELSE E'\n' END;
    v_part:='---'||v_eol||'---'||v_eol||v_text;
   END IF;
   IF v_close IS NOT NULL THEN
    WITH l AS (
     SELECT s.n, s.line, CASE WHEN s.n<v_close THEN substring(s.line from '^(?:[a-z-]+|"[a-z-]+"|''[a-z-]+'')(?=[ \t]*:(?:[ \t\r]|$))') END AS key FROM unnest(v_lines) WITH ORDINALITY s(line,n)
    ), k AS (
     SELECT l.n, l.line, btrim(l.key,'"''') AS key, substring(l.line from '[ \t](#.*)$') AS note FROM l
    ), c AS (
     SELECT count(*) AS total, min(btrim(regexp_replace(substr(k.line,position(':' in k.line)+1),'[ \t]#.*$',''),E' \t\r')) AS value FROM k WHERE k.key=v_key
    ), d AS (
     SELECT c.total, CASE WHEN c.value ~ '^(".*"|''.*'')$' THEN substr(c.value,2,length(c.value)-2) ELSE c.value END AS value FROM c
    )
    SELECT d.total, d.value, bool_or(COALESCE(k.key='brand',false)),
     COALESCE(string_agg(CASE WHEN COALESCE(k.key=v_key OR k.key='brand' OR (k.key=ANY(v_pins) AND d.value IS DISTINCT FROM q.redraw_design),false) THEN k.note ELSE k.line END
      || CASE WHEN k.n<cardinality(v_lines) THEN E'\n' ELSE '' END,'' ORDER BY k.n),'')
     INTO v_choices, v_choice, v_brand, v_part FROM k CROSS JOIN d GROUP BY d.total, d.value;
   END IF;
   v_rest[v_side]:=v_part;
   IF v_side=1 THEN v_exact:=v_exact AND v_choices=1 AND v_choice=q.redraw_design AND NOT v_brand;
   ELSE v_exact:=v_exact AND v_choices<=1; END IF;
  END LOOP;
  IF (v_exact AND v_rest[1] IS NOT NULL AND v_rest[2] IS NOT NULL) IS NOT TRUE
  THEN RAISE EXCEPTION 'exact approved publication required in transaction' USING ERRCODE='23514'; END IF;
  v_stored:=v_marks[1]||v_rest[1]; v_approved:=v_marks[2]||v_rest[2];
 END IF;
 FOR pair IN SELECT DISTINCT d.id::text AS source, d.published_as::text AS copy FROM public.revision_dependencies bd JOIN public.documents d ON d.id=bd.document_id WHERE bd.revision_id=v_basis_id AND d.published_as IS NOT NULL ORDER BY 1,2 LOOP
  v_pattern:='(?<![A-Za-z0-9_./-])ws/('
   || replace(replace(replace(replace(replace(replace(pair.source,'a','[aA]'),'b','[bB]'),'c','[cC]'),'d','[dD]'),'e','[eE]'),'f','[fF]')
   || '|'
   || replace(replace(replace(replace(replace(replace(pair.copy,'a','[aA]'),'b','[bB]'),'c','[cC]'),'d','[dD]'),'e','[eE]'),'f','[fF]')
   || ')(?![0-9A-Za-z_-])';
  v_stored:=regexp_replace(v_stored,v_pattern,'ws/'||pair.source,'g');
  v_approved:=regexp_replace(v_approved,v_pattern,'ws/'||pair.source,'g');
 END LOOP;
 IF q.kind='whiteboard' THEN
  FOR pair IN SELECT DISTINCT d.id::text AS source, d.published_as::text AS copy FROM public.revisions basis CROSS JOIN LATERAL jsonb_array_elements(COALESCE(basis.whiteboard_placements,'[]'::jsonb)) placed JOIN public.documents d ON d.id::text=placed->>'asset' WHERE basis.id=v_basis_id AND d.published_as IS NOT NULL AND d.parent_document_id IS NOT NULL ORDER BY 1,2 LOOP
   v_pattern:='(?<![0-9A-Za-z_-])('
    || replace(replace(replace(replace(replace(replace(pair.source,'a','[aA]'),'b','[bB]'),'c','[cC]'),'d','[dD]'),'e','[eE]'),'f','[fF]')
    || '|'
    || replace(replace(replace(replace(replace(replace(pair.copy,'a','[aA]'),'b','[bB]'),'c','[cC]'),'d','[dD]'),'e','[eE]'),'f','[fF]')
    || ')(?![0-9A-Za-z_-])';
   v_stored:=regexp_replace(v_stored,v_pattern,pair.source,'g');
   v_approved:=regexp_replace(v_approved,v_pattern,pair.source,'g');
  END LOOP;
 END IF;
 IF v_stored=v_approved OR (q.kind='doc' AND NOT EXISTS(SELECT 1 FROM unnest(string_to_array(v_stored,E'\n')) WITH ORDINALITY c(line,n) FULL JOIN unnest(string_to_array(v_approved,E'\n')) WITH ORDINALITY s(line,n) ON s.n=c.n
   WHERE c.line IS NULL OR s.line IS NULL OR (c.line<>s.line AND (s.line ~ E'\\{#[^{}\\r\\n]*\\}(?=([ \\t]+#+)?[ \\t]*\\r?$)' OR regexp_replace(c.line,E' \\{#s-[a-z0-9]{3,8}\\}(?=([ \\t]+#+)?[ \\t]*\\r?$)','')<>s.line)))) THEN RETURN NULL; END IF;
 RAISE EXCEPTION 'exact approved publication required in transaction' USING ERRCODE='23514';
END $$;
REVOKE ALL ON FUNCTION public.check_review_publication() FROM PUBLIC;
