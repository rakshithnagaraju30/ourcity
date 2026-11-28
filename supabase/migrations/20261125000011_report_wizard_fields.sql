-- Fields collected by the 4-step report wizard.
-- captured_at = when the photo was taken (device clock, at capture).
-- created_at  = when the row was inserted. Different things; both kept.
alter table reports
  add column severity     smallint check (severity between 1 and 3),
  add column landmark     text     check (char_length(landmark) <= 120),
  add column gps_accuracy real     check (gps_accuracy >= 0),
  add column captured_at  timestamptz;

comment on column reports.captured_at  is 'When the photo was taken (device clock at capture). created_at is when the row was inserted.';
comment on column reports.gps_accuracy is 'GPS accuracy in metres at capture. Null when the pin was placed by hand.';
