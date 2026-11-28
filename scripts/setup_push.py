"""Turn on worker web push for one environment (local, or --remote for cloud).

    python scripts/setup_push.py --vapid-file path/to/vapid.json [--remote]

vapid.json is {"publicKey": "...", "privateKey": "..."}; make one with
`npx web-push generate-vapid-keys --json > vapid.json` and keep it out of git.

What it does (secrets are never printed):
  - edge function secrets: PUSH_DISPATCH_SECRET, VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY, VAPID_SUBJECT
      local  -> supabase/functions/.env   (git-ignored)
      remote -> `supabase secrets set`
  - database vault: push_dispatch_url + push_dispatch_secret, which the
    severe-report trigger and the morning digest use to call push-dispatch
  - app: VITE_VAPID_PUBLIC_KEY in .env.local / .env.cloud.local
Without this, pushes are simply off and nothing else breaks.
"""

import argparse
import json
import os
import secrets
import shutil
import subprocess
import sys
import tempfile

from supabase_sql import PROJECT_ROOT, run_sql, sql_literal


def set_env_line(path, key, value):
    lines = []
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            lines = [l for l in f.read().splitlines() if not l.startswith(f"{key}=")]
    lines.append(f"{key}={value}")
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--vapid-file", required=True)
    p.add_argument("--remote", action="store_true")
    p.add_argument("--subject", default="https://our-city.example", help="VAPID contact URL (mailto: or https:)")
    args = p.parse_args()

    with open(args.vapid_file, encoding="utf-8") as f:
        vapid = json.load(f)
    dispatch_secret = secrets.token_urlsafe(32)
    fn_env = {
        "PUSH_DISPATCH_SECRET": dispatch_secret,
        "VAPID_PUBLIC_KEY": vapid["publicKey"],
        "VAPID_PRIVATE_KEY": vapid["privateKey"],
        "VAPID_SUBJECT": args.subject,
    }

    if args.remote:
        ref_path = os.path.join(PROJECT_ROOT, "supabase", ".temp", "project-ref")
        with open(ref_path, encoding="utf-8") as f:
            ref = f.read().strip()
        url = f"https://{ref}.supabase.co/functions/v1/push-dispatch"
        fd, env_path = tempfile.mkstemp(suffix=".env")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                f.write("".join(f"{k}={v}\n" for k, v in fn_env.items()))
            npx = shutil.which("npx") or shutil.which("npx.cmd")
            proc = subprocess.run([npx, "supabase", "secrets", "set", "--env-file", env_path, "--yes"],
                                  cwd=PROJECT_ROOT, capture_output=True, text=True)
            if proc.returncode != 0:
                sys.exit(f"supabase secrets set failed: {proc.stderr.strip()[:500]}")
        finally:
            os.remove(env_path)
        app_env = os.path.join(PROJECT_ROOT, ".env.cloud.local")
        print("edge function secrets set on the cloud project")
    else:
        # From inside the database container, the API gateway is reachable by name.
        url = "http://supabase_kong_civic-reporter:8000/functions/v1/push-dispatch"
        fn_env_path = os.path.join(PROJECT_ROOT, "supabase", "functions", ".env")
        for k, v in fn_env.items():
            set_env_line(fn_env_path, k, v)
        app_env = os.path.join(PROJECT_ROOT, ".env.local")
        print("wrote supabase/functions/.env (restart `npx supabase start` to load it)")

    sql = f"""
    do $setup$
    declare v_id uuid;
    begin
      select id into v_id from vault.secrets where name = 'push_dispatch_url';
      if v_id is null then perform vault.create_secret({sql_literal(url)}, 'push_dispatch_url');
      else perform vault.update_secret(v_id, {sql_literal(url)}); end if;
      select id into v_id from vault.secrets where name = 'push_dispatch_secret';
      if v_id is null then perform vault.create_secret({sql_literal(dispatch_secret)}, 'push_dispatch_secret');
      else perform vault.update_secret(v_id, {sql_literal(dispatch_secret)}); end if;
    end
    $setup$
    """
    run_sql(sql, remote=args.remote)
    print(f"vault: push_dispatch_url = {url}, push_dispatch_secret stored")

    set_env_line(app_env, "VITE_VAPID_PUBLIC_KEY", vapid["publicKey"])
    print(f"VITE_VAPID_PUBLIC_KEY added to {os.path.basename(app_env)}")


if __name__ == "__main__":
    main()
