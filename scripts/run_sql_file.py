"""Run a plain SQL file one statement at a time (the CLI runs one per call).

    python scripts/run_sql_file.py supabase/seed_ops.sql [--remote]

For simple files only: statements end with ';' at the end of a line, and
dollar-quoted bodies ($$ ... $$) are kept whole.
"""

import argparse

from supabase_sql import run_sql


def statements(sql):
    buf, in_dollar = [], False
    for line in sql.splitlines():
        stripped = line.strip()
        if not buf and (not stripped or stripped.startswith("--")):
            continue
        buf.append(line)
        if line.count("$$") % 2 == 1:
            in_dollar = not in_dollar
        if not in_dollar and stripped.endswith(";"):
            yield "\n".join(buf).rstrip().rstrip(";")
            buf = []
    if "".join(buf).strip():
        yield "\n".join(buf)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("file")
    p.add_argument("--remote", action="store_true")
    args = p.parse_args()
    with open(args.file, encoding="utf-8") as f:
        parts = list(statements(f.read()))
    for i, stmt in enumerate(parts, 1):
        run_sql(stmt, remote=args.remote)
        print(f"  {i}/{len(parts)} ok")


if __name__ == "__main__":
    main()
