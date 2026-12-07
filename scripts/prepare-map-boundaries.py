"""Prepare Atlas map layers from pinned inputs and audit first-level coverage."""

import argparse
import collections
import csv
import hashlib
import json
import subprocess
import tempfile
from os.path import abspath
from pathlib import Path

from map_boundary_corrections import (
    clean_code,
    correction_index,
    iso2,
    world_id,
    world_index,
)
from shapely.geometry import mapping, shape
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

GEOMETRY = {
    "regions": (
        "ne_10m_admin_1_states_provinces.geojson",
        "22d0e3ad85eb3e27f17cabf8ba2d50e554fbc27a87796ff891d958185da62fb5",
        "adm0_a3,adm1_code,iso_3166_2,name,name_en,type_en,note",
        "500m",
    ),
    "map_units": (
        "ne_10m_admin_0_map_units.geojson",
        "57da82be755f4afccd8f3b14251bb2752f5df1395f47d2d86f817470c4a48862",
        "ADM0_A3,GU_A3,ISO_A2,ISO_A2_EH,NAME,NAME_EN,TYPE,NOTE_BRK,SOVEREIGNT",
        "500m",
    ),
}
REFERENCE_HASHES = {
    "iso3166-2.json": "65b79dfc18c791ac69f29f50777aa63b3b3c0dc1b1f2556609a13af594f5f97f",
    "iso_3166-2-debian.json": "78c90ef7fc25b5c2631aac5f089bc9ff6ec22c025c05b6ddbc087a1f1be2e46a",
    "iso-3166-2-LICENSE": "3b5d3d72410bc9f9313676069772a17b1103578c6c49f6560748517508a9cb30",
}


def read_pinned(source_dir, name, sha256):
    content = (source_dir / name).read_bytes()
    if hashlib.sha256(content).hexdigest() != sha256:
        raise ValueError(f"Unexpected checksum for {name}")
    return content


def simplify(binary, source_dir, scratch, filename, fields, tolerance):
    destination = scratch / filename
    subprocess.run(
        [
            binary,
            str(source_dir / filename),
            "-filter-fields",
            fields,
            "-simplify",
            "dp",
            f"interval={tolerance}",
            "keep-shapes",
            "-clean",
            "allow-overlaps",
            "rewind",
            "-o",
            "precision=0.00001",
            "format=geojson",
            str(destination),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
    )
    return json.loads(destination.read_bytes())["features"]


def parent_code(code, lookup):
    seen = set()
    while code in lookup and code not in seen:
        seen.add(code)
        p = lookup[code]
        if not p:
            return code
        code = p if "-" in p else code[:2] + "-" + p
    return None


def orient_chart(geom):
    if geom.geom_type == "Polygon":
        return mapping(orient(geom, sign=-1))
    if geom.geom_type == "MultiPolygon":
        return {
            "type": "MultiPolygon",
            "coordinates": [
                mapping(orient(p, sign=-1))["coordinates"] for p in geom.geoms
            ],
        }
    raise ValueError(f"Nonpolygon geometry {geom.geom_type}")


def write_layer(out, country, features, license_text, view, coverage=None):
    source = {
        "name": "Natural Earth",
        "tag": "v5.1.2",
        "viewpoint": view,
        "credit": "Made with Natural Earth",
        "license": "Public domain",
    }
    if country != "world":
        source["subdivisionReference"] = {
            "name": "AJ iso3166-2",
            "commit": "95945f3fc31f9480dc51c9094e796ded7312040e",
            "license": license_text,
        }
    layer = {"type": "FeatureCollection", "features": features, "source": source}
    if coverage:
        layer["coverage"] = coverage
    data = (
        json.dumps(
            layer,
            ensure_ascii=False,
            separators=(",", ":"),
        )
        + "\n"
    ).encode()
    (out / (country + ".json")).write_bytes(data)


def source_text(value):
    return value if value and value != "-99" else None


def world_feature(feature, country, original):
    p = feature["properties"]
    properties = {"id": country, "name": p["NAME_EN"] or p["NAME"]}
    properties["status"] = p["TYPE"]
    if note := source_text(p["NOTE_BRK"]):
        properties["note"] = note
    if code := iso2(original):
        properties["isoA2"] = code
    if code := clean_code(original["ISO_A3_EH"], 3) or clean_code(
        original["ISO_A3"], 3
    ):
        properties["isoA3"] = code
    return {
        "type": "Feature",
        "properties": properties,
        "geometry": orient_chart(shape(feature["geometry"])),
    }


def first_levels(
    raw_world,
    simplified_regions,
    units,
    iso,
    deb,
    out,
    license_text,
    viewpoint,
    corrections,
):
    rows = []
    for country, p in sorted(raw_world.items()):
        alpha2 = iso2(p)
        table = iso.get(alpha2, {})
        parents = {code: props["parentCode"] for code, props in table.items()}
        expected = {code for code in parents if parent_code(code, parents) == code}
        expected_deb = {
            code for code in deb[alpha2] if parent_code(code, deb[alpha2]) == code
        }
        children = simplified_regions[country]
        facts = {
            "country": country,
            "name": p["NAME"],
            "iso2": alpha2,
            "sourceFeatures": len(children),
            "expected": len(expected),
            "output": 0,
            "note": "",
        }
        groups = collections.defaultdict(list)
        direct = collections.Counter()
        unresolved = []
        coverage = {}
        recoded = 0
        hold = corrections["hold"].get(country)
        viewpoint_hold = viewpoint["regionalHolds"].get(country)
        supplements = corrections["supplements"][country]
        replaced = country in corrections["replace"]
        if not (hold or viewpoint_hold) and expected and expected == expected_deb:
            for child in children if not replaced else []:
                feature = child["properties"]
                source_code = feature.get("code")
                correction = corrections["features"].get(feature["id"])
                code = correction["target"] if correction else source_code
                if correction and not code:
                    coverage.setdefault("omittedFeatures", []).append(
                        {
                            "id": feature["id"],
                            "name": feature["name"],
                            "reason": correction["reason"],
                        }
                    )
                    continue
                top = parent_code(code, parents)
                if not top:
                    if correction:
                        raise ValueError(
                            f"Stale ISO target {code} for {feature['id']}."
                        )
                    unresolved.append(feature["id"])
                    continue
                if correction and source_code != code:
                    recoded += 1
                if code == top and not (correction and correction.get("part")):
                    direct[top] += 1
                groups[top].append(child)
            for supplement in supplements:
                code = supplement["target"]
                if code not in expected or direct[code]:
                    raise ValueError(f"Stale supplemental target {code}.")
                groups[code].append(units[supplement["sourceId"]])

        missing = expected - groups.keys()
        accepted_missing = corrections["missing"][country]
        if accepted_missing.keys() - missing:
            raise ValueError(f"Stale missing-subdivision entry for {country}.")
        duplicate = [code for code, count in direct.items() if count > 1]
        if viewpoint_hold:
            status = "Pending viewpoint reconciliation"
            reason = viewpoint_hold
        elif hold:
            status = "Different/outdated"
            reason = hold
        elif not expected:
            status = (
                "ISO has no first-level list"
                if alpha2 in iso
                else "Outside ISO comparison"
            )
            reason = "The ISO reference has no first-level subdivision code for this world entry."
        elif expected != expected_deb:
            status = "Different/outdated"
            reason = "The two ISO code references disagree on first-level codes."
        elif missing - accepted_missing.keys() or duplicate or unresolved:
            status = "Different/outdated"
            reason = f"{len(missing)} root codes missing, {len(unresolved)} source parts unmapped, {len(duplicate)} duplicated root codes."
        else:
            if accepted_missing:
                coverage["missingSubdivisions"] = [
                    {"id": code, "name": table[code]["name"], "reason": reason}
                    for code, reason in sorted(accepted_missing.items())
                ]
            if coverage:
                status = "Covered with stated omissions"
                reason = "Coverage metadata lists the omitted shapes."
            elif (
                supplements
                or replaced
                or any(len(group) > 1 for group in groups.values())
            ):
                status = "Merged or replaced from same source"
                reason = "Verified first-level coverage."
            else:
                status = "Matched"
                reason = "Verified first-level coverage."
            if recoded:
                reason += f" {recoded} codes use reviewed replacements."
            built = []
            for code, group in sorted(groups.items()):
                props = table[code]
                geom = unary_union([shape(f["geometry"]) for f in group])
                if not geom.is_valid:
                    raise ValueError((country, code, "invalid union"))
                notes = sorted(
                    {
                        note
                        for f in group
                        if (
                            note := f["properties"].get("note")
                            or f["properties"].get("NOTE_BRK")
                        )
                        not in (None, "", "-99")
                    }
                )
                properties = {
                    "id": code,
                    "name": props["name"],
                    "status": props["type"],
                }
                if notes:
                    properties["note"] = "; ".join(notes)
                built.append(
                    {
                        "type": "Feature",
                        "properties": properties,
                        "geometry": orient_chart(geom),
                    }
                )
            write_layer(out, country, built, license_text, viewpoint["name"], coverage)
            facts["output"] = len(built)
        facts.update(status=status, note=reason)
        rows.append(facts)

    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source_dir", type=Path)
    parser.add_argument("out_dir", type=Path)
    data_dir = Path(__file__).resolve().parents[1] / "src" / "geography"
    parser.add_argument("--view", required=True)
    parser.add_argument(
        "--viewpoints", type=Path, default=data_dir / "boundary-viewpoints.json"
    )
    parser.add_argument(
        "--corrections", type=Path, default=data_dir / "subdivision-corrections.json"
    )
    parser.add_argument("--mapshaper", default="mapshaper")
    parser.add_argument("--audit", type=Path, help="Optional country coverage CSV")
    options = parser.parse_args()
    version = subprocess.check_output([options.mapshaper, "-v"], text=True).strip()
    if version != "0.8.21":
        raise ValueError(f"Use mapshaper 0.8.21, found {version}")

    src, out = options.source_dir.resolve(), Path(abspath(options.out_dir))
    if out.exists() or out.is_symlink():
        raise FileExistsError(f"Boundary output already exists: {out}")
    viewpoints = json.loads(options.viewpoints.read_bytes())
    if options.view not in viewpoints:
        raise ValueError(f"Unknown boundary viewpoint {options.view}.")
    view = viewpoints[options.view]
    geometry = {
        "world": (
            view["worldFile"],
            view["sha256"],
            "ADM0_A3,GU_A3,NAME,NAME_EN,TYPE,NOTE_BRK",
            "8000m",
        ),
        **GEOMETRY,
    }
    raw_features = {
        key: json.loads(read_pinned(src, filename, sha256))["features"]
        for key, (filename, sha256, _, _) in geometry.items()
    }
    references = {
        key: read_pinned(src, key, digest) for key, digest in REFERENCE_HASHES.items()
    }
    iso = json.loads(references["iso3166-2.json"])
    deb = collections.defaultdict(dict)
    for item in json.loads(references["iso_3166-2-debian.json"])["3166-2"]:
        deb[item["code"][:2]][item["code"]] = item.get("parent")

    raw_world = world_index(raw_features["world"], view)
    if stale_holds := view["regionalHolds"].keys() - raw_world.keys():
        raise ValueError(f"Stale viewpoint hold IDs: {sorted(stale_holds)}.")
    corrections = correction_index(
        json.loads(options.corrections.read_bytes()),
        {
            feature["properties"]["adm1_code"]: feature["properties"]
            for feature in raw_features["regions"]
        },
        {
            feature["properties"]["GU_A3"]: feature["properties"]
            for feature in raw_features["map_units"]
        },
    )

    with tempfile.TemporaryDirectory(prefix="atlas-map-boundaries-") as temp:
        simplified = {
            key: simplify(
                options.mapshaper, src, Path(temp), filename, fields, tolerance
            )
            for key, (filename, _, fields, tolerance) in geometry.items()
        }
    units = {f["properties"]["GU_A3"]: f for f in simplified["map_units"]}
    regions = collections.defaultdict(list)
    for f in simplified["regions"]:
        p = f["properties"]
        regions[p["adm0_a3"]].append(
            {
                "type": "Feature",
                "properties": {
                    "id": p["adm1_code"],
                    "name": p["name_en"] or p["name"] or p["adm1_code"],
                    "code": source_text(p["iso_3166_2"]),
                    "note": source_text(p["note"]),
                },
                "geometry": f["geometry"],
            }
        )

    world = []
    for feature in simplified["world"]:
        country = world_id(feature["properties"], view)
        world.append(world_feature(feature, country, raw_world[country]))
    world.sort(key=lambda feature: feature["properties"]["id"])
    license_text = references["iso-3166-2-LICENSE"].decode().strip()
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out.parent, prefix=f".{out.name}-") as temp:
        candidate = Path(temp) / "layers"
        candidate.mkdir()
        write_layer(candidate, "world", world, license_text, view["name"])
        audit = first_levels(
            raw_world,
            regions,
            units,
            iso,
            deb,
            candidate,
            license_text,
            view,
            corrections,
        )
        if options.audit:
            audit_path = Path(abspath(options.audit))
            audit_mode = "w"
            if audit_path.is_relative_to(out):
                audit_path = candidate / audit_path.relative_to(out)
                audit_mode = "x"
            with audit_path.open(audit_mode, encoding="utf-8", newline="") as f:
                writer = csv.DictWriter(f, fieldnames=list(audit[0]))
                writer.writeheader()
                writer.writerows(audit)
        if out.exists() or out.is_symlink():
            raise FileExistsError(f"Boundary output already exists: {out}")
        candidate.rename(out)
    print(dict(collections.Counter(row["status"] for row in audit)))


if __name__ == "__main__":
    main()
