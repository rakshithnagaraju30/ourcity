create table cities (
  id           serial primary key,
  slug         text unique not null,
  name         text not null,
  center_lat   double precision not null,
  center_lng   double precision not null,
  default_zoom real default 11
);

create table jurisdictions (
  id         bigserial primary key,
  level      text not null check (level in
               ('ward', 'assembly', 'parliament', 'ulb', 'district', 'state')),
  code       text not null,
  name       text not null,
  parent_id  bigint references jurisdictions (id),
  state_code text,
  authority  text,
  geom       extensions.geometry(MultiPolygon, 4326),
  unique (level, code)
);

create index jurisdictions_geom_idx  on jurisdictions using gist (geom);
create index jurisdictions_level_idx on jurisdictions (level);

create table representatives (
  id              bigserial primary key,
  jurisdiction_id bigint references jurisdictions (id),
  role            text check (role in ('councillor', 'mla', 'mp', 'commissioner')),
  name            text not null,
  party           text,
  term_start      date,
  term_end        date,
  contact         jsonb
);

create table reports (
  id                uuid primary key default gen_random_uuid(),
  city_id           int references cities (id),
  lat               double precision not null,
  lng               double precision not null,
  photo_url         text not null,
  description       text,
  category          text default 'garbage',
  status            text default 'open' check (status in ('open', 'in_progress', 'cleared')),
  moderation_status text default 'pending',
  fingerprint       text,
  created_at        timestamptz default now()
);

create table report_jurisdictions (
  report_id       uuid references reports (id) on delete cascade,
  jurisdiction_id bigint references jurisdictions (id),
  primary key (report_id, jurisdiction_id)
);

create index reports_lat_lng_idx on reports (lat, lng);
