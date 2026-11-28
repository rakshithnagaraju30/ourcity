"""Run SQL against the project's Supabase database through the Supabase CLI.

Uses `supabase db query`, so no database driver or password is needed:
local runs hit the Docker stack, --remote runs hit the linked cloud project.
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def sql_literal(value):
    """A safe SQL literal for a Python str / number / None."""
    if value is None:
        return "null"
    if isinstance(value, (int, float)):
        return repr(value)
    return "'" + str(value).replace("'", "''") + "'"


def run_sql(sql, remote=False):
    """Runs a SQL script and returns the rows of its LAST statement (list of dicts)."""
    npx = shutil.which("npx") or shutil.which("npx.cmd")
    if not npx:
        sys.exit("npx not found. Install Node.js, then run this from the project folder.")

    fd, path = tempfile.mkstemp(suffix=".sql")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(sql)
        cmd = [npx, "supabase", "db", "query", "-o", "json", "--file", path]
        if remote:
            cmd += ["--remote", "--yes"]
        proc = subprocess.run(cmd, cwd=PROJECT_ROOT, capture_output=True, text=True, encoding="utf-8")
    finally:
        os.remove(path)

    if proc.returncode != 0:
        sys.exit(f"SQL failed:\n{proc.stderr.strip() or proc.stdout.strip()}")
    out = proc.stdout.strip()
    if not out.startswith("{"):
        return []  # a statement with no result rows (e.g. DO): the CLI prints its tag
    try:
        return json.loads(out).get("rows", [])
    except json.JSONDecodeError:
        sys.exit(f"Unexpected output from supabase db query:\n{proc.stdout[:2000]}")
