-- A catalog part may carry default deployment facts (DG-240): artifacts, 1 to 8 {name, version}
-- with non-empty string values, and replicas, a whole number from 1 to 999 written as plain digits
-- (so the stored text matches the canonical JSON). Without this a diagram referencing such an
-- entry could not store its catalog snapshot. Additive only: every value 023 accepted is still
-- accepted, historical rows are neither changed nor repinned. CREATE OR REPLACE preserves this
-- function's owner and existing runtime execute grants.
CREATE OR REPLACE FUNCTION valid_catalog_metadata(value jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$ DECLARE key text; val jsonb; partkey text; partval jsonb; BEGIN
 IF jsonb_typeof(value)<>'object' OR jsonb_typeof(value->'name') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
 FOR key,val IN SELECT * FROM jsonb_each(value) LOOP
  IF key=ANY(ARRAY['name','legacyName','folder','vendor','slug','label','layoutRole','capability','description','documentation','docs','kind','icon','iconPath']) THEN IF jsonb_typeof(val)<>'string' THEN RETURN false; END IF;
  ELSIF key=ANY(ARRAY['curated','generic','docsUnverified']) THEN IF jsonb_typeof(val)<>'boolean' THEN RETURN false; END IF;
  ELSIF key='usableIn' THEN
   IF jsonb_typeof(val)<>'array' THEN RETURN false; END IF;
   IF jsonb_array_length(val)<1 OR jsonb_array_length(val)>6 THEN RETURN false; END IF;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(val) item WHERE jsonb_typeof(item)<>'string' OR item#>>'{}' NOT IN('architecture','sequence','marketecture','process','tree','erd')) THEN RETURN false; END IF;
   IF (SELECT count(DISTINCT item) FROM jsonb_array_elements(val) item)<>jsonb_array_length(val) THEN RETURN false; END IF;
  ELSIF key=ANY(ARRAY['tags','aliases']) THEN IF jsonb_typeof(val)<>'array' THEN RETURN false; END IF; IF EXISTS(SELECT 1 FROM jsonb_array_elements(val) item WHERE jsonb_typeof(item)<>'string') THEN RETURN false; END IF;
  ELSIF key='tile' THEN
   IF jsonb_typeof(val)<>'object' OR jsonb_typeof(val->'short') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
   FOR partkey,partval IN SELECT * FROM jsonb_each(val) LOOP
    IF partkey NOT IN('short','caption') OR jsonb_typeof(partval)<>'string' THEN RETURN false; END IF;
   END LOOP;
  ELSIF key='part' THEN
   IF jsonb_typeof(val)<>'object' THEN RETURN false; END IF;
   FOR partkey,partval IN SELECT * FROM jsonb_each(val) LOOP
    IF partkey='subtitle' THEN IF jsonb_typeof(partval)<>'string' THEN RETURN false; END IF;
    ELSIF partkey='badges' THEN IF jsonb_typeof(partval)<>'array' THEN RETURN false; END IF; IF EXISTS(SELECT 1 FROM jsonb_array_elements(partval) item WHERE jsonb_typeof(item)<>'string') THEN RETURN false; END IF;
    ELSIF partkey='artifacts' THEN
     IF jsonb_typeof(partval)<>'array' OR jsonb_array_length(partval)<1 OR jsonb_array_length(partval)>8 THEN RETURN false; END IF;
     IF EXISTS(SELECT 1 FROM jsonb_array_elements(partval) item WHERE jsonb_typeof(item)<>'object' OR jsonb_typeof(item->'name') IS DISTINCT FROM 'string' OR jsonb_typeof(item->'version') IS DISTINCT FROM 'string' OR item->>'name'='' OR item->>'version'='' OR EXISTS(SELECT 1 FROM jsonb_object_keys(item) k WHERE k NOT IN('name','version'))) THEN RETURN false; END IF;
    ELSIF partkey='replicas' THEN IF jsonb_typeof(partval)<>'number' OR partval::text !~ '^[1-9][0-9]{0,2}$' THEN RETURN false; END IF;
    ELSE RETURN false; END IF;
   END LOOP;
  ELSE RETURN false; END IF;
 END LOOP; RETURN true;
END $$;
