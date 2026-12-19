# Map boundaries

The map loader reads one Atlas-hosted GeoJSON FeatureCollection at a time. Pass `world` for countries or use the world feature's `properties.id` for that country's first-level regions. An unavailable layer returns `null`. The loader uses the same origin and makes no runtime requests to the data source.

## Sources and geographic policy

Made with Natural Earth. The geometries come from the Admin 0 countries, Admin 0 map units and Admin 1 states and provinces layers in the [Natural Earth Vector v5.1.2 tag](https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2). The [source terms](https://www.naturalearthdata.com/about/terms-of-use/) dedicate the maps to the public domain and make credit optional. The generator requires a viewpoint from `boundary-viewpoints.json`. Atlas ships the de facto viewpoint only (owner decision 2026-12-18, DG-566): the layers in `public/assets/map-boundaries/v1/` are drawn on Natural Earth's de facto lines, disputed entities such as Kosovo (KOS), Northern Cyprus (CYN), Somaliland (SOL) and Kashmir (KAS) stay regions of their own under their Natural Earth codes, every file records its viewpoint in `source.viewpoint`, and every drawn map names the source and viewpoint in a line under it. The ISO worldview stays a generator option and is not shipped. Its preview omits regional layers where the source's de facto subdivisions conflict with the ISO world layer. The layers retain the source's available dispute notes. [Natural Earth disputed boundaries policy](https://www.naturalearthdata.com/about/disputed-boundaries-policy/)

First-level codes follow the parent links in [AJ's ISO 3166-2 dataset](https://github.com/amckenna41/iso3166-2/tree/95945f3fc31f9480dc51c9094e796ded7312040e). The files retain its [MIT licence](https://github.com/amckenna41/iso3166-2/blob/95945f3fc31f9480dc51c9094e796ded7312040e/LICENSE). The generator checks the first-level code sets against [Debian iso-codes 4.20.1](https://sources.debian.org/src/iso-codes/4.20.1-1/). The rules in `subdivision-corrections.json` record reviewed source identities, replacement codes, supplemental geometry and reasons. A layer with incomplete coverage lists the omissions. Country entries without verified subdivisions have no regional file.

| Viewpoint                       | World features | Country layers | Regional features | Uncompressed payload |    Gzip archive |
| ------------------------------- | -------------: | -------------: | ----------------: | -------------------: | --------------: |
| De facto (shipped)              |            258 |            125 |             1,938 |      8,731,311 bytes | 2,962,537 bytes |
| Natural Earth ISO (not shipped) |            249 |            120 |             1,757 |      6,929,803 bytes | 2,295,938 bytes |

The audit CSV records why each world entry has or lacks a country layer. The previews leave some first-level regions unavailable, including Estonia and Norway, where source geography predates administrative reforms.

## Refreshing the files

1. Download the pinned inputs into a scratch directory using their published filenames. The generator checks the selected world file and all shared inputs against their SHA-256 sums.

   - [Admin 0 countries, de facto](https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_admin_0_countries.geojson) or [Admin 0 countries, ISO](https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_admin_0_countries_iso.geojson)
   - [Admin 0 map units](https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_admin_0_map_units.geojson)
   - [Admin 1 states and provinces](https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_admin_1_states_provinces.geojson)
   - [ISO 3166-2 lookup](https://raw.githubusercontent.com/amckenna41/iso3166-2/95945f3fc31f9480dc51c9094e796ded7312040e/iso3166_2/iso3166-2.json)
   - [ISO lookup licence](https://raw.githubusercontent.com/amckenna41/iso3166-2/95945f3fc31f9480dc51c9094e796ded7312040e/LICENSE), saved as `iso-3166-2-LICENSE`
   - `data/iso_3166-2.json` from the [Debian archive](https://deb.debian.org/debian/pool/main/i/iso-codes/iso-codes_4.20.1.orig.tar.xz), saved as `iso_3166-2-debian.json`

2. Generate into a fresh directory with mapshaper 0.8.21 and Shapely 2.1.2. Set `--view` to the selected viewpoint. The example prepares the shipped de facto layers. The generator publishes the directory only after the layers and any requested audit are written. Simplification uses an 8 km tolerance for the world and 500 m for regional inputs, retains small features and rounds the input coordinates to five decimal places. Merged regions retain the source geometry, with polygon winding adapted to the chart renderer's spherical projection.

   ```sh
   python3 -m venv /path/to/scratch/geometry-tools
   /path/to/scratch/geometry-tools/bin/pip install 'shapely==2.1.2'
   npm exec --yes --package=mapshaper@0.8.21 -- \
     /path/to/scratch/geometry-tools/bin/python scripts/prepare-map-boundaries.py \
     /path/to/scratch/inputs /path/to/scratch/generated --view de-facto \
     --audit /path/to/scratch/coverage.csv
   ```

3. When adopting a new upstream revision, update the pinned inputs and checksums in the generator. Compare coverage, geography and file sizes against the previous release. Copy the reviewed layers to the next versioned directory under `public/assets/map-boundaries/` and update `MAP_BOUNDARY_DIRECTORY` and the container allowlist in `.dockerignore` to match.

The hosted development server serves the versioned directory. The managed production build stages it explicitly, and the managed file server accepts only the exact staged world and country filenames.

## Generator tests

Run the two Python test files directly from the repository root with the geometry tools environment. The Atlas gate does not run these tests.

```sh
/path/to/scratch/geometry-tools/bin/python scripts/tests/test_map_boundary_corrections.py
/path/to/scratch/geometry-tools/bin/python scripts/tests/test_prepare_map_boundaries.py
```
