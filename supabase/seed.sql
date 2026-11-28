insert into cities (slug, name, center_lat, center_lng, default_zoom)
values ('bengaluru', 'Bengaluru', 12.9716, 77.5946, 11.5);

-- Sample reports can be loaded after the real Delhi wards are imported.
insert into cities (slug, name, center_lat, center_lng, default_zoom)
values ('delhi', 'Delhi', 28.6139, 77.2090, 10.5);

-- More supported cities (no sample reports).
insert into cities (slug, name, center_lat, center_lng, default_zoom) values
  ('mumbai',    'Mumbai',    19.0760, 72.8777, 11),
  ('chennai',   'Chennai',   13.0827, 80.2707, 11),
  ('hyderabad', 'Hyderabad', 17.3850, 78.4867, 11),
  ('kolkata',   'Kolkata',   22.5726, 88.3639, 11),
  ('pune',      'Pune',      18.5204, 73.8567, 11);

-- Cities the app offers (ward boundaries are imported separately; see README).
update cities set is_active = true where slug in ('delhi', 'mumbai');
