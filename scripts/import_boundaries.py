"""Import any city's ward (or other) boundaries from GeoJSON into `jurisdictions`.

Reusable for every city: source files name their properties differently, so
--mapping says which property feeds which column.

    python scripts/import_boundaries.py --file wards.geojson --city-slug delhi \
        --mapping '{"name": "Ward_Name", "code": "Ward_No"}' [--remote]

Mapping values can be:
    "PropName"                                   copy that property
    {"value": "MCD"}                             the same value for every feature
    {"template": "Ward {PRABHAG_NO}"}            properties filled into a text
    {"from": "Ward_No", "rules": [["^NDMC_", "NDMC"], [".*", "MCD"]]}
                                                 first regex that matches the
                                                 property gives the value
Columns: name, code (required), zone, authority (optional).

Hierarchy (state > district > block > ulb > zone > ward): link each feature
to its parent with --parent-level, and optionally --parent-code:
    --parent-level zone --parent-code "{WARD}"   parent code read from each
                                                 feature (same {Prop} syntax)
    --parent-level ulb --parent-code BMC         one parent for the whole file
    --parent-level zone                          no code: the zone containing
                                                 a point inside the feature
Import parents before children. After every import the closure table
(jurisdiction_tree) is rebuilt and reports re-resolve their ward / zone /
ULB / district.

Each geometry is simplified (ST_SimplifyPreserveTopology, default 0.0001 deg,
about 10 m), forced to MultiPolygon / SRID 4326, and upserted on (city, level, code),
so re-running updates instead of duplicating. A bad feature is skipped and
reported; it never fails the whole run. Afterwards the city's bounding box is
recomputed and existing reports / spots are linked to their wards.
"""

import argparse
import json
import re
import sys

from supabase_sql import run_sql, sql_literal

COLUMNS = ("name", "code", "zone", "authority")
GEOMETRY_TYPES = ("Polygon", "MultiPolygon")
BATCH_SIZE = 40  # features per SQL statement


def parse_args():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--file", required=True, help="GeoJSON FeatureCollection, lon/lat (EPSG:4326 / CRS84)")
    p.add_argument("--city-slug", required=True, help="cities.slug the boundaries belong to")
    p.add_argument("--level", default="ward", help="jurisdictions.level (default: ward)")
    p.add_argument("--mapping", required=True, help="JSON mapping of our columns to GeoJSON properties")
    p.add_argument("--tolerance", type=float, default=0.0001, help="simplify tolerance in degrees (default 0.0001)")
    p.add_argument("--title-case-names", action="store_true", help="'CHANDNI CHOWK' -> 'Chandni Chowk'")
    p.add_argument("--keep-upper", default="", help="comma-separated words to keep in capitals, e.g. NDMC,MCD")
    p.add_argument("--remote", action="store_true", help="import into the linked cloud project instead of local")
    p.add_argument("--dry-run", action="store_true", help="read and check the file only; write nothing")
    p.add_argument("--parent-level", help="level of each feature's parent, e.g. zone for a ward file")
    p.add_argument("--parent-code", help="parent code: a literal, or a {Prop} template filled per feature; "
                                         "omit to find the parent spatially")
    return p.parse_args()


def compile_mapping(raw):
    try:
        mapping = json.loads(raw)
    except json.JSONDecodeError as e:
        sys.exit(f"--mapping is not valid JSON: {e}")
    if not isinstance(mapping, dict) or "name" not in mapping or "code" not in mapping:
        sys.exit('--mapping must be an object with at least "name" and "code"')
    unknown = set(mapping) - set(COLUMNS)
    if unknown:
        sys.exit(f"--mapping has unknown columns: {', '.join(sorted(unknown))} (allowed: {', '.join(COLUMNS)})")

    getters = {}
    for column, spec in mapping.items():
        if isinstance(spec, str):
            getters[column] = lambda props, key=spec: props.get(key)
        elif isinstance(spec, dict) and "template" in spec:
            def template_getter(props, template=spec["template"]):
                try:
                    return template.format_map({k: ("" if v is None else v) for k, v in props.items()})
                except (KeyError, ValueError):
                    return None

            getters[column] = template_getter
        elif isinstance(spec, dict) and "value" in spec:
            getters[column] = lambda props, value=spec["value"]: value
        elif isinstance(spec, dict) and "from" in spec and "rules" in spec:
            rules = [(re.compile(pattern), value) for pattern, value in spec["rules"]]

            def rule_getter(props, key=spec["from"], rules=rules):
                source = props.get(key)
                if source is None:
                    return None
                for pattern, value in rules:
                    if pattern.search(str(source)):
                        return value
                return None

            getters[column] = rule_getter
        else:
            sys.exit(f'--mapping for "{column}" must be a property name, {{"value": ...}}, {{"template": ...}} or {{"from": ..., "rules": [...]}}')
    return getters


def clean(value):
    if value is None:
        return None
    text = str(value).strip()
    return text or None


def title_case(text, keep_upper=frozenset()):
    def word(m):
        w = m.group(0)
        return w.upper() if w.upper() in keep_upper else w.capitalize()

    return re.sub(r"[A-Za-z]+('[A-Za-z]+)?", word, text.lower())


def parent_code_getter(spec):
    """--parent-code: None, a literal code, or a {Prop} template filled per feature."""
    if spec is None:
        return lambda props: None
    if "{" in spec:
        def get(props):
            try:
                return spec.format_map({k: ("" if v is None else v) for k, v in props.items()})
            except (KeyError, ValueError):
                return None
        return get
    return lambda props: spec


def read_features(path, getters, title_names, keep_upper=frozenset(), parent_code=lambda props: None):
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, json.JSONDecodeError) as e:
        sys.exit(f"Could not read {path}: {e}")
    features = data.get("features") if isinstance(data, dict) else None
    if not isinstance(features, list):
        sys.exit(f"{path} is not a GeoJSON FeatureCollection")

    good, skipped, seen_codes = [], [], set()
    for index, feature in enumerate(features):
        props = (feature or {}).get("properties") or {}
        values = {column: clean(get(props)) for column, get in getters.items()}
        label = values.get("code") or values.get("name") or f"feature #{index}"
        geometry = (feature or {}).get("geometry")

        if not geometry or geometry.get("type") not in GEOMETRY_TYPES or not geometry.get("coordinates"):
            skipped.append((label, "missing or non-polygon geometry"))
            continue
        if not values.get("name") or not values.get("code"):
            skipped.append((label, "missing name or code"))
            continue
        if values["code"] in seen_codes:
            skipped.append((label, "duplicate code in file"))
            continue
        seen_codes.add(values["code"])

        if title_names:
            values["name"] = title_case(values["name"], keep_upper)
        good.append({"idx": index, **{c: values.get(c) for c in COLUMNS}, "geojson": json.dumps(geometry),
                     "parent_code": clean(parent_code(props))})
    return len(features), good, skipped


def build_sql(features, city_id, level, tolerance, parent_level=None):
    """One statement (the CLI runs one per call): import_jurisdiction() per feature."""
    rows = ",\n".join(
        "(" + ", ".join(sql_literal(f[k]) for k in ("idx", "code", "name", "zone", "authority", "geojson", "parent_code")) + ")"
        for f in features
    )
    return f"""
select json_agg(json_build_object(
         'idx', f.idx, 'code', f.code,
         'outcome', public.import_jurisdiction({sql_literal(level)}, f.code, f.name, f.zone, f.authority,
                                               {int(city_id)}, f.gj, {float(tolerance)},
                                               {sql_literal(parent_level)}, f.parent_code))
       order by f.idx) as result
from (values
{rows}
) as f (idx, code, name, zone, authority, gj, parent_code)
"""


def city_id_for(slug, remote):
    rows = run_sql(f"select id from public.cities where slug = {sql_literal(slug)}", remote=remote)
    if not rows:
        sys.exit(f"No city with slug '{slug}'. Add it to the cities table first.")
    return rows[0]["id"]


def main():
    args = parse_args()
    getters = compile_mapping(args.mapping)
    keep_upper = frozenset(w.strip().upper() for w in args.keep_upper.split(",") if w.strip())
    if args.parent_code and not args.parent_level:
        sys.exit("--parent-code needs --parent-level")
    total, features, skipped = read_features(args.file, getters, args.title_case_names, keep_upper,
                                             parent_code_getter(args.parent_code))

    print(f"Read {total} features from {args.file}")
    if args.dry_run:
        print(f"Dry run: {len(features)} would be imported, {len(skipped)} skipped")
        for label, reason in skipped:
            print(f"  skipped {label}: {reason}")
        return
    if not features:
        sys.exit("Nothing to import.")

    target = "cloud (linked project)" if args.remote else "local"
    city_id = city_id_for(args.city_slug, args.remote)
    print(f"Importing {len(features)} into {target} as level '{args.level}' for city '{args.city_slug}'...")
    # In batches: one huge statement can exceed the cloud's query time limit.
    results = []
    for start in range(0, len(features), BATCH_SIZE):
        batch = features[start : start + BATCH_SIZE]
        rows = run_sql(build_sql(batch, city_id, args.level, args.tolerance, args.parent_level), remote=args.remote)
        results += (rows[0].get("result") if rows else None) or []
        print(f"  {min(start + BATCH_SIZE, len(features))}/{len(features)}", flush=True)

    # Then: recompute the city's bounding box, and link existing reports/spots.
    after = run_sql(
        f"select public.refresh_city_bounds({int(city_id)}) is null as bounds, "
        f"public.relink_city_jurisdictions({int(city_id)}) as links",
        remote=args.remote,
    )
    links = after[0]["links"] if after else 0
    # Wards and zones that still have no parent hang under a ULB derived from
    # their authority column (MCD, BMC…), until real ULB boundaries are loaded.
    if args.level in ("ward", "zone"):
        run_sql(f"select public.derive_ulbs_from_authority({int(city_id)}) as ulbs", remote=args.remote)
    # Parents may have changed: rebuild the closure table, re-resolve reports.
    tree = run_sql(
        f"select public.rebuild_jurisdiction_tree() as tree_rows, "
        f"public.refresh_report_hierarchy({int(city_id)}) as reports",
        remote=args.remote,
    )

    counts = {"inserted": 0, "updated": 0}
    problems, orphans = [], []
    for r in results:
        outcome = r["outcome"]
        base = outcome.split(" (")[0]
        if base in counts:
            counts[base] += 1
            if "no parent found" in outcome:
                orphans.append(r["code"])
        else:
            problems.append((r["code"], outcome))

    print()
    print(f"  features read : {total}")
    print(f"  inserted      : {counts['inserted']}")
    print(f"  updated       : {counts['updated']}")
    print(f"  skipped       : {len(skipped) + len(problems)}")
    for label, reason in skipped + problems:
        print(f"    - {label}: {reason}")
    print(f"  report links  : {links} new (existing reports matched to these areas)")
    print("  city bounding box recomputed")
    if args.parent_level:
        linked = counts["inserted"] + counts["updated"] - len(orphans)
        print(f"  parent {args.parent_level:<7}: {linked} linked, {len(orphans)} not found")
        for code in orphans[:20]:
            print(f"    - {code}: no {args.parent_level} found")
    if tree:
        print(f"  hierarchy     : {tree[0]['tree_rows']} tree rows, {tree[0]['reports']} reports re-resolved")


if __name__ == "__main__":
    main()
