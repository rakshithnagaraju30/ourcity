# OurCity

Civic garbage-reporting web app for Indian cities. Anyone can report a pile of
waste from their phone in four taps. The city's workers clear it with photo
proof, the public checks that it really is clean, and the authority dashboard
measures what matters most: how often a spot marked clean comes back.

Stack: React + Vite (JavaScript), Tailwind CSS v4, MapLibre GL JS, CARTO
Positron basemap, Supabase (Postgres + PostGIS + pg_cron, Auth, Storage,
Edge Functions), run locally with the Supabase CLI or against a cloud project.

## What's in it

| Area | Who | Where | Login |
| --- | --- | --- | --- |
| OurCity landing page | anyone | `/` | none |
| [Public map and reporting](#public-map-and-reporting) | anyone | `/map`, `/report/<id>` | none (anonymous) |
| [Spot lifecycle](#spot-lifecycle): driver route sheets, chronic spots, impact numbers | drivers, public | `/route/<code>`, `/chronic/<city>`, `/impact/<city>` | none (the URL is the key) |
| [Community verification](#spot-lifecycle) | anyone viewing a cleared spot | detail panel | none |
| [Ward boundaries](#ward-boundaries) | everyone | map layer | none |
| [Worker app](#workers-and-offices) (installable PWA) | sanitation workers | `/work/` | sign-in link or phone OTP |
| [Office](#workers-and-offices) | zone office admins | `/office` | email |
| [Authority dashboard](#authority-dashboard-dashboard) | city and zone authorities | `/dashboard` | email |
| [Registry](#registry-dashboardregistry): contractors, vehicles, daily assignments, collection performance | city authorities (zone: assignments only) | `/dashboard/registry` | email |
| ["Van didn't come"](#missed-collections-van-didnt-come) | anyone | map screen button | none (anonymous) |
| [Administrative hierarchy](#administrative-hierarchy) | everyone (data layer) | state → district → block → ULB → zone → ward | — |

Every data restriction is a Postgres row-level-security policy, never a
filter in React. `npm run test:rls` checks them (135 checks).

## Prerequisites

- Node.js 22.12+ (Node 22 or 24 LTS)
- Python 3 (boundary import and export scripts)
- **Docker Desktop must be installed and running before you start the local Supabase stack.**

## 1. Install

```bash
cd our-city
npm install
```

## 2. Start the local Supabase stack

Make sure Docker Desktop is running, then:

```bash
npx supabase start
```

The first run downloads the Docker images and takes a few minutes. When it finishes, it prints the local API URL and keys. You can print them again at any time:

```bash
npx supabase status
```

Local services:

- API: http://127.0.0.1:55321
- Studio: http://127.0.0.1:55323
- Postgres: postgresql://postgres:postgres@127.0.0.1:55322/postgres
- Mailpit (sign-in emails): http://127.0.0.1:55324

To stop the stack:

```bash
npx supabase stop
```

Apply migrations added later with `npx supabase migration up`, which keeps
your data. `npx supabase db reset` rebuilds the database from scratch and
removes imported wards, so re-run the imports afterwards.

## 3. Configure environment

```bash
cp .env.example .env.local
```

Fill in `.env.local`:

| Variable                 | Value                                                     |
| ------------------------ | --------------------------------------------------------- |
| `VITE_SUPABASE_URL`      | API URL from `npx supabase status` (`http://127.0.0.1:55321`) |
| `VITE_SUPABASE_ANON_KEY` | anon / publishable key from `npx supabase status`. Never the secret key: the app refuses to start with one. |
| `VITE_CARTO_API_KEY`     | your CARTO API key (may be empty)                         |
| `VITE_WORKER_AUTH_MODE`  | `magicLink` (default) or `phoneOtp`                       |
| `VITE_VAPID_PUBLIC_KEY`  | web push public key, written by `scripts/setup_push.py`   |

`.env.local` is git-ignored.

## 4. Run

| Command | Backend |
| --- | --- |
| `npm run dev` | local Supabase in Docker (`.env.local`) |
| `npm run cloud` | Supabase cloud project (`.env.cloud.local`, see [Supabase cloud](#supabase-cloud)) |
| `npm run demo` | **Demo mode**: an in-memory stand-in with sample reports. No Docker, no keys, nothing saved. The worker, office and dashboard pages are not available in it. |
| `npm run build` / `npm run build:cloud` | production build |
| `npm run lint` | oxlint |
| `npm run test:rls` | the row-level-security checklist (local stack) |

Open http://localhost:5173.

## Public map and reporting

The landing page at `/` uses the same map renderer and ward data as `/map`.
Older links such as `/?city=mumbai` and `/?report=1` still open the map.
New QR codes point to `/map?city=<slug>&report=1`.

The landing page’s [illustrative cleanup comparison](public/landing/cleanup-comparison.webp)
was generated with built-in ImageGen. It is separate from the live report feed.

<details>
<summary>Cleanup comparison image prompt</summary>

> Use case: photorealistic-natural. Asset: one website before/after illustration as an edge-to-edge diptych. Show the exact same quiet residential street corner in Delhi, India, from a locked identical perspective and framing in both halves, camera looking perpendicular at a weathered light-blue and ochre plaster wall, raised concrete curb with small weeds and a leafy tree along the wall, overcast warm morning light. Left half: loose bags and visible non-graphic household litter beside the curb. Right half: exactly the same scene after crews removed only the garbage; preserve wall, tree, curb, light and camera position. Each half must be the same size, divider exactly in the horizontal center, wide landscape composition, identical placement of all permanent elements for an interactive comparison slider. Documentary photography, modest realistic scenery, no people, no legible text, no logos, no borders, no labels, no watermark.

</details>

Mobile-first and map-dominant: every control floats over the map.

- **Map.** The spot filter shows **All Status**, **Unresolved** (open or being
  cleared), or **Resolved** (cleanup complete). Rated pins use amber, orange, red and dark red for Minor through Critical severity. A single unrated pin is terracotta. Each cluster shows its report count and uses its highest recorded severity. Groups with no ratings use orange for 2–4 reports, red for 5–14, and dark red for 15 or more. Panning refetches the visible area, capped at 1000 reports.
- **Cities.** A city picker lists cities with `is_active = true`, and the
  choice is remembered. The map is framed and bounded to the city's ward extent.
- **Wards.** Boundaries drawn under the pins, shaded by open reports, with a
  hover card (tap on phones) showing the ward, authority and counts. A chip
  shows open reports in the wards currently in view.
- **Report a spot.** A four-step wizard:
  1. **Photo.** Compressed in the browser to WebP (JPEG fallback; HEIC is
     uploaded as-is), plus a small thumbnail. GPS is read when the photo is
     taken. If GPS is missing or worse than 50 m, a pin appears to drag or tap
     into place.
  2. **Waste type.** Garbage pile, overflowing bin, construction debris, dead
     animal, burning waste, or something else.
  3. **Severity.** Minor, Moderate, Severe, or Critical.
  4. **Landmark.** Free text, with nearby place suggestions.
  5. Only when the spot already exists and is chronic: **"This keeps coming
     back"**, the reporter's guess at the cause.

  The success screen shows the ward and constituencies the spot is in, and
  their officials on record.
- **Report detail.** `/report/<id>` is a real, shareable URL: a left panel on
  desktop, a draggable sheet on phones. It shows the photo, area name,
  landmark, days open, waste type, a "People saw it" count with an **"I saw
  this too"** button, directions and share. A cleared report shows a
  **before / after slider**. While the clearing is still being checked, it
  also shows the community verification question.
- **Anonymous, with abuse limits.** There are no accounts. Each device gets a
  random ID (not a hash of browser traits). The database caps each device at
  `daily_report_limit()` = 5 reports per India calendar day (HTTP 429), forces
  status and timestamps on insert, accepts only photos from the app's own
  storage bucket, and checks the selected city's ward polygons before accepting the report.
- **Area names.** Looked up once per report with OpenStreetMap Nominatim
  (queued at 1 request per second), then cached in the database. To change
  provider, edit `src/lib/geocode.js` only.

## Project structure

```
src/
  App.jsx               public map
  Root.jsx              small path router (each page is its own chunk)
  components/           map, wizard steps, detail panel, sign-in form
  hooks/                reports in view, cities, wards, report detail, daily limit
  lib/                  Supabase clients (public and ops), geocoding, image
                        compression, device ID, status / severity / category lists
  pages/
    DriverPage.jsx      /route/<code>
    ChronicPage.jsx     /chronic/<city>
    ImpactPage.jsx      /impact/<city>
    work/               /work/ worker PWA (Today list, offline clear queue)
    office/             /office zone office
    dashboard/          /dashboard authority dashboard
  config/               ward choropleth colour breaks
public/
  boundaries/           static ward GeoJSON per city (generated)
  work/                 worker PWA manifest, service worker, icons
scripts/                boundary import and export, accounts, push setup, SQL runner
supabase/
  config.jsonc          local stack config
  migrations/           SQL migrations (schema, RLS, functions, tuning files)
  functions/            edge functions: worker-access, push-dispatch
  seed.sql              city catalogue
  seed_boundary_samples.sql   optional local reports, after importing real Delhi wards
  seed_ops.sql          worker and office test data
  tests/rls_checklist.sql
```

**Tuning files.** Each group of named constants is defined in exactly one place:

| File | Constants |
| --- | --- |
| `supabase/migrations/20261124000008_report_abuse_controls.sql` | reports per device per day |
| `supabase/migrations/20261125000013_spot_tuning.sql` | spot match radius, chronic threshold |
| `supabase/migrations/20261126000024_ops_tuning.sql` | proof radius, worker digest time |
| `supabase/migrations/20261126000029_dashboard_tuning.sql` | hex size, black-spot thresholds, bin distance, reopen radius, stale window, refresh interval |
| `supabase/migrations/20261126000031_registry_tuning.sql` | performance period (30 days), registry refresh (15 min), missed-collection cap per device, plate normalisation and format check |
| `src/config/wardChoropleth.js` | ward map colour breaks |

## Spot lifecycle

A **report** is an event; a **spot** is the place it attaches to. Every new
report joins the nearest spot within the match radius (50 m) or makes a new
one, so the same corner reported eleven times is one spot with eleven
reports. A spot that has come back at least twice after being cleared is
**chronic**, and its cause is the answer most of its reporters gave.

Pages (no login: the URL is the key):

| Page | What it is |
| --- | --- |
| `/route/<vehicle code>` | The driver's route sheet for today, built for a cheap phone and poor signal: no map, small photos, big controls. Clearing needs a proof photo taken within the proof radius (100 m). Every action is queued on the phone first, so a dropped connection loses nothing. Chronic spots predicted to be dirty again are added before anyone reports them. Sample: `/route/sample-van-dl1` |
| `/chronic/<city slug>` | Chronic spots grouped by cause, each group headed by the remedy it needs, with the ward councillor. Sample: `/chronic/delhi` |
| `/impact/<city slug>` | The five impact numbers: median hours to clear; share of clearings that came back within 30 days; days between recurrences; spots fixed for good, with the cleanings that avoided; and spots cleared before anyone reported them. Sample: `/impact/delhi` |

**Community verification.** Anyone viewing a cleared spot sees the before and
after photos and answers "Is this actually clean?". Two "yes" votes verify the
clearing. Two "no" votes reject it, reopen its reports and flag the spot. One
vote per device per clearing.

**Tuning:** the match radius, chronic threshold and proof radius are in
`supabase/migrations/20261125000013_spot_tuning.sql`. Edit the number and run
that function in the Studio SQL editor (http://127.0.0.1:55323) to apply it
without losing data.

**Admin tasks** (Studio SQL editor; there is no UI for these):

```sql
-- add a vehicle to a route sheet (or import the fleet as a CSV in the
-- Registry). `code` is the driver page key; leave it out to get a random one.
insert into vehicles (city_id, registration_number, vehicle_class, jurisdiction_id) values (…);
-- a spot is fixed for good (bin installed, route changed…)
select mark_spot_fixed('<spot id>', 'Bin installed by ward office');
-- build route sheets by hand (pg_cron also runs this daily at 05:00 IST)
select build_route_sheets(india_today());
```

## Supabase cloud

1. Create a project at supabase.com (region: Mumbai), then `npx supabase login`.
2. `npm run db:link -- --project-ref <project ref>`
3. `npm run db:push:seed` (or `npm run db:push` without the sample data): creates
   all tables, functions, the `report-photos` bucket and its upload rules.
4. Copy `.env.cloud.example` to `.env.cloud.local` and fill in the project URL
   and the **publishable / anon** key (never the secret key).
5. `npm run cloud` runs the app against the cloud project; `npm run dev` still
   uses local Docker. Photos land in Storage → `report-photos`.

## Deploy the website from GitHub to Vercel

Import the GitHub repository in Vercel and select the folder containing
`package.json` as the root. Use Node.js 22.x or 24.x. The checked-in
`vercel.json` sets the Vite preset, runs `npm run build:cloud`, serves `dist`,
and routes direct links such as `/leaderboard` and `/report/<id>` to the app.

In Vercel's **Production** environment, set `VITE_SUPABASE_URL` to the hosted
project URL and `VITE_SUPABASE_ANON_KEY` to its publishable or legacy anon key.
Use the same variable names as `.env.cloud.example`. Copy the configured
browser-side CARTO key if your map uses one. Set Preview variables too if you
intend those deployments to use that Supabase project. Preview reports saved
against the production project are visible on the production map.

The public map and reporting are anonymous. For department sign-in, set the
production Site URL in Supabase Auth and allow the deployed callback paths
`/work/`, `/office`, `/dashboard/authority` and `/dashboard/registry`. Worker
link creation and push notifications also use Supabase Edge Functions. Private
keys and dispatch secrets belong in Supabase, outside the Vite build.

## Cleanup Driver and community verification

The native Android app provides public ward-based task discovery and driving
directions. Drivers sign in with their office-issued worker account to capture
and upload GPS-based cleanup evidence. Android and the web worker app share the
`clearances` workflow, office review, and report/spot status transitions.

The public report panel shows both photos and the verification state after
the database accepts a cleanup. Citizens can verify the cleanup or send a
reason for reporting it incorrect. Rejection reopens the work and keeps the
original report and submitted cleanup evidence in history.

See [the Android guide](android-driver/README.md) for the build, Cloud rollout
order, worker sign-in and API contracts. Run the driver database regression
against **local** Supabase. From PowerShell at the repository root:

```powershell
Get-Content -Raw supabase/tests/cleanup_driver.sql | docker exec -i supabase_db_civic-reporter psql -X -U postgres -v ON_ERROR_STOP=1
```

## City boundary validation and maintenance

PostGIS checks the selected city against its imported ward polygons with `ST_Covers`.
An outer edge or hole edge is included. A hole interior, a gap between wards, or a
point in another city is outside. The simplified display outline and rectangular
map extent are used only for presentation. The form checks GPS, pin edits and
city changes, then checks again before uploading. The database also validates direct
inserts and location updates. The missed-collection RPC now requires `p_city_id`.
Deploy the web client and migrations together.

The demo uses the existing exported ward files. After changing ward geometry, run
the existing import and export for the same city and database, then rerun the audit.
On a **fresh local stack**, import the real wards before optionally running
`psql "$localDb" -f supabase/seed_boundary_samples.sql` once for the sample route,
reports and RLS fixtures. The seed never supplies synthetic reporting boundaries.

### Audit and clean local data

Run these PowerShell commands from the repository root. The audit lists city, coordinates,
IDs, reason, counts, known dependent rows and database foreign keys. It rolls back.
The execution pass repeats the audit under write locks, archives the affected rows in
the private `boundary_archive.rows` table and commits the deletions and statistics together.

```powershell
$localDb = 'postgresql://postgres:postgres@127.0.0.1:55322/postgres'
npx supabase migration up --local
psql "$localDb" -X -f scripts/boundary_cleanup.sql -o "$env:TEMP/ourcity-boundary-audit.txt"
psql "$localDb" -X -v apply=true -f scripts/boundary_cleanup.sql
psql "$localDb" -X -f scripts/boundary_cleanup.sql
python scripts/boundary_photos.py
```

A missing city or boundary is retained for review. Confirmed outside points and invalid
coordinates are eligible for cleanup. Valid reports keep their spot history. If a bad
spot still supports a valid report in the same city, its anchor is repaired from that
report. Completed route records, votes and proof are retained. Shared clearances or
unexpected cascading foreign keys stop the transaction for inspection. Historical
statistics snapshots remain historical. Current aggregates are refreshed.

The photo command lists locally stored uploads from deleted reports that have no
remaining reference. To remove listed objects use
`python scripts/boundary_photos.py --apply --backup-dir <private-directory>`, with the
Storage service role key supplied through `SUPABASE_SERVICE_ROLE_KEY`. It backs up and
verifies each file, protects historical evidence, and checks live references while
holding database locks. Use a private backup directory outside the web root.

**Cloud cleanup requires explicit approval after reviewing a cloud dry run.** Connect
psql to the intended cloud database for the same audit. A cloud apply also needs
`-v confirm_cloud_host=<connected-database-host>`. For cloud photos, set the matching
libpq `PG*` variables and `SUPABASE_URL`. Photo deletion requires
`--confirm-cloud <API-hostname>`. Never point a local tunnel at production for this workflow.

### Regression checks

```powershell
psql "$localDb" -X -f supabase/tests/city_boundary.sql
npm run test:rls
npm run lint
npm run build:cloud
```

The SQL suite creates its geometry and cleanup fixtures inside a transaction and rolls
them back. The browser test uses Playwright and a running Vite demo at port 5188
(override with `DEMO_URL`). Run `node tests/city-boundary.browser.mjs` with Playwright
available to Node, or set `PLAYWRIGHT_MODULE` to its module URL.

## Ward boundaries

Wards are drawn under the report pins, coloured by open reports, with a hover
card (tap on phones). Boundaries and counts are served separately:

- `public/boundaries/<city>.json` + `<city>-outline.json`: static, generated
  once by the export script, cached by the browser.
- `ward_report_counts(city_id)`: a few-KB RPC, refetched when reports change.

Colour breaks are in `src/config/wardChoropleth.js`; tune them once real data arrives.

**Delhi source:** DataMeet `Municipal_Spatial_Data/Delhi/Delhi_Wards.geojson`
(~290 wards across MCD, NDMC and Delhi Cantonment, so no holes). It reflects
an **older delimitation** than the current 250-ward MCD layout; OpenCity
publishes the 2022 wards if exact MCD wards are needed later. The file has
only ward name and number, so `zone` is empty and the authority is derived
from the number (`NDMC_…`, `CANT_…`, otherwise MCD).

```bash
# 1. download the source (git-ignored)
curl -L -o data/boundaries/raw/Delhi_Wards.geojson \
  https://raw.githubusercontent.com/datameet/Municipal_Spatial_Data/master/Delhi/Delhi_Wards.geojson
# 2. import (local; add --remote for the cloud project). Re-running updates, never duplicates.
npm run boundaries:delhi            # or: npm run boundaries:delhi -- --remote
# 3. regenerate the static files the map loads
npm run boundaries:export -- --city-slug delhi
```

Any other city: same two scripts, with its own `--mapping`, e.g.
`--mapping '{"name":"WARD_NAME","code":"WARD_NO","zone":"ZONE","authority":{"value":"BBMP"}}'`.
`npx supabase db reset` removes imported wards; run the import again after it.

### Mumbai

DataMeet `Municipal_Spatial_Data/Mumbai/bmc_electoral_wards_2017`: the 227
BMC electoral wards (2017). Each carries its administrative ward letter (A–T),
stored as the zone. The file has no ward names, so wards are named by number.

```bash
curl -L -o data/boundaries/raw/Mumbai_Electoral_Wards_2017.geojson \
  https://raw.githubusercontent.com/datameet/Municipal_Spatial_Data/master/Mumbai/bmc_electoral_wards_2017
npm run boundaries:mumbai            # add -- --remote for the cloud project
npm run boundaries:export -- --city-slug mumbai
```

### Adding another city

1. Make sure it is in `cities` and set `is_active = true` (that is what puts it
   in the city picker and lets reports be filed there).
2. Import its wards with `boundaries:import` and its own `--mapping`, then
   `boundaries:export`. The app needs no code changes.
3. If it has zones (or districts, ULBs…), import those first and link the
   wards to them with `--parent-level` (see [Administrative hierarchy](#administrative-hierarchy)).

Ward codes are unique per city, so two cities can both have a ward "80".
The importer sends features in batches of 40 to stay inside the cloud's query time limit.

## Workers and offices

An operational layer on the same database. Three roles:

| Role | How they get in | Sees |
| --- | --- | --- |
| Public | nothing (anon) | approved reports, unchanged |
| Worker | a login the **office** creates (`/work`) | only reports in today's wards (the wards of the vehicle assigned to them today, else their standing wards), or assigned to them |
| Office admin | a login the **administrator** creates (`/office`) | only its own zone: workers, wards, reports, clearances |

**Every restriction is a Postgres row-level-security policy**
(`supabase/migrations/20261126000025_workers_offices.sql`); the apps never
filter for security. There is no self-registration: auth sign-ups are off,
OTPs use `shouldCreateUser: false`, and a login with no active worker row is
signed out with "This number isn't registered. Ask your office to add you."
Deactivating a worker (or office) takes effect on its next request.

- **Worker app** `/work/` — installable PWA, Today list (severity, then oldest),
  two-tap clearing with a GPS proof check (client and server), "Can't clear
  this", offline queue with "N waiting to upload". The header shows today's
  vehicle (plate and class) when one is assigned.
- **Office** `/office` — Overview, Workers (add / edit standing wards / active / sign-in
  link with Copy and Share on WhatsApp), Spots (filter, reassign), Verify
  (approve / reject; reject reopens the spot and the worker sees it come back).
- **Public panel** — cleared reports show a before / after slider.
- **Push** — morning digest at `digest_time()` and Severe and Critical alerts.

**Constants** (`supabase/migrations/20261126000024_ops_tuning.sql`):
`proof_radius_m()` 100 m, `stale_after_days()` 7, `digest_time()` 07:00 IST.
After changing `digest_time()` run `select schedule_worker_digest();`.

**Sign-in mode**: `VITE_WORKER_AUTH_MODE=magicLink` (pilot, default) or
`phoneOtp` (needs an SMS provider in Supabase Auth). All in `src/lib/workerAuth.js`.
Sessions persist and refresh themselves; the app asks again after 90 days.

### Setting up

```bash
python scripts/import_boundaries.py --file data/boundaries/raw/Mumbai_BMC_Wards.geojson \
  --city-slug mumbai --level zone --mapping '{"name":{"template":"{name} Ward"},"code":"name","authority":{"value":"BMC"}}'
psql … < supabase/seed_ops.sql         # or: python scripts/run_sql_file.py supabase/seed_ops.sql [--remote]
npm run ops:accounts -- --local        # test logins: admin.delhi@ / admin.mumbai@example.com + 3 workers
npm run ops:accounts -- --local --links http://localhost:5174/work/   # print worker sign-in links
python scripts/setup_push.py --vapid-file vapid.json [--remote]       # turn on push
npx supabase functions deploy worker-access --use-api
npx supabase functions deploy push-dispatch --use-api --no-verify-jwt
```

Office admins on the cloud: create the user in the dashboard (Authentication →
Add user), then
`SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… npm run ops:accounts -- --admin "Office name=email"`.
Local office sign-in emails land in Mailpit: http://127.0.0.1:55324.

**Known local issue:** Supabase CLI 3.4.0 on Windows fails to start the local
edge runtime ("failed to copy edge runtime main service into container").
Start with `npx supabase start -x edge-runtime`; the functions run on the
cloud, and `npm run ops:accounts` covers worker logins locally.

### RLS checklist — run before shipping

`npm run test:rls` runs all of this as real signed-in users (a second worker
account included) inside one rolled-back transaction: 135 checks (51 for workers and offices, 37 for the authority dashboard, 47 for the registry, hierarchy and missed collections), all must PASS.
What an unauthorised user would try, and what they must get:

| Table | Who | Query | Must return |
| --- | --- | --- | --- |
| reports | worker A | `select * from reports where id = '<B''s report>'` | 0 rows |
| reports | worker A | reports outside his wards | 0 rows |
| reports | Delhi office | `select * from reports where id = '<Mumbai report>'` | 0 rows |
| reports | signed-in non-worker | `select * from reports` | 0 rows |
| reports | deactivated worker | `select * from reports` | 0 rows |
| clearances | worker A | `insert … report_id = '<B''s report>'` (standing at it) | RLS error |
| clearances | worker A | `insert … worker_id = '<B>'` | RLS error |
| clearances | worker A | `insert …` 220 m from the report | `proof_too_far` |
| clearances | worker B | `select * from clearances where worker_id = '<A>'` | 0 rows |
| clearances | Mumbai office | Delhi workers' clearances / `review_clearance('<Delhi id>')` | 0 rows / `clearance_not_found` |
| workers | worker A | `select * from workers` | only himself |
| workers | worker A | `insert into workers …` / `update workers …` | RLS error / 0 rows |
| workers | worker A | `update workers set auth_user_id = …` | permission denied |
| workers | Delhi office | `insert … office_id = <Mumbai>` / update Mumbai worker | RLS error / 0 rows |
| worker_areas | worker A | `insert` a ward for himself | RLS error |
| worker_areas | Delhi office | give a Delhi worker a Mumbai ward | RLS error |
| report_assignments | Delhi office | assign a Mumbai report | RLS error |
| offices | any worker / office | `select * from offices` | only its own |
| office_admins | worker | `select * from office_admins` | 0 rows |
| jurisdictions | worker A | `select * from jurisdictions` | only his 3 wards |
| workers, clearances | public (anon) | `select …` | permission denied |

## Authority dashboard (`/dashboard`)

For city and zone authorities. Desktop-first. Four screens: **Overview**
(six KPIs, 30-day reported vs cleared chart), **Hotspots** (hex-cell map +
ranked list + drawer), **Wards** (sortable table, CSV export), **Reports**
(filterable table; a row opens the public detail panel).

**The headline number is the reopen rate, not the resolution rate** —
"Marked clean but came back". A report is *reopened* when (a) its clearance
is rejected (two community "not clean" votes, or the office's Verify check),
or (b) a new report lands within `reopen_radius_m()` (50 m) after it was
cleared. Either way `reopened_count` goes up on the original, its status goes
back to `open`, and `first_cleared_at` is kept for good: it is written once by
a trigger and can never be overwritten or cleared, so a false closure is never
erased by a later one. Every metric carries its definition on hover.

**Dev auto sign-in (temporary).** To skip the dashboard sign-in screen while
developing, give the local test admin a password and put it in `.env.local`:

```bash
npm run ops:accounts -- --local --dashboard-admin "delhi=dash.delhi@example.com" --dev-password <password>
# .env.local
VITE_DEV_DASHBOARD_EMAIL=dash.delhi@example.com
VITE_DEV_DASHBOARD_PASSWORD=<password>
```

It only runs with `npm run dev` against the local stack, never in a build or
against the cloud. It is a real sign-in, so every database rule still
applies, and the sidebar shows "Dev auto sign-in (local only)". "Sign out"
works until the next reload. To turn it off, delete the two lines from
`.env.local`. To remove it, delete `src/lib/devAutoSignIn.js` and its call
in `DashboardPage.jsx`.

**Logins.** Dashboard admins live in `admins` (separate from office admins):
`scope = 'city'` sees the whole city, `scope = 'zone'` only the wards inside
its zone. Test logins: `npm run ops:accounts -- --local` creates
`dash.delhi@example.com` (Delhi, whole city) and `dash.mumbai.ke@example.com`
(Mumbai, K/E zone). Real ones:
`npm run ops:accounts -- --dashboard-admin "delhi=you@example.com"` or
`--dashboard-admin "mumbai:K/E=you@example.com"`.

**Scoping is in Postgres.** Base tables (`reports`, `report_jurisdictions`,
`jurisdictions`, `representatives`, `facilities`, `hotspot_causes`, `admins`)
have RLS policies for admins. The materialised views cannot carry RLS, so they
are closed to the API entirely and read through `dashboard_*` views that apply
the same admin predicate. `npm run test:rls` checks it (135 checks, including a
zone admin querying other zones directly).

**Nothing is computed at read time.** `ward_metrics`, `hotspot_cells`,
`scope_metrics` (city / zone totals — medians can't be added up from wards),
`scope_daily` and `ward_zones` are materialised views refreshed CONCURRENTLY
by pg_cron every 10 minutes (`refresh_dashboard()`). Each refresh also writes
a daily snapshot, which is what the 7-day trend arrows compare against: they
read "No 7-day history yet" for the first week. Durations use the median,
never the mean.

**Hotspots** use a fixed hexagonal grid (`ST_HexagonGrid`, ~150 m across),
anchored at the projection's origin, so a cell keeps the same id forever and
its history and root cause stay attached to it. A **black spot** has at least
2 recurrences (reports made after an earlier report in the same cell was
marked clean) in at least 3 different months of the last 180 days.
`explore_report_clusters()` runs DBSCAN (eps 50 m, 3 points) for finding piles
the grid splits — exploratory only, never used for the persistent list.

Every hotspot drives a **root cause**, not another clean-up: no bin nearby,
route gap, collection timing, construction debris, commercial generator, or
unknown. It is suggested where the data allows (nearest bin over 200 m when
bin data exists; mostly construction debris), and otherwise left unknown and
said so.

**Bins.** `facilities` may stay empty; the drawer then says "No bin data
loaded" and no bin-based suggestion is made. To load them:

```sql
insert into facilities (city_id, kind, name, geom)
values ((select id from cities where slug = 'delhi'), 'bin', 'Bin near …',
        ST_SetSRID(ST_MakePoint(<lng>, <lat>), 4326));
select refresh_dashboard();
```

**SLA deadlines** (`sla_rules`, hours): garbage pile 12, overflowing bin 12,
construction debris 48 (stored as `debris`, the wizard's value), dead animal 48,
burning waste 12, other 48. Set on every new report as `sla_due_at`.

**Constants** — all in `supabase/migrations/20261126000029_dashboard_tuning.sql`:
hex size, hotspot window, black-spot thresholds, 200 m bin distance, 50 m
reopen radius, 7-day stale window (moved here from ops tuning), DBSCAN
parameters, refresh interval. The UI reads them through `dashboard_settings()`.
After changing one, run `select refresh_dashboard();` (and
`select schedule_dashboard_refresh();` for the interval).

### Publishing rules

- Performance is shown per **ward and agency only**. No screen ranks or names
  individual sanitation workers; `dashboard_reports` has no worker columns.
  Ward representatives are listed as the public record of who covers a ward.
- **Faces and number plates**: a manual moderation step. On any report (Reports
  screen, or the hotspot photo strip) an admin checks the photos, drags a box
  over each face or plate, and saves: the browser pixelates and blurs those
  areas, `redact_report_photo()` swaps the copy in everywhere the public sees
  it (map panel, before/after, community check), and the original file is
  deleted from storage. "Nothing to blur" marks the photo checked. Filter
  Reports by "Photos not checked" to work through the queue.
- Vehicle locations and driver performance are disabled cards until vehicle
  tracking exists.

## Administrative hierarchy

`jurisdictions` holds the full chain **state → district → block → ULB → zone
→ ward** (plus assembly and parliament constituencies), linked by `parent_id`.

- **Closure table.** `jurisdiction_tree` holds every (ancestor, descendant)
  pair, each node with itself at depth 0, so "all reports in this district"
  is one join at any depth. It is rebuilt by `rebuild_jurisdiction_tree()`,
  the only place the tree is walked. Nothing walks it at query time: the
  dashboard's zone totals, the zone admin's scope and the office's scope all
  read the closure table.
- **Denormalised reports.** Every report carries `ward_id`, `zone_id`,
  `ulb_id` and `district_id`, resolved once by a trigger when it is inserted.
  `refresh_report_hierarchy()` re-resolves them after an import.
- **What is loaded today.** Mumbai: wards → 24 zones → BMC. Delhi: wards →
  MCD / NDMC / Cantt. No district, block or state boundaries yet. The ULBs are
  derived from the wards' `authority` column (`derive_ulbs_from_authority()`;
  each ULB's area is the union of its wards) until real ULB boundaries are
  imported.
- **Importing with parents.** `scripts/import_boundaries.py` takes
  `--parent-level` and `--parent-code`. Import parents before children.

  ```bash
  # each ward's parent code read from a feature property
  ... --level ward --parent-level zone --parent-code "{ZONE_CODE}"
  # one parent for the whole file
  ... --level zone --parent-level ulb --parent-code BMC
  # no code: the parent-level area containing a point inside the feature
  ... --level ward --parent-level zone
  ```

  Mumbai uses the spatial form: its ward file spells zones "K - East" where
  the zone file says "K/E". After every import the script derives ULBs for
  still-unparented wards and zones, rebuilds the tree, and re-resolves
  reports. A feature whose parent can't be found keeps its existing parent
  and is listed.

## Registry (`/dashboard/registry`)

Built on one finding: in the documented Indian municipal tracking failures,
the fraud was in the registry and the billing, not the GPS. Vehicles were
billed that did not exist, were the wrong class, or never left the depot. So
the registry makes a fleet **verifiable**, and it works before any GPS
hardware is connected.

Contracts are signed at city level, so city-scope admins manage the registry.
A zone admin sees only the Assignments tab, for vehicles serving their zone.

- **Contractors.** The accountable party for a set of wards (or whole zones),
  with the contract or tender number and its dates. Table sorted by ghost
  vehicles, worst first: wards, vehicles, active vehicles, ghost vehicles,
  reopen rate, "van didn't come" reports. A row opens a drawer with the
  contractor's wards on a small map, their 30-day numbers, and an edit form.
- **Vehicles.** Plate, **class** (shown next to every plate; in the documented
  Bengaluru case, two-wheelers and buses were billed as garbage trucks),
  contractor, wards, shift, GPS fitted, last active. Filters for class,
  contractor, and "no activity in 30 days". A **red dot** marks a plate that
  fails the Indian format check, and a grey **No GPS** chip marks a vehicle
  with no device fitted.
  - Plates are stored uppercase with spaces and hyphens stripped
    (`dl 1c-ab 1234` → `DL1CAB1234`), and are **unique per city**: one plate
    can't be billed twice.
  - The format check (`^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{1,4}$`, or BH series
    `22BH1234AA`) only gives a warning, because older and special-series
    plates vary.
- **CSV import with a dry run.** Columns `registration_number, vehicle_class,
  contractor, capacity_kg, fuel, gps_device_id, commissioned_on, wards, shift`
  (only the first two required; wards as `12;14;15`). The database checks every
  row first and shows what would be created, updated and rejected, and why.
  Nothing is written until you confirm. A plate already registered is
  updated; an unknown contractor name is created. The dialog offers a template.
- **Assignments.** One day, one row per vehicle and shift, a dropdown for who
  drives it, and **Copy yesterday**. This replaces the old
  `workers.vehicle_code` column, because crews and vehicles swap constantly.
  A worker assigned to a vehicle works that vehicle's wards that day. A worker
  with no assignment falls back to their standing `worker_areas`, so a day
  nobody filled in still works. The pushes follow the same rule.

The `/route/<code>` driver sheets use the same `vehicles` table. `code` stays
their key and is generated for new vehicles; existing vehicles' route-sheet
wards were copied into `vehicle_areas`.

## Missed collections ("Van didn't come")

A second, lightweight citizen report, and **the registry's anti-fraud spine**.
On the map screen, tap **Van didn't come**. A sheet opens with the location
already found (GPS, or the middle of the map when location is off) and today
selected. Tap **Confirm**. That's two taps: no photo, no form, today or
yesterday only.

- One report per device per ward per day (a table constraint), and at most
  `missed_collection_daily_limit()` = 5 per device per day across wards. It
  only works inside an active city's wards.
- Written only through `report_missed_collection()`. Nobody can read the
  table directly; it is counted in the performance views.
- Why it matters: it is an independent check on whether collection happened,
  from people no contractor controls, and it works with **zero hardware**. If
  a contractor's logs claim a ward was covered on a day forty residents said
  no van came, that is evidence today, without waiting for GPS procurement.

## Collection performance

`contractor_performance` and `vehicle_performance` are materialised views
over the last `performance_period_days()` (30). pg_cron refreshes them every
15 minutes (`refresh_registry_performance()`). Both have wards covered,
reports, cleared, median hours to clear, reopen rate (the dashboard's
definition), SLA breaches (cleared late, or open past the deadline), "van
didn't come" reports, and active / registered / **ghost** vehicles. The
vehicle view also has class and last active.

**Ghost vehicles are the headline.** A ghost is a registered, active vehicle
with zero recorded activity in the period. Activity means any of:

- a clearance by a worker assigned to that vehicle that day (not rejected);
- a route-sheet clearing;
- a GPS ping. `vehicles.last_gps_at` is waiting for Module 2.

A ghost is either idle, misassigned, or does not exist. Until assignments are
filled in, every vehicle shows as a ghost — which is accurate: nothing yet
ties any clearance to a vehicle.

**Dignity rule, enforced in the schema:** performance is aggregated by
contractor and by vehicle only. There is no worker-level performance view, no
leaderboard, and no screen that ranks named people. The RLS checklist fails
if either performance view gains a worker column. Admins can't read a
vehicle's stored driver name either. The office's existing per-worker
"cleared this week" count, kept for scheduling, is the limit.

Not built (out of scope): GPS ingestion, live positions, route optimisation,
billing, payments, gamification.

### Setting up (local test data)

`supabase/seed_ops.sql` now also loads a test contractor for Delhi and one
for Mumbai's K/E zone, with four vehicles: one fails the plate format, and one
has no wards. `npm run ops:accounts -- --local` creates the dashboard logins.
Sign in as `dash.delhi@example.com` for the full registry, or
`dash.mumbai.ke@example.com` for Assignments only.
