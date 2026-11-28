"""Export one city's boundaries as static GeoJSON for the map.

    python scripts/export_boundaries.py --city-slug delhi [--remote]

Writes two immutable files (regenerate only when boundaries are re-imported):
    public/boundaries/<slug>.json          wards: numeric `id` + name, code, zone, authority
    public/boundaries/<slug>-outline.json  the city's own outline (all wards merged)
No report counts: those come from the ward_report_counts RPC at runtime.
"""

import argparse
import json
import os

from supabase_sql import PROJECT_ROOT, run_sql, sql_literal

PRECISION = 5  # decimal places, about 1 m


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--city-slug", required=True)
    p.add_argument("--level", default="ward")
    p.add_argument("--remote", action="store_true", help="export from the linked cloud project instead of local")
    p.add_argument("--out-dir", default=os.path.join(PROJECT_ROOT, "public", "boundaries"))
    args = p.parse_args()

    slug, level = sql_literal(args.city_slug), sql_literal(args.level)
    rows = run_sql(
        f"""
        select
          json_build_object('type', 'FeatureCollection', 'features', coalesce(json_agg(json_build_object(
            'type', 'Feature',
            'id', j.id,
            'properties', json_build_object('name', j.name, 'code', j.code, 'zone', j.zone, 'authority', j.authority),
            'geometry', extensions.st_asgeojson(j.geom, {PRECISION})::json
          ) order by j.id), '[]'::json)) as wards,
          json_build_object('type', 'FeatureCollection', 'features', json_build_array(json_build_object(
            'type', 'Feature',
            'properties', json_build_object('city', c.slug),
            -- A tiny buffer out and back closes the slivers between neighbouring
            -- wards, so the outline is the city's edge, not every ward edge.
            'geometry', extensions.st_asgeojson(
              extensions.st_simplifypreservetopology(
                extensions.st_buffer(extensions.st_buffer(extensions.st_union(j.geom), 0.0003), -0.0003),
                0.0002),
              {PRECISION})::json
          ))) as outline
        from public.jurisdictions j
        join public.cities c on c.id = j.city_id
        where c.slug = {slug} and j.level = {level} and j.geom is not null
        group by c.slug
        """,
        remote=args.remote,
    )
    if not rows:
        raise SystemExit(f"No {args.level} boundaries for '{args.city_slug}'. Import them first.")

    os.makedirs(args.out_dir, exist_ok=True)
    for name, data in ((f"{args.city_slug}.json", rows[0]["wards"]), (f"{args.city_slug}-outline.json", rows[0]["outline"])):
        path = os.path.join(args.out_dir, name)
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f, separators=(",", ":"))
        print(f"wrote {os.path.relpath(path, PROJECT_ROOT)}  ({os.path.getsize(path) // 1024} KB)")
    print(f"{len(rows[0]['wards']['features'])} features")


if __name__ == "__main__":
    main()
