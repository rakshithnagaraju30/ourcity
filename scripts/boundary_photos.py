"""List unreferenced report uploads from the boundary archive. Defaults to the local stack."""
import argparse
import json
import os
import re
import subprocess
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

QUERY = """
with urls as (
  select photo_url url from public.reports union all select thumb_url from public.reports
  union all select after_photo_url from public.reports union all select after_photo_url from public.clearances
  union all select proof_photo_url from public.route_items union all select original_url from public.photo_redactions
  union all select redacted_url from public.photo_redactions
  union all select field.value from boundary_archive.rows a cross join lateral jsonb_each_text(a.record) field
    where field.key in ('after_photo_url','proof_photo_url','original_url','redacted_url')
       or (a.entity='reports' and a.record->>'cleared_at' is not null and field.key in ('photo_url','thumb_url'))
), candidates as (
  select distinct f.value url from boundary_archive.rows a cross join lateral jsonb_each_text(a.record) f
  where a.entity='reports' and f.key in ('photo_url','thumb_url')
)
select coalesce(json_agg(distinct o.name),'[]') from storage.objects o join candidates c
  on c.url = :'origin' || '/storage/v1/object/public/report-photos/' || o.name
where o.bucket_id='report-photos' and not exists
  (select from urls where right(split_part(url,'?',1),length(o.name)+1)='/' || o.name);
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--backup-dir', type=Path)
    parser.add_argument('--confirm-cloud', metavar='API_HOST')
    args = parser.parse_args()
    env = os.environ.copy()
    env.setdefault('PGHOST', '127.0.0.1')
    env.setdefault('PGPORT', '55322')
    env.setdefault('PGUSER', 'postgres')
    env.setdefault('PGDATABASE', 'postgres')
    local = env['PGHOST'] in ('127.0.0.1', 'localhost', '::1') and env['PGPORT'] == '55322'
    if local:
        env.setdefault('PGPASSWORD', 'postgres')
    origin = env.get('SUPABASE_URL', 'http://127.0.0.1:55321' if local else '').rstrip('/')
    api = urlsplit(origin)
    if not api.hostname or api.username or api.password or api.path or api.query or api.fragment:
        parser.error('Supply the Supabase API origin in SUPABASE_URL.')
    local_api = api.hostname in ('127.0.0.1', 'localhost', '::1')
    if local != local_api or (not local and api.scheme != 'https'):
        parser.error('Select a matching database and Storage environment.')
    if args.apply and not local and args.confirm_cloud != api.hostname:
        parser.error('Cloud deletion requires explicit confirmation of the API hostname.')
    if args.apply and not args.backup_dir:
        parser.error('--apply requires --backup-dir for a recoverable copy of each object.')

    # Keep reference-bearing tables locked from verification through the Storage
    # API operation. Storage owns its metadata and removes it via the API.
    with subprocess.Popen(['psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-v', 'origin=' + origin],
                          text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env) as db:
        try:
            db.stdin.write('begin;\n')
            if args.apply:
                db.stdin.write('lock table public.reports,public.clearances,public.route_items,'
                               'public.photo_redactions,boundary_archive.rows in share mode;\n')
            db.stdin.write(QUERY)
            db.stdin.flush()
            names = json.loads(db.stdout.readline())
            print(f'{len(names)} unreferenced Storage candidates')
            for name in names:
                print(name)
                if not args.apply:
                    continue
                if not re.fullmatch(r'(?:thumb/)?[0-9a-fA-F-]{36}\.(?:webp|jpg|jpeg|heic|heif)', name):
                    raise ValueError('Unrecognised upload key. Review manually.')
                key = env['SUPABASE_SERVICE_ROLE_KEY']
                headers = {'apikey': key, 'Authorization': 'Bearer ' + key}
                url = origin + '/storage/v1/object/' + 'report-photos/' + name
                with urlopen(Request(url, headers=headers), timeout=30) as response:
                    data = response.read()
                target = args.backup_dir / name
                target.parent.mkdir(parents=True, exist_ok=True)
                if not target.exists():
                    with target.open('xb') as backup:
                        backup.write(data)
                        backup.flush()
                        os.fsync(backup.fileno())
                if not data or target.read_bytes() != data:
                    raise ValueError('Backup verification failed')
                with urlopen(Request(url, headers=headers, method='DELETE'), timeout=30) as response:
                    response.read()
            db.stdin.write('commit;\n')
        finally:
            db.stdin.close()
        if db.wait() != 0:
            raise RuntimeError('Database verification failed')


if __name__ == '__main__':
    main()
