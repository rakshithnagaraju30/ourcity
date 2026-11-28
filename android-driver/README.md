# OurCity Cleanup Driver for Android

This is the native Android client for the existing OurCity Supabase backend.
It does not create a database, storage bucket, or report system of its own.

Drivers can download the Android 8.0+ pilot APK from **Cleanup Driver App**
in the website menu. Open the app, choose the working city, then tap
**Get directions** on a report to open driving directions for the spot.

## Configuration

1. Copy `local.properties.example` to `local.properties`.
2. Set `SUPABASE_URL` and `SUPABASE_ANON_KEY` to the same values used by the web app.
3. Use only the publishable/anon key, never a service-role key.

To build the website download against Supabase Cloud, supply
`OURCITY_DRIVER_SUPABASE_URL` and `OURCITY_DRIVER_SUPABASE_ANON_KEY` in the
build environment and run `gradlew.bat assembleDebug`. Copy
`app/build/outputs/apk/debug/app-debug.apk` to
`public/downloads/ourcity-cleanup-driver.apk` at the repository root.
The download is a debug-signed pilot build.

For local Android-emulator testing, the Supabase URL is normally
`http://10.0.2.2:55321`. A physical phone needs a reachable HTTPS/cloud URL or
your computer's LAN address with the Supabase stack configured accordingly.

## Architecture

The module uses Jetpack Compose, view models, repositories and the existing
Supabase REST/Auth/Storage APIs. This build intentionally has no sign-in
screen: it uses the project's public, approved-report read access only.

## Current stage

Android project bootstrap, configuration, persisted city selection, public
report retrieval, and optional GPS distance sorting. Cleaning completion is
not implemented because the existing backend requires an authenticated worker
to upload proof and create a clearance.
