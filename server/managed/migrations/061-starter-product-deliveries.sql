-- Starter products (DG-259): the starter content gains the group `products`
-- (the Qlik starter products below Public › Products), delivered once to a
-- tenant like every other starter, so its key
-- `products/<path>/product.yaml` must pass the release path check of
-- starter_deliveries (migrations 034 and 052). This only widens that check by
-- the group `products`; the rest of the check is unchanged.
-- The hosted catalog gains the receipt of its Qlik Cloud entry correction
-- (`qlik_cloud_entry_v1_at`, hosted-catalog.mjs `upgradeQlikCloudEntry`): set
-- once, when the release's `qlik-cloud` entry was appended to the tenant's
-- unconverted Qlik vendor file or found not to be needed; null until then.
-- Checksums 001-057 and every existing row are unchanged.
ALTER TABLE public.starter_deliveries
  DROP CONSTRAINT starter_deliveries_item_key_check,
  ADD CONSTRAINT starter_deliveries_item_key_check CHECK (length(item_key) BETWEEN 1 AND 512 AND item_key ~ '^(components|templates|examples|projects|products)/[A-Za-z0-9][A-Za-z0-9 ._/-]*\.(yaml|md)$' AND item_key !~ '(^|/)\.' AND item_key !~ '//');

ALTER TABLE public.hosted_catalog_versions
  ADD COLUMN qlik_cloud_entry_v1_at timestamptz;
