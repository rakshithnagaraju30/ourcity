-- PostGIS must exist before any geometry column is created.
create extension if not exists postgis with schema extensions;
