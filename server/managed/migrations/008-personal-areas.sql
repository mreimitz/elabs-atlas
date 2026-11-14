-- Personal areas (DG-75 step 2, DG-73). Additive: one nullable folder column,
-- guards and two lookup indexes. Existing folders stay team folders (NULL);
-- grants, owners and permanent content tables are unchanged.
LOCK TABLE public.folders,public.folder_owners,public.folder_grants IN SHARE ROW EXCLUSIVE MODE;
-- A Personal root is an ordinary restricted root marked with its owner.
-- Exactly one per subject; subjects are tenant-scoped, so one per tenant user.
ALTER TABLE public.folders
  ADD COLUMN personal_owner_id uuid REFERENCES public.subjects(id),
  ADD CONSTRAINT folders_personal_owner_unique UNIQUE (personal_owner_id),
  ADD CONSTRAINT folders_personal_root_shape CHECK (personal_owner_id IS NULL OR (parent_id IS NULL AND access_mode='restricted'));
-- Never deleted, moved, renamed or reassigned; a team folder never becomes one.
CREATE FUNCTION public.guard_personal_root() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='DELETE' THEN
  IF OLD.personal_owner_id IS NOT NULL THEN RAISE EXCEPTION 'personal root is permanent' USING ERRCODE='23514'; END IF;
  RETURN OLD;
 END IF;
 IF NEW.personal_owner_id IS DISTINCT FROM OLD.personal_owner_id OR (OLD.personal_owner_id IS NOT NULL AND NEW.name IS DISTINCT FROM OLD.name) THEN
  RAISE EXCEPTION 'personal root identity immutable' USING ERRCODE='23514';
 END IF;
 RETURN NEW; END $$;
CREATE TRIGGER personal_root_guard BEFORE UPDATE OR DELETE ON public.folders FOR EACH ROW EXECUTE FUNCTION public.guard_personal_root();
-- At commit a Personal root keeps its owner as explicit owner with the
-- matching folder-owner user grant: the owner can never lose it.
CREATE FUNCTION public.check_personal_root_owner() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE folder uuid; BEGIN
 IF TG_TABLE_NAME='folders' THEN folder:=NEW.id; ELSE folder:=COALESCE(NEW.folder_id,OLD.folder_id); END IF;
 IF EXISTS(SELECT 1 FROM public.folders f JOIN public.subjects s ON s.id=f.personal_owner_id WHERE f.id=folder AND (
   NOT EXISTS(SELECT 1 FROM public.folder_owners o WHERE o.folder_id=f.id AND o.subject_id=s.id)
   OR NOT EXISTS(SELECT 1 FROM public.folder_grants g WHERE g.folder_id=f.id AND g.tenant_id=s.tenant_id AND g.principal_type='user' AND g.object_id=s.object_id AND g.role='folder-owner')))
 THEN RAISE EXCEPTION 'personal root owner required' USING ERRCODE='23514'; END IF;
 RETURN NULL; END $$;
CREATE CONSTRAINT TRIGGER personal_root_owner AFTER INSERT OR UPDATE ON public.folders DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_personal_root_owner();
CREATE CONSTRAINT TRIGGER personal_root_owner AFTER INSERT OR UPDATE OR DELETE ON public.folder_owners DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_personal_root_owner();
CREATE CONSTRAINT TRIGGER personal_root_owner AFTER INSERT OR UPDATE OR DELETE ON public.folder_grants DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_personal_root_owner();
-- Shared-area candidates: folders carrying a grant or ownership for a principal.
CREATE INDEX folder_grants_principal ON public.folder_grants(tenant_id,principal_type,object_id,folder_id);
CREATE INDEX folder_owners_subject ON public.folder_owners(subject_id,folder_id);
