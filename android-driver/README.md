# OurCity Cleanup Driver for Android

The native Android 8.0+ driver app uses the same OurCity Supabase project as
the public website, worker web app and office workspace.

## Using the app

1. Search for a city and working ward. The app remembers both choices. **My ward**
   shows the unresolved spot count and groups reports about the same spot into
   one task. If you enable location, **Nearby spots** shows work in other wards
   within the configured radius.
2. Open a spot to see the original photo, severity, location, age and history.
   **Get directions** opens driving directions in Google Maps or a browser.
3. For cleanup, sign in with an office-issued worker account. In the app, paste
   the original one-time link from the office and tap **Sign in**. Use a fresh
   link if it was already opened in the browser. SMS sign-in is available when
   the Supabase SMS provider is configured.
4. At the spot, tap **Proceed to cleanup** and allow precise location. The app
   checks the worker's assignment and the current report, then opens the phone
   camera. Review the captured photo, choose **Retake** or **Use photo**, and
   confirm the before-and-after evidence.
5. Tap **Submit cleanup**. **Cleanup activity** shows whether the evidence is
   waiting, uploading, accepted or needs action. A pending upload survives
   process and device restarts and resumes when a connection is available.
   Sign back in with the same worker account if its session expires.

Browsing and directions are public. Office workers authenticate to submit
evidence. Starting a new cleanup requires a connection to check the current
report and assignment. GPS proof uses the shared radius (currently 100 m)
and the driver accuracy limit (currently 35 m). A stale or out-of-range fix
requires a new capture. The database checks the assignment again on upload.
The app saves the capture time and strips EXIF metadata from the upload.

## Build and local verification

1. From the repository root, start the local Supabase stack and run
   `npx supabase migration up --local`. Import real ward boundaries if using a
   fresh database. Existing test account setup is described in the main README.
2. Copy `local.properties.example` to `local.properties`, set the Android SDK
   path if needed and set the project URL and **publishable or anon** key.
   For the emulator, use `http://10.0.2.2:55321`. For a USB-connected test phone,
   run `adb reverse tcp:55321 tcp:55321` and use `http://127.0.0.1:55321`.
3. With JDK 17, run `gradlew.bat :app:testDebugUnitTest :app:lintDebug :app:assembleDebug`
   from this directory. The debug-signed pilot APK is written to
   `app/build/outputs/apk/debug/app-debug.apk`. For the local landing-page
   download, build against local Supabase and copy the APK beside it as
   `ourcity-cleanup-driver-local.apk`. The **Cleanup Driver App** link in
   `npm run dev` serves that file when available.
4. On a device, test sign-in, directions, precise GPS, camera capture, submit,
   offline retry and the public report detail. Inspect local migrations with
   the SQL regression suites under `supabase/tests`.

## Cloud release order

Review the two new migrations and apply them to a staging Supabase project
before a production rollout. Once verified, apply them to the linked Cloud
project with `npm run db:push`. Deploy the compatible website from GitHub.
Then build the Android APK with `OURCITY_DRIVER_SUPABASE_URL` and
`OURCITY_DRIVER_SUPABASE_ANON_KEY` pointing to that same project. Use the
publishable or anon key. Verify the APK signature with Android SDK
`apksigner verify --verbose`. For `npm run cloud`, copy the APK beside
`app-debug.apk` as `ourcity-cleanup-driver-cloud.apk`. For the deployed site, replace
`public/downloads/ourcity-cleanup-driver.apk` for the website download.

## Shared API and permissions

- Public discovery uses `driver_wards`, `driver_tasks` and `driver_spot`.
  The ward identifier is the jurisdiction ID; task grouping uses the spot ID.
  The server returns an exact spot count and pages of 25. Nearby search is
  restricted to the selected city, uses PostGIS and defaults to 3 km.
- Workers use `driver_context` and `driver_can_clean`. The server derives the
  worker ID from Supabase Auth and applies daily vehicle/shift assignments,
  standing wards and report overrides. Session tokens are encrypted with the
  Android Keystore.
- The queue uploads to `report-photos/clearances/<auth-user-id>/<submission-id>.jpg`.
  `driver_submit_cleanup` verifies object ownership, assignment, spot status,
  GPS location, accuracy and timestamps. The submission UUID is also the
  clearance ID. The database stores a project-relative Storage path, which
  the website resolves against its configured Supabase URL. The existing
  clearance trigger updates reports and their spot
  within the same transaction. WorkManager retries transient failures.
- The public panel uses `public_clearance_review` and `vote_clearance` for
  shared Android and web worker clearances. Two positive votes verify a
  pending clearance. Two negative votes reopen it. The office can review the
  proof and complaint reasons. The vote table and device IDs stay private.
  Legacy route-item verification keeps its existing vote RPC.

## Implementation files

- Android screens and state are in `DriverApp.kt` and `DriverViewModel.kt`.
  `Models.kt` and `SupabaseRepository.kt` define the API contracts.
  `CleanupQueue.kt` and `ProofCapture.kt` handle evidence and retries.
  The Gradle files, manifests and XML resources configure the build and camera.
  `DriverContractsTest.kt` covers pagination, worker settings and queue data.
- The public web flow uses `ReportDetailPanel.jsx`, `CleanupVerification.jsx`,
  `cleanupReview.js`, `useReports.js` and `useWards.js`. Office `Verify.jsx`
  and authority `PhotoRedactor.jsx` use the same cleanup evidence.
- Supabase migrations `20261128000039_cleanup_driver.sql` and
  `20261128000040_clearance_community_review.sql` contain the new database
  contracts. `supabase/tests/cleanup_driver.sql` tests them. The boundary
  maintenance script archives clearance complaints with their evidence.
