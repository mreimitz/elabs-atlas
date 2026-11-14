-- Item times (DG-153): when a folder or document was created and last
-- edited, for the explorer's Created and Last edited columns. Documents gain
-- updated_at; folders gain created_at and updated_at (they had no time at
-- all). Additive: no existing column, check, function or trigger changes, so
-- migrations 001-030 keep their checksums.
--
-- Two triggers below keep updated_at, so every write path counts the same way
-- and no runtime statement names the new columns (the runtime still writes a
-- schema before this one, which some suites rely on). A document's updated_at
-- follows a new head revision (save, restore or copy) and a rename, move or
-- owner change; a folder's follows a rename or move, and an owner change the
-- runtime names for its folder (below). A grant or access change, a
-- publication, a soft delete or an undelete does not count. A folder does not
-- roll up changes of its documents or subfolders.
--
-- Exclude every writer of these rows, and of the revisions and audit rows the
-- backfill reads, until the columns and triggers are complete. One statement,
-- as in 027 and 030, so a running runtime's write cannot interleave with a
-- later lock.
LOCK TABLE public.documents, public.folders, public.revisions, public.audit IN SHARE ROW EXCLUSIVE MODE;

ALTER TABLE public.documents ADD COLUMN updated_at timestamptz;
ALTER TABLE public.folders ADD COLUMN created_at timestamptz, ADD COLUMN updated_at timestamptz;

-- The backfill writes only the new columns. The version, audit, identity,
-- Personal-root and area-slot triggers guard runtime writes, and each would
-- refuse an update that does not advance the version with its own audit row;
-- a backfill is neither. They are off for this transaction only and on again
-- below, before the lock is released.
ALTER TABLE public.documents DISABLE TRIGGER USER;
ALTER TABLE public.folders DISABLE TRIGGER USER;

-- A document: the latest of its creation, its head revision and its last
-- audited rename, move or owner change.
UPDATE public.documents d SET updated_at = GREATEST(
  d.created_at,
  (SELECT r.created_at FROM public.revisions r WHERE r.id = d.head_revision_id AND r.document_id = d.id),
  (SELECT max(a.created_at) FROM public.audit a
    WHERE a.resource_id = d.id
      AND a.action IN ('document.rename','resource.move','document.owner.manage'))
);

-- A folder has no stored creation time. Its first audit row is its creation
-- (every folder insert is audited since 005); a folder without one falls back
-- to its oldest document, and a folder with neither to this migration's time.
UPDATE public.folders f SET created_at = COALESCE(
  (SELECT min(a.created_at) FROM public.audit a WHERE a.resource_id = f.id),
  (SELECT min(d.created_at) FROM public.documents d WHERE d.folder_id = f.id),
  now()
);
-- Then its own last audited rename, move or owner change, else its creation.
-- An owner change made in the access dialog is audited as folder.manage, the
-- action of a grant change too, so the backfill cannot tell the two apart and
-- counts neither; the administrator's owner recovery has its own action.
UPDATE public.folders f SET updated_at = GREATEST(
  f.created_at,
  (SELECT max(a.created_at) FROM public.audit a
    WHERE a.resource_id = f.id
      AND a.action IN ('folder.rename','resource.move','folder.area.adopt','admin.folder.owner.recover'))
);

ALTER TABLE public.documents ENABLE TRIGGER USER;
ALTER TABLE public.folders ENABLE TRIGGER USER;

ALTER TABLE public.documents
  ALTER COLUMN updated_at SET DEFAULT clock_timestamp(),
  ALTER COLUMN updated_at SET NOT NULL;
ALTER TABLE public.folders
  ALTER COLUMN created_at SET DEFAULT clock_timestamp(),
  ALTER COLUMN created_at SET NOT NULL,
  ALTER COLUMN updated_at SET DEFAULT clock_timestamp(),
  ALTER COLUMN updated_at SET NOT NULL;

-- The triggers own updated_at: an insert starts it at created_at, and an
-- update keeps it unless a counted column changed. It never moves backwards,
-- even if the server clock does. A new document's first revision is written
-- just after the row, so its updated_at stays at created_at until the next
-- counted change.
CREATE FUNCTION public.document_times() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='INSERT' THEN NEW.updated_at := NEW.created_at; RETURN NEW; END IF;
 NEW.updated_at := OLD.updated_at;
 IF NEW.head_revision_id IS DISTINCT FROM OLD.head_revision_id THEN
  NEW.updated_at := GREATEST(NEW.updated_at, (SELECT r.created_at FROM public.revisions r WHERE r.id=NEW.head_revision_id));
 END IF;
 IF (NEW.title,NEW.folder_id,NEW.owner_id) IS DISTINCT FROM (OLD.title,OLD.folder_id,OLD.owner_id) THEN
  NEW.updated_at := GREATEST(NEW.updated_at, clock_timestamp());
 END IF;
 RETURN NEW; END $$;
CREATE TRIGGER document_times BEFORE INSERT OR UPDATE ON public.documents FOR EACH ROW EXECUTE FUNCTION public.document_times();
REVOKE ALL ON FUNCTION public.document_times() FROM PUBLIC;

-- Folder owners live in folder_owners, which the runtime rewrites whole on
-- every grant change, so the row cannot see whether they changed. The runtime
-- names the folder whose owner set it changed in the transaction-local
-- setting atlas.folder_owners_changed just before that folder's update; the
-- trigger consumes it. created_at is immutable.
CREATE FUNCTION public.folder_times() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='INSERT' THEN NEW.updated_at := NEW.created_at; RETURN NEW; END IF;
 IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN RAISE EXCEPTION 'folder created_at immutable' USING ERRCODE='23514'; END IF;
 NEW.updated_at := OLD.updated_at;
 IF (NEW.name,NEW.parent_id) IS DISTINCT FROM (OLD.name,OLD.parent_id)
   OR current_setting('atlas.folder_owners_changed', true) = NEW.id::text THEN
  NEW.updated_at := GREATEST(NEW.updated_at, clock_timestamp());
 END IF;
 IF current_setting('atlas.folder_owners_changed', true) = NEW.id::text THEN
  PERFORM set_config('atlas.folder_owners_changed', '', true);
 END IF;
 RETURN NEW; END $$;
CREATE TRIGGER folder_times BEFORE INSERT OR UPDATE ON public.folders FOR EACH ROW EXECUTE FUNCTION public.folder_times();
REVOKE ALL ON FUNCTION public.folder_times() FROM PUBLIC;
